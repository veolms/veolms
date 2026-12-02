import type { NoteLinkOptions, NoteLinks } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import * as repo from "../shared/quiz.repository.ts";
import { reachesEveryQuiz, type QuizActor } from "../shared/quiz.types.ts";
import { noteQuizProblem } from "./note-quiz.service.ts";

/** Questions of the quiz's newest published version. */
async function publishedQuestionCount(
  db: Kysely<Database>,
  quizId: string,
): Promise<number | null> {
  const version = await repo.findLatestVersion(db, quizId, true);
  return version ? await repo.countQuestions(db, version.id) : null;
}

/** Quizzes any staff member made that a note can use, with question counts. */
export async function listNoteQuizOptions(
  db: Kysely<Database>,
): Promise<NoteLinkOptions["quizzes"]> {
  const options: NoteLinkOptions["quizzes"] = [];
  for (const quiz of await repo.listPublishedQuizTitles(db)) {
    if (await noteQuizProblem(db, quiz.id)) continue;
    const questionCount = await publishedQuestionCount(db, quiz.id);
    if (questionCount === null) continue;
    options.push({ quizId: quiz.id, title: quiz.title, questionCount });
  }
  return options;
}

/**
 * The editor's cards for these quizzes, in the order asked. A repeated id
 * is a `duplicate` from its second appearance on.
 */
export async function noteQuizLinks(
  db: Kysely<Database>,
  actor: QuizActor,
  quizIds: readonly string[],
): Promise<NoteLinks["quizzes"]> {
  const seen = new Set<string>();
  const global =
    quizIds.length > 0 && (await reachesEveryQuiz(db, actor, "quiz.read"));
  const links: NoteLinks["quizzes"] = [];
  for (const quizId of quizIds) {
    const quiz = await repo.findQuiz(db, quizId);
    const duplicate = seen.has(quizId);
    seen.add(quizId);
    if (!quiz) {
      links.push({
        quizId,
        title: null,
        questionCount: null,
        problem: duplicate ? "duplicate" : "deleted",
        canOpenInBuilder: false,
      });
      continue;
    }
    links.push({
      quizId,
      title: quiz.title,
      questionCount: await publishedQuestionCount(db, quizId),
      problem: duplicate ? "duplicate" : await noteQuizProblem(db, quizId),
      canOpenInBuilder: quiz.creator_id === actor.id || global,
    });
  }
  return links;
}
