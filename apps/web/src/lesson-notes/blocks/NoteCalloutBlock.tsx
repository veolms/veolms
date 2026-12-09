import type {
  NoteCalloutBlock as NoteCalloutBlockData,
  NoteCalloutIcon,
} from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { useNoteIdeasLook } from "./NoteBlocksContext";
import { NoteInlineContent } from "./NoteInlineContent";
import { isNoteBackgroundColor, noteColorClass } from "./noteColors";
import { svgDataUrl } from "./svgDataUrl";

export function NoteCalloutIconView({ icon }: { icon: NoteCalloutIcon }) {
  if (icon === null) return null;
  if (typeof icon === "string") {
    return (
      <span aria-hidden="true" className="shrink-0 text-[1.2rem] leading-7">
        {icon}
      </span>
    );
  }
  return (
    <img
      src={svgDataUrl(icon.svg)}
      alt=""
      aria-hidden="true"
      decoding="async"
      className="mt-0.5 size-6 shrink-0 object-contain"
    />
  );
}

/**
 * A callout: an icon and text on a tint. A text colour keeps the quiet
 * default tint and colours the text; a background colour is the tint.
 */
/** A callout's box and tint for its colour (the editor uses the same). */
export function noteCalloutClass(color: NoteCalloutBlockData["color"]): string {
  const surface = isNoteBackgroundColor(color)
    ? noteColorClass(color)
    : `bg-(--note-default-bg) ${noteColorClass(color)}`;
  return `flex rounded-lg px-4 py-3 ${surface}`;
}

/**
 * In the ideas look two callouts are plain lines, told apart by the icon
 * they were written with: the line to remember (a light bulb) is bold, and
 * a mistake (a warning sign) is grey. Neither draws a box; each keeps its
 * emoji at the start of the line, and a mistake says it is one to a screen
 * reader.
 */
function ideasCalloutKind(icon: NoteCalloutIcon): "key" | "mistake" | null {
  if (typeof icon !== "string") return null;
  if (icon.startsWith("\u{1f4a1}")) return "key";
  if (icon.startsWith("⚠")) return "mistake";
  return null;
}

export function NoteCalloutBlock({ block }: { block: NoteCalloutBlockData }) {
  const ideasLook = useNoteIdeasLook();
  const kind = ideasLook ? ideasCalloutKind(block.icon) : null;
  if (kind) {
    return (
      <div
        data-note-mistake={kind === "mistake" ? "" : undefined}
        // The line to remember sits close under the lines it sums up.
        className={`flex ${kind === "key" ? "font-bold [p+&]:-mt-3" : "text-(--muted)"}`}
      >
        {/* The mark stays when the text is held in children. */}
        <span aria-hidden="true" className="mr-2 shrink-0 font-normal">
          {typeof block.icon === "string" ? block.icon : null}
        </span>
        {kind === "mistake" ? <span className="sr-only">Mistake: </span> : null}
        <div className="min-w-0 flex-1">
          {block.content.length ? (
            <p className="break-words whitespace-pre-wrap">
              <NoteInlineContent content={block.content} />
            </p>
          ) : null}
          {block.children.length ? (
            <NoteBlockList
              blocks={block.children}
              className={block.content.length ? "mt-1.5" : ""}
            />
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className={noteCalloutClass(block.color)} style={{ gap: block.gap }}>
      <NoteCalloutIconView icon={block.icon} />
      <div className="min-w-0 flex-1">
        {block.content.length ? (
          <p className="break-words whitespace-pre-wrap">
            <NoteInlineContent content={block.content} />
          </p>
        ) : null}
        {block.children.length ? (
          <NoteBlockList
            blocks={block.children}
            className={block.content.length ? "mt-1.5" : ""}
          />
        ) : null}
      </div>
    </div>
  );
}
