import { FlaskIcon as Flask } from "@phosphor-icons/react/Flask";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { Editor } from "@tiptap/react";
import { NOTE_LINK_BLOCK_LIMIT } from "@veolms/contracts";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { NewQuestionForm } from "../../coding-practice/authoring/NewQuestionForm";
import { CODE_TONES, FIELD } from "../../coding-practice/shared/ui";
import { Button } from "../../components/Button";
import { ModalOverlay } from "../../components/layers/ModalOverlay";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { Notice } from "../../components/lesson-editor/Notice";
import { PART_ICONS } from "../../components/lesson-editor/partIdentity";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import { useCapabilities } from "../../services/authorization";
import { useNoteLinkOptions } from "../../services/lesson-notes";
import { useCreateQuiz } from "../../services/quizzes";
import { useNoteBuilder } from "./NoteBuilderContext";
import { useNoteLinkContext } from "./NoteLinkContext";
import { relinkBlock } from "./settings/commands";
import { NOTE_LAB_KIND_WORDS } from "./noteLinkProblems";
import { useOpenPractice } from "./OpenPracticeContext";
import { NotesToolButton } from "./NotesToolButton";

const ROW_CLASS =
  "flex items-center gap-3 rounded-xl border border-(--le-field-line) bg-(--le-field) p-3";

/** The blocks that may hold a quiz or lab directly. */
const LINK_BLOCK_HOLDERS = new Set<string>([
  N.doc,
  N.toggle,
  N.idea,
  N.ideaDeeper,
]);

/**
 * Where a quiz or lab may go, as the note format says: at the top level of
 * the notes, inside a toggle (below its first line), or in an idea and its
 * Go deeper fold (below the question). `at` is the place to insert when the
 * cursor's own line cannot hold a block (a toggle's first line, an idea's
 * question); null means insert at the cursor. Null result: not allowed.
 */
function linkBlockSpot(editor: Editor): { at: number | null } | null {
  const { selection } = editor.state;
  const { $from } = selection;
  if ("node" in selection && selection.node) {
    // A selected block (a picture, a quiz card) must not be replaced: the
    // new block goes right after it.
    return LINK_BLOCK_HOLDERS.has($from.parent.type.name)
      ? { at: selection.to }
      : null;
  }
  const container = $from.node(Math.max($from.depth - 1, 0));
  const kind = container.type.name;
  if (kind === N.doc || kind === N.ideaDeeper) return { at: null };
  if (kind !== N.toggle && kind !== N.idea) return null;
  // The first line of a toggle or an idea holds only text: the block goes
  // below it.
  return $from.index($from.depth - 1) === 0
    ? { at: $from.after() }
    : { at: null };
}

/** The question of the idea the cursor is in, if any. */
function ideaQuestionAt(editor: Editor): string | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === N.idea) {
      return node.firstChild?.textContent.trim() || null;
    }
  }
  return null;
}

const QUIZ_TITLE_LIMIT = 255;

/**
 * New quiz: a title (the idea's question, or "<note title>: check
 * yourself"), then an empty quiz on no lesson.
 */
function NewNoteQuizForm({
  initialTitle,
  onCreated,
  onCancel,
}: {
  initialTitle: string;
  onCreated: (quizId: string) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const create = useCreateQuiz();
  const [title, setTitle] = useState(initialTitle);
  return (
    <form
      className="grid gap-3 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        create.mutate(
          { title: title.trim() },
          { onSuccess: (quiz) => onCreated(quiz.id) },
        );
      }}
    >
      <label
        className="grid gap-1.5 text-xs font-semibold text-(--text-secondary)"
        htmlFor={`${ids}-title`}
      >
        Quiz title
        <input
          id={`${ids}-title`}
          autoFocus
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={QUIZ_TITLE_LIMIT}
          className={`${FIELD} h-10`}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!title.trim() || create.isPending}>
          {create.isPending ? <LoadingSpinnerIcon size={16} /> : null}
          Create and write it
        </Button>
        <Button
          type="button"
          variant="quiet"
          elevation="flat"
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
      {create.error ? (
        <p role="alert" className="m-0 text-sm text-rose-500">
          {getApiError(create.error).message}
        </p>
      ) : null}
    </form>
  );
}

