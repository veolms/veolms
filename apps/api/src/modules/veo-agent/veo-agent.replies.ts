/**
 * Everything the Veo Agent says in conversation: fixed texts we write. Jev
 * only picks which topic a message is about. Learners see these too, so no
 * text here may mention tasks unless it is for the team only.
 */
import type { SupportTicketStatus, VeoHelpAnswerText } from "@veolms/contracts";

import type {
  AiDecisionAnswer,
  AiDecisionQuestion,
} from "../ai/providers/provider.ts";

/** Below this probability a topic counts as `other`. */
export const SURE_TOPIC = 0.5;

/** What each topic means, as Jev reads it. */
const TOPIC_MEANS = {
  greeting: "They only say hello or ask how you are.",
  thanks: "They thank you, say OK or say goodbye.",
  small_talk: "Small talk or a test that asks for nothing.",
  what_can_you_do: "They ask who you are or what you can do.",
  my_tickets:
    "They ask about the status of their own requests, reports or support tickets.",
  talk_to_human: "They want to talk to a person instead of a bot.",
  my_courses: "How to find or open the courses they joined.",
  lesson_files: "How to download the files or resources of a lesson.",
  certificates: "How to find, download or share their certificates.",
  sign_in: "How to sign in, or a question about the sign-in code (OTP).",
  orders_refunds:
    "Where their purchases and invoices are, or how to ask for a refund.",
  profile: "How to change their name, photo, email or mobile number.",
  other: "A question or request that none of the above covers.",
} as const;

export type Topic = keyof typeof TOPIC_MEANS;

export const topicQuestion: AiDecisionQuestion = {
  type: "choice",
  instructions:
    "If this message is conversation or a question, which of these is it about?",
  options: TOPIC_MEANS,
};

export function pickTopic(answers: Record<string, AiDecisionAnswer>): Topic {
  const answer = answers["topic"];
  if (answer?.type !== "choice") return "other";
  const sure = (answer.probabilities[answer.choice] ?? 0) >= SURE_TOPIC;
  return sure && Object.hasOwn(TOPIC_MEANS, answer.choice)
    ? (answer.choice as Topic)
    : "other";
}

/** Whole messages that mean one thing only: answered without the AI. */
const SIMPLE: Partial<Record<Topic, readonly string[]>> = {
  greeting: [
    ...["hi", "hii", "hello", "hey", "hi there", "hello there", "hi veo"],
    ...["hello veo", "hey veo", "good morning", "good afternoon"],
    ...["good evening", "namaste", "namaskar", "नमस्ते", "नमस्कार", "हेलो"],
  ],
  thanks: [
    ...["thanks", "thank you", "thankyou", "thanks a lot", "thank you so much"],
    ...["thank you very much", "many thanks", "thx", "ty", "thanks veo"],
    ...["shukriya", "dhanyavad", "dhanyawad", "धन्यवाद", "शुक्रिया"],
  ],
  my_tickets: [
    ...["my tickets", "show my tickets", "show my open tickets"],
    ...["my support tickets", "show my support tickets", "ticket status"],
    ...["meri tickets", "meri tickets dikhao", "मेरी टिकट", "मेरे टिकट"],
  ],
  what_can_you_do: [
    ...["what can you do", "who are you", "what are you", "help"],
    ...["aap kya kar sakte ho", "tum kya kar sakte ho", "aap kaun ho"],
  ],
  talk_to_human: [
    ...["talk to a human", "talk to human", "talk to a person"],
    ...["talk to support", "talk to someone", "human", "agent"],
  ],
};
const SIMPLE_TOPIC = new Map(
  Object.entries(SIMPLE).flatMap(([topic, texts]) =>
    texts.map((text) => [text, topic as Topic] as const),
  ),
);

/** Words alone, in small letters: no punctuation, no emoji. */
export const plainWords = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

/** The topic of a message that is exactly one of `SIMPLE`, else null. */
export const simpleTopic = (text: string): Topic | null =>
  SIMPLE_TOPIC.get(plainWords(text)) ?? null;

/** Who is being answered. */
export interface Listener {
  firstName: string;
  isTeam: boolean;
  /** May write to learners through the agent. */
  canMessage: boolean;
}

export const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] ?? "";

const abilities = ({ isTeam, canMessage }: Listener) =>
  isTeam
    ? `I can set up tasks${canMessage ? ", send a message to a learner" : ""} and create support tickets. You confirm before anything happens.`
    : "Tell me about a problem or share an idea and I'll send it to the team.";

