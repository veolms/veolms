import type { WhatsAppTemplateDraft } from "@veolms/contracts";

import { WhatsAppPreview } from "../preview/WhatsAppPreview";
import {
  CATEGORY_LABELS,
  KIND_LABELS,
  languageName,
  rejectionText,
} from "../whatsappHelpers";
import { EditorCard, ErrorBanner } from "../whatsappUi";

export function SubmitStep({
  draft,
  rejection,
}: {
  draft: WhatsAppTemplateDraft;
  /** Meta's reason when it refused the template at once. */
  rejection: string | null;
}) {
  const rows = [
    ["Name", draft.name],
    [
      "Category",
      `${CATEGORY_LABELS[draft.category]} · ${KIND_LABELS[draft.kind]}`,
    ],
    ["Language", languageName(draft.language)],
  ] as const;
  return (
    <EditorCard title="Submit for review">
      {rejection !== null ? (
        <ErrorBanner>
          {rejectionText(
            rejection ||
              "Meta gave no reason. Check the wording and try again.",
          )}
        </ErrorBanner>
      ) : null}
      <dl className="m-0 grid gap-3 sm:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[12px] text-(--muted)">{label}</dt>
            <dd className="m-0 text-sm font-semibold break-all text-(--text)">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <WhatsAppPreview draft={draft} className="mx-auto" />
      <p className="m-0 text-[13px] text-(--muted)">
        Meta usually decides within minutes, sometimes up to 24 hours.
      </p>
    </EditorCard>
  );
}
