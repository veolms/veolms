import {
  whatsAppVariables,
  type MarketingAudience,
  type WhatsAppAudience,
  type WhatsAppCampaign,
  type WhatsAppTemplateDetail,
} from "@veolms/contracts";
import { PaperPlaneTiltIcon as PaperPlane } from "@phosphor-icons/react/PaperPlaneTilt";
import { useState } from "react";

import { Button } from "../../../components/Button";
import { getApiError } from "../../../lib/api-error";
import { useAutosync } from "../../../lib/autosync";
import { useAcademyBrand } from "../../../services/academy";
import {
  useScheduleWhatsAppCampaign,
  useTestWhatsAppCampaign,
  useUpdateWhatsAppCampaign,
  useWhatsAppCampaignAction,
  useWhatsAppStatus,
  useWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { WorkshopSaveStatus } from "../../../workshops/WorkshopSaveStatus";
import {
  CampaignFrame,
  useCampaignStep,
  type CampaignStep,
} from "../../campaign/CampaignFrame";
import { DetailsStep, type CampaignDetails } from "../../campaign/DetailsStep";
import { SendButton } from "../../campaign/SendButton";
import { SendDialog } from "../../campaign/SendDialog";
import { SendStep } from "../../campaign/SendStep";
import { TemplateStep } from "../../campaign/TemplateStep";
import { useSendTime } from "../../campaign/useSendTime";
import { audienceIsComplete, audienceSummary } from "../../marketingHelpers";
import { FieldsSkeleton } from "../../MarketingSkeletons";
import { EditorCard, NoticeBanner } from "../../marketingUi";
import { AudienceStep } from "../../people/AudienceStep";
import { peopleCount } from "../../people/peopleWords";
import { useAudienceTotal } from "../../people/useAudienceTotal";
import { previewDraftOf } from "../editor/templateDraft";
import { PreviewSheet } from "../preview/PreviewSheet";
import { WhatsAppPreview } from "../preview/WhatsAppPreview";
import { SendTemplateDialog } from "../templates/SendTemplateDialog";
import { WHATSAPP_PATH, formatWhen, languageName } from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import {
  campaignVariablesOf,
  messageProblems,
  messageValuesFrom,
  previewValues,
  suggestedValue,
  testStartValues,
  withOfferCode,
  type MessageValues,
} from "./messageFields";
import { whatsAppSendNote } from "./sendNote";
import { TemplateChoices } from "./TemplateChoices";
import { VariableRows } from "./VariableRows";

interface FormState extends CampaignDetails {
  templateId: string;
  typed: MessageValues;
  audience: WhatsAppAudience;
}

const formFrom = (message: WhatsAppCampaign): FormState => ({
  name: message.name,
  description: message.description,
  templateId: message.templateId,
  typed: messageValuesFrom(message.variables),
  audience: message.audience,
});

const bodyOf = (form: FormState) => ({
  name: form.name,
  description: form.description,
  templateId: form.templateId,
  variables: campaignVariablesOf(form.typed),
  // A course or person still to be picked is not saved.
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

/** A WhatsApp campaign that is still a draft, a step at a time. */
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
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);
  const time = useSendTime();
  // Someone who left before filling it in goes on there.
  const [step, goTo] = useCampaignStep(() =>
    Object.keys(message.variables.values).length ? "send" : "message",
  );

  // What the server had on opening: its copies drop unfinished rows.
  const [initial] = useState(() => formFrom(message));
  const autosync = useAutosync<FormState, WhatsAppCampaign>({
    key: {
      entity: "whatsapp-message",
      entityId: message.id,
      scope: "campaign",
    },
    initialValue: initial,
    debounceMs: 1_200,
    maxWaitMs: 30_000,
    validate: (draft) =>
      draft.name.trim()
        ? true
        : { valid: false, message: "Name the campaign to save it" },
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
  const audienceComplete = audienceIsComplete(form.audience);
  const { count } = useAudienceTotal("whatsapp", form.audience);

  const templateActive = template.data?.status === "approved";
  const inTemplate =
    template.data && !templateActive
      ? ["This template is not active. Choose another one."]
      : [];
  const inMessage = draft ? messageProblems(draft, typed) : [];
  const problems = [
    ...(form.name.trim() ? [] : ["Name the campaign."]),
    ...inTemplate,
    ...inMessage,
    ...(audienceComplete ? [] : ["Choose who gets it."]),
    ...(count === 0 ? ["Nobody can get it yet."] : []),
  ];
  const unfinished = new Set<CampaignStep>([
    ...(form.name.trim() ? [] : ["details" as const]),
    ...(inTemplate.length ? ["template" as const] : []),
    ...(inMessage.length ? ["message" as const] : []),
    ...(!audienceComplete || count === 0 ? ["people" as const] : []),
  ]);
  const sendingOff = status ? !status.sendingEnabled : false;

  /** Saves everything, with the filled-in names, before it is used. */
  async function save() {
    await autosync.flush();
    await update.mutateAsync({
      id: message.id,
      body: bodyOf({ ...form, typed }),
    });
  }

  async function send() {
    setError("");
    try {
      await save();
      if (time.sendAt) {
        await schedule.mutateAsync({
          id: message.id,
          scheduledAt: time.sendAt,
        });
      } else {
        await action.mutateAsync({ id: message.id, action: "send" });
      }
      setNotice?.(
        time.sendAt
          ? `Scheduled for ${formatWhen(time.sendAt)}.`
          : "Sending now. You can follow it here.",
      );
    } catch (failure) {
      setConfirming(false);
      setError(getApiError(failure).message);
    }
  }

  async function sendTest(body: {
    phoneNo: string;
    values: Record<string, string>;
  }) {
    if (!form.name.trim()) {
      // Shaped as an API refusal, so the pop-up shows these words.
      throw {
        status: 409,
        code: "NO_NAME",
        message: "Name the campaign first.",
      };
    }
    await save();
    await test.mutateAsync({ id: message.id, body });
  }

  function changeAudience({ segment, ...rest }: MarketingAudience) {
    // "Didn't open an email" is only ever set by an email's Resend.
    if (segment.type !== "not_opened") {
      patch({ audience: { ...rest, segment } });
    }
  }

  const sending = update.isPending || schedule.isPending || action.isPending;
  const preview = shownDraft ? (
    <WhatsAppPreview
      draft={shownDraft}
      values={shownValues}
      headerUrl={template.data?.headerMediaUrl}
      className="mx-auto"
    />
  ) : null;
  const note = whatsAppSendNote(count, status);

  return (
    <CampaignFrame
      title={form.name || "Untitled campaign"}
      step={step}
      unfinished={unfinished}
      onStep={goTo}
      onLeave={() => onNavigatePage?.(WHATSAPP_PATH)}
      status={
        <WorkshopSaveStatus status={autosync.status} error={autosync.error} />
      }
      tools={
        step === "message" || step === "send" ? (
          <>
            {step === "message" && shownDraft ? (
              <PreviewSheet
                draft={shownDraft}
                values={shownValues}
                headerUrl={template.data?.headerMediaUrl}
              />
            ) : null}
            <Button
              variant="quiet"
              disabled={!templateActive || sendingOff || test.isPending}
              onClick={() => setTesting(true)}
            >
              <PaperPlane size={15} />
              Send a test
            </Button>
          </>
        ) : null
      }
      error={error}
      action={
        step === "send" ? (
          <SendButton
            count={count}
            later={time.later}
            disabled={
              problems.length > 0 ||
              !templateActive ||
              sendingOff ||
              time.isPast
            }
            isPending={sending && !confirming && time.later}
            onSend={() => (time.later ? void send() : setConfirming(true))}
          />
        ) : undefined
      }
    >
      <div className="grid min-w-0 gap-5">
        {sendingOff ? (
          <NoticeBanner>
            Sending is switched off. You can still write this draft.
          </NoticeBanner>
        ) : null}
        {step === "message"
          ? inTemplate.map((problem) => (
              <NoticeBanner key={problem}>{problem}</NoticeBanner>
            ))
          : null}
        {step === "details" ? (
          <DetailsStep value={form} onChange={patch} channel="whatsapp" />
        ) : step === "template" ? (
          <TemplateStep
            choices={
              <TemplateChoices
                value={form.templateId}
                onChange={(templateId) => {
                  if (templateId !== form.templateId) {
                    patch({
                      templateId,
                      typed: messageValuesFrom({ values: {} }),
                    });
                  }
                }}
                onNavigatePage={onNavigatePage}
              />
            }
            preview={preview}
          />
        ) : step === "message" ? (
          <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.6fr)]">
            <EditorCard title="Fill in the details">
              {draft ? (
                <VariableRows
                  draft={draft}
                  typed={typed}
                  onChange={(changes) =>
                    patch({ typed: { ...typed, ...changes } })
                  }
                />
              ) : template.isError ? (
                <p role="alert" className="m-0 text-[13px] text-(--muted)">
                  The template couldn’t load.
                </p>
              ) : (
                <FieldsSkeleton label="Loading the template" fields={2} />
              )}
            </EditorCard>
            <aside
              aria-label="Preview"
              className="hidden min-w-0 xl:sticky xl:top-4 xl:block"
            >
              {preview}
            </aside>
          </div>
        ) : step === "people" ? (
          <AudienceStep
            channel="whatsapp"
            audience={form.audience}
            onChange={changeAudience}
          />
        ) : (
          <SendStep
            onStep={goTo}
            time={time}
            problems={problems}
            note={note}
            rows={[
              { label: "Name", value: form.name || "–", step: "details" },
              {
                label: "Template",
                value: `${template.data?.name ?? message.templateName} · ${languageName(
                  template.data?.language ?? message.templateLanguage,
                )}`,
                step: "template",
              },
              {
                label: "People",
                value: audienceComplete
                  ? `${count === undefined ? "–" : peopleCount(count)} · ${audienceSummary(form.audience)}`
                  : "–",
                step: "people",
              },
            ]}
            preview={preview}
          />
        )}
      </div>
      {testing ? (
        <SendTemplateDialog
          title="Send a test"
          draft={draft ?? undefined}
          initialValues={
            draft ? testStartValues(draft, typed, academy?.name ?? "") : {}
          }
          onSend={sendTest}
          onSent={(sent) => setNotice?.(sent)}
          onClose={() => setTesting(false)}
        />
      ) : null}
      {confirming && count !== undefined ? (
        <SendDialog
          later={false}
          count={count}
          note={note}
          isPending={sending}
          error=""
          onClose={() => setConfirming(false)}
          onConfirm={() => void send()}
        />
      ) : null}
    </CampaignFrame>
  );
}
