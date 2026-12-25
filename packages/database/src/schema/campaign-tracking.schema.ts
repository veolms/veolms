import type { Generated } from "kysely";

interface SourceColumns {
  /** A `VisitChannel` (contracts). */
  channel: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  short_link_id: string | null;
  whatsapp_template_id: string | null;
  whatsapp_campaign_id: string | null;
  marketing_email_id: string | null;
}

/** A page opened from outside the site (docs/campaign-tracking.md). */
export interface SiteVisitTable extends SourceColumns {
  id: Generated<string>;
  /** The random id in the visitor's cookie. */
  visitor_id: string;
  user_id: string | null;
  utm_term: string | null;
  referrer_host: string | null;
  /** Without its query. */
  landing_path: string;
  created_at: Generated<Date>;
}

/** The one visit an order is credited to, fixed when the order is made. */
export interface OrderSourceTable extends SourceColumns {
  order_id: string;
  /** The link's name, else its address, kept for when the link is deleted. */
  short_link_label: Generated<string | null>;
  /** Null when the buyer came directly. */
  visited_at: Date | null;
  created_at: Generated<Date>;
}
