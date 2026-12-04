import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { WarningCircleIcon as Warning } from "@phosphor-icons/react/WarningCircle";
import type { ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import type { NoteLabBlock, NoteQuizBlock } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { NOTE_CARD_CLASS } from "../blocks";
import {
  useNoteLinkContext,
  type NoteLinkContextValue,
} from "./NoteLinkContext";
import { useOpenPractice } from "./OpenPracticeContext";
import { NOTE_LAB_KIND_WORDS, noteLinkProblemReason } from "./noteLinkProblems";

const ACTION_CLASS =
  "inline-flex h-8 items-center rounded-md px-2.5 text-[0.8125rem] font-semibold text-(--accent-ink,var(--accent)) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)";

/** Where a block sits among the same kind in the note (0 for the first). */
export function ordinalOf(
  editor: Editor | undefined,
  getPos: (() => number | undefined) | undefined,
  nodeName: string,
): number {
  const pos = getPos?.();
  if (!editor || pos == null) return 0;
  let index = 0;
  editor.state.doc.nodesBetween(0, pos, (node, start) => {
    if (node.type.name === nodeName && start < pos) index += 1;
    return true;
  });
  return index;
}

/** The server's answer for this block: the one at its place, else by id. */
export function entryFor<T extends { problem: unknown }>(
  entries: T[] | undefined,
  idOf: (entry: T) => string,
  id: string,
  ordinal: number,
): T | undefined {
  if (!entries) return undefined;
  const atPlace = entries[ordinal];
  if (atPlace && idOf(atPlace) === id) return atPlace;
  return entries.find((entry) => idOf(entry) === id);
}

function CardFrame({
  icon,
  label,
  children,
  actions,
}: {
  icon: "quiz" | "lab";
  label: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const Icon = icon === "quiz" ? ListChecks : Code;
  return (
    <div
      className={`my-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 ${NOTE_CARD_CLASS}`}
    >
      <Icon
        size={20}
        weight="duotone"
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      <div className="min-w-0 flex-1">
        <p className="text-[0.75rem] font-semibold tracking-wide text-(--muted) uppercase">
          {label}
        </p>
        <div className="text-[0.9375rem] text-(--text)">{children}</div>
      </div>
      {actions}
    </div>
  );
}

function WarningCard({
  what,
  problem,
}: {
  what: "quiz" | "lab";
  problem: string;
}) {
  return (
    <div
      role="note"
      className="my-1 flex items-start gap-2.5 rounded-lg bg-amber-500/12 px-4 py-3 text-[0.9375rem] text-(--text)"
    >
      <Warning
        size={18}
        weight="fill"
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-amber-600"
      />
      <span>
        This {what} can&apos;t be shown: {noteLinkProblemReason(problem)}.
      </span>
    </div>
  );
}

function QuizCardBody({
  context,
  quizId,
  ordinal,
}: {
  context: NoteLinkContextValue | null;
  quizId: string;
  ordinal: number;
}) {
  const entry = entryFor(
    context?.links?.quizzes,
    (item) => item.quizId,
    quizId,
    ordinal,
  );
  if (!entry) {
    return (
      <CardFrame icon="quiz" label="Check yourself">
        <span className="text-(--text-secondary)">
          {context?.failed
            ? "This quiz could not be checked."
            : "Loading quiz…"}
        </span>
      </CardFrame>
    );
  }
  if (entry.problem) return <WarningCard what="quiz" problem={entry.problem} />;
  const count = entry.questionCount ?? 0;
  return (
    <CardFrame
      icon="quiz"
      label="Check yourself"
      actions={
        entry.canOpenInBuilder ? (
          <a
            href={`/quizzes/${quizId}`}
            target="_blank"
            rel="noopener noreferrer"
            className={ACTION_CLASS}
          >
            Open in quiz builder
          </a>
        ) : null
      }
    >
      <span className="font-semibold">{entry.title ?? "Quiz"}</span>
      <span className="text-(--text-secondary)">
        {" "}
        · {count} {count === 1 ? "question" : "questions"}
      </span>
    </CardFrame>
  );
}

function LabCardBody({
  context,
  assignmentId,
  ordinal,
}: {
  context: NoteLinkContextValue | null;
  assignmentId: string;
  ordinal: number;
}) {
  const openPractice = useOpenPractice();
  const entry = entryFor(
    context?.links?.labs,
    (item) => item.assignmentId,
    assignmentId,
    ordinal,
  );
  if (!entry) {
    return (
      <CardFrame icon="lab" label="Lab">
        <span className="text-(--text-secondary)">
          {context?.failed ? "This lab could not be checked." : "Loading lab…"}
        </span>
      </CardFrame>
    );
  }
  if (entry.problem) return <WarningCard what="lab" problem={entry.problem} />;
  return (
    <CardFrame
      icon="lab"
      label="Lab"
      actions={
        openPractice ? (
          <button type="button" onClick={openPractice} className={ACTION_CLASS}>
            Open in Practice
          </button>
        ) : null
      }
    >
      <span className="font-semibold">{entry.title ?? "Lab"}</span>
      {entry.kind ? (
        <span className="text-(--text-secondary)">
          {" "}
          · {NOTE_LAB_KIND_WORDS[entry.kind]}
        </span>
      ) : null}
    </CardFrame>
  );
}

interface DrawProps {
  attrs: Record<string, unknown>;
  editor?: Editor;
  getPos?: () => number | undefined;
}

/** The quiz block as the editor draws it. */
export function DrawQuizCard({ attrs, editor, getPos }: DrawProps) {
  const context = useNoteLinkContext();
  return (
    <QuizCardBody
      context={context}
      quizId={String(attrs.quizId ?? "")}
      ordinal={ordinalOf(editor, getPos, N.quiz)}
    />
  );
}

/** The lab block as the editor draws it. */
export function DrawLabCard({ attrs, editor, getPos }: DrawProps) {
  const context = useNoteLinkContext();
  return (
    <LabCardBody
      context={context}
      assignmentId={String(attrs.assignmentId ?? "")}
      ordinal={ordinalOf(editor, getPos, N.lab)}
    />
  );
}

/** The same cards where the notes are drawn by the reader's own blocks (Preview). */
export function NoteLinkBlockCard({
  block,
  ordinal,
}: {
  block: NoteQuizBlock | NoteLabBlock;
  /** Where the block sits among the same kind in the note (0 for the first). */
  ordinal: number;
}) {
  const context = useNoteLinkContext();
  return block.type === "quiz" ? (
    <QuizCardBody context={context} quizId={block.quizId} ordinal={ordinal} />
  ) : (
    <LabCardBody
      context={context}
      assignmentId={block.assignmentId}
      ordinal={ordinal}
    />
  );
}
