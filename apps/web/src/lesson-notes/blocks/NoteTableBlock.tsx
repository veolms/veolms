import type {
  NoteTableBlock as NoteTableBlockData,
  NoteTableRow,
} from "@veolms/contracts";
import { useNoteIdeasLook } from "./NoteBlocksContext";
import { NoteInlineContent } from "./NoteInlineContent";
import { NOTE_HAIRLINE_COLOR } from "./noteBlockStyles";

/** A table cell, and a header cell (the editor uses the same). */
export const NOTE_TABLE_CELL_CLASS = `border px-3 py-2 text-left align-top break-words whitespace-pre-wrap ${NOTE_HAIRLINE_COLOR}`;
export const NOTE_TABLE_HEADER_CELL_CLASS = `${NOTE_TABLE_CELL_CLASS} bg-(--note-default-bg) font-semibold`;

/** The ideas look: a line under each row but the last, no boxes, no tint. */
const IDEAS_CELL_CLASS = `border-b py-2.75 pr-3.5 text-left align-top break-words whitespace-pre-wrap ${NOTE_HAIRLINE_COLOR} [tr:last-child>&]:border-b-0`;
const IDEAS_COLUMN_HEADER_CLASS = `${IDEAS_CELL_CLASS} font-bold [thead_tr:last-child>&]:border-b`;
const IDEAS_ROW_HEADER_CLASS = `${IDEAS_CELL_CLASS} font-medium text-(--muted)`;

function NoteTableRowView({
  row,
  headerRow,
  headerColumn,
}: {
  row: NoteTableRow;
  headerRow: boolean;
  headerColumn: boolean;
}) {
  const ideasLook = useNoteIdeasLook();
  return (
    <tr>
      {row.cells.map((cell, index) => {
        const isHeader = headerRow || (headerColumn && index === 0);
        const Tag = isHeader ? "th" : "td";
        return (
          <Tag
            key={index}
            scope={headerRow ? "col" : isHeader ? "row" : undefined}
            className={
              ideasLook
                ? headerRow
                  ? IDEAS_COLUMN_HEADER_CLASS
                  : isHeader
                    ? IDEAS_ROW_HEADER_CLASS
                    : IDEAS_CELL_CLASS
                : isHeader
                  ? NOTE_TABLE_HEADER_CELL_CLASS
                  : NOTE_TABLE_CELL_CLASS
            }
          >
            <NoteInlineContent content={cell.content} />
          </Tag>
        );
      })}
    </tr>
  );
}

/** A table; a wide one scrolls sideways inside the note. */
export function NoteTableBlock({ block }: { block: NoteTableBlockData }) {
  const ideasLook = useNoteIdeasLook();
  const [firstRow, ...otherRows] = block.rows;
  const bodyRows = block.headerRow ? otherRows : block.rows;
  return (
    <div className="my-1 max-w-full overflow-x-auto [scrollbar-width:thin]">
      <table
        className={`w-full border-collapse ${ideasLook ? "text-[0.9em] leading-[1.55]" : "text-[0.9375rem] leading-6"}`}
      >
        {block.headerRow && firstRow ? (
          <thead>
            <NoteTableRowView
              row={firstRow}
              headerRow
              headerColumn={block.headerColumn}
            />
          </thead>
        ) : null}
        <tbody>
          {bodyRows.map((row, index) => (
            <NoteTableRowView
              key={index}
              row={row}
              headerRow={false}
              headerColumn={block.headerColumn}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
