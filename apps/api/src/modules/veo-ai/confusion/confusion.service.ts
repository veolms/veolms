import type { AiCallVia } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import type { AiService } from "../../ai/index.ts";
import type { AuthService } from "../../auth/authentication/authentication.service.ts";
import { listLiveQuizQuestions } from "../context/lesson-quiz.repository.ts";
import {
  CONFUSION_SCHEMA,
  CONFUSION_SYSTEM,
  CONFUSION_VERSION,
} from "./confusion.prompt.ts";
import * as repo from "./confusion.repository.ts";
import { withTimeLimit } from "./time-limit.ts";
import {
  CONFUSION,
  enoughSignal,
  isStale,
  parseSummary,
  shapeSignals,
  signalsHash,
  signalsText,
  type ConfusionConcept,
} from "./signals.ts";

/** What confuses a lecture's learners; no concepts when nothing is known. */
export interface ConfusionSummary {
  concepts: ConfusionConcept[];
  /** When it was built (ISO); null when there is none. */
  builtAt: string | null;
}

export const EMPTY_CONFUSION: ConfusionSummary = Object.freeze({
  concepts: [],
  builtAt: null,
});

/** The work a summary is a step of. */
interface SummaryRun {
  signal?: AbortSignal;
  via?: AiCallVia;
  /** What the call's cost is counted under; the lecture when not given. */
  subjectId?: string;
}

const DAY_MS = 24 * 60 * 60 * 1_000;
/** The summary is a step before the person's own work: it gets this long. */
const BUILD_TIME_LIMIT_MS = 30_000;

export interface ConfusionServiceOptions {
  database: Kysely<Database>;
  ai: Pick<
    AiService,
    | "runJson"
    | "usesLearnerComments"
    | "sharesConfusionSummaries"
    | "featureCallsSince"
  >;
  authService: Pick<AuthService, "listUserNamesByIds">;
  now?: () => Date;
}

function stored(
  row: Awaited<ReturnType<typeof repo.findSummary>>,
): ConfusionSummary {
  if (!row) return EMPTY_CONFUSION;
  const concepts = (row.summary as { concepts?: ConfusionConcept[] } | null)
    ?.concepts;
  return {
    concepts: Array.isArray(concepts) ? concepts : [],
    builtAt: new Date(row.built_at).toISOString(),
  };
}

/**
 * What confuses one lecture's learners: a short list made by one cheap AI
 * call from their comments (names removed) and their quiz answers. It is
 * stored and made again only when it is old or enough new comments came.
 *
 * It never stands in the way of the work that asked for it: with too little
 * to go on, AI off, the cap reached or the call failing, the answer is the
 * stored summary, or an empty one.
 */
