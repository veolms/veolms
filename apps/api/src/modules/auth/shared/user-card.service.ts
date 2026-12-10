import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import * as userRepository from "../authentication/authentication.repository.ts";

/**
 * The small public people-lookup other modules use for lists: name,
 * username and avatar only. It never returns contact details or roles.
 */
export function createUserCardService({
  database,
}: {
  database: Kysely<Database>;
}) {
  return {
    listByIds: (userIds: readonly string[]) =>
      userRepository.listUserCardsByIds(database, userIds),
    findByUsername: (username: string) =>
      userRepository.findUserCardByUsername(
        database,
        username.trim().toLowerCase(),
      ),
  };
}

export type UserCardService = ReturnType<typeof createUserCardService>;
