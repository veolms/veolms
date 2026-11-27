import type { ReactNode } from "react";
import { isAllowedNoteLink, type NoteInline } from "@veolms/contracts";
import { isNoteBackgroundColor, noteColorClass } from "./noteColors";

/** Inline code and inline LaTeX: a small code-styled chip. */
export const NOTE_INLINE_CODE_CLASS =
  "rounded-[0.3rem] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] px-[0.3em] py-[0.1em] font-mono text-[0.86em] text-(--note-blue)";

export const NOTE_LINK_CLASS =
  "font-medium text-(--accent-ink,var(--accent)) underline decoration-[color-mix(in_srgb,currentColor_40%,transparent)] underline-offset-[0.2em] transition-colors hover:decoration-current";

function NoteInlineSegment({ segment }: { segment: NoteInline }) {
  const marks = segment.marks ?? [];
  let node: ReactNode = segment.text;
  let latex: string | null = null;
  let isCode = false;
  let href: string | null = null;
  let colorClass = "";
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;

  for (const mark of marks) {
    switch (mark.type) {
      case "bold":
        bold = true;
        break;
      case "italic":
        italic = true;
        break;
      case "underline":
        underline = true;
        break;
      case "strike":
        strike = true;
        break;
      case "code":
        isCode = true;
        break;
      case "link":
        // The document was checked on save; links are checked again here
        // so a link that is not http, https or mailto never becomes one.
        href = isAllowedNoteLink(mark.href) ? mark.href : null;
        break;
      case "color":
        colorClass = isNoteBackgroundColor(mark.value)
          ? `${noteColorClass(mark.value)} rounded-[0.25rem] px-[0.15em] box-decoration-clone`
          : noteColorClass(mark.value);
        break;
      case "inlineMath":
        latex = mark.latex;
        break;
    }
  }

  if (latex !== null) {
    // Shown as its LaTeX source until math is rendered.
    node = (
      <code className={NOTE_INLINE_CODE_CLASS} title="LaTeX">
        {latex}
      </code>
    );
  } else if (isCode) {
    node = <code className={NOTE_INLINE_CODE_CLASS}>{node}</code>;
  }
  if (underline || strike) {
    node = (
      <span
        className={`${underline ? "underline underline-offset-[0.2em]" : ""} ${strike ? "line-through" : ""}`}
      >
        {node}
      </span>
    );
  }
  if (italic) node = <em>{node}</em>;
  if (bold) node = <strong className="font-semibold">{node}</strong>;
  if (colorClass) node = <span className={colorClass}>{node}</span>;
  if (href) {
    const external = !href.startsWith("mailto:");
    node = (
      <a
        href={href}
        className={NOTE_LINK_CLASS}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener noreferrer" : undefined}
      >
        {node}
      </a>
    );
  }
  return node;
}

/** A run of note text with its marks. */
export function NoteInlineContent({
  content,
}: {
  content: readonly NoteInline[];
}) {
  return (
    <>
      {content.map((segment, index) => (
        <NoteInlineSegment key={index} segment={segment} />
      ))}
    </>
  );
}
