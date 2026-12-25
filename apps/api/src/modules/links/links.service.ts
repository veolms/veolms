import {
  normalizeShortLinkPath,
  type CreateShortLinkRequest,
  type ShortLink,
  type ShortLinkPathCheckResponse,
  type ShortLinkResolveResponse,
  type UpdateShortLinkRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import { getAppPathSegments, getCoreRoutes } from "@veolms/web-core";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";

import { httpError } from "../../lib/errors.ts";
import { hasAcademyPermission } from "../authorization/index.ts";
import { findManageableCouponId } from "../commerce/coupons/coupon.service.ts";
import {
  linkResults,
  NO_LINK_RESULTS,
} from "../marketing/marketing-sources.ts";
import { campaignDestination, hasOffer } from "./links.campaign.ts";
import * as repository from "./links.repository.ts";
import {
  checkDestination,
  checkPageDestination,
  collectOwnHosts,
  describeClash,
  findStaticClash,
  isPageDestination,
  isRudePath,
  randomShortPath,
  redirectStatusOf,
  suggestAlternatives,
} from "./links.rules.ts";

/** How long the edge keeps a resolved link when the API can purge it. */
const PURGED_EDGE_SECONDS = 86_400;
/** ...and when it cannot: a change shows within this long. */
const UNPURGED_EDGE_SECONDS = 60;
/** A second purge, for a visit read just before the change was saved. */
const SECOND_PURGE_DELAY_MS = 5_000;
/** Short enough to type from a video, long enough not to be walked through. */
const RANDOM_PATH_LENGTH = 5;
const DEPLOYED_PATHS_TTL_MS = 10 * 60_000;
const DEPLOYED_PATHS_TIMEOUT_MS = 2_000;

export interface LinksServiceConfig {
  WEB_URL: string;
  /** The site's other addresses (its CORS origins): links may not lead there. */
  CORS_ORIGINS?: readonly string[];
  API_PUBLIC_URL?: string | undefined;
  SHORT_LINKS_RESOLVE_URL?: string | undefined;
  CLOUDFLARE_ZONE_ID?: string | undefined;
  CLOUDFLARE_CACHE_PURGE_TOKEN?: string | undefined;
}

/** The app's own first segments, from core's route tree (computed once). */
const coreAppSegments: ReadonlySet<string> = new Set(
  getAppPathSegments(getCoreRoutes()),
);

let deployedSegments: { at: number; segments: Set<string> } | null = null;

/**
 * The first segments the deployed site uses, as its build wrote them to
 * `/__app-paths.json` (the full route tree, extensions included, and the
 * build's top-level files). Best effort: core's tree is always checked.
 */
async function readDeployedSegments(webUrl: string): Promise<Set<string>> {
  if (
    deployedSegments &&
    Date.now() - deployedSegments.at < DEPLOYED_PATHS_TTL_MS
  ) {
    return deployedSegments.segments;
  }
  let segments = new Set<string>();
  try {
    const response = await fetch(new URL("/__app-paths.json", webUrl), {
      signal: AbortSignal.timeout(DEPLOYED_PATHS_TIMEOUT_MS),
      headers: { accept: "application/json" },
    });
    if (response.ok) {
      const body: unknown = await response.json();
      if (
        body &&
        typeof body === "object" &&
        "segments" in body &&
        Array.isArray(body.segments)
      ) {
        segments = new Set(
          body.segments
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.toLowerCase()),
        );
      }
    }
  } catch {
    // Not deployed (local development) or not reachable: core's tree only.
  }
  deployedSegments = { at: Date.now(), segments };
  return segments;
}

/** The request's campaign fields as columns; undefined leaves one as it is. */
function toCampaignColumns(
  input: UpdateShortLinkRequest,
  couponId: string | null | undefined,
): Partial<repository.CampaignColumns> {
  return {
    name: input.name,
    channel: input.channel,
    utm_source: input.utmSource,
    utm_medium: input.utmMedium,
    utm_campaign: input.utmCampaign,
    utm_content: input.utmContent,
    coupon_id: couponId,
    celebration: input.celebration,
    offer_title: input.offerTitle,
    offer_message: input.offerMessage,
  };
}

/** An offer is shown and applied by our own pages only. */
function requireOfferPage(
  destination: string,
  offer: Parameters<typeof hasOffer>[0],
) {
  if (hasOffer(offer) && !isPageDestination(destination)) {
    throw httpError(
      400,
      "LINK_OFFER_NEEDS_PAGE",
      "An offer needs a page on this site.",
    );
  }
}

