import type { WhatsAppCampaign } from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { UserFocusIcon as UserFocus } from "@phosphor-icons/react/UserFocus";
import { useState } from "react";

import { Button } from "../../../components/Button";
import { PageHeading } from "../../../components/PageHeading";
import { getApiError } from "../../../lib/api-error";
import { forgetDeviceDraft } from "../../../lib/autosync";
import { cn } from "../../../lib/utils";
import { formatCurrency } from "../../../orders/orderHelpers";
import {
  campaignRefreshMs,
  useDuplicateWhatsAppCampaign,
  useScheduleWhatsAppCampaign,
  useWhatsAppCampaignAction,
  useWhatsAppReport,
  useWhatsAppStatus,
  useWhatsAppTemplate,
  type WhatsAppCampaignAction,
} from "../../../services/whatsapp-marketing";
import { CampaignControls } from "../../campaign/CampaignControls";
import { sendTimeKey } from "../../campaign/useSendTime";
import {
  ResultsCard,
  orderCount,
  percentOf,
  type Figure,
} from "../../campaign/ResultsCard";
import { audienceSummary, leadsPathOf } from "../../marketingHelpers";
import {
  ErrorBanner,
  NoticeBanner,
  StatusChip,
  dividerClass,
} from "../../marketingUi";
import { useAudienceTotal } from "../../people/useAudienceTotal";
import {
  CAMPAIGN_STATUS_TONES,
  CAMPAIGN_STATUS_WORDS,
  WHATSAPP_PATH,
  formatCount,
  formatWhen,
  languageName,
  whatsAppMessagePath,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import { RecipientList } from "./RecipientList";
import { whatsAppSendNote } from "./sendNote";

/** A campaign that is no longer a draft: controls, numbers and people. */
export function WhatsAppReport({
  message,
  onNavigatePage,
}: WhatsAppScreenProps & { message: WhatsAppCampaign }) {
  const sending = message.status === "sending";
  const scheduled = message.status === "scheduled";
  const schedule = useScheduleWhatsAppCampaign();
  const duplicate = useDuplicateWhatsAppCampaign();
  const action = useWhatsAppCampaignAction();
  const status = useWhatsAppStatus().data;
  const { count } = useAudienceTotal(
    "whatsapp",
    scheduled ? message.audience : null,
  );
  const refreshMs = campaignRefreshMs(message);
  const report = useWhatsAppReport(message.id, refreshMs).data;
  const template = useWhatsAppTemplate(
    sending || scheduled ? message.templateId : null,
  );
  const [error, setError] = useState("");
  const counts = report?.campaign.counts ?? message.counts;
  const sales = report?.sales;
  const ofSent = (label: string, value: number): Figure => ({
    label,
    value: formatCount(value),
    detail: percentOf(value, counts.sent),
  });

  const newTime = sendTimeKey("whatsapp", message.id, "reschedule");

  async function run(work: () => Promise<unknown>) {
    setError("");
    try {
      await work();
    } catch (failure) {
      setError(getApiError(failure).message);
    }
  }
  const act = (next: WhatsAppCampaignAction) =>
    run(() => action.mutateAsync({ id: message.id, action: next }));

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="whatsapp-report-title"
    >
      <header className={cn("grid gap-3 border-b pb-4", dividerClass)}>
        <PageHeading
          id="whatsapp-report-title"
          title={message.name}
          description={
            message.description ||
            `${message.templateName} · ${languageName(message.templateLanguage)}`
          }
          onNavigateBack={() => onNavigatePage?.(WHATSAPP_PATH)}
          copyClassName="min-w-0 break-words"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-(--muted)">
            <StatusChip tone={CAMPAIGN_STATUS_TONES[message.status]}>
              {CAMPAIGN_STATUS_WORDS[message.status]}
            </StatusChip>
            {message.startedAt
              ? `Started ${formatWhen(message.startedAt)}`
              : null}
            <span>{audienceSummary(message.audience)}</span>
          </span>
          <CampaignControls
            status={message.status}
            scheduledAt={message.scheduledAt}
            count={count}
            keepTime={newTime}
            note={whatsAppSendNote(count, status)}
            isPending={action.isPending || schedule.isPending}
            sendingOff={status ? !status.sendingEnabled : false}
            onEdit={() => void act("unschedule")}
            onSend={(sendAt) =>
              sendAt
                ? run(async () => {
                    await schedule.mutateAsync({
                      id: message.id,
                      scheduledAt: sendAt,
                    });
                    forgetDeviceDraft(newTime);
                  })
                : act("send")
            }
            onPause={() => void act("pause")}
            onResume={() => void act("resume")}
            onCancel={() => act("cancel")}
          >
            {counts.clicked + counts.replied > 0 ? (
              <Button
                variant="quiet"
                onClick={() => onNavigatePage?.(leadsPathOf("whatsapp"))}
              >
                <UserFocus size={16} />
                See leads
              </Button>
            ) : null}
            {scheduled ? null : (
              <Button
                variant="quiet"
                disabled={duplicate.isPending}
                onClick={() =>
                  void run(async () => {
                    const copy = await duplicate.mutateAsync(message.id);
                    onNavigatePage?.(whatsAppMessagePath(copy.id));
                  })
                }
              >
                <Copy size={16} />
                Duplicate
              </Button>
            )}
          </CampaignControls>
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
          Scheduled for <strong>{formatWhen(message.scheduledAt)}</strong>.
        </NoticeBanner>
      ) : null}
      {template.data?.status === "pending" ? (
        <NoticeBanner>
          Waiting: Meta is checking a change to the template. It goes on by
          itself.
        </NoticeBanner>
      ) : null}
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}

      {scheduled ? null : (
        <>
          <ResultsCard
            description="Some people hide when they read. Sales are orders within 7 days of a click."
            progress={
              sending
                ? { done: counts.total - counts.pending, total: counts.total }
                : null
            }
            figures={[
              {
                label: "Sent",
                value: formatCount(counts.sent),
                detail: `of ${formatCount(counts.total)}`,
              },
              ofSent("Delivered", counts.delivered),
              ofSent("Read", counts.read),
              ofSent("Clicked", counts.clicked),
              ofSent("Replied", counts.replied),
              ofSent("Stopped offers", counts.stopped),
              {
                label: "Not sent",
                value: formatCount(counts.failed + counts.skipped),
              },
              {
                label: "Sales",
                value: sales
                  ? formatCurrency(sales.amount, sales.currency)
                  : "–",
                detail: sales ? orderCount(sales.orders) : "",
              },
            ]}
            problems={(report?.problems ?? []).map((problem) => ({
              label: problem.reason,
              count: problem.count,
            }))}
          />
          <RecipientList id={message.id} refreshMs={refreshMs} />
        </>
      )}
    </main>
  );
}
