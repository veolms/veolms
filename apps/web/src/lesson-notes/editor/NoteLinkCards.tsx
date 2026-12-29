import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react/Lightbulb";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { WarningCircleIcon as Warning } from "@phosphor-icons/react/WarningCircle";
import type { ReactNode } from "react";
import type { Editor } from "@tiptap/react";
import type { NoteLabBlock, NoteQuizBlock } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { buttonClassName } from "../../components/Button";
import { StatusWord } from "../../components/lesson-editor/chips";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { useInLessonEditorDepth } from "../../components/lesson-editor/LessonEditorDepthContext";
import { NOTE_CARD_CLASS } from "../blocks";
import {
  useNoteLinkContext,
  type NoteLinkContextValue,
} from "./NoteLinkContext";
import { useNoteBuilder } from "./NoteBuilderContext";
import { useOpenPractice } from "./OpenPracticeContext";
import { NOTE_LAB_KIND_WORDS, noteLinkProblemReason } from "./noteLinkProblems";

/** The card's action outside the Edit lesson page: a text link, as before. */
const ACTION_CLASS =
  "inline-flex h-8 items-center rounded-md px-2.5 text-[0.8125rem] font-semibold text-(--accent-ink,var(--accent)) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent)";

/** On the Edit lesson page: a helper button with its icon. */
const PAGE_ACTION_CLASS = buttonClassName({
  variant: "helper",
  elevation: "flat",
  className:
    "h-8.5! gap-1.75! rounded-[10px]! px-3! text-[0.8125rem]! max-sm:col-span-2 max-sm:h-12! max-sm:w-full! max-sm:rounded-xl!",
});

/**
 * Each card's part colour on the page: the fill is 7% of it over the card,
 * the outline 35%, the label a light mix of it. Written out in full so
 * Tailwind finds every class.
 */
const PAGE_CARD = {
  quiz: {
    frame:
      "bg-[color-mix(in_srgb,var(--part-quiz)_7%,var(--surface))] ring-[color-mix(in_srgb,var(--part-quiz)_35%,transparent)]",
    label: "text-[color-mix(in_srgb,var(--part-quiz)_75%,var(--text))]",
  },
  lab: {
    frame:
      "bg-[color-mix(in_srgb,var(--part-practice)_7%,var(--surface))] ring-[color-mix(in_srgb,var(--part-practice)_35%,transparent)]",
    label: "text-[color-mix(in_srgb,var(--part-practice)_75%,var(--text))]",
  },
} as const;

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
  facts,
  actions,
}: {
  icon: "quiz" | "lab";
  label: string;
  children: ReactNode;
  /** On the Edit lesson page: the second line (the facts and the status). */
  facts?: ReactNode;
  actions?: ReactNode;
}) {
  const onPage = useInLessonEditorDepth();
  const Icon = icon === "quiz" ? Lightbulb : Code;
  if (onPage) {
    const tone = PAGE_CARD[icon];
    return (
      <div
        className={`my-3 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.25 max-sm:grid-cols-[auto_minmax(0,1fr)] rounded-[13px] px-3.5 py-3 ring-1 ring-inset ${tone.frame}`}
      >
        <IconTile
          colour={icon === "quiz" ? "yellow" : "green"}
          icon={Icon}
          size="md"
        />
        <div className="min-w-0">
          <p className={`m-0 text-[0.71875rem] font-bold ${tone.label}`}>
            {label}
          </p>
          <div className="text-[0.875rem] text-(--text)">{children}</div>
          {facts ? (
            <div className="mt-px flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-(--le-text-4)">
              {facts}
            </div>
          ) : null}
        </div>
        {actions}
      </div>
    );
  }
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
  const onPage = useInLessonEditorDepth();
  const builder = useNoteBuilder();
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
  const countWords = `${count} ${count === 1 ? "question" : "questions"}`;
  return (
    <CardFrame
      icon="quiz"
      label="Check yourself"
      facts={
        onPage ? (
          <>
            <span>{countWords}</span>
            <StatusWord tone="live">Published</StatusWord>
          </>
        ) : undefined
      }
      actions={
        entry.canOpenInBuilder ? (
          builder ? (
            <button
              type="button"
              onClick={() => builder.open({ kind: "quiz", quizId })}
              className={`${onPage ? PAGE_ACTION_CLASS : ACTION_CLASS} cursor-pointer`}
            >
              {onPage ? (
                <PencilSimple size={16} weight="bold" aria-hidden="true" />
              ) : null}
              Edit quiz
            </button>
          ) : (
            <a
              href={`/quizzes/${quizId}?tab=edit`}
              target="_blank"
              rel="noopener noreferrer"
              className={onPage ? PAGE_ACTION_CLASS : ACTION_CLASS}
            >
              {onPage ? (
                <PencilSimple size={16} weight="bold" aria-hidden="true" />
              ) : null}
              Edit quiz
            </a>
          )
        ) : null
      }
    >
      <span className="font-semibold">{entry.title ?? "Quiz"}</span>
      {onPage ? null : (
        <span className="text-(--text-secondary)"> · {countWords}</span>
      )}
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
  const onPage = useInLessonEditorDepth();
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
  const kindWords = entry.kind ? NOTE_LAB_KIND_WORDS[entry.kind] : null;
  return (
    <CardFrame
      icon="lab"
      label="Lab"
      facts={
        onPage ? (
          <>
            {kindWords ? <span>{kindWords}</span> : null}
            <StatusWord tone="live">Published</StatusWord>
          </>
        ) : undefined
      }
      actions={
        openPractice ? (
          <button
            type="button"
            onClick={openPractice}
            className={onPage ? PAGE_ACTION_CLASS : ACTION_CLASS}
          >
            {onPage ? (
              <ArrowRight size={16} weight="bold" aria-hidden="true" />
            ) : null}
            Open in Practice
          </button>
        ) : null
      }
    >
      <span className="font-semibold">{entry.title ?? "Lab"}</span>
      {!onPage && kindWords ? (
        <span className="text-(--text-secondary)"> · {kindWords}</span>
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
