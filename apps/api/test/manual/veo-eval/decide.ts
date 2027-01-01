import { pathToFileURL } from "node:url";
import path from "node:path";

import type {
  AiDecideResult,
  AiDecisionAnswer,
  AiDecisionPart,
  AiDecisionQuestion,
} from "../../../src/modules/ai/providers/provider.ts";
import { redact } from "../../../src/modules/veo-agent/veo-agent.redact.ts";
import type { TestMessage } from "./messages.ts";
import type { Decided } from "./score.ts";

/** Asks Jev. The runner gives the real one, a test its own. */
export type AskJev = (
  input: AiDecisionPart[],
  questions: Record<string, AiDecisionQuestion>,
) => Promise<AiDecideResult>;

interface Understood {
  intent: "task" | "message" | "support" | "chat" | "unclear";
  complete: boolean;
  meaningless?: boolean;
  reach?: string | null;
  ticket?: number;
  ticketKind: "problem" | "feedback";
  ticketCategory: string;
  taskCategory: string;
}
type Answers = Record<string, AiDecisionAnswer>;

/**
 * The parts of Veo the decision is made with. An older Veo has fewer of
 * them, so what came later is optional: the same messages measure both.
 */
interface VeoCode {
  buildQuestions(options: object): Record<string, AiDecisionQuestion>;
  buildInput(parts: object): AiDecisionPart[];
  understand(answers: Answers, who: object): Understood;
  pickTopic(answers: Answers): string;
  simpleTopic?(text: string): string | null;
  isNoise?(text: string): boolean;
  plainReach?(text: string): string | null;
  withReach?(u: Understood, reach: string | null): Understood;
  withTeamBug?(u: Understood, text: string): Understood;
}

/** Veo as it is in the checkout at `root`. */
export async function loadVeo(root: string): Promise<VeoCode> {
  const load = async (name: string) =>
    (await import(
      pathToFileURL(
        path.join(
          root,
          "apps/api/src/modules/veo-agent",
          `veo-agent.${name}.ts`,
        ),
      ).href
    )) as Partial<VeoCode>;
  const optional = (name: string) =>
    load(name).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ERR_MODULE_NOT_FOUND") return {};
      throw error;
    });
  return {
    ...(await load("replies")),
    ...(await optional("clarity")),
    ...(await load("decisions")),
  } as VeoCode;
}

/** Those problems are sent to the team however little they say. */
const REACHES = ["payment", "access", "account"];

/** The same steps as `planItem` of the service, for a first message. */
export async function decideOne(
  veo: VeoCode,
  message: TestMessage,
  ask: AskJev,
): Promise<{ decided: Decided; usage: AiDecideResult["usage"] | null }> {
  // Personal details go first, also for an older Veo that kept them.
  const text = redact(message.text);
  const canMakeTasks = message.from === "team";
  const who = { canMakeTasks, canMessage: canMakeTasks };
  const nothing = { category: null, ticket: null };
  if (veo.simpleTopic?.(text))
    return { decided: { outcome: "talk", ...nothing }, usage: null };
  if (veo.isNoise?.(text))
    return { decided: { outcome: "ask", ...nothing }, usage: null };

  // Nothing but Veo as it is now is told of earlier requests.
  const tickets = veo.withReach
    ? message.tickets.map((ticket, index) => ({
        id: String(index),
        number: index + 1,
        kind: "problem",
        reopens: false,
        ...ticket,
      }))
    : [];
  const { answers, usage } = await ask(
    veo.buildInput({ sender: message.from, text, fileTexts: [] }),
    veo.buildQuestions({ ...who, tickets }),
  );
  let u = veo.understand(answers, who);
  const ticket = u.ticket ?? null;
  if (veo.withReach) {
    u = veo.withReach(u, u.reach ?? veo.plainReach?.(text) ?? null);
    const reaches =
      u.intent === "support" &&
      u.ticketKind === "problem" &&
      REACHES.includes(u.ticketCategory);
    if (!u.meaningless && reaches) u = { ...u, complete: true };
  }
  if (canMakeTasks && ticket === null && veo.withTeamBug)
    u = veo.withTeamBug(u, text);

  const outcome = (): Decided["outcome"] => {
    if (u.meaningless) return "ask";
    if (ticket !== null && ["support", "unclear"].includes(u.intent))
      return "ticket";
    if (u.intent === "chat")
      return veo.pickTopic(answers) === "other" ? "ask" : "talk";
    if (u.intent === "message") return "message";
    if (u.intent === "unclear" || !u.complete) return "ask";
    return u.intent === "task" ? "task" : "ticket";
  };
  const made = outcome();
  return {
    decided: {
      outcome: made,
      category:
        made === "ticket"
          ? u.ticketCategory
          : made === "task"
            ? u.taskCategory
            : null,
      ticket: made === "ticket" ? ticket : null,
    },
    usage,
  };
}
