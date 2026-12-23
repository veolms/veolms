import type { WhatsAppCampaign } from "@veolms/contracts";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";
import { useState } from "react";

import { Button } from "../../../components/Button";
import { PageHeading } from "../../../components/PageHeading";
import { getApiError } from "../../../lib/api-error";
import { cn } from "../../../lib/utils";
import {
  useScheduleWhatsAppCampaign,
  useWhatsAppAudienceCount,
  useWhatsAppCampaignAction,
  useWhatsAppReport,
  useWhatsAppStatus,
  type WhatsAppCampaignAction,
} from "../../../services/whatsapp-marketing";
import { ConfirmActionModal } from "../../../shell/ConfirmActionModal";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import {
  CAMPAIGN_STATUS_TONES,
  CAMPAIGN_STATUS_WORDS,
  WHATSAPP_PATH,
  formatCount,
  formatWhen,
  languageName,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import {
  CardHeader,
  ErrorBanner,
  NoticeBanner,
  StatusChip,
  dividerClass,
} from "../../marketingUi";
import { RecipientList } from "./RecipientList";
import { SendDialog } from "./SendDialog";

/** A message that is no longer a draft: controls, numbers and people. */
export function WhatsAppReport({
  message,
  onNavigatePage,
}: WhatsAppScreenProps & { message: WhatsAppCampaign }) {
  const sending = message.status === "sending";
  const scheduled = message.status === "scheduled";
  const schedule = useScheduleWhatsAppCampaign();
  const status = useWhatsAppStatus().data;
  const audience = useWhatsAppAudienceCount(
    scheduled ? message.audience : null,
  );
  const [confirm, setConfirm] = useState<"now" | "later" | null>(null);
  const sendingOff = status ? !status.sendingEnabled : false;
  const report = useWhatsAppReport(message.id, sending);
  const action = useWhatsAppCampaignAction();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");
  const counts = report.data?.campaign.counts ?? message.counts;
  const done = counts.total - counts.pending;
  const stats = [
    ["Sent", counts.sent],
    ["Delivered", counts.delivered],
    ["Read", counts.read],
    ["Replied", counts.replied],
    ["Failed", counts.failed],
    ["Stopped", counts.stopped],
  ] as const;

  function run(next: WhatsAppCampaignAction) {
    setError("");
    action.mutate(
      { id: message.id, action: next },
      {
        onSuccess: () => setCancelling(false),
        onError: (failure) => {
          setCancelling(false);
          setError(getApiError(failure).message);
        },
      },
    );
  }

  async function send(sendAt: string | null) {
    setError("");
    try {
      if (sendAt) {
        await schedule.mutateAsync({ id: message.id, scheduledAt: sendAt });
      } else {
        await action.mutateAsync({ id: message.id, action: "send" });
      }
    } catch (failure) {
      setError(getApiError(failure).message);
    }
    setConfirm(null);
  }

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="whatsapp-report-title"
    >
      <header className={cn("grid gap-3 border-b pb-4", dividerClass)}>
        <PageHeading
          id="whatsapp-report-title"
          title={message.name}
          description={`${message.templateName} · ${languageName(message.templateLanguage)}`}
          onNavigateBack={() => onNavigatePage?.(WHATSAPP_PATH)}
          copyClassName="min-w-0 break-words"
        />
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={CAMPAIGN_STATUS_TONES[message.status]}>
            {CAMPAIGN_STATUS_WORDS[message.status]}
          </StatusChip>
          {message.startedAt ? (
            <span className="text-[13px] text-(--muted)">
              Started {formatWhen(message.startedAt)}
            </span>
          ) : null}
          <span className="ml-auto flex flex-wrap gap-2">
            {scheduled ? (
              <>
                <Button
                  variant="quiet"
                  disabled={sendingOff || !audience.data}
                  onClick={() => setConfirm("later")}
                >
                  <CalendarBlank size={16} />
                  Change time
                </Button>
                <Button
                  disabled={sendingOff || !audience.data}
                  onClick={() => setConfirm("now")}
                >
                  <Send size={16} weight="bold" />
                  Send now
                </Button>
              </>
            ) : null}
            {sending ? (
              <Button
                variant="quiet"
                disabled={action.isPending}
                onClick={() => run("pause")}
              >
                <Pause size={16} />
                Pause
              </Button>
            ) : null}
            {message.status === "paused" ? (
              <Button disabled={action.isPending} onClick={() => run("resume")}>
                <Play size={16} />
                Resume
              </Button>
            ) : null}
            {sending || scheduled || message.status === "paused" ? (
              <Button
                variant="dangerOutline"
                disabled={action.isPending}
                onClick={() => setCancelling(true)}
              >
                <XCircle size={16} />
                Cancel
              </Button>
            ) : null}
          </span>
        </div>
      </header>

      {message.status === "paused" ? (
        <NoticeBanner>
          <strong>Paused.</strong>{" "}
          {message.pauseReason ??
            "Nothing more is sent until you press Resume."}
        </NoticeBanner>
      ) : null}
      {scheduled && message.scheduledAt ? (
        <NoticeBanner>
          Scheduled for <strong>{formatWhen(message.scheduledAt)}</strong>. To
          change what it says or who gets it, cancel it and duplicate it.
        </NoticeBanner>
      ) : null}
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}

      {scheduled ? null : (
        <>
          <section aria-label="Results" className={cn(surfaceClass, "min-w-0")}>
            <CardHeader
              title="Results"
              description={`${formatCount(counts.total)} on the list. Read counts only people who share read receipts.`}
            />
            {sending && counts.total > 0 ? (
              <div className="grid gap-1 px-4 pt-4 sm:px-7">
                <progress
                  value={done}
                  max={counts.total}
                  aria-label="Sending progress"
                  className="h-2 w-full accent-(--accent)"
                />
                <p className="m-0 text-[12px] text-(--muted)">
                  {formatCount(done)} of {formatCount(counts.total)} done
                </p>
              </div>
            ) : null}
            <dl className="m-0 grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 sm:px-7 lg:grid-cols-6">
              {stats.map(([label, value]) => (
                <div
                  key={label}
                  className={cn(
                    "min-w-0 rounded-xl border bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] px-4 py-3",
                    dividerClass,
                  )}
                >
                  <dt className="text-[12px] font-medium text-(--muted)">
                    {label}
                  </dt>
                  <dd className="m-0 mt-0.5 text-xl font-bold tracking-tight text-(--text)">
                    {formatCount(value)}
                  </dd>
                </div>
              ))}
            </dl>
            {report.data?.problems.length ? (
              <div className="px-4 pb-4 sm:px-7">
                <h3 className="m-0 text-[13px] font-semibold text-(--text)">
                  Why some weren’t sent
                </h3>
                <ul className="m-0 mt-1 grid list-none gap-1 p-0 text-[13px] text-(--muted)">
                  {report.data.problems.map((problem) => (
                    <li
                      key={`${problem.status}:${problem.reason}`}
                      className="flex justify-between gap-3"
                    >
                      <span className="min-w-0">{problem.reason}</span>
                      <span className="font-semibold text-(--text)">
                        {formatCount(problem.count)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <RecipientList id={message.id} live={sending} />
        </>
      )}

      {confirm && audience.data ? (
        <SendDialog
          later={confirm === "later"}
          count={audience.data.canGetIt}
          status={status}
          isPending={schedule.isPending || action.isPending}
          error=""
          onClose={() => setConfirm(null)}
          onConfirm={(sendAt) => void send(sendAt)}
        />
      ) : null}

      <ConfirmActionModal
        id="whatsapp-cancel"
        isOpen={cancelling}
        isPending={action.isPending}
        onClose={() => setCancelling(false)}
        onConfirm={() => run("cancel")}
        icon={XCircle}
        tone="danger"
        title="Cancel this message?"
        description="People still waiting won't get it. Messages already sent stay sent."
        cancelLabel="Keep sending"
        confirmLabel="Cancel message"
        pendingLabel="Cancelling…"
      />
    </main>
  );
}
