import type {
  EditorEmbedQuery,
  EditorExchangeRequest,
  EditorTokenParams,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import { config } from "../../../config.ts";
import { httpError } from "../../../lib/errors.ts";
import { setEmbeddedSessionCookie } from "../shared/auth.cookies.ts";
import type { AuthContext } from "../shared/auth.context.ts";
import { requestLocation } from "../shared/request-location.ts";
import type { EditorSignInService } from "./editor-sign-in.service.ts";

/**
 * A path on this website, or null. Only a single leading slash, no
 * backslash and no control character (a browser drops tabs and line breaks
 * inside an address, so "/\t/host" would mean "//host").
 */
export function sameSitePath(next: string): string | null {
  if (!/^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/u.test(next)) return null;
  const base = new URL(config.WEB_URL);
  const target = new URL(next, base);
  // "/.//host" and "/a/..//host" lose their dot segments when parsed and
  // become "//host", which a redirect treats as another website.
  if (target.pathname.startsWith("//")) return null;
  return target.origin === base.origin
    ? `${target.pathname}${target.search}${target.hash}`
    : null;
}

const signedOutPage = () => `${config.WEB_URL}/editor/signed-out?embed=editor`;

export function createEditorTokenController(
  context: AuthContext,
  service: EditorSignInService,
) {
  void context;

  async function handoff(request: FastifyRequest) {
    const user = request.user!;
    // Passed a factor for real: one is enrolled and this login cleared it
    // (a login with nothing to clear proves nothing if two-factor comes
    // later).
    const mfaVerified =
      (user.totpEnabled || user.passkeyEnabled) &&
      request.session!.mfa_verified;
    return {
      code: await service.issueHandoffCode(
        user.id,
        request.session!.id,
        mfaVerified,
      ),
    };
  }

  async function exchange(
    request: FastifyRequest<{ Body: EditorExchangeRequest }>,
  ) {
    return service.exchange(request.body.code);
  }

  async function embedCode(request: FastifyRequest) {
    const { user, tokenId } = request.editorBearer!;
    return { code: await service.issueEmbedCode(user.id, tokenId) };
  }

  async function revoke(
    request: FastifyRequest<{ Params: EditorTokenParams }>,
  ) {
    await service.revokeToken(request.user!.id, request.params.id);
    return { message: "Editor token signed out" };
  }

  async function embed(
    request: FastifyRequest<{ Querystring: EditorEmbedQuery }>,
    reply: FastifyReply,
  ) {
    const path = sameSitePath(request.query.next);
    if (!path) {
      return reply
        .code(400)
        .send(
          httpError(
            400,
            "EDITOR_NEXT_INVALID",
            "The page to open must be a path on this website.",
          ).toJSON(),
        );
    }

    // Only the editor's frame may sign a page in. A link someone else sent
    // loads as a top-level page: a code in it would sign the visitor into
    // the sender's account. Checked before the code is used.
    if (request.headers["sec-fetch-dest"] !== "iframe") {
      void reply.header("Cache-Control", "no-store");
      return reply.redirect(signedOutPage(), 302);
    }

    const started = await service.startEmbedSession(request.query.code, {
      ip: request.ip,
      userAgent: request.headers["user-agent"] ?? null,
      location: requestLocation(request.headers),
    });
    void reply.header("Cache-Control", "no-store");
    // Nobody is signed in: a page the editor's frame is allowed to show.
    if (!started) return reply.redirect(signedOutPage(), 302);

    setEmbeddedSessionCookie(reply, started.token);
    return reply.redirect(new URL(path, config.WEB_URL).toString(), 302);
  }

  return { handoff, exchange, embedCode, revoke, embed };
}