export const welcomeText = (who: Listener, name = "Veo") =>
  who.isTeam
    ? `Hi ${who.firstName}, I'm ${name}, your team bot. How may I help you? ${abilities(who)}`
    : `Hi ${who.firstName}, I'm ${name}, your support bot. How may I help you? Tell me about a problem or share an idea. I'll create a support ticket and message you here when it's resolved.`;

const STUCK = "Still stuck? Tell me what happens and I'll send it to the team.";

const HOW_TO: Partial<Record<Topic, (origin: string) => string>> = {
  my_courses: (origin) =>
    `The courses you joined are here: ${origin}/courses/enrolled`,
  lesson_files: (origin) =>
    `Open your course from ${origin}/courses/enrolled. In the lesson list, open the menu on a lesson and choose Resources to download its files.`,
  certificates: (origin) =>
    `The certificates you have earned are here: ${origin}/certificates\nOpen one to download it or share it.`,
  sign_in: (origin) =>
    `Sign in here: ${origin}/login\nEnter your email or mobile number as the page asks, then type the code we send you.`,
  orders_refunds: (origin) =>
    `Your purchases and invoices are here: ${origin}/purchase-history\nTo ask for a refund, open the menu on the purchase and choose Request refund. If it is greyed out, tap it to see why.`,
  profile: (origin) =>
    `You can change your name, photo, email and mobile number here: ${origin}/settings/profile`,
};

/** Built-in how-to answers: not used where approved help answers are. */
export const isHowTo = (topic: Topic) => HOW_TO[topic] !== undefined;

const STARTER_QUESTIONS: Partial<Record<Topic, string>> = {
  my_courses: "Where do I find or open the courses I joined?",
  lesson_files: "How do I download the files or resources of a lesson?",
  certificates: "Where is my certificate? How do I download or share it?",
  sign_in: "How do I sign in? How does the sign-in code (OTP) work?",
  orders_refunds:
    "Where are my purchases and invoices? How do I ask for a refund?",
  profile: "How do I change my name, photo, email or mobile number?",
};

/** The built-in answers as drafts for an admin to read and approve. */
export const HOW_TO_STARTERS = (origin: string): VeoHelpAnswerText[] =>
  Object.entries(STARTER_QUESTIONS).map(([topic, question]) => ({
    question,
    en: HOW_TO[topic as Topic]!(origin),
    hi: null,
    hinglish: null,
  }));

/**
 * The fixed reply for a topic; null for `my_tickets` (it needs the list)
 * and `other` (it is offered to the team).
 */
export function topicReply(
  topic: Topic,
  who: Listener,
  origin: string,
): string | null {
  switch (topic) {
    case "greeting":
      return `Hi ${who.firstName}, how may I help you?\n${abilities(who)}`;
    case "thanks":
      return "You're welcome. I'm here if you need anything else.";
    case "small_talk":
      return "I'm a bot, so I'm not much for small talk, but I'm happy to help. What do you need?";
    case "what_can_you_do":
      return `I'm a bot. ${abilities(who)} I can also show your open support tickets.`;
    case "talk_to_human":
      return "I'm a bot, but the team reads every support ticket. Tell me what you need help with and I'll send it to them.";
    default: {
      const answer = HOW_TO[topic]?.(origin);
      return answer ? `${answer}\n\n${STUCK}` : null;
    }
  }
}

export const UNKNOWN_QUESTION =
  "I don't have an answer for that. Shall I send it to the team?";

/** A ticket's status, in the learner's words (as the support pages say it). */
const STATUS_WORDS: Record<SupportTicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  waiting: "Waiting on you",
  resolved: "Resolved",
  new: "Sent",
  reviewed: "Read by the team",
  planned: "Planned",
};

export function ticketsReply(
  tickets: ReadonlyArray<{
    id: string;
    number: number;
    title: string;
    status: SupportTicketStatus;
  }>,
  origin: string,
): string {
  const open = tickets
    .filter(({ status }) => status !== "resolved" && status !== "planned")
    .slice(0, 5);
  if (open.length === 0) return "You have no open support tickets.";
  return [
    "Your latest open support tickets:",
    ...open.map(
      (ticket) =>
        `#${ticket.number} ${ticket.title} (${STATUS_WORDS[ticket.status]})\n${origin}/support/${ticket.id}`,
    ),
  ].join("\n");
}
