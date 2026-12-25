import type { FastifyInstance } from "fastify";
import { AppError, type ErrorResponse } from "../../../lib/errors.ts";
import { runAsCaller } from "../../../middlewares/in-process-caller.ts";
import type { AuthenticatedUserContext } from "../../auth/shared/auth.types.ts";

/** One call to our own API; the path has no `/v1`. */
export interface Call {
  method: "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  body?: Record<string, unknown>;
}

export interface AppReader {
  get: (path: string) => Promise<unknown>;
}
export interface AppCaller extends AppReader {
  send: (call: Call) => Promise<unknown>;
}

export interface ActingPerson {
  id: string;
  connectionId?: string | null;
  /** Where the request came from, for the routes' own limits and logs. */
  ip?: string;
}

export type ActAs = (person: ActingPerson) => AppCaller;

/**
 * Calls our own routes in this process as a person. An AI app's change is
 * the same request as the web button's, so it gets the same permission
 * checks, validation, page refreshes and notices.
 */
export function createActAs({
  app,
  loadUser,
}: {
  app: Pick<FastifyInstance, "inject">;
  /** The person as they are now; null when they may no longer act. */
  loadUser: (userId: string) => Promise<AuthenticatedUserContext | null>;
}): ActAs {
  return (person) => {
    async function call(
      method: Call["method"] | "GET",
      path: string,
      body?: Record<string, unknown>,
    ): Promise<unknown> {
      const user = await loadUser(person.id);
      if (!user)
        throw new AppError(401, "UNAUTHORIZED", "Authentication required");
      const id = person.connectionId ?? person.id;
      const response = await runAsCaller(
        {
          user,
          session: {
            id,
            user_id: user.id,
            token_hash: "",
            mfa_verified: true,
            revoked_at: null,
            expires_at: new Date(Date.now() + 60_000),
            // Not a browser sign-in: `requireSession` (account settings,
            // sign-ins, the Confirm button) refuses it, as it does an editor.
            editor_token_id: id,
          },
        },
        async () =>
          await app.inject({
            method,
            url: `/v1${path}`,
            remoteAddress: person.ip,
            ...(body ? { payload: body } : {}),
          }),
      );
      if (response.statusCode >= 500)
        throw new Error(
          `${method} ${path.split("?")[0]} answered ${response.statusCode}`,
        );
      const answer = response.body
        ? (response.json() as { data?: unknown })
        : {};
      if (response.statusCode >= 400) {
        const { error } = answer as ErrorResponse;
        throw new AppError(
          response.statusCode,
          error.code,
          error.message,
          error.issues,
          error.details,
        );
      }
      return answer.data ?? null;
    }
    return {
      get: (path) => call("GET", path),
      send: ({ method, path, body }) => call(method, path, body),
    };
  };
}
