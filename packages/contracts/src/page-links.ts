import { z } from "zod";

/**
 * Short links to the staff pages (docs/short-links.md, "Copy short link"):
 * `/s/<code>` leads to an address of this site, with its search and filters,
 * for whoever is signed in and may open that page. Not the marketing Links.
 */
/**
 * Room for 200 typed characters of any script (up to nine each once encoded)
 * and every filter. The unique index on the path holds about 2700 bytes.
 */
export const PAGE_LINK_PATH_MAX_LENGTH = 2500;

export const createPageLinkRequestSchema = z.object({
  path: z
    .string()
    .min(1)
    .max(PAGE_LINK_PATH_MAX_LENGTH)
    .describe(
      "The page's address on this site, with its query, such as `/coupons?status=active`.",
    ),
});
export type CreatePageLinkRequest = z.output<
  typeof createPageLinkRequestSchema
>;

export const pageLinkSchema = z.object({
  code: z.string().describe("The link is `/s/<code>` on the site."),
});
export type PageLink = z.output<typeof pageLinkSchema>;

export const pageLinkTargetSchema = z.object({ path: z.string() });
export type PageLinkTarget = z.output<typeof pageLinkTargetSchema>;
