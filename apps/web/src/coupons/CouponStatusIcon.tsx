import type { CouponStatus } from "@veolms/contracts";
import type { Icon, IconWeight } from "@phosphor-icons/react";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { MinusCircleIcon as MinusCircle } from "@phosphor-icons/react/MinusCircle";
import { XCircleIcon as XCircle } from "@phosphor-icons/react/XCircle";

const icons: Record<CouponStatus, [Icon, IconWeight, string]> = {
  active: [CheckCircle, "fill", "text-emerald-500"],
  scheduled: [
    Clock,
    "bold",
    "text-violet-500 [:root[data-theme=dark]_&]:text-[#a99bff]",
  ],
  expired: [
    XCircle,
    "regular",
    "text-rose-600 [:root[data-theme=dark]_&]:text-[#ff5c74]",
  ],
  draft: [MinusCircle, "regular", "text-(--muted)"],
};

export function CouponStatusIcon({ status }: { status: CouponStatus }) {
  const [Glyph, weight, tone] = icons[status];
  return (
    <Glyph
      size={17}
      weight={weight}
      aria-hidden="true"
      className={`shrink-0 ${tone}`}
    />
  );
}
