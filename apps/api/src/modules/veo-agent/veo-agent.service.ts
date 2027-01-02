import {
  SUPPORT_ATTACHMENTS_PER_MESSAGE,
  SUPPORT_ATTACHMENT_MAX_BYTES,
  VEO_AGENT_LIMITS,
  supportFeedbackCategories,
  supportTicketCategorySchema,
  taskCategories,
  type ChatAttachment,
  type ChatMessage,
  type SupportTicketCategory,
  type TaskPerson,
  type VeoAgentCard,
  type VeoAgentEditRequest,
  type VeoAgentInfoResponse,
  type VeoAgentQuestion,
  type VeoAgentSupportPrefill,
  type VeoAgentSupportTicketRequest,
  type VeoAgentSupportTicketResponse,
} from "@veolms/contracts";
import {
  VEO_AGENT_USER_ID,
  type Database,
  type DatabaseExecutor,
} from "@veolms/database";
import type { Kysely, Transaction } from "kysely";

import { config } from "../../config.ts";
import { AppError, httpError } from "../../lib/errors.ts";
import { createAcademyBrandService } from "../academy/academy-brand.service.ts";
import type { AiService } from "../ai/index.ts";
import {
  findUserById,
  listUserRoleNames,
} from "../auth/authentication/authentication.repository.ts";
import type {
  AiDecisionAnswer,
  AiDecisionPart,
} from "../ai/providers/provider.ts";
import {
  SpeechProviderError,
  type ChatAssistantBridge,
  type TranscriptionProvider,
} from "../chat/index.ts";
import type { SupportService } from "../support/support.service.ts";
import { assertRealDay, indiaClock } from "../tasks/tasks.dates.ts";
import type { TasksService } from "../tasks/tasks.service.ts";
import {
  extraSeqsOf,
  failureText,
  isAdded,
  isHelpDone,
  isTeamOnly,
  presentCard,
  renderBody,
  resultOf,
  storedDraftOf,
  ticketContent,
  type ProposalRow,
  type StoredAsk,
  type StoredDraft,
  type StoredMessage,
  type StoredResult,
  type StoredTask,
  type StoredTicket,
  type TicketTarget,
} from "./veo-agent.cards.ts";
import { createCardTexts } from "./veo-agent.card-texts.ts";
import {
  MAX_QUESTIONS,
  isNoise,
  isOnlyEmoji,
  meaningfulText,
  plainReach,
} from "./veo-agent.clarity.ts";
import { isOnlyDayOrTime } from "./veo-agent.dates.ts";
import { LOOK_BACK, recentMessages } from "./veo-agent.context.ts";
import {
  PROMPT_VERSION,
  buildInput,
  buildQuestions,
  languageOf,
  understand,
  withReach,
  withTeamBug,
  type Intent,
  type Understanding,
} from "./veo-agent.decisions.ts";
import {
  createVeoCorrections,
  type CategoryExample,
} from "./veo-agent.corrections.ts";
import { createVeoAgentFeatures } from "./veo-agent.features.ts";
import {
  createFollowUps,
  targetOf,
  saysStill,
  type FollowUp,
} from "./veo-agent.followups.ts";
import {
  createVeoHelp,
  helpQuestion,
  helpTranscript,
  inLanguage,
  solvedAnswer,
  type HelpLanguage,
  type HelpOption,
} from "./veo-agent.help.ts";
import { canEditVeoAgent, veoAgentName } from "./veo-agent.profile.ts";
import {
  UNKNOWN_QUESTION,
  firstNameOf,
  isHowTo,
  pickTopic,
  simpleTopic,
  ticketsReply,
  topicReply,
  welcomeText,
  type Listener,
  type Topic,
} from "./veo-agent.replies.ts";
import type { ChatMessageSaving } from "../chat/shared/chat.runtime.ts";
import { pageOf, type FromPage } from "./veo-agent.pages.ts";
import { createReplyDrafts } from "./veo-agent.reply-drafts.ts";
import { isStillApproved } from "./veo-agent.help.repository.ts";
import {
  keepTeamChatPrivate,
  noteNotice,
} from "./veo-agent.conversations.repository.ts";
import { stableId } from "./veo-agent.ids.ts";
import * as jobs from "./veo-agent.jobs.repository.ts";
import {
  newAnswer,
  type Answer,
  type HeldJob,
  type Reply,
} from "./veo-agent.jobs.repository.ts";
import { teamMessageText } from "./veo-agent.notify-text.ts";
import { assertMaySpeak, assertNotTaken, speakIf } from "./veo-agent.quiet.ts";
import * as repo from "./veo-agent.repository.ts";
import { tellWhoAnswers } from "./veo-agent.takeover-notices.ts";
import {
  makeTitle,
  isCommand,
  messageRequest,
  withoutCommand,
  withoutIntro,
} from "./veo-agent.text.ts";
import {
  hasList,
  numbered,
  partQuestions,
  partsOf,
  readParts,
  splitItems,
  type MessageItems,
} from "./veo-agent.split.ts";
import {
  answersTask,
  createTaskPlanner,
  type Chosen,
  type TaskReading,
} from "./veo-agent.tasks.ts";
import { createVeoWriter } from "./veo-agent.writer.ts";

const MB = 1024 * 1024;
/** How long a file sent without words waits for them. */
const FILE_WAITS_MS = 30 * 60_000;
/** A message up to this long may be part of a thought sent in pieces. */
const QUICK_CHARS = 300;
/** The largest voice message listened to, and how many of one message. */
const VOICE_BYTES = 10 * MB;
const VOICE_FILES = 5;

export interface VeoAgentDeps {
  database: Kysely<Database>;
  chat: ChatAssistantBridge;
  ai: Pick<AiService, "decide" | "decisionsReady" | "write">;
  tasks: TasksService;
  support: SupportService;
  logger: { warn: (...args: unknown[]) => void };
  now?: () => Date;
  /** Speech-to-text for voice messages; null when it is not set up. */
  transcriber?: () => TranscriptionProvider | null;
  /** A message waits to be read again. */
  wake?: () => void;
}

/** What a message's voice recordings said. */
interface Heard {
  said: string[];
  /** Why nothing more could be read from one of them. */
  problem: "failed" | "silent" | null;
  /** Speech-to-text was asked just now, which takes a while. */
  listened: boolean;
}

/** The message the agent is reading, and who sent it. */
interface Turn {
  userId: string;
  roomId: string;
  /** The message the card comes from: its files come along. */
  seq: number;
  /** The message with the words: `seq`, unless a file was sent first. */
  wordsSeq: number;
  /**
   * Other messages whose files come along: a voice message with the words,
   * or what was sent before a question was answered.
   */
  extraSeqs: number[];
  /** The messages the words come from: an answer adds its own. */
  wordSeqs: number[];
  isTeam: boolean;
  /** A team member who may write to learners first. */
  canMessage: boolean;
  senderName: string;
  text: string;
  attachments: ChatAttachment[];
  directory: TaskPerson[];
  /** Where they were before they wrote. */
  page?: FromPage | undefined;
  /** They reply to this message of a team member, about no ticket. */
  answers?: { senderId: string; quote: string; seq: number };
  /** What comes of it, saved in one go once all of it is known. */
  out: Answer;
}

/** What Jev is shown beside the words. */
interface Around {
  history?: string[];
  page?: string;
  tickets?: TicketTarget[];
  /** Approved help answers; absent: the built-in ones are used. */
  help?: HelpOption[];
  /** Messages like it, as the team sorted them. */
  examples?: CategoryExample[];
}

/** What came before these words, when a question was asked about them. */
interface Follow {
  /** Questions the person was asked about this request so far. */
  asked: number;
  /** What was being made when it was asked. */
  intent?: Intent | undefined;
  /** What the ticket says, when the words are only a part of it. */
  content?: string;
  /** The question and the reply to it: absent when there was none. */
  reply?: { question: string; text: string };
  /** For a task: what was settled, and what they answered now. */
  chosen?: Chosen | undefined;
  before?: Chosen | undefined;
  answer?: TaskReading["answer"];
  /** The draft these words were made into was a report of a bug. */
  report?: boolean;
  /** They said that it goes to support. */
  toSupport?: boolean | undefined;
}

/** What a card that failed keeps of it, so that a retry loses no answer. */
const retryOf = (follow: Follow): Pick<StoredAsk, "retry"> => {
  const { asked: _asked, intent: _intent, ...rest } = follow;
  return Object.values(rest).some((one) => one !== undefined)
    ? { retry: rest }
    : {};
};

interface Item {
  text: string;
  preamble: string;
  index: number;
  first: boolean;
}

/** A ticket's files, copied to support before it is made. */
interface TicketFiles {
  stored: Array<{ id: string; name: string }>;
  /** The names of those that could not be. */
  leftOut: string[];
}

type Outcome =
  | { type: "draft"; draft: StoredTask | StoredTicket | StoredMessage }
  | { type: "ask"; ask: StoredAsk; question: VeoAgentQuestion }
  | { type: "chat" };

/** Why the words of a file or a recording are missing. */
const unheard = (problem: Heard["problem"]) =>
  problem === "failed"
    ? "I couldn't listen to that just now."
    : problem === "silent"
      ? "I couldn't hear any words in that."
      : "I can't see or hear files yet.";

/** Jev is sure it is a payment, access or sign-in problem. */
const isReachProblem = (u: Understanding) =>
  u.intent === "support" &&
  u.ticketKind === "problem" &&
  ["payment", "access", "account"].includes(u.ticketCategory);

/** The owner on a task's card is not there any more. */
const OWNER_CHANGED = "VEO_TASK_OWNER_CHANGED";

/** A task that belongs to a chat message, whose files come along. */
const bringsFiles = (draft: StoredTask) =>
  draft.withFiles && draft.attachmentCount > 0;

/** The page kept with a card. */
const pageIn = (draft: StoredDraft) =>
  draft.kind === "ticket" || draft.kind === "ask" ? draft.page : undefined;

/** The same text always gives the same uuid, so a retry sends nothing twice. */
/** Where a person can write to the team without the agent. */
const supportForm = () => `${new URL(config.WEB_URL).origin}/support/new`;

const errorCode = (error: unknown) =>
  error instanceof AppError ? error.code : "AI_FAILED";

const notFound = () =>
  httpError(404, "VEO_AGENT_CARD_NOT_FOUND", "I can't find that.");

const conflict = (message: string) =>
  httpError(409, "VEO_AGENT_CARD_STATE", message);

/**
 * The Veo Agent: reads what a person writes, asks Jev
 * closed questions about it, and shows what it understood as a card. Nothing
 * is made until the person confirms; then the Tasks or Support service makes
 * it as that person, so every permission check still applies.
 */
