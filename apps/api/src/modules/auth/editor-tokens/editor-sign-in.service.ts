import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../../lib/errors.ts";
import * as userRepository from "../authentication/authentication.repository.ts";
import type { SessionLocation } from "../shared/request-location.ts";
import type { SessionService } from "../session/session.service.ts";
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
 * for the editor's token, and turning an embed code into a real login for
 * the page the extension shows inside the editor.
 */
export function createEditorSignInService({
  database,
  sessionService,
}: {
  database: Kysely<Database>;
  sessionService: SessionService;
}) {
  const tokens = createEditorTokenService(databaseEditorTokenStore(database));

  async function findUser(userId: string) {
    const user = await userRepository.findUserById(database, userId);
    if (!user) throw invalidCode();
    return user;
  }

  return {
    /** A one-time code for the signed-in user, 60 seconds, to hand over. */
    issueCode: (userId: string) => tokens.createEmbedCode(userId),

    async exchange(code: string) {
      const userId = await tokens.consumeEmbedCode(code);
      if (!userId) throw invalidCode();
      const user = await findUser(userId);
      const { token } = await tokens.createEditorToken(
        userId,
        EDITOR_TOKEN_LABEL,
      );
      return { token, user: { id: user.id, name: user.display_name } };
    },

    /** A login for the embedded page; null for a used, unknown or old code. */
    async startEmbedSession(
      code: string,
      request: {
        ip: string;
        userAgent: string | null;
        location: SessionLocation;
      },
    ): Promise<{ token: string } | null> {
      const userId = await tokens.consumeEmbedCode(code);
      if (!userId) return null;
      const user = await findUser(userId);
      const session = await sessionService.establishSession(user, request);
      // The code came from an editor token, which only a login that had
      // cleared its second step could issue.
      await sessionService.markMfaVerified(session.sessionId);
      return { token: session.token };
    },

    revokeToken: (userId: string, id: string) =>
      tokens.revokeEditorToken(userId, id),
  };
}

export type EditorSignInService = ReturnType<typeof createEditorSignInService>;
