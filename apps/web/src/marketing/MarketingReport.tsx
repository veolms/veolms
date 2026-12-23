import type { MarketingEmail } from "@veolms/contracts";
import type { ReactNode } from "react";

import { emailRefreshMs, useMarketingReport } from "../services/marketing";
import {
  ResultsCard,
  orderCount,
  percentOf,
  type Figure,
} from "./campaign/ResultsCard";
import { recoveredOrdersText, skipReasonRows } from "./checkoutReminderLabels";
import { EmailRecipients } from "./EmailRecipients";
import { formatCount, formatRupees } from "./marketingHelpers";

/** An email's results: its numbers, the sales, and who it went to. */
export function MarketingReport({
  email,
  action,
}: {
  email: MarketingEmail;
  /** "Resend to people who didn't open", beside the title. */
  action?: ReactNode;
}) {
  const refreshMs = emailRefreshMs(email);
  const report = useMarketingReport(email.id, { refreshMs }).data;
  const stats = report?.stats ?? email.stats;
  const revenue = report?.revenue;
  const tracksDelivery = report?.tracksDelivery ?? false;
  const isRecovery = email.automationKey === "checkout_reminder";
  const ofSent = (label: string, value: number): Figure => ({
    label,
    value: formatCount(value),
    detail: percentOf(value, stats.sent),
  });

  return (
    <>
      <ResultsCard
        description="Opens are approximate: some mail apps open every email. Sales are orders within 7 days of a click."
        progress={
          email.status === "sending"
            ? {
                done: stats.recipients - stats.pending,
                total: stats.recipients,
              }
            : null
        }
        figures={[
          {
            label: "Sent",
            value: formatCount(stats.sent),
            detail: `of ${formatCount(stats.recipients)}`,
          },
          ...(tracksDelivery ? [ofSent("Delivered", stats.delivered)] : []),
          ofSent("Opened", stats.opened),
          ofSent("Clicked", stats.clicked),
          ofSent("Unsubscribed", stats.unsubscribed),
          ...(tracksDelivery
            ? [
                ofSent("Bounced", stats.bounced),
                ofSent("Marked as spam", stats.complained),
              ]
            : []),
          {
            label: "Not sent",
            value: formatCount(stats.failed + stats.skipped),
          },
          {
            label: "Sales",
            value: revenue
              ? formatRupees(revenue.amount, revenue.currency)
              : "–",
            detail: revenue
              ? isRecovery
                ? recoveredOrdersText(revenue.orders)
                : orderCount(revenue.orders)
              : "",
          },
          ...(report?.coupons
            ? [
                {
                  label: "Discount codes",
                  value: formatCount(report.coupons.issued),
                  detail: `${formatCount(report.coupons.redeemed)} used`,
                },
              ]
            : []),
        ]}
        problems={skipReasonRows(report?.skipReasons ?? {}).map(
          ({ label, count }) => ({ label, count }),
        )}
      >
        {action}
      </ResultsCard>
      <EmailRecipients
        id={email.id}
        refreshMs={refreshMs}
        tracksDelivery={tracksDelivery}
      />
    </>
  );
}
