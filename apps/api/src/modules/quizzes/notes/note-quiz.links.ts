import type { NoteLinkOptions, NoteLinks } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";
import * as repo from "../shared/quiz.repository.ts";
import { reachesEveryQuiz, type QuizActor } from "../shared/quiz.types.ts";
import {
  MAX_NOTE_QUIZ_QUESTIONS,
  noteQuizProblem,
} from "./note-quiz.service.ts";

/** Questions of the quiz's newest published version. */
async function publishedQuestionCount(
  db: Kysely<Database>,
  quizId: string,
): Promise<number | null> {
  const version = await repo.findLatestVersion(db, quizId, true);
  return version ? await repo.countQuestions(db, version.id) : null;
}

/** How many usable quizzes the picker lists, newest first. */
const NOTE_QUIZ_OPTIONS_LIMIT = 200;

/**
 * Quizzes of the academy any staff member made that a note can use, with
 * question counts. One query: the usability rules live in
 * `listNoteUsableQuizzes`, beside `noteQuizProblem`'s.
 */
export async function listNoteQuizOptions(
  db: Kysely<Database>,
  academyId: string,
): Promise<NoteLinkOptions["quizzes"]> {
  const rows = await repo.listNoteUsableQuizzes(
    db,
    academyId,
    MAX_NOTE_QUIZ_QUESTIONS,
    NOTE_QUIZ_OPTIONS_LIMIT,
  );
  return rows.map((row) => ({
    quizId: row.id,
    title: row.title,
    questionCount: Number(row.question_count ?? 0),
  }));
}

/**
 * The editor's cards for these quizzes, in the order asked. A repeated id
 * is a `duplicate` from its second appearance on.
 */
export async function noteQuizLinks(
  db: Kysely<Database>,
  actor: QuizActor,
  academyId: string,
  quizIds: readonly string[],
): Promise<NoteLinks["quizzes"]> {
  const seen = new Set<string>();
  const global =
    quizIds.length > 0 &&
    (await reachesEveryQuiz(db, actor, "quiz.questions.manage"));
  const links: NoteLinks["quizzes"] = [];
  for (const quizId of quizIds) {
    const found = await repo.findQuiz(db, quizId);
    // Another academy's quiz is shown as missing.
    const quiz = found?.academy_id === academyId ? found : undefined;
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
