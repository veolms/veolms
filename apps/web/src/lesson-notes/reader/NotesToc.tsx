import type { NoteHeading } from "@veolms/lesson-notes";

const LEVEL_INDENT = { 1: "pl-3", 2: "pl-6", 3: "pl-9" } as const;

/**
 * The note's headings beside it on a wide screen. The heading being read
 * is marked with a bar on the left; the bar and the colour change in CSS.
 */
export function NotesToc({
  headings,
  activeId,
}: {
  headings: readonly NoteHeading[];
  activeId: string | null;
}) {
  if (headings.length < 2) return null;
  return (
    <nav aria-label="On this page" className="text-[0.8125rem] leading-snug">
      <p className="mb-2 pl-3 text-[0.6875rem] font-bold tracking-[0.14em] text-(--muted) uppercase">
        On this page
      </p>
      <ul className="flex flex-col border-l border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
        {headings.map((heading) => {
          const active = heading.id === activeId;
          return (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                aria-current={active ? "location" : undefined}
                data-active={active ? "" : undefined}
                className={`relative -ml-px block py-1 pr-2 ${LEVEL_INDENT[heading.level]} text-(--muted) transition-colors duration-200 before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-transparent before:transition-colors before:duration-200 hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) data-active:font-semibold data-active:text-(--text) data-active:before:bg-(--accent)`}
              >
                <span className="line-clamp-2">
                  {heading.text || "Untitled"}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
