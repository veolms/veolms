import type { ReactNode } from "react";

import { EditorCard } from "../marketingUi";

/** The templates on one side, how the chosen one looks on the other. */
export function TemplateStep({
  description,
  choices,
  preview,
}: {
  description?: string;
  choices: ReactNode;
  preview: ReactNode;
}) {
  return (
    <div className="grid w-full min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,0.7fr)]">
      <EditorCard title="Choose a template" description={description}>
        {choices}
      </EditorCard>
      <div className="min-w-0 lg:sticky lg:top-4">{preview}</div>
    </div>
  );
}
