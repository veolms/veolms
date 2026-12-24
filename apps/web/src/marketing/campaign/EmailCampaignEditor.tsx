import {
  DEFAULT_MARKETING_AUDIENCE,
  marketingEmailProblems,
  type MarketingAudience,
  type MarketingEmail,
  type MarketingEmailContent,
} from "@veolms/contracts";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { FloppyDiskIcon as Save } from "@phosphor-icons/react/FloppyDisk";
import { useState } from "react";

import { Button } from "../../components/Button";
import { getApiError } from "../../lib/api-error";
import { useAutosync } from "../../lib/autosync";
import type { NavigateTo } from "../../routing/navigation";
import {
  useScheduleMarketingEmail,
  useUpdateMarketingEmail,
} from "../../services/marketing";
import { WorkshopSaveStatus } from "../../workshops/WorkshopSaveStatus";
import { EmailFields, blockProblem } from "../EmailFields";
import {
  MARKETING_PATH,
  audienceIsComplete,
  audienceSummary,
  formatWhen,
} from "../marketingHelpers";
import { MarketingPreview } from "../MarketingPreview";
import { AudienceStep } from "../people/AudienceStep";
import { peopleCount } from "../people/peopleWords";
import { useAudienceTotal } from "../people/useAudienceTotal";
import {
  EmailTemplateChoices,
  useEmailTemplateContent,
  type EmailTemplateChoice,
} from "../templates/EmailTemplateChoices";
import { SaveTemplateDialog } from "../templates/SaveTemplateDialog";
import { useSendTest } from "../useSendTest";
import {
  CampaignFrame,
  useCampaignStep,
  type CampaignStep,
} from "./CampaignFrame";
import { DetailsStep, type CampaignDetails } from "./DetailsStep";
import { SendButton } from "./SendButton";
import { SendDialog } from "./SendDialog";
import { SendStep } from "./SendStep";
import { TemplateStep } from "./TemplateStep";
import { sendTimeKey, useSendTime } from "./useSendTime";

interface FormState extends CampaignDetails, MarketingEmailContent {
  audience: MarketingAudience;
}

const formFrom = (email: MarketingEmail): FormState => ({
  name: email.name,
  description: email.description,
  subject: email.subject,
  preheader: email.preheader,
  blocks: email.blocks,
  design: email.design,
  audience: email.audience ?? DEFAULT_MARKETING_AUDIENCE,
});

function messageProblems({ subject, blocks }: MarketingEmailContent) {
  const unfinished = blockProblem(blocks);
  return [
    ...marketingEmailProblems({ subject, blocks }),
    ...(unfinished ? [unfinished] : []),
  ];
}

