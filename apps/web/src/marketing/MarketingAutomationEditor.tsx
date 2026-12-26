import {
  MARKETING_AUTOMATIONS,
  marketingEmailProblems,
  type MarketingAutomationKey,
  type MarketingAutomationSettings,
  type MarketingEmail,
  type MarketingEmailContent,
} from "@veolms/contracts";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { useMemo, useState } from "react";

import { Button } from "../components/Button";
import { PageHeading } from "../components/PageHeading";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { getApiError } from "../lib/api-error";
import { useAutosync } from "../lib/autosync";
import { cn } from "../lib/utils";
import type { NavigateTo } from "../routing/navigation";
import {
  useMarketingAudienceOptions,
  useSetMarketingAutomationActive,
  useUpdateMarketingEmail,
} from "../services/marketing";
import { ThemedSelect } from "../ThemedSelect";
import { WorkshopSaveStatus } from "../workshops/WorkshopSaveStatus";
import { fieldClass, selectTriggerClass } from "../workshops/workshopHelpers";
import { keepSecondReminderAfterFirst } from "./checkoutReminderLabels";
import { EmailFields, blockProblem } from "./EmailFields";
import {
  CheckoutStepOneOptions,
  CheckoutStepTwoNote,
} from "./MarketingCheckoutSteps";
import { MARKETING_AUTOMATIONS_PATH } from "./marketingHelpers";
import { MarketingPreview } from "./MarketingPreview";
import { MarketingReport } from "./MarketingReport";
import {
  EditorCard,
  ErrorBanner,
  FieldLabel,
  StatusChip,
  dividerClass,
} from "./marketingUi";
import { ProblemsBanner } from "./ProblemsBanner";
import { EmailTemplateTools } from "./templates/EmailTemplateTools";
import { useSendTest } from "./useSendTest";

interface FormState extends MarketingEmailContent {
  settings: MarketingAutomationSettings | null;
}

const formFrom = (email: MarketingEmail): FormState => ({
  subject: email.subject,
  preheader: email.preheader,
  blocks: email.blocks,
  design: email.design,
  settings: email.settings,
});

const stepPath = (step: 1 | 2) =>
  `${MARKETING_AUTOMATIONS_PATH}/checkout_reminder${step === 2 ? "?step=2" : ""}`;

