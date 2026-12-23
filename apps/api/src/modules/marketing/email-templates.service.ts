import {
  marketingBlocksSchema,
  readMarketingDesign,
  type CreateMarketingEmailTemplateRequest,
  type MarketingEmailContent,
  type MarketingEmailTemplate,
  type MarketingEmailTemplateSummary,
  type MarketingEmailTemplatesQuery,
  type MarketingEmailTemplatesResponse,
  type MarketingTemplateKey,
  type UpdateMarketingEmailTemplateRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import * as repository from "./email-templates.repository.ts";
import { siteUrl } from "./marketing-render.ts";
import { broadcastTemplate } from "./marketing-templates.ts";
import { findEmail } from "./marketing.repository.ts";

const NAME_MAX = 80;

const notFound = () =>
  new AppError(404, "NOT_FOUND", "This template was not found.");

const readContent = (row: {
  subject: string;
  preheader: string;
  blocks: unknown;
  design?: unknown;
}): MarketingEmailContent => {
  const blocks = marketingBlocksSchema.safeParse(row.blocks);
  return {
    subject: row.subject,
    preheader: row.preheader,
    blocks: blocks.success ? blocks.data : [],
    design: readMarketingDesign(row.design),
  };
};

const summarize = (
  row: Omit<
    repository.EmailTemplateRow,
    "preheader" | "blocks" | "created_by" | "deleted_at"
  >,
): MarketingEmailTemplateSummary => ({
  id: row.id,
  name: row.name,
  subject: row.subject,
  theme: readMarketingDesign(row.design).theme,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const present = (row: repository.EmailTemplateRow): MarketingEmailTemplate => ({
  ...summarize(row),
  ...readContent(row),
});

/** The academy's own email templates. */
export function createEmailTemplatesService(database: Kysely<Database>) {
  async function source(
    from: CreateMarketingEmailTemplateRequest["from"],
  ): Promise<repository.EmailTemplateContent> {
    if (from.type === "ready") {
      return { design: {}, ...broadcastTemplate(from.key, siteUrl()) };
    }
    if (from.type === "template") {
      const row = await repository.findTemplate(database, from.id);
      if (!row) throw notFound();
      return { ...row, name: `${row.name.slice(0, NAME_MAX - 7)} (copy)` };
    }
    const email = await findEmail(database, from.id);
    if (!email) {
      throw new AppError(404, "NOT_FOUND", "This email was not found.");
    }
    return { ...email, name: email.name.slice(0, NAME_MAX) };
  }

  return {
    async list(
      query: MarketingEmailTemplatesQuery,
    ): Promise<MarketingEmailTemplatesResponse> {
      const rows = await repository.listTemplates(database, query);
      return {
        templates: rows.slice(0, query.limit).map(summarize),
        nextOffset:
          rows.length > query.limit ? query.offset + query.limit : null,
      };
    },

    async get(id: string): Promise<MarketingEmailTemplate> {
      const row = await repository.findTemplate(database, id);
      if (!row) throw notFound();
      return present(row);
    },

    /** A ready-made one, to look at or to fill an email with. */
    ready(key: MarketingTemplateKey): MarketingEmailContent {
      return readContent(broadcastTemplate(key, siteUrl()));
    },

    async create(
      input: CreateMarketingEmailTemplateRequest,
      userId: string | null,
    ): Promise<MarketingEmailTemplate> {
      const { name, subject, preheader, blocks, design } = await source(
        input.from,
      );
      return present(
        await repository.insertTemplate(
          database,
          { name: input.name ?? name, subject, preheader, blocks, design },
          userId,
        ),
      );
    },

    async update(
      id: string,
      {
        name,
        subject,
        preheader,
        blocks,
        design,
      }: UpdateMarketingEmailTemplateRequest,
    ): Promise<MarketingEmailTemplate> {
      const row = await repository.changeTemplate(database, id, {
        ...(name !== undefined ? { name } : {}),
        ...(subject !== undefined ? { subject } : {}),
        ...(preheader !== undefined ? { preheader } : {}),
        ...(blocks !== undefined ? { blocks } : {}),
        ...(design !== undefined ? { design } : {}),
      });
      if (!row) throw notFound();
      return present(row);
    },

    async remove(id: string): Promise<void> {
      const row = await repository.changeTemplate(database, id, {
        deleted_at: new Date(),
      });
      if (!row) throw notFound();
    },
  };
}
