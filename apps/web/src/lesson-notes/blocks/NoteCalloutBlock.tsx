import type {
  NoteCalloutBlock as NoteCalloutBlockData,
  NoteCalloutIcon,
} from "@veolms/contracts";
import { NoteBlockList } from "./NoteBlockList";
import { NoteInlineContent } from "./NoteInlineContent";
import { isNoteBackgroundColor, noteColorClass } from "./noteColors";
import { svgDataUrl } from "./svgDataUrl";

function NoteCalloutIconView({ icon }: { icon: NoteCalloutIcon }) {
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
export function NoteCalloutBlock({ block }: { block: NoteCalloutBlockData }) {
  const surface = isNoteBackgroundColor(block.color)
    ? noteColorClass(block.color)
    : `bg-(--note-default-bg) ${noteColorClass(block.color)}`;
  return (
    <div
      className={`flex rounded-lg px-4 py-3 ${surface}`}
      style={{ gap: block.gap }}
    >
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
