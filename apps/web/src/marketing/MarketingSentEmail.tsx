import { useState } from "react";
import type { MarketingEmail } from "@veolms/contracts";
import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { UserFocusIcon as UserFocus } from "@phosphor-icons/react/UserFocus";

import { Button } from "../components/Button";
import { PageHeading } from "../components/PageHeading";
import { getApiError } from "../lib/api-error";
import { forgetDeviceDraft, useDeviceDraft } from "../lib/autosync";
import { cn } from "../lib/utils";
import type { NavigateTo } from "../routing/navigation";
import {
  useCancelMarketingEmail,
  useDuplicateMarketingEmail,
  usePauseMarketingEmail,
  useResendMarketingEmail,
  useScheduleMarketingEmail,
} from "../services/marketing";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import { fieldClass } from "../workshops/workshopHelpers";
import { CampaignControls } from "./campaign/CampaignControls";
import { sendTimeKey } from "./campaign/useSendTime";
import {
  EMAIL_STATUS_TONES,
  EMAIL_STATUS_WORDS,
  MARKETING_PATH,
  audienceSummary,
  formatWhen,
  leadsPathOf,
  marketingEmailPath,
} from "./marketingHelpers";
import { MarketingPreview } from "./MarketingPreview";
import { MarketingReport } from "./MarketingReport";
import {
  ErrorBanner,
  FieldLabel,
  NoticeBanner,
  StatusChip,
  dividerClass,
} from "./marketingUi";
import { useAudienceTotal } from "./people/useAudienceTotal";

/** An email campaign that is no longer a draft: controls, numbers, people. */
export function MarketingSentEmail({
  email,
  onNavigatePage,
  setNotice,
}: {
  email: MarketingEmail;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const duplicate = useDuplicateMarketingEmail();
  const resend = useResendMarketingEmail();
  const cancel = useCancelMarketingEmail();
  const pause = usePauseMarketingEmail();
  const schedule = useScheduleMarketingEmail();
  const [resendOpen, setResendOpen] = useState(false);
  const resendSubject = useDeviceDraft({
    key: { entity: "resend-subject", entityId: email.id, scope: "name" },
    initialValue: `In case you missed it: ${email.subject}`.slice(0, 150),
  });
  const { value: subject, setValue: setSubject } = resendSubject;
  const [error, setError] = useState("");
  const newTime = sendTimeKey("email", email.id, "reschedule");
  const scheduled = email.status === "scheduled";
  const { count } = useAudienceTotal(
    "email",
    scheduled ? email.audience : null,
  );
  const finished = email.status === "sent" || email.status === "cancelled";
  const notOpened = email.stats.sent - email.stats.opened;
  const isResend = email.audience?.segment.type === "not_opened";

  async function run(work: () => Promise<unknown>) {
    setError("");
    try {
      await work();
    } catch (failure) {
      setError(getApiError(failure).message);
    }
  }
  const open = ({ id }: MarketingEmail) =>
    onNavigatePage?.(marketingEmailPath(id));

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="marketing-sent-title"
    >
      <header className={cn("grid gap-3 border-b pb-4", dividerClass)}>
        <PageHeading
          id="marketing-sent-title"
          title={email.name}
          description={email.description || email.subject}
          onNavigateBack={() => onNavigatePage?.(MARKETING_PATH)}
          copyClassName="min-w-0 break-words"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-(--muted)">
            <StatusChip tone={EMAIL_STATUS_TONES[email.status]}>
              {EMAIL_STATUS_WORDS[email.status]}
            </StatusChip>
            {email.startedAt ? `Started ${formatWhen(email.startedAt)}` : null}
            {email.audience ? (
              <span>{audienceSummary(email.audience)}</span>
            ) : null}
          </span>
          <CampaignControls
            status={email.status}
            scheduledAt={email.scheduledAt}
            count={count}
            keepTime={newTime}
            isPending={
              cancel.isPending || pause.isPending || schedule.isPending
            }
            cancelMakesDraft
            onEdit={() => void run(() => cancel.mutateAsync(email.id))}
            onSend={(sendAt) =>
              run(async () => {
                await schedule.mutateAsync({ id: email.id, sendAt });
                forgetDeviceDraft(newTime);
              })
            }
            onPause={() =>
              void run(() => pause.mutateAsync({ id: email.id, paused: true }))
            }
            onResume={() =>
              void run(() => pause.mutateAsync({ id: email.id, paused: false }))
            }
            onCancel={() => run(() => cancel.mutateAsync(email.id))}
          >
            {email.stats.clicked > 0 ? (
              <Button
                variant="quiet"
                onClick={() => onNavigatePage?.(leadsPathOf("email"))}
              >
                <UserFocus size={16} />
                See leads
              </Button>
            ) : null}
            {scheduled ? null : (
              <Button
                variant="quiet"
                onClick={() =>
                  void run(async () =>
                    open(await duplicate.mutateAsync(email.id)),
                  )
                }
                disabled={duplicate.isPending}
              >
                <Copy size={16} />
                Duplicate
              </Button>
            )}
          </CampaignControls>
        </div>
      </header>

      {email.status === "paused" ? (
        <NoticeBanner>
          <strong>Paused.</strong>{" "}
          {email.pauseReason ?? "Nothing more is sent until you press Resume."}
        </NoticeBanner>
      ) : null}
      {scheduled && email.scheduledAt ? (
        <NoticeBanner>
          Scheduled for <strong>{formatWhen(email.scheduledAt)}</strong>.
        </NoticeBanner>
      ) : null}
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}

      <div
        className={cn(
          "grid w-full min-w-0 items-start gap-5",
          !scheduled && "xl:grid-cols-[minmax(0,1fr)_minmax(380px,0.7fr)]",
        )}
      >
        {scheduled ? null : (
          <div className="grid min-w-0 gap-5">
            <MarketingReport
              email={email}
              action={
                finished && !isResend && notOpened > 0 ? (
                  <Button variant="helper" onClick={() => setResendOpen(true)}>
                    <ArrowClockwise size={16} weight="bold" />
                    Resend to those who didn’t open
                  </Button>
                ) : null
              }
            />
          </div>
        )}
        <div className="min-w-0 xl:sticky xl:top-4">
          <MarketingPreview
            subject={email.subject}
            preheader={email.preheader}
            blocks={email.blocks}
            design={email.design}
          />
        </div>
      </div>

      <ConfirmActionModal
        id="marketing-resend"
        isOpen={resendOpen}
        isPending={resend.isPending}
        onClose={() => {
          resendSubject.startOver();
          setResendOpen(false);
        }}
        onConfirm={() =>
          void run(async () => {
            const copy = await resend.mutateAsync({ id: email.id, subject });
            resendSubject.forget();
            setNotice?.("A copy is ready. Check it, then send.");
            // After the dialog's Back entry is gone.
            window.setTimeout(() => open(copy), 50);
          }).finally(() => setResendOpen(false))
        }
        icon={ArrowClockwise}
        title="Resend to those who didn’t open"
        description="Makes a copy only for them. You check it before it’s sent."
        cancelLabel="Cancel"
        confirmLabel="Make the copy"
        pendingLabel="Making…"
        confirmDisabled={!subject.trim()}
      >
        <div>
          <FieldLabel htmlFor="marketing-resend-subject">
            New subject line
          </FieldLabel>
          <input
            id="marketing-resend-subject"
            type="text"
            value={subject}
            maxLength={150}
            onChange={(event) => setSubject(event.target.value)}
            className={`${fieldClass} w-full`}
          />
        </div>
      </ConfirmActionModal>
    </main>
  );
}
