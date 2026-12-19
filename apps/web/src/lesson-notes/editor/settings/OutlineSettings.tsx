import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { NumberTile } from "../../../components/lesson-editor/NumberTile";
import { jumpTo } from "./commands";
import { SettingsHint } from "./SettingsGroup";

interface OutlineEntry {
  kind: "idea" | "heading";
  level: number;
  text: string;
  /** Where the cursor goes: the start of the idea's question or the heading. */
  at: number;
  /** An idea's place among the note's ideas, from 1 (0 for a heading). */
  number: number;
}

/** The note's ideas and headings, in order, with where each one starts. */
function outlineOf(editor: Editor): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  let ideas = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === N.idea) {
      ideas += 1;
      entries.push({
        kind: "idea",
        level: 1,
        text: node.firstChild?.textContent.trim() ?? "",
        at: pos + 2,
        number: ideas,
      });
      return true;
    }
    if (node.type.name === N.heading) {
      entries.push({
        kind: "heading",
        level: node.attrs.level as number,
        text: node.textContent.trim(),
        at: pos + 1,
        number: 0,
      });
      return false;
    }
    return true;
  });
  return entries;
}

const INDENT: Record<number, string> = { 1: "", 2: "pl-3", 3: "pl-6" };

/**
 * When the cursor is in plain text: the note's ideas and headings. A click
 * puts the cursor there and scrolls to it.
 */
export function OutlineSettings({
  editor,
  onJump,
}: {
  editor: Editor;
  /** Called first, before the cursor moves (a phone's sheet closes). */
  onJump?: () => void;
}) {
  const entries = useEditorState({
    editor,
    selector: ({ editor: current }) => outlineOf(current),
  });
  return (
    <nav aria-label="Outline of the note" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-(--text)">Outline</h3>
      {entries.length ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {entries.map((entry) => {
            return (
              <li key={entry.at} className={INDENT[entry.level] ?? ""}>
                <button
                  type="button"
                  onClick={() => {
                    onJump?.();
                    jumpTo(editor, entry.at);
                  }}
                  className="flex w-full min-w-0 items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left text-[0.8125rem] transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
                >
                  {entry.kind === "idea" ? (
                    <>
                      <span className="sr-only">Idea </span>
                      <NumberTile n={entry.number} />
                    </>
                  ) : (
                    <span className="inline-grid h-6 w-6 shrink-0 place-items-center text-[0.6875rem] font-semibold text-(--muted)">
                      H{entry.level}
                    </span>
                  )}
                  <span
                    className={`min-w-0 truncate ${entry.kind === "idea" ? "font-semibold text-(--text)" : "text-(--text-secondary)"}`}
                  >
                    {entry.text ||
                      (entry.kind === "idea"
                        ? "No question yet"
                        : "No words yet")}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <SettingsHint>
          No ideas or headings yet. Add an idea from the tools on the left, or a
          heading.
        </SettingsHint>
      )}
      <SettingsHint>
        Put the cursor in a block, or click a picture, to see its settings.
      </SettingsHint>
    </nav>
  );
}
