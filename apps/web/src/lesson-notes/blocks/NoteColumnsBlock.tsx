import type { CSSProperties } from "react";
import type { NoteColumnsBlock as NoteColumnsBlockData } from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";

/**
 * Columns side by side at their stored widths when the note is at least
 * 36rem wide (a container query, so it holds in a narrow lesson column as
 * on a phone), and one under another below that, in the stored order or
 * reversed (`stackOrder`).
 */
export function NoteColumnsBlock({ block }: { block: NoteColumnsBlockData }) {
  return (
    <div className="@container my-1 min-w-0">
      <div
        className={`flex ${block.stackOrder === "reverse" ? "flex-col-reverse" : "flex-col"} @xl:flex-row`}
        style={{ gap: block.gap }}
      >
        {block.columns.map((column, index) => (
          <div
            key={index}
            className="min-w-0 @xl:[flex:var(--note-column-width)_1_0%]"
            style={
              {
                "--note-column-width": block.widths[index] ?? 1,
              } as CSSProperties
            }
          >
            <NoteBlockList blocks={column.children} />
          </div>
        ))}
      </div>
    </div>
  );
}