function presentLink(
  row: repository.ShortLinkRow,
  results: ShortLink["results"],
): ShortLink {
  return {
    id: row.id,
    name: row.name,
    channel: row.channel,
    utmSource: row.utm_source,
    utmMedium: row.utm_medium,
    utmCampaign: row.utm_campaign,
    utmContent: row.utm_content,
    couponCode: row.coupon_code,
    celebration: row.celebration,
    offerTitle: row.offer_title,
    offerMessage: row.offer_message,
    results,
    path: row.path,
    destination: row.destination,
    mode: row.mode,
    redirectStatus: redirectStatusOf(row),
    keepStorage: row.keep_storage,
    isActive: row.is_active,
    visitCount: Number(row.visit_count),
    lastVisitedAt: row.last_visited_at?.toISOString() ?? null,
    createdBy: row.created_by
      ? { id: row.created_by, name: row.created_by_name }
      : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function createLinksService({
  database,
  config,
  logger,
}: {
  database: Kysely<Database>;
  config: LinksServiceConfig;
  logger?: FastifyBaseLogger;
}) {
  const ownHosts = collectOwnHosts([
    config.WEB_URL,
    config.API_PUBLIC_URL,
    config.SHORT_LINKS_RESOLVE_URL,
    ...(config.CORS_ORIGINS ?? []),
  ]);
  const canPurge = Boolean(
    config.SHORT_LINKS_RESOLVE_URL &&
    config.CLOUDFLARE_ZONE_ID &&
    config.CLOUDFLARE_CACHE_PURGE_TOKEN,
  );

  async function appSegments(): Promise<Set<string>> {
    const deployed = await readDeployedSegments(config.WEB_URL);
    return new Set([...coreAppSegments, ...deployed]);
  }

  /** Paths in `candidates` that are free, in their order. */
  async function freePaths(
    candidates: readonly string[],
    exceptLinkId?: string,
    db = database,
  ): Promise<string[]> {
    const segments = await appSegments();
    const open = candidates.filter(
      (candidate) => !findStaticClash(candidate, segments),
    );
    const [takenLinks, takenNames] = await Promise.all([
      repository.findTakenLinkPaths(db, open, exceptLinkId),
      repository.findTakenUsernames(
        db,
        open
          .filter((path) => !path.slice(1).includes("/"))
          .map((path) => path.slice(1)),
      ),
    ]);
    return open.filter(
      (path) => !takenLinks.has(path) && !takenNames.has(path.slice(1)),
    );
  }

  async function suggestRandom(db = database): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const [free] = await freePaths(
        Array.from({ length: 5 }, () =>
          randomShortPath(RANDOM_PATH_LENGTH),
        ).filter((path) => !isRudePath(path)),
        undefined,
        db,
      );
      if (free) return free;
    }
    throw httpError(
      503,
      "LINK_PATH_UNAVAILABLE",
      "No free short path was found. Try again.",
    );
  }

  async function check(
    rawPath: string | undefined,
    exceptLinkId?: string,
    db = database,
  ): Promise<ShortLinkPathCheckResponse> {
    if (!rawPath || rawPath.trim() === "" || rawPath.trim() === "/") {
      return {
        path: null,
        available: false,
        reason: null,
        suggestion: await suggestRandom(db),
      };
    }
    const path = normalizeShortLinkPath(rawPath);
    const segments = await appSegments();
    const staticClash = findStaticClash(rawPath, segments);
    let reason: string | null = staticClash ? describeClash(staticClash) : null;
    if (!reason && path) {
      const takenLinks = await repository.findTakenLinkPaths(
        db,
        [path],
        exceptLinkId,
      );
      if (takenLinks.has(path)) reason = describeClash({ kind: "link" });
      else if (!path.slice(1).includes("/")) {
        const names = await repository.findTakenUsernames(db, [path.slice(1)]);
        if (names.size > 0) reason = describeClash({ kind: "username" });
      }
    }
    if (!reason)
      return { path, available: true, reason: null, suggestion: null };
    const [suggestion] = await freePaths(
      suggestAlternatives(path ?? rawPath),
      exceptLinkId,
      db,
    );
    return {
      path,
      available: false,
      reason,
      suggestion: suggestion ?? (await suggestRandom(db)),
    };
  }

  async function requireFreePath(
    rawPath: string,
    exceptLinkId?: string,
    db = database,
  ) {
    const result = await check(rawPath, exceptLinkId, db);
    if (!result.available || !result.path) {
      const hint = result.suggestion ? ` Try ${result.suggestion}.` : "";
      throw httpError(
        409,
        "LINK_PATH_TAKEN",
        `${result.reason ?? "This path cannot be used."}${hint}`,
      );
    }
    return result.path;
  }

  /**
   * The destination as stored: another site's https address, or the path
   * of a page on this site (a redirect only: showing our own page at
   * another of our addresses would only loop).
   */
  async function requireDestination(
    destination: string,
    mode: ShortLink["mode"],
  ): Promise<string> {
    if (isPageDestination(destination)) {
      if (mode === "rewrite") {
        throw httpError(
          400,
          "LINK_DESTINATION_INVALID",
          "A page on this site can only be redirected to.",
        );
      }
      const page = checkPageDestination(destination, await appSegments());
      if ("problem" in page) {
        throw httpError(400, "LINK_DESTINATION_INVALID", page.problem);
      }
      return page.path;
    }
    const problem = checkDestination(destination, ownHosts);
    if (problem) throw httpError(400, "LINK_DESTINATION_INVALID", problem);
    return new URL(destination.trim()).toString();
  }

  function resolveUrlFor(path: string): string | null {
    if (!config.SHORT_LINKS_RESOLVE_URL) return null;
    return `${config.SHORT_LINKS_RESOLVE_URL}?path=${encodeURIComponent(path)}`;
  }

  async function purgeOnce(urls: string[]) {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${config.CLOUDFLARE_ZONE_ID}/purge_cache`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.CLOUDFLARE_CACHE_PURGE_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ files: urls }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      throw new Error(`Cloudflare purge answered ${response.status}`);
    }
  }

  /**
   * Clears the edge's copy of these paths' answers, so a change shows on
   * the next visit. Purged again a few seconds later, in case a visit read
   * the old row just before it was saved and put that back in the cache.
   */
  function purgeEdge(paths: readonly string[]) {
    if (!canPurge) return;
    const urls = [...new Set(paths)]
      .map(resolveUrlFor)
      .filter((url): url is string => url !== null);
    if (urls.length === 0) return;
    const run = () =>
      purgeOnce(urls).catch((error: unknown) =>
        logger?.warn(
          { err: error instanceof Error ? error.message : String(error) },
          "Short link edge purge failed",
        ),
      );
    void run();
    setTimeout(() => void run(), SECOND_PURGE_DELAY_MS).unref();
  }

  /** The links with what came of each; sales figures are for marketers. */
  async function withResults(
    rows: repository.ShortLinkRow[],
    userId: string | null,
  ): Promise<ShortLink[]> {
    const [results, seesSales] = await Promise.all([
      linkResults(
        database,
        rows.map((row) => row.id),
      ),
      hasAcademyPermission(database, userId, "marketing.manage"),
    ]);
    return rows.map((row) => {
      const found = results.get(row.id) ?? NO_LINK_RESULTS;
      return presentLink(row, {
        ...found,
        amount: seesSales ? found.amount : null,
      });
    });
  }

  async function getLink(id: string, userId: string | null) {
    const row = await repository.findLinkById(database, id);
    if (!row) throw httpError(404, "LINK_NOT_FOUND", "Link not found.");
    return (await withResults([row], userId))[0]!;
  }

  /**
   * The coupon to store: null takes it off, undefined leaves it. Keeping the
   * one already there needs no right over it.
   */
  async function requireCouponId(
    code: string | null | undefined,
    currentCode: string | null,
    userId: string | null,
    db = database,
  ): Promise<string | null | undefined> {
    if (code === null) return null;
    if (code === undefined || code === currentCode) return undefined;
    const couponId = userId
      ? await findManageableCouponId(db, userId, code)
      : undefined;
    if (!couponId) {
      throw httpError(
        400,
        "LINK_COUPON_UNKNOWN",
        `There is no coupon of yours with the code ${code}.`,
      );
    }
    return couponId;
  }

  return {
    edgeCacheSeconds: canPurge ? PURGED_EDGE_SECONDS : UNPURGED_EDGE_SECONDS,

    async list(userId: string | null): Promise<ShortLink[]> {
      return await withResults(await repository.listLinks(database), userId);
    },

    check,

    async create(
      input: CreateShortLinkRequest,
      userId: string | null,
    ): Promise<ShortLink> {
      const destination = await requireDestination(
        input.destination,
        input.mode ?? "redirect",
      );
      const couponId = await requireCouponId(input.couponCode, null, userId);
      const campaign = toCampaignColumns(input, couponId);
      requireOfferPage(destination, campaign);
      const path =
        input.path && input.path.trim() !== "" && input.path.trim() !== "/"
          ? await requireFreePath(input.path)
          : await suggestRandom();
      const id = await repository.insertLink(database, {
        path,
        destination,
        mode: input.mode ?? "redirect",
        redirectStatus: input.redirectStatus ?? 302,
        keepStorage:
          (input.mode ?? "redirect") === "rewrite" &&
          (input.keepStorage ?? false),
        createdBy: userId,
        campaign,
      });
      purgeEdge([path]);
      return await getLink(id, userId);
    },

    async update(
      id: string,
      input: UpdateShortLinkRequest,
      userId: string | null,
    ): Promise<ShortLink> {
      // Under the row's lock: two changes at once would each be checked
      // against the old link, and could together store what is not allowed.
      // Everything here reads through the transaction, on its one connection.
      const { current, path } = await database
        .transaction()
        .execute(async (trx) => {
          await repository.lockLink(trx, id);
          const current = await repository.findLinkById(trx, id);
          if (!current)
            throw httpError(404, "LINK_NOT_FOUND", "Link not found.");
          const path =
            input.path !== undefined &&
            normalizeShortLinkPath(input.path) !== current.path
              ? await requireFreePath(input.path, id, trx)
              : undefined;
          const mode = input.mode ?? current.mode;
          const destination =
            input.destination !== undefined
              ? await requireDestination(input.destination, mode)
              : input.mode !== undefined
                ? // A new mode is checked against the destination it keeps.
                  await requireDestination(current.destination, mode)
                : undefined;
          const couponId = await requireCouponId(
            input.couponCode,
            current.coupon_code,
            userId,
            trx,
          );
          const campaign = toCampaignColumns(input, couponId);
          // Checked on the link as it will be: either side may be changing.
          const kept = <T>(next: T | undefined, now: T) =>
            next === undefined ? now : next;
          requireOfferPage(destination ?? current.destination, {
            coupon_id: kept(campaign.coupon_id, current.coupon_id),
            celebration: kept(campaign.celebration, current.celebration),
            offer_title: kept(campaign.offer_title, current.offer_title),
            offer_message: kept(campaign.offer_message, current.offer_message),
          });
          await repository.updateLink(trx, id, {
            campaign,
            ...(path !== undefined ? { path } : {}),
            ...(destination !== undefined ? { destination } : {}),
            ...(input.mode !== undefined ? { mode: input.mode } : {}),
            ...(input.redirectStatus !== undefined
              ? { redirectStatus: input.redirectStatus }
              : {}),
            ...(input.keepStorage !== undefined || input.mode === "redirect"
              ? {
                  keepStorage:
                    mode === "rewrite" &&
                    (input.keepStorage ?? current.keep_storage),
                }
              : {}),
            ...(input.isActive !== undefined
              ? { isActive: input.isActive }
              : {}),
          });
          return { current, path };
        });
      purgeEdge(path ? [current.path, path] : [current.path]);
      return await getLink(id, userId);
    },

    async remove(id: string): Promise<void> {
      const path = await repository.deleteLink(database, id);
      if (!path) throw httpError(404, "LINK_NOT_FOUND", "Link not found.");
      purgeEdge([path]);
    },

    /** The active link at a path, or null; for the website Worker. */
    async resolve(rawPath: string): Promise<ShortLinkResolveResponse | null> {
      const path = normalizeShortLinkPath(rawPath);
      if (!path) return null;
      const row = await repository.findActiveLinkByPath(database, path);
      if (!row) return null;
      return {
        id: row.id,
        path: row.path,
        destination:
          row.mode === "redirect" ? campaignDestination(row) : row.destination,
        mode: row.mode,
        redirectStatus: redirectStatusOf(row),
        keepStorage: row.mode === "rewrite" && row.keep_storage,
      };
    },

    async recordVisit(id: string): Promise<void> {
      await repository.recordVisit(database, id);
    },

    /** Whether a username would be hidden by a link at `/<name>`. */
    async isLinkPath(name: string): Promise<boolean> {
      const path = normalizeShortLinkPath(name);
      if (!path) return false;
      const taken = await repository.findTakenLinkPaths(database, [path]);
      return taken.has(path);
    },
  };
}

export type LinksService = ReturnType<typeof createLinksService>;
