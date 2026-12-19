import type {
  BulkQuizAnswersRequest,
  LearnerQuizAttempt,
  QuizResult,
} from "@veolms/contracts";

export type LearnerQuizQuestion = LearnerQuizAttempt["questions"][number];

export type QuestionCode = {
  language: string;
  code: string;
  runnable: boolean;
  ext: string;
};

export type QuizSession = {
  attemptId: string;
  questions: LearnerQuizQuestion[];
  index: number;
  answers: Record<
    string,
    { selectedOptionIds: string[]; textResponse?: string }
  >;
};

const JS = new Set(["js", "javascript", "mjs", "cjs"]);
const EXT: Record<string, string> = {
  ts: ".ts",
  typescript: ".ts",
  bash: ".sh",
  sh: ".sh",
  python: ".py",
  py: ".py",
};

/** Takes the first fenced code block out of a prompt. */
export function splitPrompt(prompt: string): {
  text: string;
  code: QuestionCode | null;
} {
  const m = /```([^\n`]*)\n([\s\S]*?)\n?```/.exec(prompt);
  if (!m) return { text: prompt, code: null };
  const language = (m[1] ?? "").trim().toLowerCase();
  const runnable = JS.has(language);
  const text = (prompt.slice(0, m.index) + prompt.slice(m.index + m[0].length))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    text,
    code: {
      language,
      code: m[2] ?? "",
      runnable,
      ext: runnable ? ".js" : (EXT[language] ?? ".txt"),
    },
  };
}

/** What a learner sees as the name of a question's file: `Question 3.js`. */
export const questionFile = (index: number, ext: string): string =>
  `Question ${index + 1}${ext}`;

/** The read-only document for a question: its code, or the prompt as Markdown when it has no code. The folder keeps two quizzes apart. */
export function questionDoc(
  assignmentId: string,
  q: LearnerQuizQuestion,
  index: number,
): { path: string; text: string } {
  const { code } = splitPrompt(q.prompt);
  const file = (ext: string) => `/${assignmentId}/${questionFile(index, ext)}`;
  return code
    ? { path: file(code.ext), text: code.code }
    : { path: file(".md"), text: q.prompt };
}

const current = (s: QuizSession) => s.questions[s.index];

export function pick(s: QuizSession, optionIndex: number): QuizSession {
  const q = current(s);
  const option = q?.options[optionIndex];
  if (!q || !option || q.questionType === "short_answer") return s;
  const old = s.answers[q.id]?.selectedOptionIds ?? [];
  const selectedOptionIds =
    q.questionType === "multiple_choice"
      ? old.includes(option.id)
        ? old.filter((id) => id !== option.id)
        : [...old, option.id]
      : [option.id];
  return { ...s, answers: { ...s.answers, [q.id]: { selectedOptionIds } } };
}

export function typeAnswer(s: QuizSession, text: string): QuizSession {
  const q = current(s);
  if (!q || q.questionType !== "short_answer") return s;
  return {
    ...s,
    answers: {
      ...s.answers,
      [q.id]: { selectedOptionIds: [], textResponse: text },
    },
  };
}

export function move(s: QuizSession, delta: 1 | -1): QuizSession {
  const index = Math.min(Math.max(s.index + delta, 0), s.questions.length - 1);
  return { ...s, index };
}

export function unanswered(s: QuizSession): number {
  return s.questions.filter((q) => {
    const a = s.answers[q.id];
    return !a || (a.selectedOptionIds.length === 0 && !a.textResponse?.trim());
  }).length;
}

export function saveBody(
  s: QuizSession,
  questionId: string,
): BulkQuizAnswersRequest {
  const a = s.answers[questionId] ?? { selectedOptionIds: [] };
  return {
    answers: [
      {
        questionId,
        responseValue: {
          selectedOptionIds: a.selectedOptionIds,
          ...(a.textResponse !== undefined
            ? { textResponse: a.textResponse }
            : {}),
        },
      },
    ],
  };
}

export function resultLines(r: QuizResult): string[] {
  const lines = [
    `Score: ${r.score} / ${r.maxScore} (${Math.round(r.percentage)}%) - ${r.passed ? "Passed" : "Not passed yet"}`,
  ];
  if (r.answers) {
    for (const a of r.answers) {
      const first = a.prompt.split("\n")[0] ?? "";
      const correct = a.correctOptionTexts.join(", ");
      lines.push(
        `${a.isCorrect ? "✓" : "✗"} ${first}${correct ? ` - answer: ${correct}` : ""}`,
      );
    }
  } else if (r.feedbackMode === "after_attempt") {
    lines.push("Answers are shown after your last attempt.");
  }
  return lines;
}