/** One automation: its email, when it sends, and how it is doing. */
export function MarketingAutomationEditor({
  email,
  automationKey,
  onNavigatePage,
  setNotice,
}: {
  email: MarketingEmail;
  automationKey: MarketingAutomationKey;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const meta = MARKETING_AUTOMATIONS[automationKey];
  const isCheckout = automationKey === "checkout_reminder";
  // Step 2 of a checkout reminder has no timing or switch of its own.
  const secondEmail = isCheckout && email.step === 2;
  const active = email.status === "active";
  const update = useUpdateMarketingEmail();
  const setActive = useSetMarketingAutomationActive();
  const options = useMarketingAudienceOptions({ enabled: meta.perCourse });
  const [error, setError] = useState("");

  const autosync = useAutosync<FormState, MarketingEmail>({
    key: { entity: "marketing-email", entityId: email.id, scope: "editor" },
    initialValue: formFrom(email),
    debounceMs: 1_200,
    maxWaitMs: 30_000,
    validate: (draft) => {
      const problem = blockProblem(draft.blocks);
      return problem ? { valid: false, message: problem } : true;
    },
    sync: ({ settings, ...content }) =>
      update.mutateAsync({
        id: email.id,
        body: { ...content, ...(!secondEmail && settings ? { settings } : {}) },
      }),
    onSynced: formFrom,
  });
  const form = autosync.value;
  const patch = (changes: Partial<FormState>) =>
    autosync.update((current) => ({ ...current, ...changes }));
  const test = useSendTest(email.id, () => autosync.flush());

  const unfinished = blockProblem(form.blocks);
  const problems = useMemo(
    () => [
      ...marketingEmailProblems({ subject: form.subject, blocks: form.blocks }),
      ...(unfinished ? [unfinished] : []),
    ],
    [form.subject, form.blocks, unfinished],
  );
  const settings = form.settings;
  const patchSettings = (changes: Partial<MarketingAutomationSettings>) =>
    settings && patch({ settings: { ...settings, ...changes } });

  async function toggle(next: boolean) {
    setError("");
    try {
      await autosync.flush();
      await setActive.mutateAsync({ key: automationKey, active: next });
      setNotice?.(`${meta.title} is ${next ? "on" : "off"}.`);
    } catch (failure) {
      setError(getApiError(failure).message);
    }
  }

  /** Saves what is still waiting; if it can't, it stays on this device. */
  function leave(to = MARKETING_AUTOMATIONS_PATH) {
    void autosync.flush().catch(() => undefined);
    onNavigatePage?.(to);
  }

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="marketing-automation-title"
    >
      <header className={cn("grid gap-4 border-b pb-4", dividerClass)}>
        <PageHeading
          id="marketing-automation-title"
          title={meta.title}
          description={meta.description}
          onNavigateBack={() => leave()}
          copyClassName="min-w-0 break-words"
        />
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={active ? "green" : "plain"}>
            {active ? "On" : "Off"}
          </StatusChip>
          <WorkshopSaveStatus status={autosync.status} error={autosync.error} />
          <span className="ml-auto flex flex-wrap items-center gap-3">
            <Button
              variant="quiet"
              className="xl:hidden"
              onClick={() =>
                document
                  .getElementById("marketing-preview")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              <Eye size={16} />
              Preview
            </Button>
            {secondEmail ? null : (
              <ToggleSwitch
                checked={active}
                onChange={(next) => void toggle(next)}
                label={active ? "Turn off" : "Turn on"}
                disabled={
                  setActive.isPending || (!active && problems.length > 0)
                }
              />
            )}
          </span>
        </div>
      </header>

      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <ProblemsBanner title="Before you switch it on:" problems={problems} />

      <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.8fr)]">
        <div className="grid min-w-0 gap-5">
          <EmailTemplateTools
            emailId={email.id}
            emailName={meta.title}
            onUse={patch}
            beforeSave={() => autosync.flush()}
            onNavigatePage={onNavigatePage}
            setNotice={setNotice}
          />

          {secondEmail ? (
            <EditorCard title="When it sends">
              <CheckoutStepTwoNote onEditStepOne={() => leave(stepPath(1))} />
            </EditorCard>
          ) : settings ? (
            <EditorCard
              title="When it sends"
              description={
                isCheckout
                  ? "At most two reminders for a checkout. They stop once the person buys."
                  : meta.stopsWhen
                    ? `Once for each person. Skipped if ${meta.stopsWhen.toLowerCase()}.`
                    : "Once for each person."
              }
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <FieldLabel
                    htmlFor="marketing-wait"
                    hint={`${meta.min}–${meta.max} ${meta.unit}`}
                  >
                    {meta.waitLabel}
                  </FieldLabel>
                  <div className="flex items-center gap-2">
                    <input
                      id="marketing-wait"
                      type="number"
                      inputMode="numeric"
                      min={meta.min}
                      max={meta.max}
                      value={settings.wait}
                      onChange={(event) => {
                        const typed = Math.round(
                          Number(event.target.value) || 0,
                        );
                        patch({
                          settings: keepSecondReminderAfterFirst({
                            ...settings,
                            wait: Math.max(meta.min, Math.min(meta.max, typed)),
                          }),
                        });
                      }}
                      className={`${fieldClass} w-28`}
                    />
                    <span className="text-sm text-(--muted)">
                      {meta.unit}
                      {meta.unit === "hours" && settings.wait === 0
                        ? " (right away)"
                        : ""}
                    </span>
                  </div>
                </div>
                {meta.perCourse ? (
                  <div className="min-w-0">
                    <FieldLabel htmlFor="marketing-course">For</FieldLabel>
                    <div className={`${fieldClass} flex w-full items-center`}>
                      <ThemedSelect
                        id="marketing-course"
                        value={settings.courseId ?? ""}
                        onValueChange={(courseId) =>
                          patchSettings({ courseId: courseId || null })
                        }
                        options={[
                          ["", "Any course"],
                          ...(options.data?.courses ?? []).map(
                            (course) => [course.id, course.title] as const,
                          ),
                        ]}
                        searchable={(options.data?.courses.length ?? 0) > 8}
                        searchPlaceholder="Search courses"
                        ariaLabel="For"
                        triggerClassName={selectTriggerClass}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
              {isCheckout ? (
                <CheckoutStepOneOptions
                  settings={settings}
                  onChange={(next) => patch({ settings: next })}
                  onEditStepTwo={() => leave(stepPath(2))}
                />
              ) : null}
              <p className="m-0 text-[12px] text-(--muted)">
                Only what happens after you switch it on counts.
              </p>
            </EditorCard>
          ) : null}

          <EmailFields
            ownerId={email.id}
            id="marketing"
            value={form}
            onChange={patch}
            aboutCourse={meta.aboutCourse}
          />
          <MarketingReport email={email} />
        </div>

        <div
          id="marketing-preview"
          className="min-w-0 scroll-mt-4 xl:sticky xl:top-4"
        >
          <MarketingPreview
            subject={form.subject}
            preheader={form.preheader}
            blocks={form.blocks}
            design={form.design}
            automationKey={automationKey}
            onSendTest={test.send}
            testPending={test.isPending}
            testDisabled={Boolean(unfinished)}
            testMessage={test.message}
          />
        </div>
      </div>
    </main>
  );
}
