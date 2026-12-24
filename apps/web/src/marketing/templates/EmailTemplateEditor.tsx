import {
  type MarketingEmailContent,
  type MarketingEmailTemplate,
} from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState } from "react";

import { Button } from "../../components/Button";
import { PageHeading } from "../../components/PageHeading";
import { useAutosync } from "../../lib/autosync";
import { cn } from "../../lib/utils";
import {
  useEmailTemplate,
  useUpdateEmailTemplate,
} from "../../services/marketing";
import { fieldClass } from "../../workshops/workshopHelpers";
import { WorkshopSaveStatus } from "../../workshops/WorkshopSaveStatus";
import type { NavigateTo } from "../../routing/navigation";
import { EmailFields, blockProblem } from "../EmailFields";
import { EMAIL_TEMPLATES_PATH, newCampaignPath } from "../marketingHelpers";
import { MarketingPreview } from "../MarketingPreview";
import { EditorSkeleton } from "../MarketingSkeletons";
import {
  EditorCard,
  FieldLabel,
  LoadFailed,
  dividerClass,
} from "../marketingUi";
import { TEMPLATE_NAME_MAX } from "./SaveTemplateDialog";
import { useTemplateActions } from "./useTemplateActions";

interface ScreenProps {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

interface FormState extends MarketingEmailContent {
  name: string;
}

const formFrom = (template: MarketingEmailTemplate): FormState => ({
  name: template.name,
  subject: template.subject,
  preheader: template.preheader,
  blocks: template.blocks,
  design: template.design,
});

function Editor({
  template,
  onNavigatePage,
  setNotice,
}: ScreenProps & { template: MarketingEmailTemplate }) {
  const update = useUpdateEmailTemplate();
  const actions = useTemplateActions({
    onNavigatePage,
    setNotice,
    onDeleted: () => onNavigatePage?.(EMAIL_TEMPLATES_PATH),
  });
  const autosync = useAutosync<FormState, MarketingEmailTemplate>({
    key: { entity: "email-template", entityId: template.id, scope: "editor" },
    initialValue: formFrom(template),
    debounceMs: 1_200,
    maxWaitMs: 30_000,
    validate: (draft) => {
      if (!draft.name.trim()) {
        return { valid: false, message: "Name the template to save it" };
      }
      const problem = blockProblem(draft.blocks);
      return problem ? { valid: false, message: problem } : true;
    },
    sync: (body) => update.mutateAsync({ id: template.id, body }),
    onSynced: formFrom,
  });
  const form = autosync.value;
  const patch = (changes: Partial<FormState>) =>
    autosync.update((current) => ({ ...current, ...changes }));

  /** Saves what is still waiting; if it can't, it stays on this device. */
  function leave(to = EMAIL_TEMPLATES_PATH) {
    void autosync.flush().catch(() => undefined);
    onNavigatePage?.(to);
  }

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="email-template-title"
    >
      <header className={cn("grid gap-4 border-b pb-4", dividerClass)}>
        <PageHeading
          id="email-template-title"
          title={form.name || "Untitled template"}
          onNavigateBack={() => leave()}
          copyClassName="min-w-0 break-words"
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto">
            <WorkshopSaveStatus
              status={autosync.status}
              error={autosync.error}
            />
          </span>
          <Button
            variant="quiet"
            onClick={() => actions.askDelete(template)}
            className="hover:text-rose-500!"
          >
            <Trash size={16} />
            Delete
          </Button>
          <Button
            variant="quiet"
            disabled={actions.isDuplicating}
            onClick={() =>
              void autosync.flush().then(() => actions.duplicate(template))
            }
          >
            <Copy size={16} />
            Duplicate
          </Button>
          <Button
            onClick={() =>
              void autosync.flush().then(() =>
                onNavigatePage?.(
                  newCampaignPath({
                    channel: "email",
                    templateId: template.id,
                  }),
                ),
              )
            }
          >
            <Send size={16} weight="bold" />
            New campaign
          </Button>
        </div>
      </header>
      <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.8fr)]">
        <div className="grid min-w-0 gap-5">
          <EditorCard title="Template">
            <div className="min-w-0">
              <FieldLabel
                htmlFor="email-template-editor-name"
                hint="Only your team sees this"
              >
                Name
              </FieldLabel>
              <input
                id="email-template-editor-name"
                value={form.name}
                maxLength={TEMPLATE_NAME_MAX}
                onChange={(event) => patch({ name: event.target.value })}
                className={`${fieldClass} w-full`}
              />
            </div>
          </EditorCard>
          <EmailFields
            id="email-template"
            ownerId={template.id}
            value={form}
            onChange={patch}
          />
        </div>
        <div className="min-w-0 xl:sticky xl:top-4">
          <MarketingPreview
            subject={form.subject}
            preheader={form.preheader}
            blocks={form.blocks}
            design={form.design}
          />
        </div>
      </div>
      {actions.dialogs}
    </main>
  );
}

/** One email template, saved as it is written. */
export function EmailTemplateEditor({
  id,
  ...props
}: ScreenProps & { id: string }) {
  const query = useEmailTemplate(id);
  if (query.data) {
    return <Editor key={query.data.id} template={query.data} {...props} />;
  }
  if (query.isPending) {
    return <EditorSkeleton label="Loading template" />;
  }
  return (
    <main className="grid justify-items-center gap-2 py-10">
      {query.error.status === 404 ? (
        <p className="m-0 text-sm text-(--muted)">
          This template was not found. It may have been deleted.
        </p>
      ) : (
        <LoadFailed
          text="The template couldn’t load."
          onRetry={() => void query.refetch()}
        />
      )}
      <Button
        variant="quiet"
        onClick={() => props.onNavigatePage?.(EMAIL_TEMPLATES_PATH)}
      >
        Back to templates
      </Button>
    </main>
  );
}