/** A quiz or lab was made, but its block could not go in the note. */
const QUIZ_MADE_NOT_PLACED =
  "The quiz was made, but it could not be put in the note here. Click in the notes outside columns, tables and lists. Write and publish it in the quiz builder, then pick it from the list below.";
const LAB_MADE_NOT_PLACED =
  "The lab was made, but it could not be put in the note here. Click in the notes outside columns, tables and lists. Write and publish it in the Practice part, then pick it from the list below.";

const NOT_HERE =
  "A quiz or lab cannot go inside columns, a table, a list, a quote, a callout or a timeline. Click in the notes outside them (or in a toggle or an idea), then add it.";

interface PickerRow {
  id: string;
  title: string;
  detail: string;
}

function RowList({
  rows,
  linkedIds,
  atLimit,
  onAdd,
}: {
  rows: PickerRow[];
  linkedIds: string[];
  atLimit: boolean;
  onAdd: (id: string) => void;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {rows.map((row) => {
        const linked = linkedIds.includes(row.id);
        return (
          <li key={row.id} className={ROW_CLASS}>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-(--text)">
                {row.title}
              </span>
              <span className="text-[0.8125rem] text-(--text-secondary)">
                {row.detail}
                {linked ? " · already in this note" : ""}
              </span>
            </span>
            <Button
              variant="quiet"
              disabled={linked || atLimit}
              aria-label={`Add ${row.title}`}
              onClick={() => onAdd(row.id)}
            >
              Add
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

function PickerDialog({
  editor,
  kind,
  courseId,
  lessonId,
  linkedIds,
  atLimit,
  replaceAt,
  onClose,
}: {
  editor: Editor;
  kind: "quiz" | "lab";
  courseId: string;
  lessonId: string;
  linkedIds: string[];
  atLimit: boolean;
  /** The quiz or lab block to point at the one picked, instead of adding one. */
  replaceAt?: number;
  onClose: () => void;
}) {
  const openPractice = useOpenPractice();
  const builder = useNoteBuilder();
  const { can } = useCapabilities();
  const [problem, setProblem] = useState<string | null>(null);
  // New quiz or New lab: its form is open at the top.
  const [making, setMaking] = useState(false);
  // Not when changing a block's quiz or lab: that keeps to existing ones.
  const offersNew =
    replaceAt === undefined &&
    builder !== null &&
    (kind === "quiz" ? can("quiz.create") : builder.canMakeLabs);
  const options = useNoteLinkOptions(courseId, lessonId, true);
  const { refetch } = options;
  const titleId = useId();

  // Back from the quiz builder's tab: the new quiz is in the list.
  useEffect(() => {
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);

  /** Puts a block for the quiz or lab at the cursor; false: not allowed there. */
  const place = (id: string) => {
    const spot = linkBlockSpot(editor);
    if (!spot) {
      setProblem(NOT_HERE);
      return false;
    }
    const node =
      kind === "quiz"
        ? { type: N.quiz, attrs: { quizId: id } }
        : { type: N.lab, attrs: { assignmentId: id } };
    const chain = editor.chain().focus();
    (spot.at === null
      ? chain.insertContent(node)
      : chain.insertContentAt(spot.at, node)
    ).run();
    return true;
  };

  const add = (id: string) => {
    if (replaceAt !== undefined) {
      relinkBlock(
        editor,
        replaceAt,
        kind === "quiz" ? { quizId: id } : { assignmentId: id },
      );
      onClose();
      return;
    }
    if (place(id)) onClose();
  };

  const startMaking = () => {
    // Asked before anything is made: no quiz or lab is left over.
    if (!linkBlockSpot(editor)) {
      setProblem(NOT_HERE);
      return;
    }
    setProblem(null);
    setMaking(true);
  };

  let makingForm = null;
  if (offersNew && making && builder) {
    makingForm =
      kind === "quiz" ? (
        <NewNoteQuizForm
          initialTitle={(
            ideaQuestionAt(editor) ??
            (builder.lessonTitle
              ? `${builder.lessonTitle}: check yourself`
              : "Check yourself")
          ).slice(0, QUIZ_TITLE_LIMIT)}
          onCancel={() => setMaking(false)}
          onCreated={(quizId) => {
            if (!place(quizId)) {
              setMaking(false);
              setProblem(QUIZ_MADE_NOT_PLACED);
              return;
            }
            onClose();
            builder.open({ kind: "quiz", quizId });
          }}
        />
      ) : (
        <div className={CODE_TONES}>
          <NewQuestionForm
            courseId={courseId}
            lessonId={lessonId}
            noun="lab"
            noteOnly
            onCancel={() => setMaking(false)}
            onCreated={(exerciseId, assignmentId) => {
              if (!assignmentId || !place(assignmentId)) {
                setMaking(false);
                setProblem(LAB_MADE_NOT_PLACED);
                return;
              }
              onClose();
              builder.open({ kind: "lab", assignmentId, exerciseId });
            }}
          />
        </div>
      );
  }

  let body;
  if (options.isPending) {
    body = <p className="text-sm text-(--text-secondary)">Loading…</p>;
  } else if (options.isError) {
    body = (
      <p role="alert" className="text-sm text-rose-500">
        The list could not be loaded. Close this and try again.
      </p>
    );
  } else if (kind === "quiz") {
    const { quizzes } = options.data;
    body = quizzes.length ? (
      <RowList
        rows={quizzes.map((quiz) => ({
          id: quiz.quizId,
          title: quiz.title,
          detail: `${quiz.questionCount} ${quiz.questionCount === 1 ? "question" : "questions"}`,
        }))}
        linkedIds={linkedIds}
        atLimit={atLimit}
        onAdd={add}
      />
    ) : (
      <p className="text-sm text-(--text-secondary)">
        No quiz can be used in a note yet. A note quiz is published, is not
        attached to any lesson, has only choice questions, and has at most 5
        questions.{offersNew ? " Make one with New quiz." : ""}
      </p>
    );
  } else {
    const { labs } = options.data;
    body = labs.length ? (
      <RowList
        rows={labs.map((lab) => ({
          id: lab.assignmentId,
          title: lab.title,
          detail: `${NOTE_LAB_KIND_WORDS[lab.kind]}${lab.estimatedMinutes ? ` · about ${lab.estimatedMinutes} min` : ""}`,
        }))}
        linkedIds={linkedIds}
        atLimit={atLimit}
        onAdd={add}
      />
    ) : (
      <div className="flex flex-col items-start gap-2 text-sm text-(--text-secondary)">
        <p className="m-0">
          {offersNew
            ? "This lesson has no published labs yet. Make one with New lab, or write and publish one on the Edit lesson page's Practice."
            : "This lesson has no published labs yet. Write and publish one on the Edit lesson page's Practice, then come back."}
        </p>
        {openPractice ? (
          <Button
            variant="quiet"
            onClick={() => {
              onClose();
              openPractice();
            }}
          >
            Go to Practice
          </Button>
        ) : null}
      </div>
    );
  }

  return createPortal(
    <ModalOverlay
      tone="editor"
      bottomBelow="480"
      flushBelow="480"
      onClose={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="relative flex max-h-full w-full max-w-[560px] flex-col gap-3 rounded-[16px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-(--surface) p-6 shadow-[0_20px_48px_rgba(0,0,0,0.45)] max-[480px]:rounded-b-none max-[480px]:p-5 max-[480px]:pb-[max(1.25rem,var(--app-inset-bottom))]">
            <div className="flex shrink-0 items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <IconTile
                  colour={kind === "quiz" ? "yellow" : "green"}
                  icon={PART_ICONS[kind === "quiz" ? "quiz" : "practice"]}
                  size="md"
                />
                <h2
                  id={titleId}
                  className="m-0 text-[1.1rem] font-bold tracking-tight text-(--text)"
                >
                  {replaceAt !== undefined
                    ? kind === "quiz"
                      ? "Change quiz"
                      : "Change lab"
                    : kind === "quiz"
                      ? "Add a quiz"
                      : "Add a lab"}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-1.5 text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
        {/* The side room keeps focus rings from being cut off. */}
        <div className="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-1">
            {kind === "quiz" ? (
              <Notice title="This quiz is for practice">
                Learners can check these answers as often as they like.
                Don&apos;t reuse graded quiz questions here.
              </Notice>
            ) : null}
            {atLimit ? (
              <p className="m-0 text-sm text-(--text-secondary)">
                A note can hold at most {NOTE_LINK_BLOCK_LIMIT}{" "}
                {kind === "quiz" ? "quizzes" : "labs"}. Take one out to add
                another.
              </p>
            ) : null}
            {problem ? (
              <p role="alert" className="m-0 text-sm text-rose-500">
                {problem}
              </p>
            ) : null}
            {offersNew ? (
              <>
                {makingForm ?? (
                  <Button
                    className="self-start"
                    disabled={atLimit}
                    onClick={startMaking}
                  >
                    <Plus size={15} weight="bold" aria-hidden="true" />
                    {kind === "quiz" ? "New quiz" : "New lab"}
                  </Button>
                )}
                <h3 className="m-0 mt-1 text-sm font-semibold text-(--text)">
                  {kind === "quiz"
                    ? "Or pick an existing quiz"
                    : "Pick a lab of this lesson"}
                </h3>
              </>
            ) : null}
            {body}
        </div>
      </div>
    </ModalOverlay>,
    document.body,
  );
}

/**
 * The two toolbar buttons that put a quiz or a lab into the lesson's
 * notes, and the picker they open. Only the lesson's own notes have them.
 */
const QuizGlyph = PART_ICONS.quiz;

export function NoteLinkTools({
  editor,
  courseId,
  lessonId,
}: {
  editor: Editor;
  courseId: string;
  lessonId: string;
}) {
  const [open, setOpen] = useState<"quiz" | "lab" | null>(null);
  // The provider above the toolbar already follows the document's blocks.
  const refs = useNoteLinkContext()?.refs ?? { quizIds: [], assignmentIds: [] };
  const linked = open === "quiz" ? refs.quizIds : refs.assignmentIds;
  return (
    <>
      <NotesToolButton label="Check yourself" onClick={() => setOpen("quiz")}>
        <QuizGlyph size={17} />
      </NotesToolButton>
      <NotesToolButton label="Lab" onClick={() => setOpen("lab")}>
        <Flask size={17} />
      </NotesToolButton>
      {open ? (
        <PickerDialog
          editor={editor}
          kind={open}
          courseId={courseId}
          lessonId={lessonId}
          linkedIds={linked}
          atLimit={linked.length >= NOTE_LINK_BLOCK_LIMIT}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  );
}

/**
 * The picker on its own, to point the chosen quiz or lab block (at
 * `replaceAt`) at another quiz or lab of the lesson: the settings panel's
 * Change quiz and Change lab.
 */
export function NoteLinkChangePicker({
  editor,
  kind,
  courseId,
  lessonId,
  replaceAt,
  onClose,
}: {
  editor: Editor;
  kind: "quiz" | "lab";
  courseId: string;
  lessonId: string;
  replaceAt: number;
  onClose: () => void;
}) {
  const refs = useNoteLinkContext()?.refs ?? { quizIds: [], assignmentIds: [] };
  return (
    <PickerDialog
      editor={editor}
      kind={kind}
      courseId={courseId}
      lessonId={lessonId}
      linkedIds={kind === "quiz" ? refs.quizIds : refs.assignmentIds}
      atLimit={false}
      replaceAt={replaceAt}
      onClose={onClose}
    />
  );
}
