import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import {
  DEFAULT_OFFER_TITLE,
  type LinkOffer,
  type OfferCelebration,
} from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  OfferBannerView,
  OfferCardView,
  offerSaving,
  playCelebration,
} from "../../campaign";
import { Button } from "../../components/Button";
import { ModalOverlay } from "../../components/layers/ModalOverlay";
import { useModalLayer } from "../../components/layers/useModalLayer";
import { SegmentedChoice } from "../../marketing/MarketingControls";
import { linkInputClass } from "./linkStyles";

const EFFECTS: readonly { value: OfferCelebration; label: string }[] = [
  { value: "poppers", label: "Confetti poppers" },
  { value: "ribbons", label: "Ribbons" },
  { value: "sparkles", label: "Sparkles" },
  { value: "none", label: "None" },
];

type Offer = Pick<LinkOffer, "title" | "message" | "coupon" | "celebration">;

/** The message as whoever opens the link sees it, with its effect. */
function OfferPreview({
  offer,
  applied,
  aboveCourses,
  onClose,
}: {
  offer: Offer;
  applied: boolean;
  /** The link opens the courses page, whose prices all have the coupon. */
  aboveCourses: boolean;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  useModalLayer(ref, onClose);
  // From the card: the effect is then drawn above this pop-up.
  // As on the visitor's page: no effect for a coupon that does not work.
  const works = !offer.coupon || offer.coupon.state === "active";
  // A coupon stands in the bar at the top of the courses page or its course.
  const asBar = (aboveCourses || applied) && works && Boolean(offer.coupon);
  useEffect(
    () =>
      works
        ? playCelebration(offer.celebration, {
            origin: cardRef.current,
            from: asBar ? "sides" : "card",
          })
        : undefined,
    [offer.celebration, works, asBar],
  );

  return createPortal(
    <ModalOverlay
      ref={ref}
      tone="editor"
      role="dialog"
      aria-modal="true"
      aria-label="Preview of the message"
      tabIndex={-1}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      {asBar && offer.coupon ? (
        <div ref={cardRef} className="w-full max-w-5xl">
          <OfferBannerView
            offer={offer}
            saving={offerSaving(offer.coupon)}
            appliedCode={offer.coupon.code}
            onClose={onClose}
          />
        </div>
      ) : (
        <div ref={cardRef} className="flex w-full max-w-104">
          <OfferCardView offer={offer} applied={applied} onClose={onClose} />
        </div>
      )}
    </ModalOverlay>,
    document.body,
  );
}

/** "Message when opened": its words, its effect and a look at it. */
export function LinkMessageFields({
  idSuffix,
  title,
  message,
  celebration,
  coupon,
  applied,
  aboveCourses,
  onChange,
}: {
  idSuffix: string;
  title: string;
  message: string;
  celebration: OfferCelebration;
  coupon: Offer["coupon"];
  /** The link opens a course the coupon is for, which puts it on the price. */
  applied: boolean;
  /** The link opens the courses page. */
  aboveCourses: boolean;
  onChange: (changes: {
    offerTitle?: string;
    offerMessage?: string;
    celebration?: OfferCelebration;
  }) => void;
}) {
  const [previewing, setPreviewing] = useState(false);
  const label = "mb-1.5 block text-xs font-semibold text-(--text-secondary)";
  return (
    <div className="flex flex-col gap-3">
      <div>
        <label htmlFor={`link-title-${idSuffix}`} className={label}>
          Title
        </label>
        <input
          id={`link-title-${idSuffix}`}
          className={linkInputClass}
          value={title}
          maxLength={80}
          placeholder={DEFAULT_OFFER_TITLE}
          onChange={(event) => onChange({ offerTitle: event.target.value })}
        />
      </div>
      <div>
        <label htmlFor={`link-message-${idSuffix}`} className={label}>
          Message <span className="font-normal text-(--muted)">• Optional</span>
        </label>
        <textarea
          id={`link-message-${idSuffix}`}
          className={`${linkInputClass} h-auto resize-y py-2`}
          rows={2}
          value={message}
          maxLength={240}
          onChange={(event) => onChange({ offerMessage: event.target.value })}
        />
      </div>
      <div className="overflow-x-auto">
        <SegmentedChoice
          label="Effect"
          showLabel
          value={celebration}
          options={EFFECTS}
          onChange={(next) => onChange({ celebration: next })}
        />
      </div>
      <Button
        variant="quiet"
        className="h-9 gap-1.5 self-start rounded-[10px] px-3 text-sm font-semibold"
        onClick={() => setPreviewing(true)}
      >
        <Eye size={16} weight="bold" aria-hidden />
        Preview
      </Button>
      {previewing && (
        <OfferPreview
          offer={{
            title: title.trim() || DEFAULT_OFFER_TITLE,
            message: message.trim() || null,
            celebration,
            coupon,
          }}
          applied={applied}
          aboveCourses={aboveCourses}
          onClose={() => setPreviewing(false)}
        />
      )}
    </div>
  );
}
