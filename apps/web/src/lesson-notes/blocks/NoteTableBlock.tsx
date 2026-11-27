import type {
  NoteTableBlock as NoteTableBlockData,
  NoteTableRow,
} from "@veolms/contracts";
import { NoteInlineContent } from "./NoteInlineContent";
import { NOTE_HAIRLINE_COLOR } from "./noteBlockStyles";

/** A table cell, and a header cell (the editor uses the same). */
export const NOTE_TABLE_CELL_CLASS = `border px-3 py-2 text-left align-top break-words whitespace-pre-wrap ${NOTE_HAIRLINE_COLOR}`;
export const NOTE_TABLE_HEADER_CELL_CLASS = `${NOTE_TABLE_CELL_CLASS} bg-(--note-default-bg) font-semibold`;

function NoteTableRowView({
  row,
  headerRow,
  headerColumn,
}: {
  row: NoteTableRow;
  headerRow: boolean;
  headerColumn: boolean;
}) {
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
              isHeader ? NOTE_TABLE_HEADER_CELL_CLASS : NOTE_TABLE_CELL_CLASS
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
  const [firstRow, ...otherRows] = block.rows;
  const bodyRows = block.headerRow ? otherRows : block.rows;
  return (
    <div className="my-1 max-w-full overflow-x-auto [scrollbar-width:thin]">
      <table className="w-full border-collapse text-[0.9375rem] leading-6">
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