export function createConfusionService(options: ConfusionServiceOptions) {
  const { database, ai, authService } = options;
  const now = options.now ?? (() => new Date());

  async function build(
    actor: { id: string },
    courseId: string,
    lessonId: string,
    row: Awaited<ReturnType<typeof repo.findSummary>>,
    commentsNow: number,
    useComments: boolean,
    run: SummaryRun | undefined,
  ): Promise<ConfusionSummary> {
    const [comments, questions] = await Promise.all([
      useComments
        ? repo.listLessonComments(
            database,
            courseId,
            lessonId,
            CONFUSION.fetchLimit,
          )
        : [],
      listLiveQuizQuestions(database, courseId, lessonId),
    ]);

    // Everyone who wrote, replied, was replied to or was mentioned: their
    // usernames and display names are what gets taken out of the text.
    const replies = comments.flatMap((comment) => comment.replies);
    const mentioned = await repo.listMentionedUserIds(database, [
      ...comments.map((comment) => comment.id),
      ...replies.map((reply) => reply.id),
    ]);
    const people = await authService.listUserNamesByIds([
      ...new Set([
        ...comments.map((comment) => comment.userId),
        ...replies.map((reply) => reply.userId),
        ...replies.flatMap((reply) => reply.replyToUserId ?? []),
        ...mentioned,
      ]),
    ]);
    const names = people.flatMap((person) => [
      person.username,
      person.display_name,
    ]);

    const input = shapeSignals(comments, questions, names);
    if (!enoughSignal(input)) {
      // Too little is left of what it was made from: it goes too.
      if (row) await repo.deleteSummary(database, lessonId);
      return EMPTY_CONFUSION;
    }
    // One that came since the count was read is in the text all the same: a
    // summary made from comments is never kept as one made without.
    const commentCount = Math.max(commentsNow, comments.length ? 1 : 0);

    const answerCount = questions.reduce(
      (sum, question) => sum + question.answered,
      0,
    );
    const inputHash = signalsHash(input);
    if (row && row.input_hash === inputHash) {
      // Nothing the AI would read has changed: the summary stands, renewed.
      await repo.saveSummary(database, {
        lesson_id: lessonId,
        course_id: courseId,
        summary: JSON.stringify(row.summary),
        comment_count: commentCount,
        answer_count: answerCount,
        input_hash: inputHash,
        model: row.model,
        built_by: row.built_by,
      });
      return stored(row);
    }

    const builtToday = await ai.featureCallsSince(
      actor.id,
      "confusion.summary",
      new Date(now().getTime() - DAY_MS),
    );
    if (builtToday >= CONFUSION.buildsPerDay) return stored(row);

    const result = await ai.runJson({
      feature: "confusion.summary",
      userId: actor.id,
      subjectId: run?.subjectId ?? lessonId,
      system: CONFUSION_SYSTEM,
      user: signalsText(input),
      schema: CONFUSION_SCHEMA,
      maxTokens: 2_000,
      effort: "low",
      tier: "economy",
      // A step of the work that asked for it, with a cap of its own: it
      // does not count against the person's own allowance.
      background: true,
      recipeVersion: CONFUSION_VERSION,
      via: run?.via,
      signal: withTimeLimit(run?.signal, BUILD_TIME_LIMIT_MS),
    });
    const concepts = parseSummary(result.text, input, names);
    // Not stored: the next draft asks again. The caller falls back.
    if (!concepts) throw new Error("The summary answer could not be read.");
    await repo.saveSummary(database, {
      lesson_id: lessonId,
      course_id: courseId,
      summary: JSON.stringify({ concepts }),
      comment_count: commentCount,
      answer_count: answerCount,
      input_hash: inputHash,
      model: result.model,
      built_by: actor.id,
    });
    return { concepts, builtAt: now().toISOString() };
  }

  async function summaryFor(
    actor: { id: string },
    courseId: string,
    lessonId: string,
    run?: SummaryRun,
  ): Promise<ConfusionSummary> {
    let row: Awaited<ReturnType<typeof repo.findSummary>>;
    try {
      const [found, useComments] = await Promise.all([
        repo.findSummary(database, lessonId),
        ai.usesLearnerComments(),
      ]);
      // With the platform's switch off, a summary that was made from
      // comments is not used: off means drafts do not draw on them.
      row = useComments || found?.comment_count === 0 ? found : undefined;
      const commentsNow = useComments
        ? await repo.countLessonComments(database, courseId, lessonId)
        : 0;
      if (!isStale(row, now(), commentsNow)) return stored(row);
      return await build(
        actor,
        courseId,
        lessonId,
        row,
        commentsNow,
        useComments,
        run,
      );
    } catch (error) {
      // Stopped by the person: that is theirs to hear about. Anything else
      // must not cost them the quiz, note or lab they asked for.
      if (run?.signal?.aborted) throw error;
      return stored(row);
    }
  }

  /**
   * The summary as it was last saved: no AI call, never rebuilt. With the
   * platform's comments switch off, one made from comments is not shown.
   */
  async function storedFor(
    lessonId: string,
    { toAiApp }: { toAiApp: boolean },
  ): Promise<ConfusionSummary> {
    if (toAiApp && !(await ai.sharesConfusionSummaries()))
      return EMPTY_CONFUSION;
    const [found, useComments] = await Promise.all([
      repo.findSummary(database, lessonId),
      ai.usesLearnerComments(),
    ]);
    return stored(
      useComments || found?.comment_count === 0 ? found : undefined,
    );
  }

  return { summaryFor, storedFor };
}

export type ConfusionService = ReturnType<typeof createConfusionService>;