export function createVeoAgentService(deps: VeoAgentDeps) {
  const { database, chat, ai, tasks, support, logger } = deps;
  const now = deps.now ?? (() => new Date());

  const followUps = createFollowUps({ database, support, now });
  const features = createVeoAgentFeatures(database);
  const help = createVeoHelp(database);
  const corrections = createVeoCorrections(database);

  const audit = (entry: repo.AuditEntry) =>
    repo.insertAudit(database, entry).catch((error) => {
      logger.warn({ err: error }, "veo-agent audit write failed");
    });

  const writer = createVeoWriter(ai);
  const writeTexts = createCardTexts({ writer, features, audit });
  const planner = createTaskPlanner({ tasks, support, now });
  const replyDrafts = createReplyDrafts({
    writer,
    features,
    help,
    support,
    audit,
  });

  // ---------------------------------------------------------------- chat

  /** Says it as the agent; for a job, only while that is still held. */
  const speak = async (
    job: HeldJob | undefined,
    roomId: string,
    message: { clientId: string; body: string; replyToSeq: number },
  ) => {
    const send = () => chat.send(VEO_AGENT_USER_ID, roomId, message);
    return job
      ? await speakIf(
          { type: "job", id: job.id, lease: job.lease_token },
          message.clientId,
          send,
        )
      : await send();
  };

  /** The agent's chat message for a card: written once, edited as it changes. */
  async function writeCard(
    row: ProposalRow,
    job?: HeldJob,
  ): Promise<ProposalRow> {
    if (row.message_seq === null) {
      const sent = await speak(job, row.room_id, {
        clientId: row.id,
        body: renderBody(row),
        replyToSeq: Number(row.source_seq),
      });
      return (
        (await repo.updateProposal(database, row.id, {
          messageSeq: sent.message.seq,
        })) ?? row
      );
    }
    await chat.edit(
      VEO_AGENT_USER_ID,
      row.room_id,
      Number(row.message_seq),
      renderBody(row),
    );
    return row;
  }

  const unwritten = (error: unknown) =>
    logger.warn({ err: error }, "veo-agent could not write its message");

  /** The card itself is saved already: its message may fail. */
  const showCard = async (row: ProposalRow): Promise<ProposalRow> =>
    await writeCard(row).catch((error) => {
      unwritten(error);
      return row;
    });

  const writeReply = async (roomId: string, reply: Reply, job?: HeldJob) =>
    await speak(job, roomId, {
      clientId: reply.id,
      body: reply.body,
      replyToSeq: reply.replyTo,
    });

  const replyOf = (id: string, replyTo: number, body: string): Reply => ({
    id: stableId(id),
    replyTo,
    body,
  });

  /**
   * Changes a card as it was read, then tells the chat. Null when another
   * device or server changed it meanwhile: a slow answer must never open a
   * card again that was already confirmed.
   */
  async function tryChange(
    row: ProposalRow,
    patch: repo.ProposalPatch,
  ): Promise<ProposalRow | null> {
    const next = await database.transaction().execute(async (trx) => {
      // Taken over while this was worked out. What was made can be undone.
      if (row.state !== "confirmed") {
        await assertNotTaken(trx, row.room_id, { hold: true });
      }
      return await repo.updateProposal(trx, row.id, patch, row.version);
    });
    return next ? await showCard(next) : null;
  }

  async function change(
    row: ProposalRow,
    patch: repo.ProposalPatch,
  ): Promise<ProposalRow> {
    const next = await tryChange(row, patch);
    if (!next) throw conflict("This has just changed. Look at it again.");
    return next;
  }

  // ------------------------------------------------------------- reading

  async function readMessage(roomId: string, seq: number) {
    const [message] = await chat.messagesAfter(roomId, seq - 1, 1);
    return message && message.seq === seq && !message.deleted ? message : null;
  }

  async function turnOf(
    userId: string,
    message: ChatMessage,
    text: string,
    out: Answer,
  ): Promise<Turn> {
    const isTeam = await tasks.isTeamMember(userId);
    return {
      userId,
      roomId: message.roomId,
      seq: message.seq,
      wordsSeq: message.seq,
      extraSeqs: [],
      wordSeqs: [message.seq],
      isTeam,
      canMessage: isTeam && (await chat.isChatStaff(userId)),
      senderName: message.sender?.name ?? "you",
      text,
      attachments: message.attachments,
      directory: isTeam ? (await tasks.team(userId)).people : [],
      out,
    };
  }

  async function decide(
    turn: Turn,
    itemText: string,
    questions: Parameters<AiService["decide"]>[0]["questions"],
    options: {
      reply?: Follow["reply"];
      around?: Pick<Around, "history" | "page" | "examples">;
      feature?: "agent.decide" | "agent.trial";
    } = {},
  ): Promise<{ answers: Record<string, AiDecisionAnswer>; model: string }> {
    const { reply, around, feature = "agent.decide" } = options;
    return ai.decide({
      feature,
      background: feature === "agent.trial",
      userId: turn.userId,
      subjectId: turn.roomId,
      input: buildInput({
        sender: turn.isTeam ? "team" : "learner",
        text: itemText,
        reply,
        history: around?.history,
        page: around?.page,
        examples: around?.examples,
      }),
      questions,
    });
  }

  /**
   * What is shown beside the words, by the switches: `now` is used, `trial`
   * (null when there is nothing to try) is only noted.
   */
  async function lookAround(
    turn: Turn,
    words: string,
  ): Promise<{ now: Around; trial: Around | null }> {
    const uses = await features.usesFor(turn.isTeam);
    const [history, tickets, answers, examples] = await Promise.all([
      uses.history === "off"
        ? []
        : chat
            .messagesAfter(
              turn.roomId,
              Math.max(0, turn.wordsSeq - LOOK_BACK - 1),
              LOOK_BACK,
            )
            .then((messages) =>
              recentMessages(messages, {
                before: turn.wordsSeq,
                without: turn.wordSeqs,
                now: now(),
              }),
            ),
      uses.ticket_matching === "off" ? [] : followUps.candidates(turn.userId),
      uses.help_answers === "off" ? [] : help.optionsFor(words),
      uses.correction_examples === "off" ? [] : corrections.examplesFor(words),
    ]);
    const shown = (wanted: "on" | "trial"): Around => ({
      ...(uses.history === "on" || uses.history === wanted
        ? { history, ...(turn.page ? { page: turn.page.label } : {}) }
        : {}),
      ...(uses.ticket_matching === "on" || uses.ticket_matching === wanted
        ? { tickets }
        : {}),
      ...(uses.help_answers === "on" || uses.help_answers === wanted
        ? { help: answers }
        : {}),
      ...(uses.correction_examples === "on" ||
      uses.correction_examples === wanted
        ? { examples }
        : {}),
    });
    const tried =
      (uses.history === "trial" && (history.length > 0 || turn.page)) ||
      (uses.ticket_matching === "trial" && tickets.length > 0) ||
      (uses.help_answers === "trial" && answers.length > 0) ||
      (uses.correction_examples === "trial" && examples.length > 0);
    return { now: shown("on"), trial: tried ? shown("trial") : null };
  }

  /** What Jev would have made of the words with the parts being tried out. */
  async function tryOut(
    turn: Turn,
    text: string,
    around: Around,
    reply: Follow["reply"],
    made: Understanding,
  ) {
    const who = { canMakeTasks: turn.isTeam, canMessage: turn.canMessage };
    const { answers, model } = await decide(
      turn,
      text,
      buildQuestions({
        ...who,
        isReply: Boolean(reply),
        tickets: around.tickets,
        help: around.help,
      }),
      {
        ...(reply ? { reply } : {}),
        around,
        feature: "agent.trial",
      },
    );
    const u = understand(answers, who);
    const short = (one: Understanding) => ({
      intent: one.intent,
      complete: one.complete,
      kind: one.ticketKind,
      category: one.ticketCategory,
      priority: one.priority,
    });
    await audit({
      userId: turn.userId,
      roomId: turn.roomId,
      sourceSeq: turn.seq,
      action: "trial",
      model,
      promptVersion: PROMPT_VERSION,
      detail: {
        now: short(made),
        trial: {
          ...short(u),
          ticket:
            u.ticket === undefined ? null : around.tickets?.[u.ticket]?.number,
          help: u.help === undefined ? null : around.help?.[u.help]?.id,
          examples: around.examples?.length ?? 0,
        },
      },
    });
  }

  /** The turn with the files of these other messages too. */
  async function withFilesOf(turn: Turn, seqs: readonly number[]) {
    const extra: ChatAttachment[] = [];
    for (const seq of seqs) {
      const message = await readMessage(turn.roomId, seq);
      extra.push(...(message?.attachments ?? []));
    }
    return {
      ...turn,
      extraSeqs: [...turn.extraSeqs, ...seqs],
      attachments: [...turn.attachments, ...extra],
    };
  }

  // --------------------------------------------------------------- voice

  /** The words of one voice recording: "" when there are none. */
  async function transcribe(
    userId: string,
    message: ChatMessage,
    voice: ChatAttachment,
    provider: TranscriptionProvider,
  ): Promise<string> {
    const entry = {
      userId,
      roomId: message.roomId,
      sourceSeq: message.seq,
      action: "transcribe",
    };
    const started = Date.now();
    try {
      const opened = await chat.openFile(
        VEO_AGENT_USER_ID,
        message.roomId,
        voice.id,
        VOICE_BYTES,
      );
      if (!opened) {
        throw new SpeechProviderError(
          "rejected",
          "The recording is too large.",
        );
      }
      const chunks: Buffer[] = [];
      for await (const chunk of opened.stream) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
      const heard = await provider.transcribeFile({
        bytes: Buffer.concat(chunks),
        fileName: opened.name,
        mimeType: opened.mimeType,
        // People greet it by name, which would otherwise be misheard.
        terms: await chat.speechKeyterms([await veoAgentName(database)]),
      });
      const ms = heard.durationMs ?? voice.durationMs;
      await audit({
        ...entry,
        detail: {
          seconds: ms === null ? null : Math.round(ms / 1000),
          tookMs: Date.now() - started,
        },
      });
      return heard.text;
    } catch (error) {
      // Never the words: only what kind of failure it was.
      const code = error instanceof SpeechProviderError ? error.code : "failed";
      await audit({
        ...entry,
        ok: false,
        errorCode: code,
        detail: { tookMs: Date.now() - started },
      });
      throw error;
    }
  }

  /**
   * What the message's voice recordings say: saved words are used as they
   * are, new ones are saved and shown under the message. Null when the
   * message was deleted meanwhile.
   */
  async function hearVoice(
    userId: string,
    message: ChatMessage,
  ): Promise<Heard | null> {
    const heard: Heard = { said: [], problem: null, listened: false };
    const voices = message.attachments
      .filter((file) => file.kind === "audio")
      .slice(0, VOICE_FILES);
    for (const voice of voices) {
      if (voice.transcript) {
        heard.said.push(voice.transcript);
        continue;
      }
      const provider = deps.transcriber?.();
      if (!provider) continue;
      heard.listened = true;
      try {
        const text = await transcribe(userId, message, voice, provider);
        if (!text) {
          heard.problem ??= "silent";
          continue;
        }
        const saved = await chat.saveTranscript({
          roomId: message.roomId,
          seq: message.seq,
          uploadId: voice.id,
          transcript: text,
        });
        if (!saved) return null;
        heard.said.push(text);
      } catch (error) {
        heard.problem = "failed";
        // Not the error itself: a failed save could quote the words.
        const known = error instanceof SpeechProviderError;
        logger.warn(
          known
            ? { code: error.code, reason: error.message }
            : { reason: (error as Error).name },
          "veo-agent could not transcribe a voice message",
        );
      }
    }
    // Listening takes a while: a message deleted meanwhile is not answered.
    if (heard.listened && !(await readMessage(message.roomId, message.seq))) {
      return null;
    }
    return heard;
  }

  // -------------------------------------------------------- conversation

  async function listenerOf(userId: string): Promise<Listener> {
    const user = await database
      .selectFrom("users")
      .select("display_name")
      .where("id", "=", userId)
      .executeTakeFirst();
    const isTeam = await tasks.isTeamMember(userId);
    return {
      firstName: firstNameOf(user?.display_name ?? "") || "there",
      isTeam,
      canMessage: isTeam && (await chat.isChatStaff(userId)),
    };
  }

  async function answerFor(topic: Topic, userId: string, who: Listener) {
    const origin = new URL(config.WEB_URL).origin;
    if (topic === "my_tickets") {
      return ticketsReply((await support.listMine(userId)).tickets, origin);
    }
    return topicReply(topic, who, origin) ?? UNKNOWN_QUESTION;
  }

  // ------------------------------------------------ messages to learners

  /** A learner this team member may write to, or not. */
  const mayMessage = async (userId: string, learnerId: string) =>
    (await tasks.isTeamMember(userId)) &&
    (await chat.isChatStaff(userId)) &&
    !(await tasks.isTeamMember(learnerId)) &&
    (await chat.mayWriteTo(userId, learnerId));

  /**
   * Who was named: the learners they may write to whose name holds every
   * word of it. `sure` is false for near misses, which are only offered.
   */
  async function findLearners(userId: string, name: string) {
    if (name.replace(/^@/, "").length < 2) return { people: [], sure: false };
    const found = [];
    for (const person of await chat.reachable(userId, name)) {
      if (!(await tasks.isTeamMember(person.id))) found.push(person);
      if (found.length >= 30) break;
    }
    const wanted = name.toLowerCase().replace(/^@/, "");
    const exact = found.filter(
      (person) =>
        person.username?.toLowerCase() === wanted ||
        wanted
          .split(/\s+/)
          .every((word) => person.display_name.toLowerCase().includes(word)),
    );
    // An e-mail matches nobody's name: what the database found is it.
    const byEmail = /^\S+@\S+\.\S+$/.test(name);
    const people = (exact.length > 0 ? exact : found).map((person) => ({
      id: person.id,
      name: person.display_name,
      avatarUrl: person.avatar_data_url,
      username: person.username || null,
    }));
    return { people, sure: exact.length > 0 || byEmail };
  }

  /** The card for a message, or the question still missing from it. */
  async function resolveMessage(
    turn: Turn,
    item: { text: string; preamble: string; index: number },
    u: Understanding,
    message: { name: string; to: TaskPerson | null; text: string },
  ): Promise<Outcome> {
    const base = {
      kind: "ask" as const,
      understanding: u,
      itemText: item.text,
      preamble: item.preamble,
      itemIndex: item.index,
    };
    const text = message.text.trim().slice(0, VEO_AGENT_LIMITS.messageMax);
    let to = message.to;
    if (!to) {
      const { people, sure } = await findLearners(turn.userId, message.name);
      if (people.length === 1 && sure) to = people[0]!;
      else if (people.length > 0) {
        const shown = people.slice(0, 8);
        return {
          type: "ask",
          ask: {
            ...base,
            awaiting: "recipient",
            people: shown,
            message: { to: null, text },
          },
          question: {
            text: "Who do you mean?",
            options: shown.map((person) => ({
              id: person.id,
              label: person.name,
              hint: person.username ? `@${person.username}` : null,
            })),
          },
        };
      } else {
        return {
          type: "ask",
          ask: {
            ...base,
            awaiting: "recipient_name",
            people: [],
            message: { to: null, text },
          },
          question: {
            text: message.name
              ? `I couldn't find a learner called "${message.name}" that you can message. Type their name, @username or email.`
              : "Who should I send it to? Type their name, @username or email.",
            options: [],
          },
        };
      }
    }
    if (!text) {
      return {
        type: "ask",
        ask: {
          ...base,
          awaiting: "message_text",
          people: [],
          message: { to, text },
        },
        question: {
          text: `What should I tell ${to.name}?`,
          options: [],
        },
      };
    }
    // A ticket they name by its number; else they may pick one.
    const open = await support.openTicketsOf(turn.userId, to.id);
    const named = /(?:^|\s)#(\d{1,9})\b/.exec(text)?.[1];
    return {
      type: "draft",
      draft: {
        kind: "message",
        to,
        text,
        ...(open.length > 0 ? { tickets: open } : {}),
        ticketId: open.find((one) => one.number === Number(named))?.id ?? null,
      },
    };
  }

  // ------------------------------------------------------------ planning

  const selfOf = (turn: Turn): TaskPerson =>
    turn.directory.find((person) => person.id === turn.userId) ?? {
      id: turn.userId,
      name: turn.senderName,
      avatarUrl: null,
    };

  const fallbackTitle = (turn: Turn) => {
    const first = turn.attachments[0];
    const label =
      first?.kind === "audio"
        ? "Voice note"
        : first?.kind === "image"
          ? "Photo"
          : first?.kind === "video"
            ? "Video"
            : first
              ? "File"
              : "Request";
    return `${label} from ${turn.senderName}`;
  };

  /** From the words and the decisions to a card (or one more question). */
  async function resolve(
    turn: Turn,
    item: Item,
    u: Understanding,
    reading: TaskReading,
  ): Promise<Outcome> {
    const full = item.preamble ? `${item.preamble}\n${item.text}` : item.text;
    const intent = u.intent;
    if (intent === "chat") return { type: "chat" };
    if (intent === "message") {
      const request = messageRequest(item.text);
      return await resolveMessage(turn, item, u, {
        name: request?.to ?? "",
        to: null,
        text: request?.body ?? "",
      });
    }

    if (intent === "task") {
      return await planner.plan(
        {
          userId: turn.userId,
          isTeam: turn.isTeam,
          self: selfOf(turn),
          directory: turn.directory,
          text: item.text,
          preamble: item.preamble,
          itemIndex: item.index,
          files: item.first ? turn.attachments.length : 0,
          fallbackTitle: fallbackTitle(turn),
        },
        u,
        reading,
      );
    }

    // Support: everyone, for themselves.
    const content = [
      withoutIntro(full),
      ...(turn.answers?.quote
        ? [`In reply to this message:\n${turn.answers.quote}`]
        : []),
    ]
      .filter(Boolean)
      .join("\n\n")
      .slice(0, VEO_AGENT_LIMITS.textMax);
    const title =
      makeTitle(withoutCommand(withoutIntro(item.text))) || fallbackTitle(turn);
    const duplicate = content
      ? await support
          .similarOpenTicket(turn.userId, content)
          .then((found) =>
            found
              ? {
                  id: found.id,
                  title: found.title,
                  path: `/support/${found.id}`,
                }
              : null,
          )
          .catch(() => null)
      : null;
    return {
      type: "draft",
      draft: {
        kind: "ticket",
        ticketKind: u.ticketKind,
        category: u.ticketCategory,
        title,
        content: content || `${title} (see the attached files)`,
        priority: u.priority,
        unsure: u.unsure,
        duplicate,
        attachmentCount: item.first ? turn.attachments.length : 0,
        routing: null,
        ...(turn.answers
          ? { tell: turn.answers.senderId, quotedSeq: turn.answers.seq }
          : {}),
      },
    };
  }

  /** The card that adds these words to a ticket, once they confirm. */
  const toTicket = (
    target: TicketTarget,
    text: string,
    attachmentCount: number,
    instead?: StoredTicket["instead"],
  ): Outcome => ({
    type: "draft",
    draft: {
      kind: "ticket",
      ticketKind: target.kind,
      category: target.category,
      title: target.title,
      content: text.trim() || "(see the attached files)",
      priority: "medium",
      unsure: [],
      duplicate: null,
      attachmentCount,
      routing: null,
      target,
      ...(instead ? { instead } : {}),
    },
  });

  /** Asks which of their tickets "still not fixed" is about. */
  const whichTicket = (tickets: TicketTarget[], text: string): Outcome => ({
    type: "ask",
    ask: {
      kind: "ask",
      awaiting: "ticket",
      understanding: null,
      itemText: text,
      preamble: "",
      itemIndex: 0,
      people: [],
      tickets,
      questionsAsked: 1,
    },
    question: {
      text: "Which one do you mean?",
      options: [
        ...tickets.map((one) => ({
          id: one.id,
          label: `#${one.number} ${one.title}`,
          hint: null,
        })),
        { id: "new", label: "Something else", hint: null },
      ],
    },
  });

  /** Words about no ticket of theirs, that do not say what is wrong. */
  const askWhatIsWrong = (
    text: string,
    asked: number,
  ): Extract<Outcome, { type: "ask" }> => ({
    type: "ask",
    ask: {
      kind: "ask",
      awaiting: "details",
      understanding: {
        ...understand({}, { canMakeTasks: false }),
        intent: "support",
      },
      itemText: text,
      preamble: "",
      itemIndex: 0,
      people: [],
      questionsAsked: asked,
    },
    question: {
      text: "What happens, and where do you see it?",
      options: [],
    },
  });

  /** Only a ticket, or the question before one, keeps the page. */
  const pageFor = (turn: Turn, kind: StoredDraft["kind"]) =>
    turn.page && (kind === "ticket" || kind === "ask")
      ? { page: turn.page }
      : {};

  /** Adds the outcome to the turn's answer as a card. */
  function place(
    turn: Turn,
    index: number,
    outcome: Outcome,
    /** `unanswered`: it had no answer, which the admin's totals count. */
    meta: { model: string | null; unanswered?: boolean },
  ) {
    if (outcome.type === "chat") return;
    const isDraft = outcome.type === "draft";
    const what = isDraft ? outcome.draft : outcome.ask;
    const card: repo.NewProposal = {
      id: crypto.randomUUID(),
      roomId: turn.roomId,
      userId: turn.userId,
      sourceSeq: turn.seq,
      item: index,
      kind: isDraft ? outcome.draft.kind : "ask",
      state: isDraft ? "pending" : "needs_input",
      // The files go with the first item only.
      draft: {
        ...what,
        wordSeqs: turn.wordSeqs,
        ...(turn.extraSeqs.length > 0 && index === 0
          ? { extraSeqs: turn.extraSeqs }
          : {}),
        ...pageFor(turn, what.kind),
      },
      question: isDraft ? null : outcome.question,
      decisionModel: meta.model,
      promptVersion: PROMPT_VERSION,
    };
    const audit: repo.AuditEntry = {
      userId: turn.userId,
      roomId: turn.roomId,
      sourceSeq: turn.seq,
      proposalId: card.id,
      action: isDraft ? "propose" : meta.unanswered ? "unanswered" : "ask",
      model: meta.model,
      promptVersion: PROMPT_VERSION,
      detail: {
        kind: card.kind,
        category:
          isDraft && outcome.draft.kind !== "message"
            ? outcome.draft.category
            : undefined,
      },
    };
    turn.out.cards.push({ card, audit });
  }

  /**
   * The question to ask before anything is offered, or null when there is
   * enough to go on. "stop": the questions are used up and the words still
   * mean nothing, so nothing is offered. Every way to a card asks here: a
   * message, a reply to a question, "Send to support", with files or not.
   */
  function missing(
    item: Item,
    u: Understanding,
    asked: number,
  ): Extract<Outcome, { type: "ask" }> | "stop" | null {
    if (u.complete && !u.meaningless) return null;
    if (asked >= MAX_QUESTIONS) return u.meaningless ? "stop" : null;
    const text = u.meaningless
      ? asked === 0
        ? "I didn't understand that. What do you need help with?"
        : "I still can't read that. Tell me in a few words what is wrong."
      : u.intent === "task" && !u.report
        ? "What should the task say? Tell me a bit more."
        : u.ticketKind === "feedback" && u.intent !== "task"
          ? "What would you like to be able to do?"
          : asked === 0
            ? "What happens, and where do you see it?"
            : "Which course or page is it on, and what do you see there?";
    return {
      type: "ask",
      ask: {
        kind: "ask",
        awaiting: "details",
        understanding: u,
        itemText: item.text,
        preamble: item.preamble,
        itemIndex: item.index,
        people: [],
        questionsAsked: asked + 1,
      },
      question: { text, options: [] },
    };
  }

  /** The approved answer, word for word, then whether it solved it. */
  function sendHelp(
    turn: Turn,
    item: Item,
    u: Understanding,
    option: HelpOption,
    wanted: HelpLanguage,
    model: string | null,
  ) {
    const { body, language } = inLanguage(option, wanted);
    turn.out.replies.push({
      ...replyOf(
        `help-${turn.roomId}-${turn.wordsSeq}-${item.index}-${option.id}`,
        turn.wordsSeq,
        body,
      ),
      first: true,
      help: option.id,
    });
    place(
      turn,
      item.index,
      {
        type: "ask",
        ask: {
          kind: "ask",
          awaiting: "help",
          understanding: u,
          itemText: item.text,
          preamble: item.preamble,
          itemIndex: item.index,
          people: [],
          questionsAsked: 1,
          help: { id: option.id, answered: body },
        },
        question: helpQuestion(language),
      },
      { model },
    );
  }

  /** A ticket that says more than the words it was understood from. */
  const withContent = (
    outcome: Outcome,
    content: string | undefined,
  ): Outcome =>
    content && outcome.type === "draft" && outcome.draft.kind === "ticket"
      ? {
          type: "draft",
          draft: {
            ...outcome.draft,
            content: content.slice(0, VEO_AGENT_LIMITS.textMax),
          },
        }
      : outcome;

  /** The answer did not help: a ticket that holds what was said. */
  async function stillStuck(turn: Turn, ask: StoredAsk): Promise<Outcome> {
    const item = {
      text: ask.itemText,
      preamble: ask.preamble,
      index: ask.itemIndex,
      first: ask.itemIndex === 0,
    };
    const u: Understanding = {
      ...(ask.understanding ?? understand({}, { canMakeTasks: false })),
      intent: "support",
      ticketKind: "problem",
      complete: true,
    };
    return withContent(
      await resolve(turn, item, u, { asked: MAX_QUESTIONS }),
      helpTranscript(ask.itemText, ask.help?.answered ?? ""),
    );
  }

  /** The words never made sense: said plainly, and nothing is made. */
  const notUnderstood = (roomId: string, seq: number) =>
    replyOf(
      `unclear-${roomId}-${seq}`,
      seq,
      `I couldn't work out what you need, so I haven't sent anything. Write to me again any time, or use the form: ${supportForm()}`,
    );

  async function planItem(
    turn: Turn,
    item: Item,
    follow: Follow = { asked: 0 },
  ) {
    const full = item.preamble ? `${item.preamble}\n${item.text}` : item.text;
    const asked = follow.asked;
    let model: string | null = null;
    /** The ticket of theirs that Jev is sure these words are about. */
    let about: TicketTarget | undefined;
    /** The approved answer to what they ask. */
    let answered: HelpOption | undefined;
    /** Only approved answers are sent, not the built-in ones. */
    let approvedOnly = false;
    try {
      let answers: Record<string, AiDecisionAnswer> = {};
      let u: Understanding;
      if (isNoise(full)) {
        // No words to read: no AI is asked.
        u = {
          ...understand({}, { canMakeTasks: turn.isTeam }),
          intent: "support",
          meaningless: true,
        };
      } else {
        const { now: shown, trial } = await lookAround(turn, full);
        const result = await decide(
          turn,
          full,
          buildQuestions({
            canMakeTasks: turn.isTeam,
            canMessage: turn.canMessage,
            isReply: Boolean(follow.reply),
            tickets: shown.tickets,
            help: shown.help,
          }),
          {
            ...(follow.reply ? { reply: follow.reply } : {}),
            around: shown,
          },
        );
        model = result.model;
        answers = result.answers;
        u = understand(answers, {
          canMakeTasks: turn.isTeam,
          canMessage: turn.canMessage,
        });
        if (u.ticket !== undefined) about = shown.tickets?.[u.ticket];
        if (u.help !== undefined) answered = shown.help?.[u.help];
        approvedOnly = shown.help !== undefined;
        if (trial) {
          const [asker, made] = [turn, u];
          turn.out.trials.push(() =>
            tryOut(asker, full, trial, follow.reply, made),
          );
        }
        // After a help answer, another question is no report about it.
        const asksAgain =
          follow.content !== undefined &&
          u.intent === "chat" &&
          !["greeting", "thanks"].includes(pickTopic(answers));
        if (follow.reply && (u.newSubject || asksAgain)) {
          return { type: "new_subject" as const };
        }
        // A reply goes on with what was being made, unless it only says
        // hello or thanks.
        if (
          follow.intent &&
          !["greeting", "thanks"].includes(
            u.intent === "chat" ? pickTopic(answers) : "",
          )
        ) {
          u = { ...u, intent: follow.intent };
        }
        u = withReach(u, u.reach ?? plainReach(full));
        if (!u.meaningless && isReachProblem(u)) u = { ...u, complete: true };
        if (follow.toSupport) u = { ...u, toSupport: true };
      }
      // The questions are used up: what is still unclear is offered to the
      // team as it is written, never asked about again.
      if (
        asked >= MAX_QUESTIONS &&
        !u.meaningless &&
        (u.intent === "unclear" ||
          (u.intent === "chat" && pickTopic(answers) === "other"))
      ) {
        u = { ...u, intent: "support" };
      }
      // Replying to someone, or more about a ticket that is there, stays one.
      if (follow.report) {
        u = { ...u, intent: "task", taskCategory: "bug", report: true };
      } else if (turn.isTeam && !about && !turn.answers) {
        u = withTeamBug(u, full);
      }
      await audit({
        userId: turn.userId,
        roomId: turn.roomId,
        sourceSeq: turn.seq,
        action: "decide",
        model,
        promptVersion: PROMPT_VERSION,
        detail: {
          intent: u.intent,
          unsure: u.unsure,
          asked,
          complete: u.complete,
          meaningless: u.meaningless,
          reach: u.reach,
          ticket: about?.number,
          help: answered?.id,
        },
      });
      // The ticket says what it is about: nothing has to be asked.
      if (
        about &&
        !u.meaningless &&
        (u.intent === "support" || u.intent === "unclear")
      ) {
        place(
          turn,
          item.index,
          toTicket(about, full, item.first ? turn.attachments.length : 0, {
            ticketKind: u.ticketKind,
            category: u.ticketCategory,
            priority: u.priority,
          }),
          { model },
        );
        return { type: "asked" as const };
      }
      // A message to a learner takes no file sent before it.
      if (u.intent === "message") {
        turn = {
          ...turn,
          seq: turn.wordsSeq,
          extraSeqs: [],
          attachments: [],
        };
      }
      const askIntent = (
        text: string,
        options: VeoAgentQuestion["options"],
      ): Outcome => ({
        type: "ask",
        ask: {
          kind: "ask",
          awaiting: "intent",
          understanding: u,
          itemText: item.text,
          preamble: item.preamble,
          itemIndex: item.index,
          people: [],
          questionsAsked: asked + 1,
        },
        question: { text, options },
      });
      if (
        answered &&
        !u.meaningless &&
        !u.reach &&
        (u.intent === "chat" || u.intent === "unclear")
      ) {
        sendHelp(turn, item, u, answered, languageOf(full, answers), model);
        return { type: "asked" as const };
      }
      if (u.intent === "chat" && !u.meaningless) {
        const topic = pickTopic(answers);
        if (topic !== "other" && !(approvedOnly && isHowTo(topic)))
          return { type: "chat" as const, topic };
        place(
          turn,
          item.index,
          askIntent(UNKNOWN_QUESTION, [
            { id: "support", label: "Send to support", hint: null },
            { id: "none", label: "No thanks", hint: null },
          ]),
          { model, unanswered: true },
        );
        return { type: "asked" as const };
      }
      if (u.intent === "unclear" && !u.meaningless) {
        place(
          turn,
          item.index,
          askIntent(
            turn.isTeam
              ? "What should I do with this?"
              : "Do you want me to send this to support?",
            [
              ...(turn.isTeam
                ? [{ id: "task", label: "Make a task", hint: null }]
                : []),
              ...(turn.canMessage && u.closest.includes("message")
                ? [{ id: "message", label: "Send a message", hint: null }]
                : []),
              { id: "support", label: "Send to support", hint: null },
              { id: "none", label: "Neither", hint: null },
            ],
          ),
          { model },
        );
        return { type: "asked" as const };
      }
      if (u.intent !== "message") {
        const question = missing(item, u, asked);
        if (question === "stop") {
          turn.out.replies.push(notUnderstood(turn.roomId, turn.wordsSeq));
          return { type: "asked" as const };
        }
        if (question) {
          place(turn, item.index, question, { model });
          return { type: "asked" as const };
        }
      }
      const outcome = withContent(
        await resolve(turn, item, u, follow),
        follow.content,
      );
      place(turn, item.index, outcome, { model });
      return outcome;
    } catch (error) {
      const code = errorCode(error);
      turn.out.failure ??= code;
      await audit({
        userId: turn.userId,
        roomId: turn.roomId,
        sourceSeq: turn.seq,
        action: "fail",
        ok: false,
        model,
        promptVersion: PROMPT_VERSION,
        errorCode: code,
      });
      // A payment, access or sign-in problem said plainly needs no AI.
      const reach = turn.isTeam ? null : plainReach(full);
      if (reach) {
        const u = withReach(
          { ...understand({}, { canMakeTasks: false }), intent: "support" },
          reach,
        );
        const outcome = await resolve(turn, item, u, { asked });
        place(turn, item.index, outcome, { model: null });
        return outcome;
      }
      const card: repo.NewProposal = {
        id: crypto.randomUUID(),
        roomId: turn.roomId,
        userId: turn.userId,
        sourceSeq: turn.seq,
        item: item.index,
        kind: "ask",
        state: "failed",
        draft: {
          kind: "ask",
          awaiting: "details",
          understanding: null,
          itemText: item.text,
          preamble: item.preamble,
          itemIndex: item.index,
          people: [],
          questionsAsked: asked,
          ...(follow.intent ? { answering: follow.intent } : {}),
          ...retryOf(follow),
          ...(turn.extraSeqs.length > 0 && item.first
            ? { extraSeqs: turn.extraSeqs }
            : {}),
          wordSeqs: turn.wordSeqs,
          ...pageFor(turn, "ask"),
        } satisfies StoredAsk,
        question: null,
        decisionModel: model,
        promptVersion: PROMPT_VERSION,
        failureCode: code,
      };
      turn.out.cards.push({ card, audit: null });
      return { type: "failed" as const };
    }
  }

  // --------------------------------------------------------------- turns

  /** A typed answer to "who?" or "what should I say?": no AI needed. */
  async function continueMessage(
    userId: string,
    open: ProposalRow,
    message: ChatMessage,
    body: string,
    out: Answer,
  ) {
    const ask = storedDraftOf(open);
    if (ask?.kind !== "ask" || !ask.message || !ask.understanding) return false;
    if (ask.awaiting !== "recipient_name" && ask.awaiting !== "message_text") {
      return false;
    }
    // A new order, not the answer. Words to send may start with "tell us",
    // so there it takes a name or an @username to count.
    const order = messageRequest(body);
    let name = body;
    if (ask.awaiting === "recipient_name") {
      // A name is short: a sentence means they moved on to something else.
      if (order || body.split(/\s+/).length > 5) return false;
      // A date or a time is nobody's name: "5/1", "tomorrow" or "5 Jan" is
      // not looked up, and the question is asked again. (A mobile number is
      // a person, so digits alone are looked up.)
      if (
        /^\d{1,2}[/.:-]\d{1,2}([/.:-]\d{2,4})?$/u.test(body.trim()) ||
        isOnlyDayOrTime(body)
      ) {
        name = "";
      }
    } else if (order && /^[@\p{Lu}]/u.test(order.to)) {
      return false;
    }
    const turn = await turnOf(userId, message, body, out);
    if (!turn.canMessage) return false;
    turn.wordSeqs = [
      ...(ask.wordSeqs ?? [Number(open.source_seq)]),
      message.seq,
    ];
    out.closes = open;
    const outcome = await resolveMessage(
      turn,
      { text: ask.itemText, preamble: ask.preamble, index: 0 },
      ask.understanding,
      ask.awaiting === "recipient_name"
        ? { name, to: null, text: ask.message.text }
        : { name: "", to: ask.message.to, text: body },
    );
    place(turn, 0, outcome, { model: null });
    return true;
  }

  /**
   * The person's own files sent without words, that these words are about:
   * the message they reply to, else those just before, oldest first.
   */
  async function filesWaitingForWords(
    userId: string,
    words: ChatMessage,
  ): Promise<ChatMessage[]> {
    const { roomId, seq } = words;
    const waiting = async (message: ChatMessage | null | undefined) =>
      Boolean(
        message &&
        !message.deleted &&
        message.sender?.id === userId &&
        message.attachments.length > 0 &&
        !message.body.trim() &&
        // A voice message that was heard has its words.
        !message.attachments.some((file) => file.transcript) &&
        Date.parse(words.createdAt) - Date.parse(message.createdAt) <=
          FILE_WAITS_MS &&
        !(await repo.hasProposalsFor(database, roomId, message.seq)),
      );
    if (words.replyTo) {
      const replied = await readMessage(roomId, words.replyTo.seq);
      if (replied && (await waiting(replied))) return [replied];
    }
    const mine = (
      await chat.messagesAfter(roomId, Math.max(0, seq - 21), 20)
    ).filter(
      (one) => one.seq < seq && !one.deleted && one.sender?.id === userId,
    );
    const found: ChatMessage[] = [];
    for (const message of mine.reverse()) {
      if (!(await waiting(message))) break;
      found.unshift(message);
    }
    return found;
  }

  /** Words about a ticket that is already there: no AI is asked. */
  async function planFollowUp(
    turn: Turn,
    about: Exclude<FollowUp, { type: "team_message" }>,
  ) {
    await audit({
      userId: turn.userId,
      roomId: turn.roomId,
      sourceSeq: turn.seq,
      action: "decide",
      detail: { intent: "follow_up", exact: true, choices: about.type },
    });
    place(
      turn,
      0,
      about.type === "ticket"
        ? toTicket(about.target, turn.text, turn.attachments.length)
        : whichTicket(about.targets, turn.text),
      { model: null },
    );
  }

  /** The requests in a message. What is not surely several stays one. */
  async function itemsOf(
    turn: Turn,
    job: Pick<HeldJob, "keep_together">,
    from: string,
  ): Promise<MessageItems> {
    const one = { preamble: "", items: [from.trim()], truncated: false };
    // A message to send stays whole, lists and all.
    if (job.keep_together || (turn.canMessage && messageRequest(from))) {
      return one;
    }
    const split = splitItems(from, VEO_AGENT_LIMITS.itemsPerMessage);
    if (split.items.length > 1) return split;
    const parts = partsOf(from, VEO_AGENT_LIMITS.itemsPerMessage);
    if (!parts) return split;
    const use = (await features.usesFor(turn.isTeam)).separate_problems;
    if (use === "off") return split;
    const askJev = async (feature: "agent.decide" | "agent.trial") => {
      const { answers, model } = await decide(
        turn,
        numbered(parts),
        partQuestions(parts),
        { feature },
      );
      const read = readParts(parts, answers);
      await audit({
        userId: turn.userId,
        roomId: turn.roomId,
        sourceSeq: turn.seq,
        action: "split",
        model,
        promptVersion: PROMPT_VERSION,
        detail: {
          parts: parts.items.length,
          separate: read.items.length,
          ...(use === "trial" ? { trial: true } : {}),
        },
      });
      return read.items.length > 1 ? read : one;
    };
    if (use === "trial") {
      turn.out.trials.push(async () => void (await askJev("agent.trial")));
      return split;
    }
    // Without an answer it is one request, as it is while this is off.
    return await askJev("agent.decide").catch((error) => {
      logger.warn({ code: errorCode(error) }, "veo-agent split failed");
      return split;
    });
  }

  /**
   * Every item of a message, each to its card, or one short reply when it is
   * only conversation. False when the words are about something else than the
   * question they follow: nothing is planned then.
   */
  async function planAll(
    turn: Turn,
    split: MessageItems,
    follow: Follow | undefined | ((index: number) => Follow),
    replyId: string,
  ): Promise<boolean> {
    const { userId, roomId, wordsSeq } = turn;
    let made = 0;
    let topic: Topic | null = null;
    for (const [index, itemText] of split.items.entries()) {
      const outcome = await planItem(
        turn,
        { text: itemText, preamble: split.preamble, index, first: index === 0 },
        typeof follow === "function" ? follow(index) : follow,
      );
      if (outcome.type === "new_subject") return false;
      if ("topic" in outcome && outcome.topic) topic ??= outcome.topic;
      else made += 1;
    }
    // Each card says that it is one of several, before anything is made.
    const { cards } = turn.out;
    if (cards.length > 1) {
      for (const [index, { card }] of cards.entries()) {
        card.draft = {
          ...(card.draft as StoredDraft),
          group: { number: index + 1, of: cards.length },
        } as StoredDraft;
      }
    }
    if (topic && made === 0) {
      await audit({
        userId,
        roomId,
        sourceSeq: wordsSeq,
        action: "no_action",
        detail: { topic },
      });
      turn.out.replies.push(
        replyOf(
          replyId,
          wordsSeq,
          await answerFor(topic, userId, await listenerOf(userId)),
        ),
      );
    } else if (split.truncated) {
      turn.out.replies.push(
        replyOf(
          `more-${replyId}`,
          wordsSeq,
          `I took the first ${VEO_AGENT_LIMITS.itemsPerMessage} items. Send the rest in another message.`,
        ),
      );
    }
    return true;
  }

  /** Counts the message; false, and they are told, at their limit. */
  async function mayRead(
    job: HeldJob,
    say: (body: string, id: string) => void,
  ): Promise<boolean> {
    const { user_id: userId, room_id: roomId } = job;
    const seq = Number(job.source_seq);
    const hourAgo = new Date(now().getTime() - 3_600_000);
    const dayAgo = new Date(now().getTime() - 86_400_000);
    const [hour, day] = await Promise.all([
      repo.countTurnsSince(database, userId, hourAgo),
      repo.countTurnsSince(database, userId, dayAgo),
    ]);
    // Reading it again after a failure is not another message.
    const counted = job.attempts > 1;
    if (
      !counted &&
      (hour >= config.VEO_AGENT_TURNS_PER_HOUR ||
        day >= config.VEO_AGENT_TURNS_PER_DAY)
    ) {
      await audit({
        userId,
        roomId,
        sourceSeq: seq,
        action: "limit",
        ok: false,
        errorCode: "VEO_AGENT_LIMIT",
      });
      say(
        hour >= config.VEO_AGENT_TURNS_PER_HOUR
          ? "You've sent me a lot in the last hour. Please try again a little later."
          : "That's the most I can read for you today. Please try again tomorrow.",
        `limit-${roomId}-${seq}`,
      );
      return false;
    }
    if (!counted) {
      await audit({ userId, roomId, sourceSeq: seq, action: "turn" });
    }
    return true;
  }

  /** What was written and what was said in a message, as far as is known. */
  const wordsOf = (message: ChatMessage) =>
    [message.body.trim(), ...message.attachments.map((file) => file.transcript)]
      .filter(Boolean)
      .join("\n");

  /**
   * A message was edited or deleted: the drafts it made, not confirmed yet,
   * are made again from the words as they are now, in the same cards. What
   * is confirmed stays as it is.
   */
  async function readChanged(job: HeldJob, out: Answer) {
    const { user_id: userId, room_id: roomId } = job;
    const old = await jobs.openCardsOf(database, job.id);
    const [first] = old;
    // It was not answered yet when another message of the chat changed.
    if (!first) return await readTurn(job, out);
    out.rewrites = old;
    const say = (body: string, id: string) =>
      void out.replies.push(
        replyOf(`${id}-${job.changes}`, Number(job.source_seq), body),
      );
    const drafts = old.map(storedDraftOf).filter((one) => one !== null);
    const seqs = [
      ...new Set(
        drafts.flatMap((one) => one.wordSeqs ?? [Number(first.source_seq)]),
      ),
    ].sort((a, b) => a - b);
    const messages: ChatMessage[] = [];
    for (const seq of seqs) {
      const message = await readMessage(roomId, seq);
      if (message?.sender?.id === userId) messages.push(message);
    }
    const parts = messages.map(wordsOf).filter(Boolean);
    const text = (meaningfulText(parts) || parts.join("\n")).slice(
      0,
      VEO_AGENT_LIMITS.textMax,
    );
    // Nothing is left of it: the cards are dropped.
    if (!messages[0] || !text) return;
    // Written over several messages, a name and a text cannot be told apart.
    const toLearner = drafts.some(
      (one) => one.kind === "message" || (one.kind === "ask" && one.message),
    );
    if (toLearner && seqs.length > 1) {
      say(
        "You changed your message, so I dropped that draft. Send it to me again.",
        `changed-${roomId}-${first.source_seq}`,
      );
      return;
    }
    if (!(await mayRead(job, say))) {
      // Not read again. A draft of words that are no longer there is dropped:
      // Confirm must never send them. Otherwise it stays as it is.
      const isAsRead =
        messages.length === seqs.length &&
        messages.every((message) => !message.editedAt);
      if (isAsRead) out.rewrites = [];
      return;
    }

    const draft = drafts[0]!;
    const about = await followUps.find({
      userId,
      message: messages[0],
      words: text,
      answering: false,
      readMessage: (one) => readMessage(roomId, one),
    });
    const source = await readMessage(roomId, Number(first.source_seq));
    const turn = await withFilesOf(
      {
        ...(await turnOf(userId, source ?? messages[0], text, out)),
        // The new cards take the place of the old ones.
        seq: Number(first.source_seq),
        wordsSeq: messages.at(-1)!.seq,
        wordSeqs: messages.map((message) => message.seq),
        attachments: source?.attachments ?? [],
        page: pageOf(job.from_page) ?? pageIn(draft),
      },
      first.item === 0 ? extraSeqsOf(draft) : [],
    );
    if (about && about.type !== "team_message") {
      await planFollowUp(turn, about);
      return;
    }
    if (about) turn.answers = about;
    const kinds = new Set(old.map((row) => row.kind));
    const follow: Follow = {
      asked:
        draft.kind === "ask"
          ? Math.max(0, (draft.questionsAsked ?? 1) - 1)
          : Math.min(MAX_QUESTIONS, seqs.length - 1 - job.with_seqs.length),
      // It stays what it was: they may have said so with a button.
      intent:
        kinds.size > 1
          ? undefined
          : draft.kind === "task"
            ? "task"
            : draft.kind === "ticket"
              ? "support"
              : draft.kind === "ask"
                ? draft.answering
                : undefined,
    };
    follow.asked = Math.max(0, follow.asked);
    // Answers to a question belong to one request, whatever their form.
    const oneRequest = seqs.length > 1 + job.with_seqs.length;
    const split = oneRequest
      ? { preamble: "", items: [text], truncated: false }
      : await itemsOf(turn, job, text);
    // What was chosen on a card stays with its request, while the message
    // still holds as many.
    const same = split.items.length === (draft.group?.of ?? 1);
    const followOf = (index: number): Follow => {
      const row = same ? old.find((one) => one.item === index) : undefined;
      const mine = row ? storedDraftOf(row) : null;
      if (!mine) return { ...follow };
      return {
        ...follow,
        ...(kinds.size === 1 ? { toSupport: mine.kind === "ticket" } : {}),
        ...(mine.kind === "task"
          ? {
              intent: "task",
              report: mine.report ?? false,
              before: mine.chosen,
            }
          : {}),
        ...(mine.kind === "ask" ? { before: mine.chosen } : {}),
      };
    };
    await planAll(
      turn,
      split,
      followOf,
      `chat-${roomId}-${first.source_seq}-${job.changes}`,
    );
  }

  /** A person wrote to the agent: read it and put the answer in `out`. */
  async function readTurn(job: HeldJob, out: Answer) {
    const { user_id: userId, room_id: roomId } = job;
    const seq = Number(job.source_seq);
    const say = (body: string, id: string) =>
      void out.replies.push(replyOf(id, seq, body));
    if (await repo.hasProposalsFor(database, roomId, seq)) return;
    // Quick messages sent one after the other are read as one.
    const messages: ChatMessage[] = [];
    for (const one of [seq, ...job.with_seqs.map(Number)]) {
      const read = await readMessage(roomId, one);
      if (read?.sender?.id === userId) messages.push(read);
    }
    const [message] = messages;
    if (!message) return;
    const seqs = messages.map((one) => one.seq);
    const body = messages
      .map((one) => one.body.trim())
      .filter(Boolean)
      .join("\n")
      .slice(0, VEO_AGENT_LIMITS.textMax);
    if (!body && message.attachments.length === 0) return;

    if (!(await mayRead(job, say))) return;

    const heard = await hearVoice(userId, message);
    if (!heard) return;
    // What they wrote and what they said, read as one.
    const words = [body, ...heard.said]
      .filter(Boolean)
      .join("\n")
      .slice(0, VEO_AGENT_LIMITS.textMax);

    // An answer to a question: what it said so far plus this.
    // They may reply to one question of several.
    const repliedTo = message.replyTo
      ? await repo.findProposalByMessage(database, roomId, message.replyTo.seq)
      : undefined;
    const open =
      repliedTo?.user_id === userId && repliedTo.state === "needs_input"
        ? repliedTo
        : await repo.findOpenQuestion(database, roomId, userId);
    const openDraft = open ? storedDraftOf(open) : null;
    // A spoken name is written with a full stop after it.
    const answer =
      heard.said.length > 0 &&
      openDraft?.kind === "ask" &&
      openDraft.awaiting === "recipient_name"
        ? words.replace(/[.!?।]+$/u, "")
        : words;
    if (
      open &&
      words &&
      (await continueMessage(userId, open, message, answer, out))
    ) {
      return;
    }
    // Plain messages need no AI. A question that waits keeps waiting.
    const simple =
      message.attachments.every((file) => file.kind === "audio") &&
      (simpleTopic(words) ?? (!open && isOnlyEmoji(words) ? "thanks" : null));
    if (simple) {
      await audit({
        userId,
        roomId,
        sourceSeq: seq,
        action: "no_action",
        detail: { topic: simple, exact: true },
      });
      say(
        await answerFor(simple, userId, await listenerOf(userId)),
        `chat-${roomId}-${seq}`,
      );
      return;
    }
    const hasFiles = message.attachments.some((file) => file.kind !== "audio");
    // A reply to one message is about that one, not the last question.
    const repliesElsewhere =
      message.replyTo && message.replyTo.seq !== Number(open?.message_seq);
    const helped =
      openDraft?.kind === "ask" &&
      openDraft.awaiting === "help" &&
      !repliesElsewhere
        ? openDraft
        : null;
    const solved =
      helped && !hasFiles
        ? (solvedAnswer(words) ?? (saysStill(words) ? "stuck" : null))
        : null;
    if (open && helped && solved) {
      await audit({
        userId,
        roomId,
        sourceSeq: seq,
        proposalId: open.id,
        action: "answer",
        detail: { awaiting: "help", help: helped.help?.id, solved },
      });
      out.closes = open;
      if (solved === "solved") {
        say("Good to hear that's solved.", `chat-${roomId}-${seq}`);
        return;
      }
      const turn: Turn = {
        ...(await turnOf(userId, message, words, out)),
        wordSeqs: [...(helped.wordSeqs ?? [Number(open.source_seq)]), ...seqs],
        page: helped.page,
      };
      place(turn, 0, await stillStuck(turn, helped), { model: null });
      return;
    }
    const about = await followUps.find({
      userId,
      message,
      words,
      answering:
        openDraft?.kind === "ask" &&
        (openDraft.awaiting === "details" ||
          openDraft.awaiting === "help" ||
          openDraft.awaiting === "assignee_name" ||
          openDraft.awaiting === "assignee" ||
          openDraft.awaiting === "due_date"),
      readMessage: (one) => readMessage(roomId, one),
    });
    if (
      about &&
      about.type !== "team_message" &&
      (hasFiles || !isNoise(words))
    ) {
      out.closes = open ?? null;
      await planFollowUp(
        {
          ...(await turnOf(userId, message, words, out)),
          wordSeqs: seqs,
          page: pageOf(job.from_page) ?? undefined,
        },
        about,
      );
      return;
    }
    let text = words;
    let follow: Follow | undefined;
    let shared = "";
    let earlierSeqs: number[] = [];
    // Who it is for, or when it is due, typed instead of pressed.
    const answering =
      openDraft?.kind === "ask" && words && !repliesElsewhere
        ? openDraft.awaiting === "due_date"
          ? "due_date"
          : openDraft.awaiting === "assignee" ||
              openDraft.awaiting === "assignee_name"
            ? "assignee"
            : null
        : null;
    const settles =
      answering !== null &&
      answersTask(
        answering,
        words,
        (await turnOf(userId, message, words, out)).directory,
        userId,
        indiaClock(now()).date,
      );
    if (
      open &&
      openDraft?.kind === "ask" &&
      (settles ||
        ((openDraft.awaiting === "details" || openDraft.awaiting === "help") &&
          (words || hasFiles)) ||
        (openDraft.awaiting === "assignee_name" && words))
    ) {
      // The reply and what it is about, read as one request.
      const earlier = [openDraft.preamble, openDraft.itemText];
      // What its item shared with others ("Tasks:") is no part of its title.
      if (settles) shared = openDraft.preamble;
      text = // A name or a day is no part of what there is to do.
        (
          meaningfulText(
            settles ? [openDraft.itemText] : [...earlier, words],
          ) ||
          words ||
          openDraft.itemText
        ).slice(0, VEO_AGENT_LIMITS.textMax);
      follow = {
        asked: openDraft.questionsAsked ?? 1,
        // Words that meant nothing said nothing about what to make.
        intent: openDraft.understanding?.meaningless
          ? undefined
          : openDraft.understanding?.intent,
        report: openDraft.understanding?.report ?? false,
        toSupport: openDraft.understanding?.toSupport,
        chosen: openDraft.chosen,
        ...(settles && answering
          ? { answer: { awaiting: answering, text: words } }
          : {}),
        reply: {
          question: (open.question as VeoAgentQuestion | null)?.text ?? "",
          text: words,
        },
      };
      if (helped) {
        // They said what is still wrong: it is not asked again.
        text = words;
        follow.asked = MAX_QUESTIONS;
        follow.intent = "support";
        follow.toSupport = true;
        follow.content = helpTranscript(
          helped.itemText,
          helped.help?.answered ?? "",
          words || undefined,
        );
      }
      // The files sent with the first message stay with the request.
      if (openDraft.itemIndex === 0) {
        earlierSeqs = [Number(open.source_seq), ...extraSeqsOf(openDraft)];
      }
    }
    // A recording nobody could listen to is kept with the question it answers.
    if (
      open &&
      !follow &&
      !words &&
      openDraft?.kind === "ask" &&
      openDraft.awaiting === "details" &&
      message.attachments.length > 0
    ) {
      const kept = extraSeqsOf(openDraft);
      if (!kept.includes(seq)) {
        await tryChange(open, {
          draft: { ...openDraft, extraSeqs: [...kept, seq] },
        });
      }
      await audit({ userId, roomId, sourceSeq: seq, action: "needs_caption" });
      say(
        `${unheard(heard.problem)} Please type your answer. I kept the recording for the team.`,
        `caption-${roomId}-${seq}`,
      );
      return;
    }
    // A new message about something else leaves the old question behind. One
    // that could not be heard does not: the answer may still be typed.
    // Its buttons may be used on another device before the answer is saved:
    // that request then goes its own way, and these words are read again by
    // themselves.
    if (open && (follow || !(heard.problem && !words))) out.closes = open;

    // Typed words, or a voice message that was heard, may be about a file
    // sent just before them.
    const wordsOnly =
      message.attachments.length === 0 ||
      (heard.said.length > 0 &&
        message.attachments.every((file) => file.kind === "audio"));
    const [source, ...moreFiles] =
      !follow && words && wordsOnly
        ? await filesWaitingForWords(userId, message)
        : [];
    let turn: Turn = {
      ...(await turnOf(userId, source ?? message, text, out)),
      wordsSeq: seq,
      page:
        (follow && openDraft ? pageIn(openDraft) : undefined) ??
        pageOf(job.from_page) ??
        undefined,
      wordSeqs:
        follow && openDraft?.kind === "ask"
          ? [...(openDraft.wordSeqs ?? [Number(open!.source_seq)]), ...seqs]
          : seqs,
    };
    if (source) {
      turn = await withFilesOf(turn, [
        ...moreFiles.map((file) => file.seq),
        ...(message.attachments.length > 0 ? [seq] : []),
      ]);
      // Asking for the words was the first question.
      follow = { asked: 1 };
    }
    turn = await withFilesOf(turn, earlierSeqs);
    if (about?.type === "team_message" && !follow) {
      // An answer to the team is never asked "do you want to send this?".
      turn.answers = about;
      follow = { asked: MAX_QUESTIONS, intent: "support" };
    }
    // Files are not sent to the AI: one without words needs a caption.
    if (!text.trim()) {
      await audit({
        userId,
        roomId,
        sourceSeq: seq,
        action: "needs_caption",
      });
      // Several photos in a row are asked about once.
      if (
        !heard.problem &&
        (await filesWaitingForWords(userId, message)).length > 0
      ) {
        return;
      }
      say(
        `${unheard(heard.problem)} Tell me in a few words what this is about${turn.isTeam ? " and who it's for" : ""}.`,
        `caption-${roomId}-${seq}`,
      );
      return;
    }
    const chatId = `chat-${roomId}-${seq}`;
    // A reply is one request, even when it lists the steps.
    const read = await planAll(
      turn,
      follow?.reply
        ? { preamble: shared, items: [text.trim()], truncated: false }
        : await itemsOf(turn, job, text),
      follow,
      chatId,
    );
    if (!read) {
      // About something else: the old question is closed with nothing made,
      // and these words are read on their own.
      turn = {
        ...(await turnOf(userId, message, words, out)),
        wordsSeq: seq,
        wordSeqs: seqs,
        page: pageOf(job.from_page) ?? undefined,
      };
      await planAll(turn, await itemsOf(turn, job, words), undefined, chatId);
    }
  }

  /**
   * The chat's hook: only a person's message in their own agent chat. A
   * "quick" one, short and part of no list or order, waits a moment for more.
   */
  async function saveJob(
    trx: DatabaseExecutor,
    message: ChatMessageSaving,
  ): Promise<"quick" | "now" | false> {
    if (message.senderId === VEO_AGENT_USER_ID) {
      await assertMaySpeak(trx, message);
      return false;
    }
    await keepTeamChatPrivate(trx, message.roomId, message.senderId);
    if (!config.VEO_AGENT_ENABLED) return false;
    const { body } = message;
    const quick =
      !message.hasFiles &&
      !message.isReply &&
      body.length <= QUICK_CHARS &&
      !simpleTopic(body) &&
      !isOnlyEmoji(body) &&
      !isCommand(body) &&
      !hasList(body);
    if (!(await jobs.enqueue(trx, { ...message, quick }))) {
      await tellWhoAnswers(trx, message);
      return false;
    }
    return quick ? "quick" : "now";
  }

  /** The chat's hook for a message that was edited or deleted. */
  const messageChanged = async (
    trx: DatabaseExecutor,
    message: { roomId: string; seq: number; senderId: string },
  ) =>
    // The agent changes its own messages as their cards change.
    message.senderId !== VEO_AGENT_USER_ID &&
    (await jobs.readAgain(trx, message));

  /** The written texts of an answer that is complete but not saved yet. */
  async function addTexts(
    userId: string,
    roomId: string,
    seq: number,
    since: number,
    out: Answer,
  ) {
    if (out.cards.length === 0) return;
    const isTeam = await tasks.isTeamMember(userId);
    const trial = await writeTexts(
      { userId, roomId, seq, since, isTeam },
      out.cards.map((one) => one.card),
    );
    if (trial) out.trials.push(trial);
  }

  /**
   * Reads one message and answers it. A server may stop at any point: until
   * the answer is saved nothing of it is seen, and after that it is only
   * written into the chat, where nothing is written twice.
   */
  async function readJob(job: HeldJob) {
    let trials: Answer["trials"] = [];
    if (!job.answered_at) {
      for (let tries = 1; ; tries += 1) {
        const out = newAnswer();
        const since = Date.now();
        await (job.changes > 0 ? readChanged : readTurn)(job, out);
        await addTexts(
          job.user_id,
          job.room_id,
          Number(job.source_seq),
          since,
          out,
        );
        const saved = await jobs.saveAnswer(database, out, job);
        // "stale": the worker puts it back in the line.
        if (saved === "lost" || saved === "stale") return;
        trials = out.trials;
        if (saved !== "changed") break;
        if (tries >= 3) throw conflict("This keeps changing.");
      }
    }
    const answer = await jobs.readAnswer(database, job.id);
    if (!answer) return;
    // Saved before a restart: an admin may have taken the answer back since.
    if (job.answered_at) {
      for (const reply of answer.replies) {
        if (
          reply.help &&
          !(await isStillApproved(database, reply.help, reply.body))
        ) {
          reply.body = `I had an answer for this, but the team is changing it. If it is urgent, write to them here: ${supportForm()}`;
        }
      }
    }
    if (answer.closed) await showCard(answer.closed);
    for (const reply of answer.replies) {
      if (reply.first) await writeReply(job.room_id, reply, job);
    }
    for (const card of answer.cards) {
      if (card.message_seq === null) await writeCard(card, job);
      else if (job.changes > 0) await showCard(card);
    }
    for (const reply of answer.replies) {
      if (!reply.first) await writeReply(job.room_id, reply, job);
    }
    // Nobody waits for these, not even the chat's next message.
    for (const trial of trials) {
      void trial().catch((error) => {
        logger.warn({ err: error }, "veo-agent trial failed");
      });
    }
  }

  /** Nothing worked: say so, with a way to the team that needs no AI. */
  async function giveUpOnJob(job: HeldJob) {
    const seq = Number(job.source_seq);
    await writeReply(
      job.room_id,
      replyOf(
        `failed-${job.room_id}-${seq}`,
        seq,
        `Something went wrong and I couldn't read that. Send it again, or write to the team here: ${supportForm()}`,
      ),
      job,
    );
  }

  // ------------------------------------------------------------- the API

  async function canUse(userId: string) {
    return (
      config.VEO_AGENT_ENABLED &&
      (await chat.canUseAssistant(userId, VEO_AGENT_USER_ID))
    );
  }

  function suggestionsFor(isTeam: boolean, canMessage: boolean) {
    const problem = {
      id: "problem",
      label: "Report a problem",
      text: "I have a problem: ",
    };
    return isTeam
      ? [
          { id: "task", label: "Make a task", text: "Task for me: " },
          ...(canMessage
            ? [{ id: "message", label: "Message a learner", text: "Tell " }]
            : []),
          problem,
        ]
      : [
          problem,
          {
            id: "idea",
            label: "Suggest a feature",
            text: "I have a feature idea: ",
          },
          { id: "tickets", label: "My tickets", text: "Show my tickets" },
        ];
  }

  async function info(userId: string): Promise<VeoAgentInfoResponse> {
    const available = await canUse(userId);
    const canMakeTasks = available && (await tasks.isTeamMember(userId));
    const conversation = available
      ? await repo.findConversationByUser(database, userId)
      : null;
    const agent = available
      ? await findUserById(database, VEO_AGENT_USER_ID)
      : undefined;
    const answers = conversation?.taken_by
      ? await findUserById(database, conversation.taken_by)
      : undefined;
    return {
      available,
      agent: agent
        ? {
            userId: VEO_AGENT_USER_ID,
            name: agent.display_name ?? "Veo",
            avatarUrl: agent.avatar_data_url ?? null,
          }
        : null,
      canEditProfile: available && (await canEditVeoAgent(database, userId)),
      canDraftReplies: available && (await replyDrafts.isOnFor(userId)),
      roomId: conversation?.room_id ?? null,
      noticeSeen: canMakeTasks ? null : Boolean(conversation?.staff_from_seq),
      takenOver: conversation?.taken_at
        ? { name: answers?.display_name ?? null }
        : null,
      canMakeTasks,
      ready: available && (await ai.decisionsReady()),
      suggestions: available
        ? suggestionsFor(
            canMakeTasks,
            canMakeTasks && (await chat.isChatStaff(userId)),
          )
        : [],
    };
  }

  async function openConversation(userId: string, noticeSeen = false) {
    if (!(await canUse(userId))) {
      throw httpError(
        404,
        "VEO_AGENT_UNAVAILABLE",
        "The agent is not available.",
      );
    }
    const { roomId, created } = await chat.openConversation(
      userId,
      VEO_AGENT_USER_ID,
    );
    await repo.insertConversation(database, { roomId, userId });
    if (noticeSeen && !(await tasks.isTeamMember(userId))) {
      await noteNotice(database, roomId, userId);
    }
    if (created) {
      await chat
        .send(VEO_AGENT_USER_ID, roomId, {
          clientId: stableId(`welcome-${roomId}`),
          body: welcomeText(
            await listenerOf(userId),
            await veoAgentName(database),
          ),
        })
        .catch((error) => {
          logger.warn({ err: error }, "veo-agent welcome failed");
        });
    }
    return { roomId };
  }

  /** Theirs, and still something they may see. */
  async function assertMine(
    userId: string,
    row: ProposalRow | undefined,
  ): Promise<ProposalRow> {
    if (!row || row.user_id !== userId) throw notFound();
    if (isTeamOnly(row) && !(await tasks.isTeamMember(userId))) {
      throw notFound();
    }
    return row;
  }

  const ownCard = async (userId: string, cardId: string) =>
    await assertMine(userId, await repo.findProposal(database, cardId));

  /** One to act on: not while a team member answers in this chat. */
  async function workingCard(userId: string, cardId: string) {
    const row = await ownCard(userId, cardId);
    if (row.state !== "confirmed") await assertNotTaken(database, row.room_id);
    return row;
  }

  async function viewer(userId: string) {
    const [isTeam, isSupport] = await Promise.all([
      tasks.isTeamMember(userId),
      support.canManage(userId),
    ]);
    return { isTeam, isSupport };
  }

  async function listCards(userId: string, roomId: string) {
    const conversation = await repo.findConversationByRoom(database, roomId);
    if (!conversation || conversation.user_id !== userId) throw notFound();
    const rows = await repo.listProposals(database, roomId, 100);
    const who = await viewer(userId);
    return {
      cards: rows
        .filter((row) => (who.isTeam || !isTeamOnly(row)) && !isHelpDone(row))
        .map((row) => presentCard(row, who)),
    };
  }

  async function getCard(userId: string, cardId: string) {
    const row = await ownCard(userId, cardId);
    return { card: presentCard(row, await viewer(userId)) };
  }

  async function respond(userId: string, row: ProposalRow) {
    return { card: presentCard(row, await viewer(userId)) };
  }

  /** The person deleted a message this card's words come from. */
  async function wordsDeleted(row: ProposalRow): Promise<boolean> {
    const seqs = storedDraftOf(row)?.wordSeqs ?? [Number(row.source_seq)];
    for (const seq of seqs) {
      if (!(await readMessage(row.room_id, seq))) return true;
    }
    return false;
  }

  async function cancel(userId: string, cardId: string) {
    const row = await workingCard(userId, cardId);
    if (row.state === "cancelled") return respond(userId, row);
    if (row.state !== "pending" && row.state !== "needs_input") {
      throw conflict("This can no longer be cancelled.");
    }
    const done = await change(row, { state: "cancelled", question: null });
    await audit({
      userId,
      roomId: row.room_id,
      proposalId: row.id,
      action: "cancel",
    });
    return respond(userId, done);
  }

  /** "Keep together": what one message was split into is one request. */
  async function keepTogether(userId: string, cardId: string) {
    const row = await workingCard(userId, cardId);
    const since = (hours: number) =>
      repo.countTurnsSince(
        database,
        userId,
        new Date(now().getTime() - hours * 3_600_000),
      );
    if ((await since(1)) >= config.VEO_AGENT_TURNS_PER_HOUR) {
      throw httpError(
        429,
        "VEO_AGENT_LIMIT",
        "You've sent me a lot in the last hour. Please try again a little later.",
      );
    }
    if ((await since(24)) >= config.VEO_AGENT_TURNS_PER_DAY) {
      throw httpError(
        429,
        "VEO_AGENT_LIMIT",
        "That's the most I can read for you today. Please try again tomorrow.",
      );
    }
    if (!row.job_id || !(await jobs.keepTogether(database, row.job_id))) {
      throw conflict("These can no longer be put together.");
    }
    await audit({
      userId,
      roomId: row.room_id,
      proposalId: row.id,
      sourceSeq: Number(row.source_seq),
      action: "keep_together",
    });
    deps.wake?.();
    return respond(userId, row);
  }

  /** "Different problem": the words become a new ticket, once they say it. */
  async function asNewTicket(row: ProposalRow, body: VeoAgentEditRequest) {
    const draft = storedDraftOf(row);
    if (
      draft?.kind !== "ticket" ||
      !draft.target ||
      Object.keys(body).length !== 1
    ) {
      throw conflict("This is a new ticket already.");
    }
    const { target: _dropped, instead, ...rest } = draft;
    const seqs = {
      ...(draft.extraSeqs ? { extraSeqs: draft.extraSeqs } : {}),
      ...(draft.wordSeqs ? { wordSeqs: draft.wordSeqs } : {}),
      ...(draft.page ? { page: draft.page } : {}),
      ...(draft.group ? { group: draft.group } : {}),
    };
    if (saysStill(draft.content)) {
      const { ask, question } = askWhatIsWrong(draft.content, 1);
      return await change(row, {
        kind: "ask",
        state: "needs_input",
        draft: { ...ask, ...seqs },
        question,
      });
    }
    return await change(row, {
      draft: {
        ...rest,
        ticketKind: "problem",
        category: "other",
        unsure: ["category"],
        ...(instead ? { ...instead, unsure: [] } : {}),
        title: makeTitle(draft.content) || "Request",
      } satisfies StoredTicket,
    });
  }

  async function edit(
    userId: string,
    cardId: string,
    body: VeoAgentEditRequest,
  ) {
    const row = await workingCard(userId, cardId);
    if (row.state !== "pending")
      throw conflict("This can no longer be edited.");
    const draft = storedDraftOf(row);
    if (!draft || draft.kind === "ask") throw conflict("Nothing to edit yet.");
    const next: StoredTask | StoredTicket | StoredMessage =
      structuredClone(draft);
    if (body.newTicket) {
      return await respond(userId, await asNewTicket(row, body));
    }
    if (next.kind === "message" && body.ticketId !== undefined) {
      if (
        Object.keys(body).length !== 1 ||
        (body.ticketId !== null &&
          !next.tickets?.some((one) => one.id === body.ticketId))
      ) {
        throw httpError(400, "VEO_AGENT_EDIT_INVALID", "Pick one of these.");
      }
      next.ticketId = body.ticketId;
    } else if (next.kind === "message") {
      const text = body.description?.trim();
      if (
        Object.keys(body).length !== 1 ||
        !text ||
        text.length > VEO_AGENT_LIMITS.messageMax
      ) {
        throw httpError(
          400,
          "VEO_AGENT_EDIT_INVALID",
          `Write a message of up to ${VEO_AGENT_LIMITS.messageMax} characters.`,
        );
      }
      next.text = text;
    } else if (next.kind === "task") {
      if (body.title !== undefined) next.title = body.title;
      if (body.description !== undefined) next.description = body.description;
      if (body.priority !== undefined) next.priority = body.priority;
      if (body.dueOn !== undefined) {
        assertRealDay(body.dueOn);
        next.dueOn = body.dueOn;
      }
      if (body.category !== undefined) {
        if (!(taskCategories as readonly string[]).includes(body.category)) {
          throw httpError(
            400,
            "TASK_CATEGORY_INVALID",
            "Pick a task category.",
          );
        }
        next.category = body.category as StoredTask["category"];
        // Nobody was named: it goes to the owner of the area it is in now.
        if (next.auto && body.assigneeId === undefined) {
          Object.assign(next, await planner.ownerOf(next.category));
        }
      }
      if (body.dueOn !== undefined) {
        next.chosen = { ...next.chosen, dueOn: body.dueOn };
      }
      if (body.assigneeId !== undefined) {
        delete next.auto;
        if (body.assigneeId === null) next.assignee = null;
        else {
          const [person] = await tasks.assignable([body.assigneeId]);
          if (!person) {
            throw httpError(
              400,
              "TASK_ASSIGNEE_INVALID",
              "Pick someone on the team.",
            );
          }
          next.assignee = person;
        }
        next.chosen = { ...next.chosen, assignee: next.assignee };
      }
      next.unsure = next.unsure.filter(
        (one) =>
          !(one === "category" && body.category !== undefined) &&
          !(one === "priority" && body.priority !== undefined) &&
          !(one === "assignee" && body.assigneeId !== undefined) &&
          !(one === "dueOn" && body.dueOn !== undefined),
      );
      next.duplicate = await planner.similar(userId, next.assignee, next.title);
    } else {
      if (
        body.title !== undefined ||
        body.assigneeId !== undefined ||
        body.dueOn !== undefined ||
        body.ticketId !== undefined ||
        // A ticket that is there keeps its type.
        (next.target && Object.keys(body).some((key) => key !== "description"))
      ) {
        throw httpError(
          400,
          "VEO_AGENT_EDIT_INVALID",
          "A support ticket only has a description and a category.",
        );
      }
      if (body.description !== undefined) {
        if (body.description.trim() && isNoise(body.description)) {
          throw httpError(
            400,
            "VEO_AGENT_EDIT_INVALID",
            "Write in a few words what the problem is.",
          );
        }
        next.content = body.description.trim() || next.content;
        if (!next.target) {
          // The written texts were about other words.
          next.title = makeTitle(next.content) || next.title;
          delete next.titleWritten;
          delete next.summary;
        }
      }
      if (body.category !== undefined) {
        // The type says which it is: a report or feedback.
        const category = supportTicketCategorySchema.safeParse(body.category);
        if (!category.success) {
          throw httpError(
            400,
            "SUPPORT_CATEGORY_INVALID",
            "That category does not fit.",
          );
        }
        next.category = category.data;
        next.ticketKind = (
          supportFeedbackCategories as readonly string[]
        ).includes(category.data)
          ? "feedback"
          : "problem";
        // A report has a priority; feedback's is not used.
        next.priority ??= "medium";
      }
      if (body.priority !== undefined) next.priority = body.priority;
      next.unsure = next.unsure.filter(
        (one) =>
          !(one === "category" && body.category !== undefined) &&
          !(one === "priority" && body.priority !== undefined),
      );
    }
    const done = await change(row, { draft: next });
    await audit({
      userId,
      roomId: row.room_id,
      proposalId: row.id,
      action: "edit",
      detail: { fields: Object.keys(body) },
    });
    return respond(userId, done);
  }

  /** The card becomes what came of a button. */
  async function changeTo(
    turn: Turn,
    row: ProposalRow,
    outcome: Outcome,
    extra: object,
  ) {
    if (outcome.type === "chat") {
      return await change(row, { state: "cancelled", question: null });
    }
    const card: { draft: StoredDraft; question: VeoAgentQuestion | null } =
      outcome.type === "draft"
        ? { draft: { ...outcome.draft, ...extra }, question: null }
        : { draft: { ...outcome.ask, ...extra }, question: outcome.question };
    const { userId, roomId, seq, isTeam } = turn;
    const trial = await writeTexts(
      { userId, roomId, seq, since: Date.now(), isTeam },
      [card],
    );
    const done = await change(row, {
      kind: card.draft.kind,
      state: outcome.type === "draft" ? "pending" : "needs_input",
      ...card,
    });
    void trial?.().catch((error) => {
      logger.warn({ err: error }, "veo-agent trial failed");
    });
    return done;
  }

  /** The person pressed one of a question's buttons. */
  async function answer(userId: string, cardId: string, optionId: string) {
    const row = await workingCard(userId, cardId);
    const ask = storedDraftOf(row);
    if (row.state !== "needs_input" || ask?.kind !== "ask") {
      throw conflict("This was already answered.");
    }
    const question = row.question as VeoAgentQuestion | null;
    if (!question?.options.some((option) => option.id === optionId)) {
      // Answered on another device: this is its next question, to be written.
      if (!question?.options.length) {
        throw conflict("This was already answered.");
      }
      throw httpError(
        400,
        "VEO_AGENT_ANSWER_INVALID",
        "Pick one of the choices.",
      );
    }
    await audit({
      userId,
      roomId: row.room_id,
      proposalId: row.id,
      action: "answer",
      detail: {
        awaiting: ask.awaiting,
        ...(ask.help ? { help: ask.help.id, solved: optionId } : {}),
      },
    });
    if (optionId === "none") {
      return respond(
        userId,
        await change(row, { state: "cancelled", question: null }),
      );
    }
    if (ask.help && optionId === "solved") {
      return respond(
        userId,
        await change(row, {
          state: "cancelled",
          question: null,
          draft: { ...ask, help: { ...ask.help, solved: true } },
        }),
      );
    }
    const message = await readMessage(row.room_id, Number(row.source_seq));
    if (!message || (await wordsDeleted(row))) {
      throw conflict("That message is gone.");
    }
    const extraSeqs = extraSeqsOf(ask);
    const turn = await withFilesOf(
      await turnOf(userId, message, message.body, newAnswer()),
      extraSeqs,
    );
    const extra = {
      ...(extraSeqs.length > 0 ? { extraSeqs } : {}),
      ...(ask.wordSeqs ? { wordSeqs: ask.wordSeqs } : {}),
      ...(ask.page ? { page: ask.page } : {}),
      ...(ask.group ? { group: ask.group } : {}),
    };
    if (ask.awaiting === "ticket" || ask.awaiting === "help") {
      const target = ask.tickets?.find((one) => one.id === optionId);
      const next = ask.help
        ? await stillStuck(turn, ask)
        : target
          ? toTicket(target, ask.itemText, turn.attachments.length)
          : askWhatIsWrong(ask.itemText, (ask.questionsAsked ?? 1) + 1);
      return respond(userId, await changeTo(turn, row, next, extra));
    }
    const item = {
      text: ask.itemText,
      preamble: ask.preamble,
      index: ask.itemIndex,
      first: ask.itemIndex === 0,
    };
    let u = ask.understanding;
    let chosen: Chosen = { ...ask.chosen };
    if (ask.awaiting === "intent" && u) {
      if (
        optionId !== "task" &&
        optionId !== "support" &&
        optionId !== "message"
      ) {
        throw httpError(
          400,
          "VEO_AGENT_ANSWER_INVALID",
          "Pick one of the choices.",
        );
      }
      if (
        (optionId === "task" && !turn.isTeam) ||
        (optionId === "message" && !turn.canMessage)
      ) {
        throw httpError(403, "VEO_AGENT_FORBIDDEN", "You can't do that.");
      }
      u = {
        ...u,
        intent: optionId,
        ...(optionId === "support" ? { toSupport: true } : {}),
      };
    } else if (u && ask.awaiting === "due_date") {
      chosen = { ...chosen, dueOn: optionId === "no_date" ? null : optionId };
      u = { ...u, intent: "task" };
    } else if (u && ask.awaiting !== "recipient") {
      chosen = {
        ...chosen,
        assignee:
          optionId === "me"
            ? selfOf(turn)
            : optionId === "area"
              ? "area"
              : (ask.people.find((person) => person.id === optionId) ?? null),
      };
      u = { ...u, intent: "task" };
    }
    if (!u) throw conflict("This was already answered.");
    const recipient = ask.people.find((person) => person.id === optionId);
    // "Send to support" says where it goes, not what it is about.
    const needed =
      ask.awaiting === "intent" && u.intent !== "message"
        ? missing(item, withReach(u, u.reach ?? null), ask.questionsAsked ?? 1)
        : null;
    if (needed === "stop") {
      const closed = await change(row, {
        state: "cancelled",
        question: null,
      });
      const seq = Number(row.source_seq);
      await writeReply(row.room_id, notUnderstood(row.room_id, seq)).catch(
        unwritten,
      );
      return respond(userId, closed);
    }
    const outcome = needed
      ? needed
      : ask.awaiting === "recipient"
        ? await resolveMessage(turn, item, u, {
            name: "",
            to: recipient ?? null,
            text: ask.message?.text ?? "",
          })
        : await resolve(turn, item, u, {
            asked: ask.questionsAsked ?? 1,
            chosen,
          });
    return respond(userId, await changeTo(turn, row, outcome, extra));
  }

  /** Reads the message again after the AI could not be used. */
  async function retry(userId: string, cardId: string) {
    const row = await workingCard(userId, cardId);
    const failed = storedDraftOf(row);
    if (row.state !== "failed" || failed?.kind !== "ask") {
      throw conflict("Only a failed request can be tried again.");
    }
    if (row.job_id && (await jobs.isReadingAgain(database, row.job_id))) {
      throw conflict("You changed that message. I'm reading it again.");
    }
    const message = await readMessage(row.room_id, Number(row.source_seq));
    if (!message || (await wordsDeleted(row))) {
      throw conflict("That message is gone.");
    }
    const out = newAnswer();
    out.replaces = row;
    const turn = await withFilesOf(
      {
        ...(await turnOf(userId, message, message.body, out)),
        ...(failed.wordSeqs ? { wordSeqs: failed.wordSeqs } : {}),
        page: failed.page,
      },
      extraSeqsOf(failed),
    );
    await audit({
      userId,
      roomId: row.room_id,
      sourceSeq: Number(row.source_seq),
      action: "retry",
    });
    const since = Date.now();
    const outcome = await planItem(
      turn,
      {
        text: failed.itemText,
        preamble: failed.preamble,
        index: failed.itemIndex,
        first: failed.itemIndex === 0,
      },
      {
        ...(failed.retry as Omit<Follow, "asked"> | undefined),
        asked: failed.questionsAsked ?? 0,
        intent: failed.answering,
      },
    );
    const reply = failed.retry?.reply?.text;
    const isNew = outcome.type === "new_subject";
    if (isNew && reply) {
      // About something else than the question: these words are read on their
      // own, as they are when nothing failed.
      const seq = Number(row.source_seq);
      const own = {
        ...(await turnOf(userId, message, reply, out)),
        wordSeqs: failed.wordSeqs?.filter((one) => one >= seq) ?? [seq],
        page: failed.page,
      };
      await planAll(
        own,
        await itemsOf(own, { keep_together: false }, reply),
        undefined,
        `chat-${row.room_id}-${seq}-${failed.itemIndex}`,
      );
    }
    const { group } = failed;
    if (group && !isNew) {
      for (const { card } of out.cards) {
        card.draft = { ...(card.draft as StoredDraft), group } as StoredDraft;
      }
    }
    await addTexts(userId, row.room_id, Number(row.source_seq), since, out);
    if ("topic" in outcome && outcome.topic) {
      const { topic } = outcome;
      const seq = Number(row.source_seq);
      out.replies.push(
        replyOf(
          `chat-${row.room_id}-${seq}-${failed.itemIndex}`,
          seq,
          await answerFor(topic, userId, await listenerOf(userId)),
        ),
      );
    }
    // Answered in words: nothing takes the card's place, so it ends.
    if (out.cards.length === 0) {
      out.replaces = null;
      out.closes = row;
    }
    const saved = await jobs.saveAnswer(database, out, null);
    if (typeof saved === "string") {
      throw conflict("This is already being tried again.");
    }
    for (const reply of out.replies) {
      await writeReply(row.room_id, reply).catch(unwritten);
    }
    const [again, ...others] = saved;
    if (!again)
      return respond(userId, await showCard(await ownCard(userId, cardId)));
    const shown = await showCard(again);
    for (const other of others) await showCard(other);
    return respond(userId, shown);
  }

  /** The files on the messages of a card that become a ticket. */
  async function cardFiles(row: ProposalRow): Promise<ChatAttachment[]> {
    const draft = storedDraftOf(row);
    const none =
      draft?.kind === "ticket"
        ? draft.attachmentCount === 0
        : draft?.kind !== "ask" || draft.itemIndex !== 0;
    if (!draft || none) return [];
    const sent: ChatAttachment[] = [];
    for (const seq of [Number(row.source_seq), ...extraSeqsOf(draft)]) {
      const message = await readMessage(row.room_id, seq);
      sent.push(...(message?.attachments ?? []));
    }
    return sent;
  }

  /**
   * Copies a card's files to support (its own storage), each on its own: one
   * that cannot be read or is refused is named in `leftOut`, and never keeps
   * the others or the report from getting there.
   */
  async function ticketFiles(
    userId: string,
    row: ProposalRow,
    most = SUPPORT_ATTACHMENTS_PER_MESSAGE,
  ): Promise<TicketFiles> {
    const files: TicketFiles = { stored: [], leftOut: [] };
    const sent = await cardFiles(row);
    if (sent.length === 0) return files;
    // Their roles: a team member's files are never held back.
    const roles = await listUserRoleNames(database, userId);
    for (const [index, file] of sent.entries()) {
      if (index >= most) {
        files.leftOut.push(file.name);
        continue;
      }
      try {
        const opened = await chat.openFile(
          VEO_AGENT_USER_ID,
          row.room_id,
          file.id,
          SUPPORT_ATTACHMENT_MAX_BYTES,
        );
        if (!opened) {
          files.leftOut.push(file.name);
          continue;
        }
        const stored = await support.uploadAttachment(
          userId,
          {
            filename: opened.name,
            mimetype: opened.mimeType,
            stream: opened.stream,
            isTruncated: () => false,
            dimensions: () => ({ width: null, height: null }),
          },
          roles,
        );
        files.stored.push({ id: stored.id, name: file.name });
      } catch (error) {
        files.leftOut.push(file.name);
        // Never the file's name: it may hold personal details.
        logger.warn(
          { code: errorCode(error) },
          "veo-agent could not copy a file to support",
        );
      }
    }
    return files;
  }

  /** Copies no ticket took: gone at once, so they use up no allowance. */
  const discardCopies = async (userId: string, files: TicketFiles) =>
    await support
      .discardUploads(
        userId,
        files.stored.map((file) => file.id),
      )
      .catch((error) =>
        logger.warn({ err: error }, "veo-agent could not remove unused copies"),
      );

  /**
   * The confirm button: makes it, as the person, through their own service.
   * What is made and its card are saved in one transaction, so pressing
   * twice, two devices, or trying again after a crash or an error make one.
   */
  /** `seen`: the version of the card they pressed the button on. */
  async function confirm(userId: string, cardId: string, seen?: number) {
    const card = await workingCard(userId, cardId);
    const waiting = storedDraftOf(card);
    if (card.state === "pending" && (await wordsDeleted(card))) {
      // Deleted for everyone: nothing of it is sent.
      await tryChange(card, { state: "cancelled", question: null });
      throw conflict("You deleted that message, so I didn't send anything.");
    }
    // Copied before the transaction: a slow file must not hold it open.
    const files: TicketFiles =
      card.state === "pending" && waiting?.kind === "ticket"
        ? await ticketFiles(userId, card)
        : { stored: [], leftOut: [] };
    let making = false;
    let done: ProposalRow;
    try {
      done = await database.transaction().execute(async (trx) => {
        if (card.state !== "confirmed") {
          await assertNotTaken(trx, card.room_id, { hold: true });
        }
        const row = await assertMine(
          userId,
          await repo.lockProposal(trx, cardId),
        );
        if (row.state === "confirmed") return row;
        const draft = storedDraftOf(row);
        if (row.state !== "pending" || !draft || draft.kind === "ask") {
          throw conflict("This can no longer be confirmed.");
        }
        if (row.job_id && (await jobs.isReadingAgain(trx, row.job_id))) {
          throw conflict("You changed that message. Look at this again.");
        }
        // Not what they saw, or not what its files were copied for.
        if (
          row.version !== (seen ?? card.version) ||
          row.version !== card.version
        ) {
          throw conflict("This has just changed. Look at it again.");
        }
        making = true;
        const result =
          draft.kind === "task"
            ? await makeTask(trx, userId, row, draft)
            : draft.kind === "ticket"
              ? await makeTicket(trx, userId, row.id, draft, files)
              : await sendMessage(userId, row, draft);
        const saved = await repo.updateProposal(trx, row.id, {
          state: "confirmed",
          result,
          confirmedAt: now(),
          ...(draft.kind === "ticket" && result?.routing
            ? { draft: { ...draft, routing: result.routing } }
            : {}),
        });
        return saved!;
      });
    } catch (error) {
      await discardCopies(userId, files);
      if (errorCode(error) === "SUPPORT_TICKET_CHANGED") {
        await showTicketAsItIs(userId, card);
      }
      if (errorCode(error) === OWNER_CHANGED && waiting?.kind === "task") {
        const owner = await planner.ownerOf(waiting.category);
        await tryChange(card, { draft: { ...waiting, ...owner } });
      }
      if (making) {
        await audit({
          userId,
          roomId: null,
          proposalId: cardId,
          action: "confirm",
          ok: false,
          errorCode: errorCode(error),
        });
      }
      throw error;
    }
    // Copied for nothing when another device confirmed first.
    if (!making) await discardCopies(userId, files);
    if (making) {
      const result = resultOf(done.result);
      const made = storedDraftOf(done);
      if (result && made?.kind === "task" && bringsFiles(made)) {
        // The task is there: a chat that is told late shows it on its next load.
        await tasks.announceCreated(userId, result.ref).catch(unwritten);
      }
      await audit({
        userId,
        roomId: done.room_id,
        proposalId: done.id,
        action: "confirm",
        detail: {
          kind: done.kind,
          id: result?.id,
          leftOutFiles: result?.leftOutFiles?.length,
        },
      });
    }
    return respond(userId, await showCard(done));
  }

  const sentTicketOf = (row: ProposalRow) => {
    const result = resultOf(row.result);
    return row.state === "confirmed" && result?.kind === "ticket"
      ? { id: result.id, number: result.number! }
      : null;
  };

  /** The support form for words that could not be read: their own words. */
  async function supportPrefill(
    userId: string,
    cardId: string,
  ): Promise<VeoAgentSupportPrefill> {
    const row = await ownCard(userId, cardId);
    const draft = storedDraftOf(row);
    const sent = sentTicketOf(row);
    if (sent) return { content: "", page: null, files: [], sent };
    if (row.state !== "failed" || draft?.kind !== "ask") {
      throw conflict(
        "Veo has an answer for this now. Open your chat with Veo.",
      );
    }
    if (await wordsDeleted(row)) throw conflict("You deleted that message.");
    return {
      content: [draft.preamble, draft.itemText]
        .filter((part) => part.trim())
        .join("\n\n"),
      page: draft.page ?? null,
      files: (await cardFiles(row)).map((file) => file.name),
      sent: null,
    };
  }

  /**
   * The support form is sent in place of a card: the ticket and the card's
   * end are saved together, so neither Try again nor sending twice makes
   * another one.
   */
  async function sendSupportForm(
    userId: string,
    cardId: string,
    { ticket, withFiles }: VeoAgentSupportTicketRequest,
  ): Promise<VeoAgentSupportTicketResponse> {
    const card = await ownCard(userId, cardId);
    const own = ticket.attachmentIds ?? [];
    const files: TicketFiles =
      withFiles && !sentTicketOf(card)
        ? await ticketFiles(
            userId,
            card,
            SUPPORT_ATTACHMENTS_PER_MESSAGE - own.length,
          )
        : { stored: [], leftOut: [] };
    let made: { row: ProposalRow; leftOutIds: string[] } | null;
    try {
      made = await database.transaction().execute(async (trx) => {
        const row = await assertMine(
          userId,
          await repo.lockProposal(trx, cardId),
        );
        if (sentTicketOf(row)) return null;
        if (!["failed", "pending", "needs_input"].includes(row.state)) {
          throw conflict("This was already dealt with in your chat with Veo.");
        }
        const attachmentIds = [...own, ...files.stored.map((file) => file.id)];
        const created = await support.createTicketIn(
          trx,
          userId,
          { ...ticket, attachmentIds },
          { withoutMissingFiles: true, veoProposalId: row.id },
        );
        const leftOutFiles = leftOutOf(files, created.attachmentIds);
        const title = makeTitle(ticket.content) || "Request";
        const { page } = storedDraftOf(row) as StoredAsk | StoredTicket;
        const saved = await repo.updateProposal(trx, row.id, {
          kind: "ticket",
          state: "confirmed",
          question: null,
          failureCode: null,
          draft: {
            kind: "ticket",
            ticketKind: ticket.kind,
            category: ticket.category,
            title,
            content: ticket.content,
            priority: "medium",
            unsure: [],
            duplicate: null,
            attachmentCount: created.attachmentIds.length,
            ...(page && ticket.pagePath ? { page } : {}),
            routing: await routingOf(trx, created.assignment),
          } satisfies StoredTicket,
          result: {
            kind: "ticket",
            id: created.id,
            number: created.number,
            title,
            path: `/support/${created.id}`,
            ref: created.id,
            ...(leftOutFiles.length > 0 ? { leftOutFiles } : {}),
          } satisfies StoredResult,
          confirmedAt: now(),
        });
        return {
          row: saved!,
          leftOutIds: own.filter((id) => !created.attachmentIds.includes(id)),
        };
      });
    } catch (error) {
      await discardCopies(userId, files);
      throw error;
    }
    if (!made) {
      await discardCopies(userId, files);
      const sent = sentTicketOf(await ownCard(userId, cardId));
      if (!sent) throw conflict("This has just changed. Look at it again.");
      return { ...sent, leftOutFiles: [] };
    }
    const { row, leftOutIds } = made;
    const result = resultOf(row.result)!;
    await audit({
      userId,
      roomId: row.room_id,
      proposalId: row.id,
      action: "support_form",
      detail: { id: result.id, leftOutFiles: result.leftOutFiles?.length },
    });
    // The ticket is there: a chat that is told late shows it on its next load.
    await showCard(row).catch(unwritten);
    return {
      id: result.id,
      number: result.number!,
      ...(leftOutIds.length > 0 ? { leftOutAttachmentIds: leftOutIds } : {}),
      leftOutFiles: result.leftOutFiles ?? [],
    };
  }

  /** The ticket was resolved or opened meanwhile: they are asked again. */
  async function showTicketAsItIs(userId: string, row: ProposalRow) {
    const draft = storedDraftOf(row);
    if (draft?.kind !== "ticket" || !draft.target) return;
    const { target } = draft;
    const now = (await support.listMine(userId)).tickets.find(
      (one) => one.id === target.id,
    );
    if (!now) return;
    const next = { ...target, reopens: targetOf(now).reopens };
    await tryChange(row, { draft: { ...draft, target: next } });
  }

  async function makeTask(
    trx: Transaction<Database>,
    userId: string,
    row: ProposalRow,
    draft: StoredTask,
  ): Promise<StoredResult & { routing?: undefined }> {
    if (draft.auto) {
      if (!(await planner.stillOwner(trx, draft))) {
        throw httpError(
          409,
          OWNER_CHANGED,
          "Who has this area has just changed. Look at it again.",
        );
      }
    }
    const id = await tasks.createIn(trx, userId, {
      title: draft.title,
      description: draft.description,
      assigneeId: draft.assignee?.id ?? null,
      dueOn: draft.dueOn,
      priority: draft.priority,
      category: draft.category,
      nobodyThere: Boolean(draft.auto) && !draft.assignee,
      ...(bringsFiles(draft)
        ? {
            from: {
              roomId: row.room_id,
              seqs: [Number(row.source_seq), ...extraSeqsOf(draft)],
            },
          }
        : {}),
    });
    return {
      kind: "task",
      id,
      number: Number(id),
      title: draft.title,
      path: `/tasks/${id}`,
      ref: id,
    };
  }

  const leftOutOf = (files: TicketFiles, taken: readonly string[]) => [
    ...files.leftOut,
    ...files.stored
      .filter((file) => !taken.includes(file.id))
      .map((file) => file.name),
  ];

  async function routingOf(
    trx: Transaction<Database>,
    assignment: { assigneeId: string; reason: string } | null,
  ): Promise<StoredTicket["routing"]> {
    if (!assignment) return null;
    const person = await trx
      .selectFrom("users")
      .select("display_name")
      .where("id", "=", assignment.assigneeId)
      .executeTakeFirst();
    return {
      name: person?.display_name ?? "Support",
      reason: assignment.reason,
    };
  }

  async function makeTicket(
    trx: Transaction<Database>,
    userId: string,
    cardId: string,
    draft: StoredTicket,
    files: TicketFiles,
  ): Promise<StoredResult & { routing: StoredTicket["routing"] }> {
    const { target } = draft;
    if (target) {
      const added = await support.addLearnerMessageIn(trx, userId, target.id, {
        content: draft.content,
        attachmentIds: files.stored.map((file) => file.id),
        reopens: target.reopens,
        tell: target.tell,
      });
      const leftOut = leftOutOf(files, added.attachmentIds);
      return {
        kind: "ticket",
        id: target.id,
        number: target.number,
        title: target.title,
        path: `/support/${target.id}`,
        ref: target.id,
        ...(leftOut.length > 0 ? { leftOutFiles: leftOut } : {}),
        routing: null,
      };
    }
    const created = await support.createTicketIn(
      trx,
      userId,
      {
        kind: draft.ticketKind,
        category: draft.category,
        content: ticketContent(draft),
        contactAllowed: true,
        attachmentIds: files.stored.map((file) => file.id),
        pagePath: draft.page?.path ?? null,
        pageLabel: draft.page?.label ?? null,
      },
      {
        priority: draft.ticketKind === "problem" ? draft.priority : null,
        withoutMissingFiles: true,
        tell: draft.tell,
        veoProposalId: cardId,
        ...(draft.titleWritten ? { title: draft.title } : {}),
      },
    );
    const routing = await routingOf(trx, created.assignment);
    const leftOutFiles = leftOutOf(files, created.attachmentIds);
    return {
      kind: "ticket",
      id: created.id,
      number: created.number,
      title: draft.title,
      path: `/support/${created.id}`,
      ref: created.id,
      ...(leftOutFiles.length > 0 ? { leftOutFiles } : {}),
      routing,
    };
  }

  /**
   * Writes to the learner in their own agent chat, as the agent. Sending is
   * not undone, so there is no result to take back.
   */
  async function sendMessage(
    userId: string,
    row: ProposalRow,
    draft: StoredMessage,
  ): Promise<null> {
    if (!(await mayMessage(userId, draft.to.id))) {
      throw httpError(
        403,
        "VEO_AGENT_RECIPIENT_FORBIDDEN",
        "You can't send this person a message.",
      );
    }
    // They may have lost the right to answer the learner's tickets since.
    const ticketId =
      draft.ticketId &&
      (await support.openTicketsOf(userId, draft.to.id)).some(
        (one) => one.id === draft.ticketId,
      )
        ? draft.ticketId
        : null;
    const [who, brand, { roomId }] = await Promise.all([
      database
        .selectFrom("users")
        .select("display_name")
        .where("id", "=", userId)
        .executeTakeFirstOrThrow(),
      createAcademyBrandService({ database }).getBrand(),
      chat.openConversation(draft.to.id, VEO_AGENT_USER_ID),
    ]);
    await repo.insertConversation(database, { roomId, userId: draft.to.id });
    const clientId = stableId(`message-${row.id}`);
    const sent = await speakIf({ type: "person" }, clientId, () =>
      chat.send(VEO_AGENT_USER_ID, roomId, {
        clientId,
        body: teamMessageText(who.display_name, brand.name, draft.text),
      }),
    );
    // What a reply to it is about, and who hears of it.
    await repo.insertTeamMessage(database, {
      roomId,
      seq: sent.message.seq,
      ticketId,
      senderId: userId,
    });
    return null;
  }

  /** Takes back what was just made (within a few minutes). */
  async function undo(userId: string, cardId: string) {
    const row = await ownCard(userId, cardId);
    if (row.state === "undone") return respond(userId, row);
    const result = resultOf(row.result);
    const confirmedAt = row.confirmed_at;
    if (
      row.state !== "confirmed" ||
      !result ||
      !confirmedAt ||
      isAdded(storedDraftOf(row))
    ) {
      throw conflict("There is nothing to undo.");
    }
    if (
      now().getTime() - confirmedAt.getTime() >
      VEO_AGENT_LIMITS.undoMinutes * 60_000
    ) {
      throw httpError(
        409,
        "VEO_AGENT_UNDO_EXPIRED",
        "It's too late to undo this. Open it to change it.",
      );
    }
    try {
      if (result.kind === "task") await tasks.remove(userId, result.ref);
      else await support.withdrawTicket(userId, result.ref);
    } catch (error) {
      await audit({
        userId,
        roomId: row.room_id,
        proposalId: row.id,
        action: "undo",
        ok: false,
        errorCode: errorCode(error),
      });
      throw error;
    }
    const done = await change(row, { state: "undone" });
    await audit({
      userId,
      roomId: row.room_id,
      proposalId: row.id,
      action: "undo",
      detail: { kind: result.kind, id: result.ref },
    });
    return respond(userId, done);
  }

  return {
    saveJob,
    messageChanged,
    readJob,
    giveUpOnJob,
    info,
    openConversation,
    listCards,
    getCard,
    edit,
    answer,
    cancel,
    keepTogether,
    confirm,
    undo,
    retry,
    supportPrefill,
    sendSupportForm,
    draftReply: replyDrafts.draft,
    failureText,
  };
}

export type VeoAgentService = ReturnType<typeof createVeoAgentService>;
export type { VeoAgentCard, StoredDraft };
