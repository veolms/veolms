import type { WhatsAppMarketingStatusResponse } from "@veolms/contracts";

/** Days a send takes when Meta's daily room is smaller than the list. */
function daysToSend(
  count: number,
  { leftNow, dailyLimit, reservedForCodes }: WhatsAppMarketingStatusResponse,
): number | null {
  if (leftNow === null || dailyLimit === null || count <= leftNow) return null;
  const perDay = dailyLimit - reservedForCodes;
  return perDay > 0 ? 1 + Math.ceil((count - leftNow) / perDay) : null;
}

/** What to know before sending on WhatsApp: the cost, and how long it takes. */
export function whatsAppSendNote(
  count: number | undefined,
  status: WhatsAppMarketingStatusResponse | undefined,
): string {
  const days = count && status ? daysToSend(count, status) : null;
  return `Meta charges for each delivered message.${
    days ? ` This takes about ${days} days, so sign-in codes keep working.` : ""
  }`;
}
