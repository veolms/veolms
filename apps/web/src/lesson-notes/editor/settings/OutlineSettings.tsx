import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { jumpTo } from "./commands";
import { SettingsHint } from "./SettingsGroup";

interface OutlineEntry {
  kind: "idea" | "heading";
  level: number;
  text: string;
  /** Where the cursor goes: the start of the idea's question or the heading. */
  at: number;
}

/** The note's ideas and headings, in order, with where each one starts. */
function outlineOf(editor: Editor): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === N.idea) {
      entries.push({
        kind: "idea",
        level: 1,
        text: node.firstChild?.textContent.trim() ?? "",
        at: pos + 2,
      });
      return true;
    }
    if (node.type.name === N.heading) {
      entries.push({
        kind: "heading",
        level: node.attrs.level as number,
        text: node.textContent.trim(),
        at: pos + 1,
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
export function OutlineSettings({ editor }: { editor: Editor }) {
  const entries = useEditorState({
    editor,
    selector: ({ editor: current }) => outlineOf(current),
  });
  return (
    <nav aria-label="Outline of the note" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-(--text)">Outline</h3>
      {entries.length ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {entries.map((entry) => (
            <li key={entry.at} className={INDENT[entry.level] ?? ""}>
              <button
                type="button"
                onClick={() => jumpTo(editor, entry.at)}
                className="flex w-full min-w-0 items-baseline gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent)"
              >
                <span className="shrink-0 text-xs text-(--muted)">
                  {entry.kind === "idea" ? "Idea" : `H${entry.level}`}
                </span>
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
          ))}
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
