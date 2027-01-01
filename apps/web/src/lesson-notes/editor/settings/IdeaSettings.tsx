import type { Node as PmNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { entryFor, ordinalOf } from "../NoteLinkCards";
import { useNoteLinkContext } from "../NoteLinkContext";
import { NOTE_LAB_KIND_WORDS } from "../noteLinkProblems";
import {
  jumpTo,
  plainQuestion,
  setAnchorId,
  setIdeaDeeper,
  setIdeaQuestion,
} from "./commands";
import { CheckField, CommitField, Field, FIELD_CLASS } from "./fields";
import {
  SettingsGroup,
  SettingsHint,
  type BlockSettingsProps,
} from "./SettingsGroup";

/** What each block is called in the list of what an idea holds. */
const BLOCK_WORDS: Record<string, string> = {
  [N.paragraph]: "Paragraph",
  [N.bulletList]: "Bulleted list",
  [N.orderedList]: "Numbered list",
  [N.taskList]: "To-do list",
  [N.blockquote]: "Quote",
  [N.callout]: "Callout",
  [N.codeBlock]: "Code",
  [N.table]: "Table",
  [N.columns]: "Columns",
  [N.image]: "Picture",
  [N.embed]: "Embed",
  [N.bookmark]: "Bookmark",
  [N.math]: "Equation",
  [N.toc]: "Contents",
  [N.quiz]: "Check yourself",
  [N.lab]: "Lab",
  [N.timeline]: "Timeline",
  [N.toggle]: "Toggle",
  [N.horizontalRule]: "Divider",
};

/** Blocks chosen as a whole when jumped to; the rest take the cursor. */
const WHOLE_BLOCKS = new Set<string>([
  N.image,
  N.embed,
  N.bookmark,
  N.math,
  N.toc,
  N.quiz,
  N.lab,
  N.horizontalRule,
]);

const ROW_CLASS =
  "flex w-full min-w-0 flex-col items-start rounded-lg px-2 py-1.5 text-left transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)";
const LINK_CLASS =
  "self-start rounded-lg px-2 text-xs font-semibold text-(--accent-ink,var(--accent)) hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)";

function blockName(node: PmNode): string {
  if (node.type.name === N.heading) return `Heading ${node.attrs.level}`;
  return BLOCK_WORDS[node.type.name] ?? "Block";
}

/** One block an idea holds: its kind and first words; a click goes there. */
function InsideRow({
  editor,
  node,
  pos,
  onEditQuiz,
  onEditLab,
}: {
  editor: Editor;
  node: PmNode;
  pos: number;
  onEditQuiz: (quizId: string) => void;
  onEditLab: (assignmentId: string) => void;
}) {
  const context = useNoteLinkContext();
  const name = node.type.name;
  let detail = node.textContent.trim();
  let edit: { label: string; run: () => void } | null = null;
  if (name === N.quiz) {
    const quizId = String(node.attrs.quizId ?? "");
    const entry = entryFor(
      context?.links?.quizzes,
      (item) => item.quizId,
      quizId,
      ordinalOf(editor, () => pos, N.quiz),
    );
    const count = entry?.questionCount ?? 0;
    detail = entry
      ? `${entry.title ?? "Quiz"}, ${count} ${count === 1 ? "question" : "questions"}`
      : "";
    edit = { label: "Edit quiz here", run: () => onEditQuiz(quizId) };
  } else if (name === N.lab) {
    const assignmentId = String(node.attrs.assignmentId ?? "");
    const entry = entryFor(
      context?.links?.labs,
      (item) => item.assignmentId,
      assignmentId,
      ordinalOf(editor, () => pos, N.lab),
    );
    detail = entry
      ? `${entry.title ?? "Lab"}${entry.kind ? `, ${NOTE_LAB_KIND_WORDS[entry.kind]}` : ""}`
      : "";
    edit = { label: "Edit lab here", run: () => onEditLab(assignmentId) };
  }
  const whole = WHOLE_BLOCKS.has(name);
  return (
    <li className="flex flex-col">
      <button
        type="button"
        onClick={() => jumpTo(editor, whole ? pos : pos + 1, whole)}
        className={ROW_CLASS}
      >
        <span className="text-sm font-medium text-(--text)">
          {blockName(node)}
        </span>
        {detail ? (
          <span className="w-full truncate text-xs text-(--muted)">
            {detail}
          </span>
        ) : null}
      </button>
      {edit ? (
        <button type="button" onClick={edit.run} className={LINK_CLASS}>
          {edit.label}
        </button>
      ) : null}
    </li>
  );
}

/** The blocks of an idea's body or its fold, with where each starts. */
function blocksOf(parent: PmNode, start: number) {
  const blocks: { node: PmNode; pos: number }[] = [];
  parent.forEach((child, offset) => {
    if (
      child.type.name === N.ideaQuestion ||
      child.type.name === N.ideaDeeper
    ) {
      return;
    }
    blocks.push({ node: child, pos: start + offset });
  });
  return blocks;
}

/**
 * An idea's question, link name and Go deeper fold, and what it holds
 * (its Check yourself and Lab blocks with them), each a click away.
 */
export function IdeaSettings({
  editor,
  target,
  onEditQuiz,
  onEditLab,
}: BlockSettingsProps & {
  onEditQuiz: (quizId: string) => void;
  onEditLab: (assignmentId: string) => void;
}) {
  const idea = target.node;
  const question = plainQuestion(idea);
  const id = (idea.attrs.id as string | null) ?? null;
  const deeper =
    idea.lastChild?.type.name === N.ideaDeeper ? idea.lastChild : null;
  const body = blocksOf(idea, target.pos + 1);
  const deeperBlocks = deeper
    ? blocksOf(deeper, target.pos + idea.nodeSize - 1 - deeper.nodeSize + 1)
    : [];
  const row = (block: { node: PmNode; pos: number }) => (
    <InsideRow
      key={block.pos}
      editor={editor}
      node={block.node}
      pos={block.pos}
      onEditQuiz={onEditQuiz}
      onEditLab={onEditLab}
    />
  );
  return (
    <SettingsGroup title="Idea">
      {question !== null ? (
        <Field label="Question">
          <input
            value={question}
            placeholder="What is a server?"
            onChange={(event) =>
              setIdeaQuestion(editor, target.pos, event.target.value)
            }
            className={FIELD_CLASS}
          />
        </Field>
      ) : (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-(--muted)">Question</span>
          <SettingsHint>
            The question has formatting, so it is changed in the note.
          </SettingsHint>
          <button
            type="button"
            onClick={() => jumpTo(editor, target.pos + 2)}
            className={LINK_CLASS}
          >
            Go to the question
          </button>
        </div>
      )}
      {id ? (
        <CommitField
          label="Link name"
          value={id}
          maxLength={80}
          onCommit={(typed) => setAnchorId(editor, target.pos, typed)}
        />
      ) : (
        <SettingsHint>
          The idea gets a link name from its question when the note is saved.
        </SettingsHint>
      )}
      <CheckField
        label="Go deeper fold"
        checked={deeper !== null}
        onChange={(on) => setIdeaDeeper(editor, target.pos, on)}
      />
      {deeper && deeper.textContent.trim() ? (
        <SettingsHint>
          Turning it off takes away what is in it. Undo brings it back.
        </SettingsHint>
      ) : null}
      <div className="flex flex-col gap-1">
        <span className="text-xs font-semibold text-(--muted)">
          Inside this idea
        </span>
        <ul className="m-0 flex list-none flex-col p-0">{body.map(row)}</ul>
        {deeper ? (
          <>
            <span className="mt-1 text-xs font-semibold text-(--muted)">
              In Go deeper
            </span>
            <ul className="m-0 flex list-none flex-col p-0">
              {deeperBlocks.map(row)}
            </ul>
          </>
        ) : null}
      </div>
    </SettingsGroup>
  );
}
