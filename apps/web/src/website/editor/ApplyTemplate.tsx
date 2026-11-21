import { useState } from "react";
import type { SiteThemeId } from "@veolms/contracts";
import { ArrowsClockwiseIcon as ArrowsClockwise } from "@phosphor-icons/react/ArrowsClockwise";
import {
  SITE_TEMPLATES,
  templateSections,
  type SiteTemplate,
} from "@veolms/site-render";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { fieldLabelClasses } from "./editorStyles";
import type { EditablePage, PageEdit } from "./pageDocument";

/**
 * Start this page over from a template (PRD TPL-05): its sections are
 * replaced after a confirm, as one step Undo takes back. The page's name,
 * address and search words stay.
 */
export function ApplyTemplate({
  page,
  themeId,
  onEdit,
}: {
  page: EditablePage;
  themeId: SiteThemeId;
  onEdit: (edit: PageEdit) => void;
}) {
  const [asking, setAsking] = useState<SiteTemplate | null>(null);
  return (
    <div className="grid gap-2">
      <span className={`${fieldLabelClasses} mb-0`}>
        Start over from a template
      </span>
      <div className="grid gap-1.5">
        {SITE_TEMPLATES.map((template) => (
          <button
            key={template.id}
            type="button"
            onClick={() => setAsking(template)}
            className="grid cursor-pointer gap-0.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_9%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] px-3 py-2 text-left transition-colors hover:border-(--accent)/50"
          >
            <span className="text-[12.5px] font-semibold text-(--text)">
              {template.name}
            </span>
            <span className="text-[11.5px] leading-snug text-(--muted)">
              {template.bestFor}
            </span>
          </button>
        ))}
      </div>
      <ConfirmActionModal
        id="website-apply-template"
        isOpen={asking !== null}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          if (!asking) return;
          onEdit({
            type: "replace",
            document: {
              ...page,
              sections: templateSections(asking, themeId),
            },
          });
          setAsking(null);
        }}
        icon={ArrowsClockwise}
        title="Replace this page's sections?"
        description={`The ${page.sections.length} sections on this page are swapped for the ${asking?.name ?? ""} template. Its name, address and search words stay. Undo brings the old sections back.`}
        cancelLabel="Cancel"
        confirmLabel="Replace sections"
        pendingLabel="Replacing…"
      />
    </div>
  );
}
