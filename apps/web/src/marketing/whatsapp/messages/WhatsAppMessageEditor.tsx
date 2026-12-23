import {
  whatsAppVariables,
  type WhatsAppAudience,
  type WhatsAppCampaign,
  type WhatsAppTemplateDetail,
} from "@veolms/contracts";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useState } from "react";

import { Button } from "../../../components/Button";
import { PageHeading } from "../../../components/PageHeading";
import { useDebounce } from "../../../hooks/useDebounce";
import { getApiError } from "../../../lib/api-error";
import { useAutosync } from "../../../lib/autosync";
import { cn } from "../../../lib/utils";
import { useAcademyBrand } from "../../../services/academy";
import {
  useScheduleWhatsAppCampaign,
  useTestWhatsAppCampaign,
  useUpdateWhatsAppCampaign,
  useWhatsAppAudienceCount,
  useWhatsAppCampaignAction,
  useWhatsAppStatus,
  useWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { fieldClass } from "../../../workshops/workshopHelpers";
import { WorkshopSaveStatus } from "../../../workshops/WorkshopSaveStatus";
import { previewDraftOf } from "../editor/templateDraft";
import { PreviewSheet } from "../preview/PreviewSheet";
import { WhatsAppPreview } from "../preview/WhatsAppPreview";
import { WHATSAPP_PATH, formatWhen, languageName } from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import {
  EditorCard,
  ErrorBanner,
  FieldLabel,
  NoticeBanner,
  dividerClass,
} from "../whatsappUi";
import {
  campaignVariablesOf,
  messageProblems,
  messageValuesFrom,
  previewValues,
  suggestedValue,
  withOfferCode,
  type MessageValues,
} from "./messageFields";
import { RecipientCount } from "./RecipientCount";
import { SendDialog } from "./SendDialog";
import { MarketingAudiencePicker } from "../../MarketingAudiencePicker";
import { audienceIsComplete } from "../../marketingHelpers";
import { TemplatePickerDialog } from "./TemplatePickerDialog";
import { VariableRows } from "./VariableRows";

interface FormState {
  name: string;
  templateId: string;
  typed: MessageValues;
  audience: WhatsAppAudience;
}

const formFrom = (message: WhatsAppCampaign): FormState => ({
  name: message.name,
  templateId: message.templateId,
  typed: messageValuesFrom(message.variables),
  audience: message.audience,
});

const bodyOf = (form: FormState) => ({
  name: form.name,
  templateId: form.templateId,
  variables: campaignVariablesOf(form.typed),
  // A course or workshop still to be picked is not saved.
  ...(audienceIsComplete(form.audience) ? { audience: form.audience } : {}),
});

/** The typed values with the obvious ones filled in. */
function withSuggestions(
  typed: MessageValues,
  template: WhatsAppTemplateDetail | undefined,
): MessageValues {
  if (!template?.draft) return typed;
  const values = { ...typed.values };
  for (const variable of whatsAppVariables(template.draft)) {
    const suggested = suggestedValue(variable);
    if (!values[variable.key] && suggested) values[variable.key] = suggested;
  }
  return { ...typed, values };
}

/** A draft; nothing else can be changed. */
export function WhatsAppMessageEditor({
  message,
  onNavigatePage,
  setNotice,
}: WhatsAppScreenProps & { message: WhatsAppCampaign }) {
  const update = useUpdateWhatsAppCampaign();
  const schedule = useScheduleWhatsAppCampaign();
  const action = useWhatsAppCampaignAction();
  const test = useTestWhatsAppCampaign();
  const status = useWhatsAppStatus().data;
  const academy = useAcademyBrand().data;
  /** Asked with the count as it was, so saving can't change the question. */
  const [confirm, setConfirm] = useState<{
    later: boolean;
    count: number;
  } | null>(null);
  const [picking, setPicking] = useState(false);
  const [sendError, setSendError] = useState("");
  const [testMessage, setTestMessage] = useState("");

  // What the server had on opening: its copies drop unfinished rows.
  const [initial] = useState(() => formFrom(message));
  const autosync = useAutosync<FormState, WhatsAppCampaign>({
    key: {
      entity: "whatsapp-message",
      entityId: message.id,
      scope: "editor",
    },
    initialValue: initial,
    debounceMs: 1_200,
    maxWaitMs: 30_000,
    validate: (draft) =>
      draft.name.trim()
        ? true
        : { valid: false, message: "Name the message to save it" },
    sync: (draft) =>
      update.mutateAsync({ id: message.id, body: bodyOf(draft) }),
    onSynced: (_saved, submitted) => submitted,
  });
  const form = autosync.value;
  const patch = (changes: Partial<FormState>) =>
    autosync.update((current) => ({ ...current, ...changes }));

  const template = useWhatsAppTemplate(form.templateId);
  const typed = withSuggestions(form.typed, template.data);
  const draft = template.data ? previewDraftOf(template.data) : null;
  const shownDraft = draft ? withOfferCode(draft, typed) : null;
  const shownValues = shownDraft
    ? previewValues(shownDraft, typed, academy?.name ?? "")
    : {};
  const audience = useDebounce(form.audience, 400);
  const audienceComplete = audienceIsComplete(form.audience);
  const counting = useWhatsAppAudienceCount(
    audienceIsComplete(audience) ? audience : null,
  );
  // Only the count of the audience on screen, never the one before it.
  const count =
    audienceComplete &&
    audience === form.audience &&
    !counting.isPlaceholderData
      ? counting.data
      : undefined;

  const templateActive = template.data?.status === "approved";
  const problems = [
    ...(form.name.trim() ? [] : ["Name the message."]),
    ...(template.data && !templateActive
      ? ["This template is not active. Choose another one."]
      : []),
    ...(draft ? messageProblems(draft, typed) : []),
    ...(audienceComplete ? [] : ["Choose who gets it."]),
    ...(count?.canGetIt === 0 ? ["Nobody can get it yet."] : []),
  ];
  const sendingOff = status ? !status.sendingEnabled : false;
  const ready = Boolean(templateActive && count) && !problems.length;

  /** Saves everything, with the filled-in names, before it is used. */
  async function save() {
    await autosync.flush();
    await update.mutateAsync({
      id: message.id,
      body: bodyOf({ ...form, typed }),
    });
  }

  async function send(sendAt: string | null) {
    setSendError("");
    try {
      await save();
      if (sendAt) {
        await schedule.mutateAsync({ id: message.id, scheduledAt: sendAt });
      } else {
        await action.mutateAsync({ id: message.id, action: "send" });
      }
      setConfirm(null);
      setNotice?.(
        sendAt
          ? `Scheduled for ${formatWhen(sendAt)}.`
          : "Sending now. You can follow it here.",
      );
    } catch (error) {
      setSendError(getApiError(error).message);
    }
  }

  async function sendTest() {
    setTestMessage("");
    try {
      await save();
      await test.mutateAsync(message.id);
      setTestMessage("Test sent to your WhatsApp number.");
    } catch (error) {
      setTestMessage(getApiError(error).message);
    }
  }

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="whatsapp-message-title"
    >
      <header className={cn("grid gap-4 border-b pb-4", dividerClass)}>
        <PageHeading
          id="whatsapp-message-title"
          title={form.name || "Untitled message"}
          description="Fill it in, choose who gets it, then send it now or schedule it."
          onNavigateBack={() => onNavigatePage?.(WHATSAPP_PATH)}
          copyClassName="min-w-0 break-words"
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto">
            <WorkshopSaveStatus
              status={autosync.status}
              error={autosync.error}
            />
          </span>
          {shownDraft ? (
            <PreviewSheet
              draft={shownDraft}
              values={shownValues}
              headerUrl={template.data?.headerMediaUrl}
            />
          ) : null}
          <Button
            variant="quiet"
            disabled={!ready || sendingOff || test.isPending}
            onClick={() => void sendTest()}
          >
            {test.isPending ? "Sending test…" : "Send me a test"}
          </Button>
          <Button
            variant="quiet"
            disabled={!ready || sendingOff}
            onClick={() =>
              count && setConfirm({ later: true, count: count.canGetIt })
            }
          >
            <CalendarBlank size={16} />
            Schedule
          </Button>
          <Button
            disabled={!ready || sendingOff}
            onClick={() =>
              count && setConfirm({ later: false, count: count.canGetIt })
            }
          >
            <Send size={16} weight="bold" />
            Send now
          </Button>
        </div>
        {testMessage ? (
          <p
            role="status"
            className="m-0 text-right text-[13px] text-(--muted)"
          >
            {testMessage}
          </p>
        ) : null}
      </header>

      {sendingOff ? (
        <NoticeBanner>
          Sending is switched off. You can still write this draft.
        </NoticeBanner>
      ) : null}
      {sendError && !confirm ? <ErrorBanner>{sendError}</ErrorBanner> : null}

      <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.6fr)]">
        <div className="grid min-w-0 gap-5">
          <EditorCard title="Message">
            <div className="min-w-0">
              <FieldLabel
                htmlFor="whatsapp-message-name"
                hint="Only your team sees this"
              >
                Name
              </FieldLabel>
              <input
                id="whatsapp-message-name"
                value={form.name}
                maxLength={120}
                onChange={(event) => patch({ name: event.target.value })}
                className={`${fieldClass} w-full`}
              />
            </div>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="m-0 text-[12px] text-(--muted)">Template</p>
                <p className="m-0 text-sm font-semibold break-all text-(--text)">
                  {template.data?.name ?? message.templateName}
                  <span className="font-normal text-(--muted)">
                    {" "}
                    ·{" "}
                    {languageName(
                      template.data?.language ?? message.templateLanguage,
                    )}
                  </span>
                </p>
              </div>
              <Button variant="helper" onClick={() => setPicking(true)}>
                Change template
              </Button>
            </div>
          </EditorCard>

          <EditorCard title="Fill in the details">
            {draft ? (
              <VariableRows
                draft={draft}
                typed={typed}
                onChange={(changes) =>
                  patch({ typed: { ...typed, ...changes } })
                }
              />
            ) : (
              <p role="status" className="m-0 text-[13px] text-(--muted)">
                {template.isError
                  ? "The template couldn’t load."
                  : "Loading the template…"}
              </p>
            )}
          </EditorCard>

          <EditorCard title="Who gets it">
            <MarketingAudiencePicker
              audience={form.audience}
              onChange={(next) => {
                // "Didn't open an email" is only ever set by an email's Resend.
                const { segment } = next;
                if (segment.type === "not_opened") return;
                patch({ audience: { ...next, segment } });
              }}
              showCount={false}
            />
            {audienceComplete ? (
              <RecipientCount count={count} failed={counting.isError} />
            ) : (
              <p
                role="status"
                className="m-0 min-h-6 text-[13px] text-(--muted)"
              >
                Pick the course or workshop to see how many can get it.
              </p>
            )}
          </EditorCard>

          {problems.length ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-[13px] text-(--text)">
              <WarningCircle
                size={18}
                weight="fill"
                className="mt-0.5 shrink-0 text-amber-500"
              />
              <div>
                <p className="m-0 font-semibold">Before you send:</p>
                <ul className="m-0 mt-1 list-disc pl-4">
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}
        </div>
        <aside
          aria-label="Preview"
          className="hidden min-w-0 justify-items-center xl:sticky xl:top-4 xl:grid"
        >
          {shownDraft ? (
            <WhatsAppPreview
              draft={shownDraft}
              values={shownValues}
              headerUrl={template.data?.headerMediaUrl}
            />
          ) : null}
        </aside>
      </div>

      {confirm ? (
        <SendDialog
          later={confirm.later}
          count={confirm.count}
          status={status}
          isPending={update.isPending || schedule.isPending || action.isPending}
          error={sendError}
          onClose={() => {
            setConfirm(null);
            setSendError("");
          }}
          onConfirm={(sendAt) => void send(sendAt)}
        />
      ) : null}
      {picking ? (
        <TemplatePickerDialog
          confirmLabel="Use template"
          initialId={form.templateId}
          isPending={false}
          onNavigatePage={onNavigatePage}
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            if (picked.id !== form.templateId) {
              patch({
                templateId: picked.id,
                typed: messageValuesFrom({ values: {} }),
              });
            }
            setPicking(false);
          }}
        />
      ) : null}
    </main>
  );
}
