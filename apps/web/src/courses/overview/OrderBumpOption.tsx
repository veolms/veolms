import { toMajorUnits } from "@veolms/contracts/commerce/money";
import { formatPriceWithCurrency } from "./coursePriceFormat";
import type { BumpTotalRow } from "./orderBump";
import type { OfferedBump } from "./useOrderBump";

export interface OrderBumpOptionProps {
  offered: OfferedBump;
  selected: boolean;
  onToggle: () => void;
  disabled: boolean;
  /** Course (or Bundle), Add-on, Total in major units; empty unless ticked. */
  lines: BumpTotalRow[];
  notice: string | null;
}

/**
 * The optional add-on at checkout: one native checkbox whose label is the
 * whole row ("{headline} — {price}", the description under it), unticked
 * until the buyer ticks it. Once ticked, the course, the add-on and the
 * total are listed under it, read out politely as they change.
 */
export function OrderBumpOption({
  offered,
  selected,
  onToggle,
  disabled,
  lines,
  notice,
}: OrderBumpOptionProps) {
  const currency = offered.currency;
  const price =
    offered.amountUnit === "minor"
      ? toMajorUnits(offered.price, currency)
      : offered.price;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {notice ? (
        <p
          role="status"
          className="m-0 text-[0.82rem] leading-snug font-semibold text-amber-600"
        >
          {notice}
        </p>
      ) : null}
      <label
        className={`flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-dashed px-3.5 py-3 transition-colors ${
          selected
            ? "border-(--accent) bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]"
            : "border-[color-mix(in_srgb,var(--text)_22%,transparent)] hover:bg-(--hover)"
        } ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
      >
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          disabled={disabled}
          className="mt-0.5 size-4.5 shrink-0 cursor-pointer accent-(--accent) disabled:cursor-not-allowed"
        />
        {offered.imageUrl ? (
          <img
            src={offered.imageUrl}
            alt=""
            className="size-12 shrink-0 rounded-lg object-cover"
          />
        ) : null}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[0.92rem] leading-snug font-semibold [overflow-wrap:anywhere] text-(--text)">
            {offered.headline} — {formatPriceWithCurrency(price, currency)}
          </span>
          {offered.description ? (
            <span className="text-[0.82rem] leading-snug [overflow-wrap:anywhere] whitespace-pre-line text-(--muted)">
              {offered.description}
            </span>
          ) : null}
        </span>
      </label>
      <div aria-live="polite" className="min-w-0">
        {lines.length > 0 ? (
          <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-[0.86rem]">
            {lines.map((row) => {
              const total = row.label === "Total";
              return (
                <div key={row.label} className="contents">
                  <dt
                    className={`min-w-0 ${total ? "font-bold text-(--text)" : "text-(--muted)"}`}
                  >
                    {row.label}
                  </dt>
                  <dd
                    className={`m-0 text-right tabular-nums ${total ? "font-bold text-(--text)" : "text-(--text)"}`}
                  >
                    {formatPriceWithCurrency(row.amount, currency)}
                  </dd>
                </div>
              );
            })}
          </dl>
        ) : null}
      </div>
    </div>
  );
}
