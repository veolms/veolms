import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../../lib/errors.ts";
import * as userRepository from "../authentication/authentication.repository.ts";
import type { SessionLocation } from "../shared/request-location.ts";
import {
  isSessionLive,
  lockUserForSignIn,
} from "../session/session.repository.ts";
import {
  assertSameAccount,
  type SessionService,
} from "../session/session.service.ts";
import { hashToken } from "../shared/auth.utils.ts";
import { embedCodeExists } from "./editor-token.repository.ts";
import {
  createEditorTokenService,
  databaseEditorTokenStore,
} from "./editor-token.service.ts";

const EDITOR_TOKEN_LABEL = "VS Code";

function invalidCode() {
  return new AppError(
    401,
    "EDITOR_CODE_INVALID",
    "This code was already used, has expired or does not exist.",
  );
}

/**
 * Signing in from the VS Code extension: swapping a website handoff code
 * for the editor's token, and turning an embed code into a login for the
 * page the extension shows inside the editor.
 */
export function createEditorSignInService({
  database,
  sessionService,
}: {
  database: Kysely<Database>;
  sessionService: SessionService;
}) {
  const tokens = createEditorTokenService(databaseEditorTokenStore(database));

  return {
    /**
     * A one-time code for the website's signed-in user to hand to the
     * editor. `mfaVerified`: this login actually passed a second factor.
     */
    issueHandoffCode: (
      userId: string,
      sessionId: string,
      mfaVerified: boolean,
    ) =>
      database.transaction().execute(async (trx) => {
        await lockUserForSignIn(trx, userId);
        // Signed out since the request was let in: no code either.
        if (!(await isSessionLive(trx, userId, sessionId))) {
          throw new AppError(401, "UNAUTHORIZED", "Authentication required");
        }
        return createEditorTokenService(
          databaseEditorTokenStore(trx),
        ).createHandoffCode(userId, mfaVerified);
      }),

    /** A one-time code from an editor token, for one embedded page. */
    issueEmbedCode: (userId: string, tokenId: string) =>
      tokens.createEmbedCode(userId, tokenId),

    async exchange(code: string) {
      const handoff = await tokens.consumeHandoffCode(code);
      if (!handoff) throw invalidCode();
      const user = await userRepository.findUserById(database, handoff.userId);
      // The same sign-in rules as the editor's later requests.
      if (
        !user ||
        !(await sessionService.editorUserFor(user.id, handoff.mfaVerified))
      ) {
        throw invalidCode();
      }
      // A new device, like a browser sign-in: at a student's limit the
      // device used longest ago makes way.
      const { token, id } = await database
        .transaction()
        .execute(async (trx) => {
          assertSameAccount(user, await lockUserForSignIn(trx, user.id));
          // Signed out everywhere since the code was taken: it is gone.
          if (!(await embedCodeExists(trx, hashToken(code)))) {
            throw invalidCode();
          }
          await sessionService.makeRoomForEditorDevice(user, trx);
          return createEditorTokenService(
            databaseEditorTokenStore(trx),
          ).createEditorToken(user.id, EDITOR_TOKEN_LABEL, {
            mfaVerified: handoff.mfaVerified,
          });
        });
      return {
        token,
        tokenId: id,
        user: { id: user.id, name: user.display_name },
      };
    },

    /**
     * A login for the embedded page; null for a used, unknown, expired or
     * wrong-purpose code, or when the editor token behind it is no longer
     * allowed to sign in.
     */
    async startEmbedSession(
      code: string,
      request: {
        ip: string;
        userAgent: string | null;
        location: SessionLocation;
      },
    ): Promise<{ token: string } | null> {
      const embed = await tokens.consumeEmbedCode(code);
      if (!embed?.tokenId) return null;
      const editorToken = await tokens.findLiveTokenById(embed.tokenId);
      if (!editorToken || editorToken.userId !== embed.userId) return null;
      if (
        !(await sessionService.editorUserFor(
          editorToken.userId,
          editorToken.mfaVerified,
        ))
      ) {
        return null;
      }
      const user = await userRepository.findUserById(database, embed.userId);
      if (!user) return null;

      // One embedded page's login per token: a new one ends the earlier.
      await tokens.endEmbedSessions(editorToken.userId, editorToken.id);
      const session = await sessionService
        .establishSession(user, {
          ...request,
          editor: { tokenId: editorToken.id, expiresAt: editorToken.expiresAt },
        })
        .catch((error: unknown) => {
          // The account or the token ended while this ran.
          if (
            error instanceof AppError &&
            (error.code === "ACCOUNT_CHANGED" ||
              error.code === "ACCOUNT_DEACTIVATED")
          )
            return null;
          throw error;
        });
      if (!session) return null;
      // Only for a token whose login had really passed the second factor
      // the account needs now (editorUserFor refused the others above).
      if (editorToken.mfaVerified) {
        await sessionService.markMfaVerified(session.sessionId);
      }
      return { token: session.token };
    },

    revokeToken: (userId: string, id: string) =>
      tokens.revokeEditorToken(userId, id),
  };
}

export type EditorSignInService = ReturnType<typeof createEditorSignInService>;
