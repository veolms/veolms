import type { CSSProperties } from "react";
import type { NoteColumnsBlock as NoteColumnsBlockData } from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { useNoteIdeasLook } from "./NoteBlocksContext";

/**
 * In the ideas look, columns that each open with a heading are a
 * comparison: one box on the faint wash each, the text under the heading
 * grey. A picture beside its text is centred on it.
 */
const IDEAS_COMPARISON_COLUMN_CLASS =
  "rounded-xl bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-6 pt-6 pb-6.5 [&_p]:leading-[1.6] [&_p]:text-(--muted)";

/**
 * Columns side by side at their stored widths when the note is at least
 * 36rem wide (a container query, so it holds in a narrow lesson column as
 * on a phone), and one under another below that, in the stored order or
 * reversed (`stackOrder`).
 */
export function NoteColumnsBlock({ block }: { block: NoteColumnsBlockData }) {
  const ideasLook = useNoteIdeasLook();
  const comparison =
    ideasLook &&
    block.columns.every((column) => column.children[0]?.type === "heading");
  const pictureBeside =
    ideasLook &&
    block.columns.some(
      (column) =>
        column.children.length > 0 &&
        column.children.every((child) => child.type === "image"),
    );
  return (
    <div className="@container my-1 min-w-0">
      <div
        className={`flex ${block.stackOrder === "reverse" ? "flex-col-reverse" : "flex-col"} @xl:flex-row ${pictureBeside ? "@xl:items-center" : ""}`}
        style={{ gap: block.gap }}
      >
        {block.columns.map((column, index) => (
          <div
            key={index}
            className={`min-w-0 @xl:[flex:var(--note-column-width)_1_0%] ${comparison ? IDEAS_COMPARISON_COLUMN_CLASS : ""}`}
            style={
              {
                "--note-column-width": block.widths[index] ?? 1,
              } as CSSProperties
            }
          >
            <NoteBlockList
              blocks={column.children}
              className={comparison ? "gap-1!" : ""}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
