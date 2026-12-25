import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import type { ShortLink } from "@veolms/contracts";
import type { KeyboardEvent } from "react";

import { ElevatedCard } from "../../components/ElevatedCard";
import { CHANNEL_LOOKS } from "../../marketing/sources/channels";
import { formatCurrency } from "../../orders/orderHelpers";
import { LinkStatusBadge, useCopiedText } from "./LinkBadges";
import { linkAddress, linkIconButtonClass, opensOwnPage } from "./linkStyles";

// One grid for the header and the rows, from the container's width (the
// table stacks into cards when the panel is narrow). Sales is a column only
// for those who may see it.
const columnsWithSales =
  "@3xl/links:grid-cols-[minmax(190px,2fr)_minmax(110px,0.9fr)_minmax(90px,0.8fr)_repeat(3,minmax(68px,0.5fr))_minmax(90px,0.7fr)_40px]";
const columnsWithoutSales =
  "@3xl/links:grid-cols-[minmax(190px,2fr)_minmax(110px,0.9fr)_minmax(90px,0.8fr)_repeat(3,minmax(68px,0.5fr))_40px]";

const cell = "min-w-0 @3xl/links:px-3 @3xl/links:py-3.5";
/** A column of its own on wide screens; a phone's row leaves it out. */
const wideCell = `${cell} hidden text-xs @3xl/links:block`;
const numberCell = `${wideCell} text-right font-mono font-semibold text-(--text)`;

const plural = (count: number, one: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : `${one}s`}`;

/** "20 clicks · 12 visitors · 3 orders · ₹2,997", as a phone's row says it. */
function resultsLine(link: ShortLink) {
  const clicks = plural(link.visitCount, "click");
  if (!opensOwnPage(link)) return clicks;
  const { visitors, orders, amount, currency } = link.results;
  return [
    clicks,
    plural(visitors, "visitor"),
    plural(orders, "order"),
    amount === null ? null : formatCurrency(amount, currency),
  ]
    .filter(Boolean)
    .join(" · ");
}

function LinkRow({
  link,
  columns,
  showSales,
  copied,
  onCopy,
  onOpen,
}: {
  link: ShortLink;
  columns: string;
  showSales: boolean;
  copied: boolean;
  onCopy: () => void;
  onOpen: () => void;
}) {
  const open = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen();
    }
  };
  const { results } = link;
  const counted = opensOwnPage(link);
  const channel = link.channel ? CHANNEL_LOOKS[link.channel] : null;

  return (
    <div
      role="row"
      tabIndex={0}
      aria-label={`Open details of ${link.name ?? link.path}`}
      onClick={onOpen}
      onKeyDown={open}
      className={`group flex cursor-pointer flex-col gap-1.5 border-b border-[color-mix(in_srgb,var(--text)_6%,transparent)] p-4 transition-colors last:border-b-0 hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent) @3xl/links:grid @3xl/links:items-center @3xl/links:gap-0 @3xl/links:p-0 ${columns}`}
    >
      <div role="cell" className={`${cell} @3xl/links:pl-5`}>
        {link.name && (
          <span className="block truncate text-sm font-semibold text-(--text)">
            {link.name}
          </span>
        )}
        <span className="flex min-w-0 items-center gap-1">
          <span
            className={`min-w-0 truncate font-mono text-xs font-bold transition-colors group-hover:text-(--accent) ${
              link.isActive ? "text-(--text-secondary)" : "text-(--muted)"
            }`}
          >
            {link.path}
          </span>
          <button
            type="button"
            aria-label={copied ? `Copied ${link.path}` : `Copy ${link.path}`}
            title={copied ? "Copied" : "Copy address"}
            onClick={(event) => {
              event.stopPropagation();
              onCopy();
            }}
            className={`${linkIconButtonClass} shrink-0`}
          >
            {copied ? (
              <Check size={16} weight="bold" className="text-(--success)" />
            ) : (
              <Copy size={16} weight="bold" />
            )}
          </button>
          {!link.isActive && <LinkStatusBadge isActive={false} />}
        </span>
      </div>

      <div role="cell" className={`${wideCell} text-(--text-secondary)`}>
        {channel ? (
          <span className="flex items-center gap-1.5">
            <channel.Icon size={15} className="shrink-0 text-(--muted)" />
            <span className="truncate">{channel.label}</span>
          </span>
        ) : (
          "–"
        )}
      </div>
      <div
        role="cell"
        className={`${wideCell} truncate font-mono text-(--text-secondary)`}
      >
        {link.couponCode ?? "–"}
      </div>
      <div role="cell" className={numberCell}>
        {link.visitCount.toLocaleString()}
      </div>
      <div role="cell" className={numberCell}>
        {counted ? results.visitors.toLocaleString() : "–"}
      </div>
      <div role="cell" className={numberCell}>
        {counted ? results.orders.toLocaleString() : "–"}
      </div>
      {showSales && (
        <div role="cell" className={numberCell}>
          {!counted || results.amount === null
            ? "–"
            : formatCurrency(results.amount, results.currency)}
        </div>
      )}
      <div role="cell" className={`${cell} text-xs text-(--muted)`}>
        <span className="@3xl/links:hidden">{resultsLine(link)}</span>
        <CaretRight
          size={16}
          weight="bold"
          aria-hidden
          className="hidden @3xl/links:block"
        />
      </div>
    </div>
  );
}

/**
 * Every link in a table: name and address, where it is shared, its coupon and
 * what came of it. A row opens the link's details; its copy button copies the
 * full address.
 */
export function LinksTable({
  links,
  onOpen,
}: {
  links: readonly ShortLink[];
  onOpen: (link: ShortLink) => void;
}) {
  const { copied, copy } = useCopiedText();
  const showSales = links.some((link) => link.results.amount !== null);
  const columns = showSales ? columnsWithSales : columnsWithoutSales;
  const headings = [
    "Shared on",
    "Coupon",
    "Clicks",
    "Visitors",
    "Orders",
    ...(showSales ? ["Sales"] : []),
  ];

  return (
    <ElevatedCard as="div" className="overflow-hidden">
      <div className="@container/links">
        <div role="table" aria-label="Links" aria-rowcount={links.length}>
          <div
            role="row"
            className={`hidden border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_45%,transparent)] text-[11px] font-bold tracking-wider text-(--muted) uppercase select-none @3xl/links:grid ${columns}`}
          >
            <div role="columnheader" className="px-5 py-3.5">
              Link
            </div>
            {headings.map((heading, index) => (
              <div
                key={heading}
                role="columnheader"
                className={`px-3 py-3.5 ${index > 1 ? "text-right" : ""}`}
              >
                {heading}
              </div>
            ))}
            <div role="columnheader" className="py-3.5">
              <span className="sr-only">Open</span>
            </div>
          </div>
          {links.map((link) => (
            <LinkRow
              key={link.id}
              link={link}
              columns={columns}
              showSales={showSales}
              copied={copied === link.id}
              onCopy={() => void copy(link.id, linkAddress(link))}
              onOpen={() => onOpen(link)}
            />
          ))}
        </div>
      </div>
    </ElevatedCard>
  );
}
