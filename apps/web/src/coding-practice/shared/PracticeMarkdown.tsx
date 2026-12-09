import { useMemo } from "react";
import { DiscussionMarkdown } from "../../learning/discussion-editor/DiscussionMarkdown";
import { createDiscussionDraft } from "../../learning/discussion-editor/types";

/**
 * A lab's Markdown (its problem, hints and editorial) drawn as learners see
 * it. The editor's Preview shows the editorial through this too, so the
 * author sees exactly what learners will.
 */
export function PracticeMarkdown({
  text,
  label,
}: {
  text: string;
  label: string;
}) {
  const content = useMemo(() => createDiscussionDraft(text), [text]);
  return <DiscussionMarkdown content={content} label={label} />;
}
