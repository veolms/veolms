import { quizzesService } from "./quizzes.service";
import type { handInFromHere as HandInFromHere } from "./kept-quizzes";

/**
 * What kept-quizzes.ts does, loaded when a quiz is first asked for and not
 * with every page. Should it not load, the server is asked as if nothing
 * were kept: with downloads the app's parts are on the device too.
 */
const load = () => import("./kept-quizzes");

export function listMyQuizzes() {
  const asked = quizzesService.listMineAssignments();
  // Looked at once the rest is here.
  asked.catch(() => undefined);
  return load().then(
    (kept) => kept.listMyQuizzes(asked),
    () => asked,
  );
}

export const getQuizAttempt = (attemptId: string) =>
  load().then(
    (kept) => kept.getQuizAttempt(attemptId),
    () => quizzesService.getAttempt(attemptId),
  );

export const isOnThisDevice = (attemptId: string) =>
  load().then(
    (kept) => kept.isOnThisDevice(attemptId),
    () => false,
  );

export const startQuiz = (assignmentId: string) =>
  load().then(
    (kept) => kept.startQuiz(assignmentId),
    () => quizzesService.start(assignmentId),
  );

export const handInFromHere = (...args: Parameters<typeof HandInFromHere>) =>
  load().then((kept) => kept.handInFromHere(...args));
