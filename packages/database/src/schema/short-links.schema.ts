import type { ColumnType, Generated } from "kysely";

/**
 * A short address on the site's own domain (docs/short-links.md). `path` is
 * normalised: lowercase, leading slash, no trailing slash.
 */
export interface ShortLinkTable {
  id: Generated<string>;
  path: string;
  destination: string;
  mode: Generated<"redirect" | "rewrite">;
  redirect_status: Generated<301 | 302>;
  is_active: Generated<boolean>;
  keep_storage: Generated<boolean>;
  visit_count: ColumnType<string, string | undefined, string>;
  last_visited_at: Date | null;
  /** What staff call it; null shows its path. */
  name: string | null;
  /** Where it is shared: a `VisitChannel` (contracts). */
  channel: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  /** Applied by itself for whoever opens the link. */
  coupon_id: string | null;
  celebration: "poppers" | "ribbons" | "sparkles" | "none" | null;
  offer_title: string | null;
  offer_message: string | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * A staff page's short link, `/s/<code>`. `path` is the page's address with its
 * query, which can hold typed search words: never log it.
 */
export interface PageLinkTable {
  code: string;
  path: string;
  created_by: string | null;
  created_at: Generated<Date>;
}