/** An email campaign that is still a draft, a step at a time. */
export function EmailCampaignEditor({
  email,
  onNavigatePage,
  setNotice,
}: {
  email: MarketingEmail;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const update = useUpdateMarketingEmail();
  const schedule = useScheduleMarketingEmail();
  const autosync = useAutosync<FormState, MarketingEmail>({
    key: { entity: "marketing-email", entityId: email.id, scope: "campaign" },
    initialValue: formFrom(email),
    debounceMs: 1_200,
    maxWaitMs: 30_000,
    validate: (draft) => {
      if (!draft.name.trim()) {
        return { valid: false, message: "Name the campaign to save it" };
      }
      const problem = blockProblem(draft.blocks);
      return problem ? { valid: false, message: problem } : true;
    },
    sync: ({ audience, ...draft }) =>
      update.mutateAsync({
        id: email.id,
        body: {
          ...draft,
          // A course or person still to be picked is not saved.
          ...(audienceIsComplete(audience) ? { audience } : {}),
        },
      }),
    onSynced: (saved, submitted) => ({
      ...formFrom(saved),
      audience: submitted.audience,
    }),
  });
  const form = autosync.value;
  const patch = (changes: Partial<FormState>) =>
    autosync.update((current) => ({ ...current, ...changes }));

  const [step, goTo] = useCampaignStep(() =>
    messageProblems(email).length ? "message" : "send",
  );
  /** Another template, until Next puts it in place of the words. */
  const [choice, setChoice] = useState<EmailTemplateChoice | null>(null);
  const chosen = useEmailTemplateContent(choice);
  const [dialog, setDialog] = useState<"send" | "save-template" | null>(null);
  const [error, setError] = useState("");
  const time = useSendTime(false, null, sendTimeKey("email", email.id, "send"));
  const test = useSendTest(email.id, () => autosync.flush());

  const inMessage = messageProblems(form);
  const audienceComplete = audienceIsComplete(form.audience);
  const { count } = useAudienceTotal("email", form.audience);
  const problems = [
    ...(form.name.trim() ? [] : ["Name the campaign."]),
    ...inMessage,
    ...(audienceComplete ? [] : ["Choose who gets it."]),
    ...(count === 0 ? ["Nobody can get it yet."] : []),
  ];
  const unfinished = new Set<CampaignStep>([
    ...(form.name.trim() ? [] : ["details" as const]),
    ...(inMessage.length ? ["message" as const] : []),
    ...(!audienceComplete || count === 0 ? ["people" as const] : []),
  ]);

  /** Saves what is still waiting; if it can't, it stays on this device. */
  function leave(to = MARKETING_PATH) {
    void autosync.flush().catch(() => undefined);
    onNavigatePage?.(to);
  }

  async function send() {
    setError("");
    try {
      await autosync.flush();
      const saved = await schedule.mutateAsync({
        id: email.id,
        sendAt: time.sendAt,
      });
      time.forget();
      setNotice?.(
        time.sendAt
          ? `Scheduled for ${formatWhen(saved.scheduledAt ?? time.sendAt)}.`
          : "Sending now. You can follow it here.",
      );
    } catch (failure) {
      setDialog(null);
      setError(getApiError(failure).message);
    }
  }

  const preview = (
    <MarketingPreview
      subject={form.subject}
      preheader={form.preheader}
      blocks={form.blocks}
      design={form.design}
      onSendTest={test.send}
      testPending={test.isPending}
      testDisabled={inMessage.length > 0}
      testMessage={test.message}
    />
  );

  return (
    <CampaignFrame
      title={form.name || "Untitled campaign"}
      step={step}
      unfinished={unfinished}
      onStep={goTo}
      onLeave={() => leave()}
      status={
        <WorkshopSaveStatus status={autosync.status} error={autosync.error} />
      }
      tools={
        step === "message" ? (
          <>
            <Button
              variant="quiet"
              className="xl:hidden"
              onClick={() =>
                document
                  .getElementById("campaign-preview")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              <Eye size={16} />
              Preview
            </Button>
            <Button variant="quiet" onClick={() => setDialog("save-template")}>
              <Save size={16} />
              Save as template
            </Button>
          </>
        ) : null
      }
      error={error}
      nextLabel={step === "template" && choice ? "Use template" : "Next"}
      nextDisabled={step === "template" && choice !== null && !chosen.data}
      onNext={
        step === "template" && choice
          ? () => {
              if (!chosen.data) return;
              const { subject, preheader, blocks, design } = chosen.data;
              patch({ subject, preheader, blocks, design });
              setChoice(null);
              goTo("message");
            }
          : undefined
      }
      action={
        step === "send" ? (
          <SendButton
            count={count}
            later={time.later}
            disabled={problems.length > 0 || time.isPast}
            isPending={schedule.isPending}
            onSend={() => (time.later ? void send() : setDialog("send"))}
          />
        ) : undefined
      }
    >
      {step === "details" ? (
        <DetailsStep value={form} onChange={patch} channel="email" />
      ) : step === "template" ? (
        <TemplateStep
          description="Another template replaces what is written now."
          choices={<EmailTemplateChoices value={choice} onChange={setChoice} />}
          preview={
            choice ? (
              chosen.data ? (
                <MarketingPreview {...chosen.data} />
              ) : null
            ) : (
              preview
            )
          }
        />
      ) : step === "message" ? (
        <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.8fr)]">
          <div className="grid min-w-0 gap-5">
            <EmailFields
              id="campaign"
              ownerId={email.id}
              value={form}
              onChange={patch}
            />
          </div>
          <div
            id="campaign-preview"
            className="min-w-0 scroll-mt-4 xl:sticky xl:top-4"
          >
            {preview}
          </div>
        </div>
      ) : step === "people" ? (
        <AudienceStep
          channel="email"
          campaignId={email.id}
          audience={form.audience}
          onChange={(audience) => patch({ audience })}
        />
      ) : (
        <SendStep
          onStep={goTo}
          time={time}
          problems={problems}
          codes={form.blocks.flatMap((block) =>
            block.type === "coupon" ? [block.code] : [],
          )}
          rows={[
            { label: "Name", value: form.name || "–", step: "details" },
            {
              label: "Subject line",
              value: form.subject || "–",
              step: "message",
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
      {dialog === "send" && count !== undefined ? (
        <SendDialog
          later={false}
          count={count}
          isPending={schedule.isPending}
          error=""
          onClose={() => setDialog(null)}
          onConfirm={() => void send()}
        />
      ) : null}
      {dialog === "save-template" ? (
        <SaveTemplateDialog
          emailId={email.id}
          suggestedName={form.name}
          beforeSave={() => autosync.flush()}
          onClose={() => setDialog(null)}
          onSaved={(name) => {
            setDialog(null);
            setNotice?.(`Saved the template “${name}”.`);
          }}
        />
      ) : null}
    </CampaignFrame>
  );
}
