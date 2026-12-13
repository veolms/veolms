import { z } from "zod";

/**
 * Banners the site shows above its pages (see `setSiteNoticesProvider` in
 * @veolms/config): to its staff in the admin area, or to everyone on every
 * page. A self-hosted install has none.
 */

export const siteNoticeSurfaceSchema = z.enum(["admin", "public"]);
export type SiteNoticeSurface = z.infer<typeof siteNoticeSurfaceSchema>;

export const siteNoticesQuerySchema = z.strictObject({
  surface: siteNoticeSurfaceSchema,
});
export type SiteNoticesQuery = z.infer<typeof siteNoticesQuerySchema>;

export const siteNoticeSchema = z.strictObject({
  id: z.string().min(1).max(100),
  severity: z.enum(["info", "warning", "maintenance"]),
  title: z.string().max(120),
  body: z.string().max(600),
  /** Whether a person may hide it; others stay until they end. */
  dismissible: z.boolean(),
  endsAt: z.string().nullable(),
});
export type SiteNotice = z.infer<typeof siteNoticeSchema>;

export const siteNoticesResponseSchema = z.strictObject({
  items: z.array(siteNoticeSchema),
});
export type SiteNoticesResponse = z.infer<typeof siteNoticesResponseSchema>;
