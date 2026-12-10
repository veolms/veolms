import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { createAuthService } from "../authentication/authentication.service.ts";

/**
 * The small public people-lookup other modules use for lists: name,
 * username and avatar only. It never returns contact details or roles.
 * The lookups delegate to the Authentication service, which owns the
 * user repository.
 */
export function createUserCardService({
  database,
}: {
  database: Kysely<Database>;
}) {
  const auth = createAuthService({ database });
  return {
    listByIds: (userIds: readonly string[]) => auth.listUserCardsByIds(userIds),
    findByUsername: (username: string) => auth.findUserCardByUsername(username),
  };
}

export type UserCardService = ReturnType<typeof createUserCardService>;
