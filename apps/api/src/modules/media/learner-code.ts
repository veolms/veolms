import crypto from "node:crypto";
import { config } from "../../config.ts";

/**
 * The code a watermarked video's address carries for the person watching.
 * The address can be read and passed on, so it holds no account id: only this
 * server can tell whose code it is (`pnpm --filter @veolms/api
 * video:learner-code <code>`). The same learner always gets the same code, so
 * their mix of marked pieces stays one. Someone not signed in gets a random
 * one. With another SESSION_SECRET the codes are others, and older ones can
 * no longer be told.
 */
export function learnerCode(userId: string | undefined): string {
  if (!userId) return crypto.randomBytes(16).toString("base64url");
  return crypto
    .createHmac("sha256", `video-learner-code:${config.SESSION_SECRET}`)
    .update(userId)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}
