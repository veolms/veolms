import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { LockSimpleOpenIcon as LockSimpleOpen } from "@phosphor-icons/react/LockSimpleOpen";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { EmiOffer, EmiPart } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { ModalOverlay } from "../../components/layers/ModalOverlay";
import { Drawer, DrawerContent } from "../../components/ui/drawer";
import { useIsPhone } from "../../home/learner/useIsPhone";
import { formatPriceWithCurrency } from "../overview/coursePriceFormat";
import { emiDueParts, emiPartSections, type EmiSection } from "./emi";
import { NoInterestMark } from "./NoInterestMark";

const rupees = (paise: number) => formatPriceWithCurrency(paise / 100, "INR");

const longDate = (value: string) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "long",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));

const hairline = "border-[color-mix(in_srgb,var(--text)_10%,transparent)]";
const footTint =
  "bg-[color-mix(in_srgb,var(--text)_5%,var(--card-surface,var(--surface)))]";

/** "section 6" or "sections 6–8"; nothing when the page does not hold them. */
function sectionsName(part: EmiPart, sections: readonly EmiSection[]) {
  const own = emiPartSections(part, sections);
  if (own.length === 0 || own.length !== part.sectionIds.length) return null;
  const first = sections.indexOf(own[0]!) + 1;
  const last = sections.indexOf(own.at(-1)!) + 1;
  // The word joiner keeps "9–16" on one line.
  return first === last
    ? `section ${first}`
    : `sections ${first}–\u2060${last}`;
}

interface EmiPlanProps {
  titleId: string;
  offer: EmiOffer;
  sections: readonly EmiSection[];
  onPay: () => void;
  onClose: () => void;
}

/** What the sheet and the card both hold: only the part above the foot scrolls. */
function EmiPlan({ titleId, offer, sections, onPay, onClose }: EmiPlanProps) {
  const [today, ...later] = offer.parts as [EmiPart, ...EmiPart[]];
  const opensNow = sectionsName(today, sections);
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-3 pb-1 sm:px-8 sm:pt-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 id={titleId} className="m-0 text-lg font-bold tracking-tight">
              Pay with {offer.parts.length} EMIs
            </h2>
            <NoInterestMark />
          </div>
          <Button
            variant="quiet"
            className="size-11! shrink-0 px-0!"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} weight="bold" aria-hidden="true" />
          </Button>
        </div>

        <div className={`border-b pt-4 pb-6 ${hairline}`}>
          <span className="sr-only">EMI 1, {longDate(today.dueOn)}</span>
          <p className="m-0 text-[0.9375rem] text-(--text-secondary)">
            Pay today
          </p>
          <p className="m-0 mt-1.5 text-[clamp(2.5rem,13vw,3.125rem)] leading-none font-extrabold tracking-tight tabular-nums">
            {rupees(today.amount)}
          </p>
          {opensNow ? (
            <p className="m-0 mt-3 flex items-start gap-2.5 text-[0.9375rem] text-(--accent-ink,var(--accent))">
              <LockSimpleOpen
                size={20}
                className="shrink-0"
                aria-hidden="true"
              />
              Opens {opensNow} right away
            </p>
          ) : null}
        </div>

        <p className="m-0 pt-5 text-[0.9375rem] text-(--text-secondary)">
          Pay later
        </p>
        <ol className="m-0 list-none p-0">
          {later.map((part, index) => {
            const opens = sectionsName(part, sections);
            const due = emiDueParts(part);
            return (
              <li
                key={part.number}
                className={`flex items-center gap-3.5 py-3 not-first:border-t ${hairline}`}
              >
                <span className="sr-only">
                  EMI {part.number}, {due.days} {due.month} {due.year}
                </span>
                <span
                  aria-hidden="true"
                  className="flex h-13 w-12.5 shrink-0 flex-col overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--text)_6%,transparent)] text-center"
                >
                  <span className="bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[0.8125rem] leading-5 font-bold tracking-wide text-(--accent-ink,var(--accent)) uppercase">
                    {due.shortMonth}
                  </span>
                  <span className="flex flex-1 items-center justify-center text-[0.9375rem] font-bold tabular-nums">
                    {due.days}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold">
                    {index === 0 ? "Second EMI" : "Last EMI"}
                  </span>
                  {opens ? (
                    <span className="block text-sm text-(--text-secondary)">
                      Opens {opens}
                    </span>
                  ) : null}
                </span>
                <span className="text-base font-bold tabular-nums">
                  {rupees(part.amount)}
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      <div
        className={`shrink-0 border-t px-5 pt-4 pb-4 max-sm:pb-[calc(1rem+var(--app-inset-bottom))] sm:px-8 sm:pb-6 ${hairline} ${footTint}`}
      >
        <div className="flex items-center justify-between gap-3">
          <span className="text-base font-bold">Total</span>
          <span className="text-xl font-extrabold tabular-nums">
            {rupees(offer.parts.reduce((sum, part) => sum + part.amount, 0))}
          </span>
        </div>
        {/* Important: the app's unlayered `button { font: inherit }` beats
            Button's own weight and size. */}
        <Button
          className="mt-4 h-13.5! w-full rounded-xl! text-[1.0625rem]! font-bold! sm:h-12!"
          onClick={onPay}
        >
          Pay {rupees(today.amount)} now
        </Button>
        {offer.accessEndsAt ? (
          <p className="m-0 mt-3 text-center text-[0.8125rem] text-(--muted)">
            Course access until {longDate(offer.accessEndsAt)}
          </p>
        ) : null}
      </div>
    </>
  );
}

/**
 * Before paying EMI 1: what is paid today, what later and what each opens. A
 * sheet from the bottom on a phone, a card in the middle from `sm` up.
 */
export default function EmiDialog(props: Omit<EmiPlanProps, "titleId">) {
  const titleId = useId();
  const phone = useIsPhone();
  const [open, setOpen] = useState(true);
  const { onClose } = props;

  if (phone)
    return (
      <Drawer
        open={open}
        onOpenChange={setOpen}
        // Gone from the page only once it has slid out.
        onOpenChangeComplete={(next) => {
          if (!next) onClose();
        }}
        showSwipeHandle
      >
        <DrawerContent
          aria-labelledby={titleId}
          className="bg-(--card-surface,var(--surface)) data-[swipe-axis=y]:[--drawer-content-max-height:calc(100dvh-var(--app-inset-top)-1rem)] data-[swipe-direction=down]:rounded-t-3xl [--drawer-bleed-background:color-mix(in_srgb,var(--text)_5%,var(--card-surface,var(--surface)))]"
        >
          <EmiPlan
            {...props}
            titleId={titleId}
            onClose={() => setOpen(false)}
          />
        </DrawerContent>
      </Drawer>
    );

  return createPortal(
    <ModalOverlay
      tone="page"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClose={onClose}
    >
      <div className="flex max-h-[calc(100dvh-2rem-var(--app-inset-top)-var(--app-inset-bottom))] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-(--card-surface,var(--surface)) text-(--text) shadow-[var(--surface-frame-edge-shadow),var(--card-floating-shadow)]">
        <EmiPlan {...props} titleId={titleId} />
      </div>
    </ModalOverlay>,
    document.body,
  );
}
