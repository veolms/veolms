import { useMemo } from "react";
import { DiscussionMarkdown } from "../../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../../learning/discussion-editor/types";

/** A block with a call in it and no language named is JavaScript. */
const asCode = (text: string) =>
  text.replace(
    /^```([^\n]*)\n([\s\S]*?)^```/gm,
    (block, language: string, code: string) =>
      language.trim() || !/\w\(/.test(code) ? block : `\`\`\`js\n${code}\`\`\``,
  );

/**
 * A lab's Markdown (its problem, hints and editorial) drawn as learners see
 * it. The editor's Preview shows the editorial through this too, so the
 * author sees exactly what learners will.
 */
export function PracticeMarkdown({
  text,
  label,
  calm = false,
}: {
  text: string;
  label: string;
  /** The challenge's larger text and quiet code blocks. */
  calm?: boolean;
}) {
  const content = useMemo(
    () => createDiscussionDraft(calm ? asCode(text) : text),
    [calm, text],
  );
  return (
    <DiscussionMarkdown
      content={content}
      label={label}
      quietCode={calm}
      className={
        calm
          ? "text-base! leading-[1.65]! [&_.shiki]:text-sm [&_p]:my-3 [&_ul]:my-3 [&_ul]:space-y-2"
          : ""
      }
    />
  );
}
