import { useNoteBlocksEnvironment } from "./NoteBlocksContext";

const LEVEL_INDENT = { 1: "", 2: "pl-4", 3: "pl-8" } as const;

/**
 * The note's headings as links, where the author put a table of contents.
 * `emptyHint` (the editor): with no headings yet, say what will show here;
 * the reader shows nothing.
 */
export function NoteTocBlock({ emptyHint = false }: { emptyHint?: boolean }) {
  const { headings, headingIdPrefix } = useNoteBlocksEnvironment();
  if (headings.length === 0)
    return emptyHint ? (
      <p className="m-0 text-sm text-(--muted)">
        Headings you add to this note will be listed here.
      </p>
    ) : null;
  return (
    <nav aria-label="Contents" className="my-1">
      <ul className="flex flex-col gap-0.5">
        {headings.map((heading) => (
          <li key={heading.id} className={LEVEL_INDENT[heading.level]}>
            <a
              href={`#${headingIdPrefix ?? ""}${heading.id}`}
              className="text-(--muted) underline decoration-[color-mix(in_srgb,currentColor_35%,transparent)] underline-offset-[0.2em] transition-colors hover:text-(--text)"
            >
              {heading.text || "Untitled"}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
