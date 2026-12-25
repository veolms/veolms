import type { Permission } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { httpError } from "../../lib/errors.ts";
import { createAuthorizationService } from "../authorization/index.ts";
import {
  checkPageDestination,
  isRudePath,
  randomShortPath,
} from "../links/index.ts";
import * as repository from "./page-links.repository.ts";

/**
 * The pages a short link may lead to, by the first part of their address, and
 * what opening each takes. A new page is one more line here.
 */
const LINKABLE_PAGES: ReadonlyMap<string, Permission> = new Map([
  ["coupons", "coupon.read"],
]);
const LINKABLE_SEGMENTS: ReadonlySet<string> = new Set(LINKABLE_PAGES.keys());
/** A path's unique index holds about 2700 bytes; a cleaned path is ASCII. */
const STORED_PATH_MAX_LENGTH = 2000;
const CODE_LENGTH = 5;

const permissionFor = (path: string) =>
  LINKABLE_PAGES.get(path.split(/[/?]/u)[1] ?? "");

export function createPageLinksService({
  database,
}: {
  database: Kysely<Database>;
}) {
  const authorization = createAuthorizationService(database);

  /** As the page's own API: an instructor's own-course role counts. */
  async function assertMayOpen(userId: string, permission: Permission) {
    const { allowed } = await authorization.check({ userId, permission });
    if (!allowed) {
      throw httpError(
        403,
        "PERMISSION_DENIED",
        "You do not have permission to perform this action",
      );
    }
  }

  return {
    async create(userId: string, rawPath: string): Promise<{ code: string }> {
      const page = checkPageDestination(rawPath, LINKABLE_SEGMENTS);
      // The address itself stays out of the answer: it can hold a search.
      const path = "path" in page ? page.path.split("#", 1)[0]! : "";
      const permission = permissionFor(path);
      if (!permission || path.length > STORED_PATH_MAX_LENGTH) {
        throw httpError(
          400,
          "PAGE_LINK_PATH_INVALID",
          "A short link cannot be made for this address.",
        );
      }
      await assertMayOpen(userId, permission);

      for (let attempt = 0; attempt < 10; attempt += 1) {
        // Also after a lost race for the same address.
        const known = await repository.findPageLinkCode(database, path);
        if (known) return { code: known };
        const code = randomShortPath(CODE_LENGTH).slice(1);
        if (isRudePath(code)) continue;
        const link = { code, path, created_by: userId };
        if (await repository.insertPageLink(database, link)) return { code };
      }
      throw httpError(
        503,
        "PAGE_LINK_UNAVAILABLE",
        "No free short link was found. Try again.",
      );
    },

    async open(userId: string, code: string): Promise<{ path: string }> {
      const path = await repository.findPageLinkPath(
        database,
        code.toLowerCase(),
      );
      const permission = path === undefined ? undefined : permissionFor(path);
      if (path === undefined || !permission) {
        throw httpError(404, "PAGE_LINK_NOT_FOUND", "Link not found.");
      }
      await assertMayOpen(userId, permission);
      return { path };
    },
  };
}

export type PageLinksService = ReturnType<typeof createPageLinksService>;
