import {
  quizResultSchema,
  type BulkQuizAnswersRequest,
  type HandInQuizCopyRequest,
  type LearnerQuizAttempt,
  type QuizResult,
} from "@veolms/contracts";
import { getOfflineLibrary, subscribeOfflineLibrary } from "@veolms/web-core";

import {
  isClientError,
  isNetworkFailure,
  type ApiError,
} from "../../lib/api-error";
import { isOffline, onBackOnline } from "../../lib/connection";
import { noteAnsweredFromDevice } from "../../lib/offline-data";
import {
  changeKeptQuiz,
  listKeptQuizzes,
  type KeptQuiz,
} from "../../lib/keptQuizzesDb";
import { authStore } from "../../store/auth.store";
import {
  isActionPending,
  resumeWaitingActions,
  runAction,
} from "../waitingActions";
import { quizzesService } from "./quizzes.service";

/**
 * The quizzes of downloaded courses, taken without internet.
 *
 * Each is fetched ahead, without its answers, as the try the learner would
 * start now, under the id that try will have. Opened without internet, it is
 * answered on this device and handed in through the list of what waits to be
 * sent (services/waitingActions.ts); only the server grades it. Once begun
 * here it is finished here, also when the internet is back meanwhile: the
 * server does not know this try before it is handed in.
 */

const DAY_MS = 86_400_000;

const actionKey = (assignmentId: string) => `quiz:${assignmentId}`;

async function keptQuizzes(): Promise<KeptQuiz[]> {
  const userId = authStore.getState().user?.id;
  if (!userId) return [];
  const all = await listKeptQuizzes(userId);
  // Handed in and no longer waiting: the server has it, or refused it.
  if (!all.some((quiz) => quiz.handedIn)) return all;
  await resumeWaitingActions();
  return all.filter((quiz) => {
    if (!quiz.handedIn || isActionPending(actionKey(quiz.id))) return true;
    void forgetTry(quiz.id);
    return false;
  });
}

/** Its try is over; the next one is fetched when there is internet. */
const forgetTry = (id: string) =>
  changeKeptQuiz(
    id,
    (quiz) =>
      quiz && {
        ...quiz,
        attempt: null,
        begun: false,
        handedIn: false,
        keptAt: 0,
      },
  );

const byAttempt = async (attemptId: string) =>
  (await keptQuizzes()).find(({ attempt }) => attempt?.id === attemptId);

/** The server's own try, so it can go on here should the internet go. */
async function rememberTry(id: string, attempt: LearnerQuizAttempt) {
  await changeKeptQuiz(id, (quiz) =>
    quiz && !quiz.timed && !quiz.begun ? { ...quiz, attempt } : undefined,
  );
  return attempt;
}

async function beginHere(
  quiz: KeptQuiz,
  attempt: LearnerQuizAttempt,
): Promise<LearnerQuizAttempt> {
  await changeKeptQuiz(quiz.id, (now) => now && { ...now, begun: true });
  return attempt;
}

const needsInternet = (message: string): ApiError => ({
  status: 0,
  code: "QUIZ_NEEDS_INTERNET",
  message,
});

