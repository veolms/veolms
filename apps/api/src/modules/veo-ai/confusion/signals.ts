/**
 * The signals behind a lecture's confusion summary, shaped for one AI call:
 * what learners wrote under the lecture (names removed, cut to size) and
 * how they answered its quiz. Pure functions; the repository reads the rows.
 */
import crypto from "node:crypto";
import type { LiveQuizQuestion } from "../context/lesson-quiz.repository.ts";
import type { LessonComment } from "./confusion.repository.ts";
import { scrubLearnerText } from "./scrub.ts";

export const CONFUSION = {
  /** A summary older than this is built again. */
  staleDays: 14,
  /** So is one the lecture has this many new comments since. */
  newComments: 5,
  /** Fewer comments than this (and no quiz results) make no summary. */
  minComments: 3,
  maxConcepts: 6,
  /** Each title, comment and reply is cut to this. */
  maxCommentChars: 600,
  /** Comments stop being added once this much text is in. */
  maxTotalChars: 12_000,
  /** The most threads read for one lecture, most engaged first. */
  fetchLimit: 200,
  /** A quiz question counts once this many learners answered it. */
  minAnswers: 5,
  maxQuestions: 10,
  /** Summaries one teacher's work may build in 24 hours. */
  buildsPerDay: 40,
} as const;

const CONCEPT_CHARS = 80;
const CONFUSES_CHARS = 240;

export interface ConfusionConcept {
  /** The concept, in a few words. */
  concept: string;
  /** What exactly learners get wrong or ask about. */
  confuses: string;
  /** How many comments point to it. */
  comments: number;
  /** The share who answer a related quiz question wrong, when one shows it. */
  wrongShare: number | null;
}

export interface SignalInput {
  comments: {
    kind: "comment" | "question";
    title: string | null;
    text: string;
    replies: string[];
  }[];
  questions: {
    prompt: string;
    answered: number;
    wrongShare: number;
    topWrongOption: string | null;
  }[];
}

/**
 * Comments in the order given (most engaged first), every text with names
 * removed and cut to size, until the total is reached; then the quiz
 * questions enough learners answered, the most missed first. Question
 * prompts are the teacher's own text and stay as they are.
 */
export function shapeSignals(
  comments: LessonComment[],
  questions: LiveQuizQuestion[],
  names: readonly string[],
): SignalInput {
  const clean = (text: string) =>
    scrubLearnerText(text, names).trim().slice(0, CONFUSION.maxCommentChars);

  const shaped: SignalInput["comments"] = [];
  let total = 0;
  for (const comment of comments) {
    if (total >= CONFUSION.maxTotalChars) break;
    const title = comment.title?.trim() ? clean(comment.title) : null;
    const text = clean(comment.text);
    total += text.length + (title?.length ?? 0);
    const replies: string[] = [];
    for (const reply of comment.replies) {
      if (total >= CONFUSION.maxTotalChars) break;
      const replyText = clean(reply.text);
      if (!replyText) continue;
      replies.push(replyText);
      total += replyText.length;
    }
    if (text || title || replies.length > 0)
      shaped.push({ kind: comment.kind, title, text, replies });
  }

  const kept = questions
    .filter((question) => question.answered >= CONFUSION.minAnswers)
    .map((question) => ({
      prompt: question.prompt,
      answered: question.answered,
      wrongShare: question.wrong / question.answered,
      topWrongOption: question.topWrongOption,
    }))
    .sort((left, right) => right.wrongShare - left.wrongShare)
    .slice(0, CONFUSION.maxQuestions);

  return { comments: shaped, questions: kept };
}

const percent = (share: number) => `${Math.round(share * 100)}%`;

/** What the AI reads. The numbers are how its answer points back. */
export function signalsText(input: SignalInput): string {
  const parts: string[] = [];
  if (input.comments.length > 0) {
    const lines = ["Comments under the lecture:"];
    input.comments.forEach((comment, index) => {
      const body = [comment.title, comment.text].filter(Boolean).join(" / ");
      lines.push(`Comment ${index + 1} (${comment.kind}): ${body}`);
      for (const reply of comment.replies) lines.push(`- reply: ${reply}`);
    });
    parts.push(lines.join("\n"));
  }
  if (input.questions.length > 0) {
    const lines = ["Quiz results of the lecture:"];
    input.questions.forEach((question, index) => {
      const picked = question.topWrongOption
        ? `; most picked wrong option: ${question.topWrongOption}`
        : "";
      lines.push(
        `Quiz question ${index + 1}: ${question.prompt} - ${percent(question.wrongShare)} wrong of ${question.answered} answers${picked}`,
      );
    });
    parts.push(lines.join("\n"));
  }
  return parts.join("\n\n");
}

/** The same signals give the same hash: they are never summarised twice. */
export function signalsHash(input: SignalInput): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
}

export function enoughSignal(input: SignalInput): boolean {
  return (
    input.comments.length >= CONFUSION.minComments || input.questions.length > 0
  );
}

/**
 * No summary yet, an old one, enough new comments since it was built, one
 * made without comments (none then, or the switch was off) when there are
 * now enough to read, or one made from a comment that is hidden or deleted
 * now.
 */
export function isStale(
  row: { built_at: Date; comment_count: number } | undefined,
  now: Date,
  commentsNow: number,
): boolean {
  if (!row) return true;
  const ageMs = now.getTime() - new Date(row.built_at).getTime();
  if (ageMs > CONFUSION.staleDays * 24 * 60 * 60 * 1_000) return true;
  if (row.comment_count === 0 && commentsNow >= CONFUSION.minComments)
    return true;
  // shortcut: seen by the count, so a hidden comment made up for by a new one
  // waits for the next rebuild; keep the comments' ids if that matters.
  if (commentsNow < row.comment_count) return true;
  return commentsNow - row.comment_count >= CONFUSION.newComments;
}

/**
 * The AI's answer as concepts. Never throws. An answer that cannot be read
 * (not JSON, or no list of concepts) gives null: that is a failed answer,
 * not "nothing confuses them", and must not be stored. Names are removed
 * once more, the texts are cut, and the counts are held to what the
 * signals can support: together never more comments than there are.
 */
export function parseSummary(
  json: string,
  input: SignalInput,
  names: readonly string[],
): ConfusionConcept[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const raw = (parsed as { concepts?: unknown } | null)?.concepts;
  if (!Array.isArray(raw)) return null;

  const concepts: ConfusionConcept[] = [];
  let commentsLeft = input.comments.length;
  for (const item of raw) {
    if (concepts.length >= CONFUSION.maxConcepts) break;
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.concept !== "string" || typeof entry.confuses !== "string")
      continue;
    const concept = scrubLearnerText(entry.concept, names)
      .trim()
      .slice(0, CONCEPT_CHARS);
    const confuses = scrubLearnerText(entry.confuses, names)
      .trim()
      .slice(0, CONFUSES_CHARS);
    if (!concept || !confuses) continue;
    const count = Math.trunc(Number(entry.comments)) || 0;
    const comments = Math.max(0, Math.min(commentsLeft, count));
    commentsLeft -= comments;
    const question = Math.trunc(Number(entry.question)) || 0;
    concepts.push({
      concept,
      confuses,
      comments,
      wrongShare: input.questions[question - 1]?.wrongShare ?? null,
    });
  }
  return concepts;
}
