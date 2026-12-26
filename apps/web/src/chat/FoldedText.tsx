import { useState } from "react";

import { closeCutCode } from "./MessageText";

/** Longer texts show this much, then "Read more". */
const LONG_TEXT_CHARS = 700;
/** Not folded for only a few more characters. */
const FOLD_SLACK = 200;

/** WhatsApp folds a very long text: the start, then "Read more". */
export function useFoldedText(text: string) {
  const [expanded, setExpanded] = useState(false);
  const collapsed = !expanded && text.length > LONG_TEXT_CHARS + FOLD_SLACK;
  return {
    shown: collapsed
      ? closeCutCode(
          text.slice(0, LONG_TEXT_CHARS).replace(/\s+\S*$/, ""),
          text,
        )
      : text,
    collapsed,
    expand: () => setExpanded(true),
  };
}

/** What follows the start of a folded text. */
export function ReadMore({ onClick }: { onClick: () => void }) {
  return (
    <>
      {"… "}
      <button
        type="button"
        onClick={onClick}
        className="cursor-pointer border-0 bg-transparent p-0 text-[0.88em] font-semibold text-(--accent-ink) hover:underline"
      >
        Read more
      </button>
    </>
  );
}
