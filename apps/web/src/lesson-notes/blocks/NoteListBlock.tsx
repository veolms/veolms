import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import type {
  NoteListBlock as NoteListBlockData,
  NoteListItem,
} from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { useNoteIdeasLook } from "./NoteBlocksContext";
import { NoteInlineContent } from "./NoteInlineContent";
import { noteBlockColorClass } from "./noteColors";

/** The look of each kind of list (the editor uses the same). */
export const NOTE_LIST_CLASS = {
  bulletList: "list-disc pl-6 marker:text-(--muted)",
  orderedList: "list-decimal pl-6 marker:text-(--muted)",
  todoList: "list-none",
} as const;

function NoteTodoBox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`mt-1.5 grid size-4 shrink-0 place-items-center rounded-[0.3rem] ${
        checked
          ? "bg-(--accent) text-(--on-accent)"
          : "ring-[1.5px] ring-[color-mix(in_srgb,var(--text)_38%,transparent)] ring-inset"
      }`}
    >
      {checked ? <Check size={11} weight="bold" /> : null}
    </span>
  );
}

function NoteListItemView({
  item,
  todo,
}: {
  item: NoteListItem;
  todo: boolean;
}) {
  const checked = Boolean(item.checked);
  const text = (
    <span
      className={`min-w-0 flex-1 break-words whitespace-pre-wrap ${todo && checked ? "text-(--muted) line-through" : ""}`}
    >
      {todo ? (
        <span className="sr-only">{checked ? "Done: " : "Not done: "}</span>
      ) : null}
      <NoteInlineContent content={item.content} />
    </span>
  );
  return (
    <li className={`pl-1 ${noteBlockColorClass(item.color)}`}>
      {todo ? (
        <div className="flex items-start gap-2.5">
          <NoteTodoBox checked={checked} />
          {text}
        </div>
      ) : (
        text
      )}
      {item.children?.length ? (
        <NoteBlockList
          blocks={item.children}
          className={`mt-1 ${todo ? "pl-6.5" : ""}`}
        />
      ) : null}
    </li>
  );
}

export function NoteListBlock({ block }: { block: NoteListBlockData }) {
  const Tag = block.type === "orderedList" ? "ol" : "ul";
  const todo = block.type === "todoList";
  // The ideas look gives each item more room, a numbered list (the recap)
  // the most.
  const ideasLook = useNoteIdeasLook();
  const gap = !ideasLook
    ? "gap-1"
    : block.type === "orderedList"
      ? "gap-3.5"
      : "gap-1.5";
  return (
    <Tag
      // `list-none` takes the list away from VoiceOver in Safari.
      role={todo ? "list" : undefined}
      className={`flex flex-col ${gap} ${NOTE_LIST_CLASS[block.type]}`}
    >
      {block.items.map((item, index) => (
        <NoteListItemView key={index} item={item} todo={todo} />
      ))}
    </Tag>
  );
}
