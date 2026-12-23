import type { WhatsAppAudienceCountResponse } from "@veolms/contracts";

import { formatCount } from "../whatsappHelpers";

const REASONS = [
  ["noVerifiedNumber", "No verified number"],
  ["notAgreed", "Hasn’t agreed to WhatsApp offers"],
  ["stopped", "Stopped offers"],
  ["usNumber", "US number (Meta doesn’t deliver offers there)"],
] as const;

export function RecipientCount({
  count,
  failed,
}: {
  count: WhatsAppAudienceCountResponse | undefined;
  failed: boolean;
}) {
  if (!count) {
    return (
      <p role="status" className="m-0 min-h-6 text-[13px] text-(--muted)">
        {failed ? "Couldn’t count who can get it." : "Counting…"}
      </p>
    );
  }
  const left = REASONS.filter(([key]) => count.leftOut[key] > 0);
  return (
    <div>
      <p role="status" className="m-0 text-sm text-(--text)">
        <strong className="text-lg">{formatCount(count.canGetIt)}</strong> can
        get it
      </p>
      {left.length ? (
        <details className="mt-1 text-[13px] text-(--muted)">
          <summary className="min-h-9 cursor-pointer py-1.5">
            Who is left out, and why
          </summary>
          <ul className="m-0 grid list-none gap-1 p-0">
            {left.map(([key, label]) => (
              <li key={key} className="flex justify-between gap-3">
                <span>{label}</span>
                <span className="font-semibold text-(--text)">
                  {formatCount(count.leftOut[key])}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