/** Starts the quiz, or without internet opens the one kept here. */
export async function startQuiz(
  assignmentId: string,
): Promise<LearnerQuizAttempt> {
  const kept = (await keptQuizzes()).find(({ id }) => id === assignmentId);
  if (!kept) return quizzesService.start(assignmentId);
  if (kept.begun && kept.attempt) return kept.attempt;
  if (!isOffline()) {
    try {
      const attempt = await quizzesService.start(assignmentId);
      return await rememberTry(assignmentId, attempt);
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }
  if (kept.timed) {
    throw needsInternet(
      "This quiz has a time limit, so it needs the internet.",
    );
  }
  if (!kept.attempt) {
    throw needsInternet("This quiz can only be opened with internet.");
  }
  return beginHere(kept, kept.attempt);
}

export async function getQuizAttempt(
  attemptId: string,
): Promise<LearnerQuizAttempt> {
  const kept = await byAttempt(attemptId);
  if (!kept?.attempt) return quizzesService.getAttempt(attemptId);
  if (kept.begun) return kept.attempt;
  if (!isOffline()) {
    try {
      const attempt = await quizzesService.getAttempt(attemptId);
      return await rememberTry(kept.id, attempt);
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }
  return beginHere(kept, kept.attempt);
}

/** Saves on the server, and here for a quiz that is on this device. */
export async function saveQuizAnswers(
  attemptId: string,
  payload: BulkQuizAnswersRequest,
): Promise<{ saved: true }> {
  const kept = await byAttempt(attemptId);
  if (!kept?.begun) await quizzesService.saveAnswers(attemptId, payload);
  if (kept) await keepAnswers(kept.id, attemptId, payload.answers);
  return { saved: true };
}

const keepAnswers = (
  id: string,
  attemptId: string,
  answers: BulkQuizAnswersRequest["answers"],
  handedIn = false,
) =>
  changeKeptQuiz(id, (quiz) =>
    quiz?.attempt?.id === attemptId
      ? {
          ...quiz,
          attempt: {
            ...quiz.attempt,
            answers: Object.fromEntries(
              answers.map((item) => [item.questionId, item.responseValue]),
            ),
          },
          begun: quiz.begun || handedIn,
          handedIn: quiz.handedIn || handedIn,
        }
      : undefined,
  );

/** The learner's quizzes; without internet, those kept on this device. */
export async function listMyQuizzes(): ReturnType<
  typeof quizzesService.listMineAssignments
> {
  const reading = keptQuizzes();
  let list: Awaited<ReturnType<typeof quizzesService.listMineAssignments>>;
  try {
    list = await quizzesService.listMineAssignments();
  } catch (error) {
    // Only when it is sure: a list that merely failed may not hide a try.
    const kept = isNetworkFailure(error) && isOffline() ? await reading : [];
    if (kept.length === 0) throw error;
    noteAnsweredFromDevice();
    list = { assignments: kept.map(({ assignment }) => assignment) };
  }
  const begun = new Map(
    (await reading).flatMap(({ id, begun, attempt }) =>
      begun && attempt ? [[id, attempt.id]] : [],
    ),
  );
  return {
    assignments: list.assignments.map((assignment) => {
      const activeAttemptId = begun.get(assignment.id);
      return activeAttemptId ? { ...assignment, activeAttemptId } : assignment;
    }),
  };
}

/** The questions with what was answered: the learner's to keep if refused. */
const inWords = (
  { questions }: LearnerQuizAttempt,
  answers: BulkQuizAnswersRequest["answers"],
) =>
  questions
    .map(({ id, prompt, options }) => {
      const given = answers.find((item) => item.questionId === id);
      const { textResponse, selectedOptionIds = [] } =
        given?.responseValue ?? {};
      const words =
        textResponse ||
        options
          .filter((option) => selectedOptionIds.includes(option.id))
          .map(({ text }) => text)
          .join(", ");
      return `${prompt}\n${words || "No answer"}`;
    })
    .join("\n\n");

/** Whether what is answered in this try is safe here without internet. */
export const isOnThisDevice = async (attemptId: string) =>
  Boolean(await byAttempt(attemptId));

/** Whether this try is handed in from here instead of straight away. */
export async function isHandedInFromHere(attemptId: string): Promise<boolean> {
  const kept = await byAttempt(attemptId);
  return Boolean(kept && (kept.begun || isOffline()));
}

/**
 * Hands in a quiz that is on this device, now or once there is internet.
 * Answers with its result, whenever that is; refused only by the server.
 */
export async function handInFromHere(
  attemptId: string,
  answers: BulkQuizAnswersRequest["answers"],
  allowIncomplete: boolean,
): Promise<QuizResult> {
  const kept = await byAttempt(attemptId);
  if (!kept?.attempt) {
    throw needsInternet("This quiz is no longer on this device.");
  }
  const { id, quizVersionId, attempt } = kept;
  const body: HandInQuizCopyRequest = {
    attemptId,
    quizVersionId,
    answers,
    ...(allowIncomplete ? { allowIncomplete } : {}),
  };
  const handingIn = runAction<unknown>({
    lane: actionKey(id),
    key: actionKey(id),
    method: "POST",
    path: `/quiz-assignments/${encodeURIComponent(id)}/offline-attempts`,
    body,
    written: {
      kind: "quiz",
      text: inWords(attempt, answers),
      clientId: attemptId,
    },
  });
  // Known to wait before it is marked, or it would look like it was sent.
  await keepAnswers(id, attemptId, answers, true);
  try {
    return quizResultSchema.parse(await handingIn);
  } finally {
    await forgetTry(id);
    void fetchKeptQuizzes();
  }
}

// ---- Fetched ahead ----

let fetching: Promise<void> | null = null;

/** Brings the quizzes of the downloaded courses onto this device. */
export function fetchKeptQuizzes(): Promise<void> {
  fetching ??= fetchThem()
    .catch(() => undefined)
    .finally(() => {
      fetching = null;
    });
  return fetching;
}

async function fetchThem() {
  const account = authStore.getState().user?.id;
  const library = getOfflineLibrary();
  if (!account || !library || isOffline()) return;
  const { loaded, lessons } = library.getSnapshot();
  if (!loaded) return;
  const kept = await keptQuizzes();
  const slugs = readyCourses(lessons);
  if (slugs.length === 0 && kept.length === 0) return;
  const courseIds = new Set(
    await Promise.all(
      slugs.map(async (slug) => {
        const overview = (await library.course(slug)) as {
          course?: { id?: string };
        } | null;
        return overview?.course?.id;
      }),
    ),
  );
  const assignments =
    slugs.length === 0
      ? []
      : (await quizzesService.listMineAssignments()).assignments.filter(
          ({ courseId }) => courseIds.has(courseId),
        );

  for (const { id, begun } of kept) {
    if (!begun && !assignments.some((assignment) => assignment.id === id)) {
      await changeKeptQuiz(id, (quiz) => (quiz?.begun ? undefined : null));
    }
  }
  for (const assignment of assignments) {
    const { id, attemptCount, activeAttemptId } = assignment;
    const have = kept.find((quiz) => quiz.id === id);
    if (
      have?.begun ||
      (have &&
        have.keptAt > Date.now() - DAY_MS &&
        have.assignment.attemptCount === attemptCount &&
        have.assignment.activeAttemptId === activeAttemptId)
    )
      continue;
    const copy = await quizzesService.getCopy(id).catch((error: unknown) => {
      // No try left, not open yet: then there is none to keep.
      if (isClientError(error)) return null;
      throw error;
    });
    if (authStore.getState().user?.id !== account) return;
    await changeKeptQuiz(id, (quiz) =>
      // Opened here while it was being fetched: that one goes on.
      quiz?.begun
        ? undefined
        : {
            id,
            account,
            assignment,
            quizVersionId: copy?.quizVersionId ?? "",
            timed: Boolean(copy?.timeLimitSeconds),
            attempt: copy?.attempt ?? null,
            begun: false,
            handedIn: false,
            keptAt: Date.now(),
          },
    );
  }
}

const readyCourses = (
  lessons: readonly { courseSlug: string; state: string }[],
) => [
  ...new Set(
    lessons
      .filter(({ state }) => state === "ready")
      .map(({ courseSlug }) => courseSlug),
  ),
];

/** Keeps them up to date with what is downloaded, while the app is open. */
export function followDownloads(): () => void {
  let unfollow = () => {};
  let seen = "";
  const look = () => {
    const snapshot = getOfflineLibrary()?.getSnapshot();
    if (!snapshot?.loaded) return;
    // It tells of every percent; only a course that came or went matters.
    const now = readyCourses(snapshot.lessons).sort().join("\n");
    if (now === seen) return;
    seen = now;
    void fetchKeptQuizzes();
  };
  const follow = () => {
    unfollow();
    unfollow = getOfflineLibrary()?.subscribe(look) ?? (() => {});
    look();
  };
  const unsubscribe = subscribeOfflineLibrary(follow);
  const forgetOnline = onBackOnline(() => void fetchKeptQuizzes());
  follow();
  return () => {
    unfollow();
    unsubscribe();
    forgetOnline();
  };
}
