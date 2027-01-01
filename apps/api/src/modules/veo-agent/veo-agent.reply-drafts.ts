import type { VeoAgentReplyDraftResponse } from "@veolms/contracts";

import { AppError, httpError } from "../../lib/errors.ts";
import type { SupportService } from "../support/support.service.ts";
import { languageOf } from "./veo-agent.decisions.ts";
import type { VeoAgentFeatures } from "./veo-agent.features.ts";
import { inLanguage, type VeoHelp } from "./veo-agent.help.ts";
import type { AuditEntry } from "./veo-agent.repository.ts";
import {
  WRITER_VERSION,
  ownWords,
  type VeoWriter,
} from "./veo-agent.writer.ts";

/** Approved answers shown to the writer: the most alike are enough. */
const HELP_SHOWN = 3;

/** Names in what others wrote: the AI has no need of them. */
export function withoutNames(text: string, names: readonly string[]) {
  const words = [...new Set(names.flatMap((name) => name.split(/\s+/)))].filter(
    (word) => word.length >= 3,
  );
  if (words.length === 0) return text;
  const any = words
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  return text.replace(
    new RegExp(`(?<![\\p{L}\\p{M}])(?:${any})(?![\\p{L}\\p{M}])`, "giu"),
    "someone",
  );
}

/**
 * A reply to a ticket for a team member to check, change and send. Making
 * one changes nothing: it only fills their reply box.
 */
export function createReplyDrafts(deps: {
  writer: VeoWriter;
  features: Pick<VeoAgentFeatures, "usesFor">;
  help: Pick<VeoHelp, "optionsFor">;
  support: Pick<SupportService, "canManage" | "replyContext">;
  audit: (entry: AuditEntry) => Promise<unknown>;
}) {
  const { writer, features, help, support, audit } = deps;

  const isOnFor = async (userId: string) =>
    (await features.usesFor(true)).draft_replies === "on" &&
    (await support.canManage(userId));

  return {
    isOnFor,

    async draft(
      userId: string,
      ticketId: string,
    ): Promise<VeoAgentReplyDraftResponse> {
      if (!(await isOnFor(userId))) {
        throw httpError(
          403,
          "VEO_AGENT_FORBIDDEN",
          "Veo doesn't draft replies for you.",
        );
      }
      const about = await support.replyContext(userId, ticketId);
      const clean = (text: string) => withoutNames(text, about.names);
      const asked = clean(ownWords(about.content));
      const lastSaid =
        about.messages.findLast((one) => one.from === "learner")?.text ?? "";
      const language = languageOf(lastSaid || asked, {});
      const answers = await help.optionsFor(`${about.title} ${asked}`);
      const started = Date.now();
      const { text, note } = await writer.reply(
        { userId, roomId: ticketId, since: started },
        {
          report: asked,
          conversation: about.messages.map((one) => ({
            from: one.from,
            text: clean(one.text),
          })),
          approvedAnswers: answers.slice(0, HELP_SHOWN).map((option) => ({
            question: option.live.question,
            answer: inLanguage(option, language).body,
          })),
          solvedBefore: about.similar.map((one) => ({
            report: withoutNames(one.title, one.names),
            reply: withoutNames(one.reply, one.names),
          })),
        },
      );
      await audit({
        userId,
        roomId: null,
        action: "draft_reply",
        ok: text !== undefined,
        promptVersion: WRITER_VERSION,
        detail: { ticketId, note, tookMs: Date.now() - started },
      });
      if (text === undefined) {
        throw new AppError(
          422,
          "VEO_AGENT_NO_DRAFT",
          "Veo couldn't write a draft for this one. Write the reply yourself, or try again.",
        );
      }
      return { reply: text };
    },
  };
}
