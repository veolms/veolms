import { z } from "zod";

/*
 * Who a campaign goes to, beyond the ready audiences: students picked one by
 * one, and people from outside in saved lists. The same for email and
 * WhatsApp.
 */

/** People in one list, and rows in one import. */
export const MARKETING_LIST_PEOPLE_MAX = 10_000;
/** Students picked or left out one by one in one campaign. */
export const MARKETING_PICKED_MAX = 1_000;
export const MARKETING_LISTS_PER_CAMPAIGN = 20;

const picked = z.array(z.uuid()).max(MARKETING_PICKED_MAX).optional();

/** Added to both channels' audiences; any left out means none. */
export const marketingAudiencePeopleShape = {
  /** Also these students. */
  userIds: picked,
  /** Also the people in these lists. */
  listIds: z.array(z.uuid()).max(MARKETING_LISTS_PER_CAMPAIGN).optional(),
  /** Never these students. */
  excludeUserIds: picked,
  /** Never these people of a list. */
  excludePersonIds: picked,
};

/** Why someone in an audience does not get the message. */
export const MARKETING_LEFT_OUT_REASONS = [
  "no_address",
  "not_confirmed",
  "bounced",
  "unsubscribed",
  "no_verified_number",
  "not_agreed",
  "stopped",
  "us_number",
] as const;
export const marketingLeftOutReasonSchema = z.enum(MARKETING_LEFT_OUT_REASONS);
export type MarketingLeftOutReason = z.infer<
  typeof marketingLeftOutReasonSchema
>;

/** What to show of an audience; the audience itself is the channel's. */
export const marketingAudiencePreviewShape = {
  show: z.enum(["everyone", "getting", "left_out"]).default("everyone"),
  search: z.string().trim().max(100).optional(),
  offset: z.number().int().min(0).max(1_000_000).default(0),
  limit: z.number().int().min(1).max(100).default(30),
};

export const marketingAudiencePersonSchema = z.object({
  /** Their account, or null for someone from a list. */
  userId: z.uuid().nullable(),
  personId: z.uuid().nullable(),
  name: z.string(),
  /** The email address or number it goes to. */
  contact: z.string().nullable(),
  /** Null: they get it. */
  leftOut: marketingLeftOutReasonSchema.nullable(),
});
export type MarketingAudiencePerson = z.infer<
  typeof marketingAudiencePersonSchema
>;

export const marketingAudiencePreviewResponseSchema = z.object({
  canGetIt: z.number().int(),
  leftOut: z.array(
    z.object({
      reason: marketingLeftOutReasonSchema,
      count: z.number().int(),
    }),
  ),
  people: z.array(marketingAudiencePersonSchema),
  nextOffset: z.number().int().nullable(),
});
export type MarketingAudiencePreviewResponse = z.infer<
  typeof marketingAudiencePreviewResponseSchema
>;

// --- Lists ---

export const MARKETING_LIST_SOURCES = ["csv", "json", "manual"] as const;
export type MarketingListSource = (typeof MARKETING_LIST_SOURCES)[number];

/** A row as typed or imported; checked by the server. */
export const marketingPersonInputSchema = z.object({
  name: z.string().trim().max(200).default(""),
  email: z.string().trim().max(320).default(""),
  phone: z.string().trim().max(60).default(""),
});
export type MarketingPersonInput = z.infer<typeof marketingPersonInputSchema>;

const people = z
  .array(marketingPersonInputSchema)
  .min(1, "Add at least one person")
  .max(MARKETING_LIST_PEOPLE_MAX, "Add up to 10,000 people at a time");
const listName = z.string().trim().min(1, "Name the list").max(80);
/** The country code for numbers written without one. */
const dialCode = z
  .string()
  .regex(/^[1-9]\d{0,3}$/u)
  .default("91");

/** What the check found about a row. */
export const MARKETING_ROW_NOTES = [
  // Not added:
  "no_contact",
  "duplicate",
  // Added without it:
  "bad_email",
  "bad_phone",
  // Added:
  "student",
  "unsubscribed",
  "bounced",
  "stopped",
] as const;
export type MarketingRowNote = (typeof MARKETING_ROW_NOTES)[number];

export const checkMarketingPeopleRequestSchema = z.object({ people, dialCode });
export type CheckMarketingPeopleRequest = z.infer<
  typeof checkMarketingPeopleRequestSchema
>;

export const checkMarketingPeopleResponseSchema = z.object({
  /** Rows that will be added. */
  ready: z.number().int(),
  withEmail: z.number().int(),
  withPhone: z.number().int(),
  /** Only the rows there is something to say about. */
  rows: z.array(
    z.object({
      index: z.number().int(),
      ready: z.boolean(),
      notes: z.array(z.enum(MARKETING_ROW_NOTES)),
    }),
  ),
});
export type CheckMarketingPeopleResponse = z.infer<
  typeof checkMarketingPeopleResponseSchema
>;

/** The creator confirms these people agreed to get messages. */
const agreed = z.literal(true, {
  error: "Confirm that these people agreed to get your messages",
});

export const createMarketingListRequestSchema = z.object({
  name: listName,
  source: z.enum(MARKETING_LIST_SOURCES),
  agreed,
  people,
  dialCode,
});
export type CreateMarketingListRequest = z.infer<
  typeof createMarketingListRequestSchema
>;

export const addMarketingListPeopleRequestSchema = z.object({
  agreed,
  people,
  dialCode,
});
export type AddMarketingListPeopleRequest = z.infer<
  typeof addMarketingListPeopleRequestSchema
>;

export const renameMarketingListRequestSchema = z.object({ name: listName });
export type RenameMarketingListRequest = z.infer<
  typeof renameMarketingListRequestSchema
>;

export const marketingListSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  source: z.enum(MARKETING_LIST_SOURCES),
  people: z.number().int(),
  withEmail: z.number().int(),
  withPhone: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type MarketingList = z.infer<typeof marketingListSchema>;

export const marketingListsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type MarketingListsQuery = z.infer<typeof marketingListsQuerySchema>;

export const marketingListsResponseSchema = z.object({
  lists: z.array(marketingListSchema),
  nextCursor: z.string().nullable(),
});
export type MarketingListsResponse = z.infer<
  typeof marketingListsResponseSchema
>;

export const marketingListPersonSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string().nullable(),
  phoneNo: z.string().nullable(),
});
export type MarketingListPerson = z.infer<typeof marketingListPersonSchema>;

export const marketingListPeopleResponseSchema = z.object({
  people: z.array(marketingListPersonSchema),
  nextCursor: z.string().nullable(),
});
export type MarketingListPeopleResponse = z.infer<
  typeof marketingListPeopleResponseSchema
>;
