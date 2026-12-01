import { useState, type ReactNode } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { WarningCircleIcon as Warning } from "@phosphor-icons/react/WarningCircle";
import type { PaymentProvider } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { inputClass } from "../../coupons/couponHelpers";

/**
 * Rows with a picker or buttons: on phones the control (a row's last part)
 * drops under the words. "!" because the settings rows' own (unlayered) grid
 * rule would win over a plain utility.
 */
export const ROW_CLASS =
  "max-[760px]:grid-cols-[34px_minmax(0,1fr)]! max-[760px]:gap-y-2! max-[760px]:[&>:last-child]:col-start-2! max-[760px]:[&>:last-child]:min-w-0! max-[760px]:[&>:last-child]:justify-start!";

export const FIELD_CLASS = `${inputClass} w-full min-w-0`;

const GATEWAY_NAMES: Partial<Record<PaymentProvider, string>> = {
  razorpay: "Razorpay",
  payglocal: "PayGlocal",
  dodo: "Dodo Payments",
  cashfree: "Cashfree",
};

export function gatewayName(provider: PaymentProvider): string {
  return GATEWAY_NAMES[provider] ?? provider;
}

/** A line that matters beside a form: what to know, or what went wrong. */
export function PaymentNote({
  tone = "info",
  children,
}: {
  tone?: "info" | "warning";
  children: ReactNode;
}) {
  const Icon = tone === "warning" ? Warning : Info;
  return (
    <div
      role={tone === "warning" ? "alert" : undefined}
      className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[0.82rem] leading-5 text-(--text) ${
        tone === "warning"
          ? "border-amber-500/30 bg-amber-500/10"
          : "border-(--accent)/25 bg-(--accent)/8"
      }`}
    >
      <Icon
        size={18}
        weight="fill"
        aria-hidden
        className={`mt-px shrink-0 ${tone === "warning" ? "text-amber-500" : "text-(--accent)"}`}
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function NumberedSteps({ steps }: { steps: readonly ReactNode[] }) {
  return (
    <ol className="m-0 grid list-none gap-2.5 p-0">
      {steps.map((step, index) => (
        <li
          key={index}
          className="flex items-start gap-3 text-[0.82rem] leading-5 text-(--text)"
        >
          <span
            aria-hidden
            className="flex size-6 shrink-0 items-center justify-center rounded-full bg-(--accent)/12 text-[0.75rem] font-bold text-(--accent)"
          >
            {index + 1}
          </span>
          <span className="min-w-0 pt-0.5">{step}</span>
        </li>
      ))}
    </ol>
  );
}

/** A value to copy elsewhere, with its button. */
export function CopyValue({
  label,
  value,
  multiline = false,
}: {
  label: string;
  value: string;
  multiline?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="grid min-w-0 gap-1.5">
      <span className="text-[0.82rem] font-semibold text-(--text)">
        {label}
      </span>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <code
          className={`min-w-0 flex-1 basis-56 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-3 py-2.5 font-mono text-[0.78rem] text-(--text) ${
            multiline ? "wrap-anywhere whitespace-pre-wrap" : "break-all"
          }`}
        >
          {value}
        </code>
        <Button
          variant="quiet"
          elevation="flat"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1_800);
            });
          }}
        >
          {copied ? <Check size={16} weight="bold" /> : <Copy size={16} />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </div>
  );
}
