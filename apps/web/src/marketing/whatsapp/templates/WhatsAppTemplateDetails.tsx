import type { WhatsAppTemplateDetail } from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { PencilSimpleIcon as Pencil } from "@phosphor-icons/react/PencilSimple";
import { TranslateIcon as Translate } from "@phosphor-icons/react/Translate";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState } from "react";

import { Button } from "../../../components/Button";
import { PageHeading } from "../../../components/PageHeading";
import { cn } from "../../../lib/utils";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import { previewDraftOf } from "../editor/templateDraft";
import { WhatsAppPreview } from "../preview/WhatsAppPreview";
import {
  CATEGORY_LABELS,
  canEditTemplate,
  KIND_LABELS,
  formatCount,
  formatWhen,
  languageName,
  rejectionText,
  templateStatusLabel,
  templateStatusTone,
  whatsAppTemplateEditPath,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import {
  ErrorBanner,
  NoticeBanner,
  StatusChip,
  dividerClass,
} from "../../marketingUi";
import { newCampaignPath } from "../../marketingHelpers";
import { templatesListPath } from "./listAddress";
import { TemplateDialogs, type TemplateDialog } from "./TemplateDialogs";

/** One template: how it looks, what Meta says about it, and what to do. */
export function WhatsAppTemplateDetails({
  template,
  onNavigatePage,
  setNotice,
}: WhatsAppScreenProps & { template: WhatsAppTemplateDetail }) {
  const [dialog, setDialog] = useState<TemplateDialog | null>(null);
  const deleted = template.deletedAt !== null;
  const active = template.status === "approved" && !deleted;
  const changeable = template.editable && !template.locked;
  const facts = [
    ["Category", CATEGORY_LABELS[template.category]],
    ["Type", KIND_LABELS[template.kind]],
    ["Language", languageName(template.language)],
    ["Messages sent", formatCount(template.sent)],
    ["Messages opened", formatCount(template.read)],
    template.deletedAt
      ? ["Deleted", formatWhen(template.deletedAt)]
      : ["Last edited", formatWhen(template.updatedAt)],
  ] as const;

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="whatsapp-template-title"
    >
      <header className={cn("border-b pb-4", dividerClass)}>
        <PageHeading
          id="whatsapp-template-title"
          title="Template"
          description={template.name}
          onNavigateBack={() => onNavigatePage?.(templatesListPath())}
          copyClassName="min-w-0 break-all"
        />
      </header>
      <div className="grid w-full min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22.5rem)]">
        <section
          aria-label="About this template"
          className={cn(surfaceClass, "grid min-w-0 gap-4 p-4 sm:p-6")}
        >
          {deleted ? (
            <StatusChip tone="plain">Deleted</StatusChip>
          ) : (
            <StatusChip
              tone={templateStatusTone(template.status, template.quality)}
            >
              {templateStatusLabel(template.status, template.quality)}
            </StatusChip>
          )}
          {deleted ? null : template.rejectionReason ? (
            <ErrorBanner>{rejectionText(template.rejectionReason)}</ErrorBanner>
          ) : null}
          {template.statusDetail && !deleted ? (
            <NoticeBanner>{template.statusDetail}</NoticeBanner>
          ) : null}
          {template.status === "pending" && !deleted ? (
            <NoticeBanner>
              Meta is checking this template. You can edit it after that.
            </NoticeBanner>
          ) : null}
          {template.locked ? (
            <NoticeBanner>
              Used for sign-in codes. It can’t be changed or deleted here.
            </NoticeBanner>
          ) : !template.editable ? (
            <NoticeBanner>
              View only: it was made in Meta with parts that can’t be edited
              here.
            </NoticeBanner>
          ) : null}
          <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-[12px] text-(--muted)">{label}</dt>
                <dd className="m-0 text-sm font-semibold break-words text-(--text)">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            {active && !template.locked ? (
              <Button
                onClick={() =>
                  onNavigatePage?.(
                    newCampaignPath({
                      channel: "whatsapp",
                      templateId: template.id,
                    }),
                  )
                }
              >
                <Send size={16} weight="bold" />
                New campaign
              </Button>
            ) : null}
            {canEditTemplate(template) ? (
              <Button
                variant="helper"
                onClick={() =>
                  onNavigatePage?.(whatsAppTemplateEditPath(template.id))
                }
              >
                <Pencil size={16} />
                Edit
              </Button>
            ) : null}
            {changeable ? (
              <>
                <Button
                  variant="quiet"
                  onClick={() => setDialog({ kind: "duplicate", template })}
                >
                  <Copy size={16} />
                  {deleted ? "Make a copy" : "Duplicate"}
                </Button>
                {deleted ? null : (
                  <Button
                    variant="quiet"
                    onClick={() => setDialog({ kind: "language", template })}
                  >
                    <Translate size={16} />
                    Add a language
                  </Button>
                )}
              </>
            ) : null}
            {template.locked || deleted ? null : (
              <Button
                variant="dangerOutline"
                onClick={() => setDialog({ kind: "delete", template })}
              >
                <Trash size={16} />
                Delete
              </Button>
            )}
          </div>
        </section>
        <WhatsAppPreview
          draft={previewDraftOf(template)}
          headerUrl={template.headerMediaUrl}
          className="justify-self-center"
        />
      </div>
      <TemplateDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        onCreated={(id) => onNavigatePage?.(whatsAppTemplateEditPath(id))}
        onDeleted={(message) => {
          setNotice?.(message);
          onNavigatePage?.(templatesListPath(), { replace: true });
        }}
      />
    </main>
  );
}
