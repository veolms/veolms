import type { LegalPageContent } from "../legal-pages.ts";

/**
 * What a legal page says until the academy saves its own text. The words must
 * be true for every academy: no company, place, law, provider or time that is
 * one academy's own, and no promise made on an academy's behalf.
 */
export type LegalPageDefault = (academy: LegalPageAcademy) => LegalPageContent;

export interface LegalPageAcademy {
  name: string;
  supportEmail: string | null;
}

/** `LEGAL_PAGE_LIMITS`, by type only: the public pages do not load zod. */
const TITLE_LIMIT: (typeof import("../legal-pages.ts").LEGAL_PAGE_LIMITS)["title"] = 120;

/**
 * Plain text inside Markdown: no character of it is markup, and an address in
 * it does not turn into a link (a word joiner, which has no width, splits it).
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[!-/:-@[-`{-~]/gu, "\\$&")
    .replace(/(?:https?|www)(?=\\)|@(?=\w)/giu, "$&\u2060");
}

/** The name and contact as the texts use them. */
export function fillAcademy({ name, supportEmail }: LegalPageAcademy) {
  const plain = name.replace(/\s+/gu, " ").trim() || "Academy";
  const email = supportEmail?.trim();
  return {
    /** For the title and heading, which are not Markdown. */
    plain,
    /** For the description, which has room for most names only. */
    inDescription: plain.length <= 200 ? plain : "this academy",
    /** For the text. */
    name: escapeMarkdown(plain),
    /** Follows "you can", "please" or "to". */
    writeToUs: email
      ? `write to [${escapeMarkdown(email)}](<mailto:${encodeURIComponent(email).replace("%40", "@")}>)`
      : "write to us on the [Help and feedback](/support) page after you sign in",
    /** `full` when a title may be that long, else `short`. */
    title: (full: string, short: string) =>
      full.length <= TITLE_LIMIT ? full : short,
  };
}
