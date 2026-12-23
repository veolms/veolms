import "../../../chat/chat.css";

import type {
  WhatsAppButton,
  WhatsAppHeader,
  WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { ArrowBendUpLeftIcon as ReplyIcon } from "@phosphor-icons/react/ArrowBendUpLeft";
import { ArrowSquareOutIcon as LinkIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { GiftIcon as Gift } from "@phosphor-icons/react/Gift";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { ListIcon } from "@phosphor-icons/react/List";
import { MapPinIcon as MapPin } from "@phosphor-icons/react/MapPin";
import { PhoneIcon as Phone } from "@phosphor-icons/react/Phone";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useRef, useState } from "react";

import { cn } from "../../../lib/utils";
import { fillWhatsAppVariables, formatWhatsAppText } from "./whatsappText";

export interface WhatsAppPreviewProps {
  draft: WhatsAppTemplateDraft;
  /** What fills the variables; the template's own examples otherwise. */
  values?: Readonly<Record<string, string>>;
  /** A header file in place of the template's own. */
  headerUrl?: string | null;
  /** The carousel card to bring into view, as when it is being written. */
  activeCard?: number | null;
  className?: string;
}

/*
 * WhatsApp's own colours, the one place fixed colours are used: dark by
 * default, light when the app is.
 */
const paletteClass =
  "[--wa-wall:#0b141a] [--wa-bubble:#202c33] [--wa-text:#e9edef] [--wa-grey:#8696a0] [--wa-link:#53bdeb] [--wa-line:#2f3b44] [--wa-box:#1a252c] [--wa-media:#2a3942] [:root[data-theme=light]_&]:[--wa-wall:#efeae2] [:root[data-theme=light]_&]:[--wa-bubble:#ffffff] [:root[data-theme=light]_&]:[--wa-text:#111b21] [:root[data-theme=light]_&]:[--wa-grey:#667781] [:root[data-theme=light]_&]:[--wa-link:#027eb5] [:root[data-theme=light]_&]:[--wa-line:#e4e6e8] [:root[data-theme=light]_&]:[--wa-box:#f5f6f6] [:root[data-theme=light]_&]:[--wa-media:#d9dee0]";

const bubbleClass =
  "rounded-lg bg-(--wa-bubble) text-(--wa-text) shadow-[0_1px_1px_rgb(0_0_0/0.15)]";

const textClass =
  "m-0 text-[13.5px] leading-[1.4] break-words whitespace-pre-wrap";

function Media({
  header,
  url,
}: {
  header: WhatsAppHeader;
  url: string | null;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (header.type === "none" || header.type === "text") return null;
  const height = "h-36";
  if (header.type === "image" && url && url !== failedUrl) {
    return (
      <img
        src={url}
        alt="Header picture"
        onError={() => setFailedUrl(url)}
        className={cn("w-full rounded-md object-cover", height)}
      />
    );
  }
  if (header.type === "video" && url) {
    return (
      <span className={cn("relative block overflow-hidden rounded-md", height)}>
        <video
          src={url}
          muted
          preload="metadata"
          aria-label="Header video"
          className="size-full object-cover"
        />
        <Play
          size={28}
          weight="fill"
          aria-hidden="true"
          className="absolute inset-0 m-auto text-white drop-shadow"
        />
      </span>
    );
  }
  if (header.type === "document") {
    return (
      <span className="flex min-w-0 items-center gap-2 rounded-md bg-(--wa-media) px-3 py-3">
        <FileText size={24} aria-hidden="true" className="shrink-0" />
        <span className="truncate text-[12.5px]">
          {header.fileName || "Document"}
        </span>
      </span>
    );
  }
  const Placeholder =
    header.type === "location"
      ? MapPin
      : header.type === "video"
        ? Play
        : ImageIcon;
  return (
    <span
      role="img"
      aria-label={
        header.type === "location"
          ? "Location"
          : header.type === "video"
            ? "Video goes here"
            : "Picture goes here"
      }
      className={cn(
        "grid w-full place-items-center rounded-md bg-(--wa-media) text-(--wa-grey)",
        height,
      )}
    >
      <Placeholder size={32} weight="fill" />
    </span>
  );
}

function buttonParts(button: WhatsAppButton) {
  switch (button.type) {
    case "quick_reply":
      return { Icon: ReplyIcon, label: button.text || "Quick reply" };
    case "url":
      return { Icon: LinkIcon, label: button.text || "Visit website" };
    case "phone":
      return { Icon: Phone, label: button.text || "Call" };
    case "whatsapp_call":
      return { Icon: Phone, label: button.text || "Call on WhatsApp" };
    case "copy_code":
      return { Icon: Copy, label: "Copy offer code" };
  }
}

const rowClass =
  "flex min-h-9 items-center justify-center gap-1.5 px-3 text-[13px] font-medium text-(--wa-link)";

/** The buttons as WhatsApp lists them: all of up to three, else two. */
function Buttons({
  buttons,
  onSeeAll,
}: {
  buttons: readonly WhatsAppButton[];
  onSeeAll?: () => void;
}) {
  if (!buttons.length) return null;
  const shown = buttons.length > 3 ? buttons.slice(0, 2) : buttons;
  return (
    <ul className="m-0 list-none p-0">
      {shown.map((button, index) => {
        const { Icon, label } = buttonParts(button);
        return (
          <li key={index} className="border-t border-(--wa-line)">
            <span className={rowClass}>
              <Icon size={15} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{label}</span>
            </span>
          </li>
        );
      })}
      {buttons.length > 3 ? (
        <li className="border-t border-(--wa-line)">
          <button
            type="button"
            onClick={onSeeAll}
            className={cn(
              rowClass,
              "w-full cursor-pointer border-none bg-transparent text-[13px]! focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--wa-link)",
            )}
          >
            <ListIcon size={15} aria-hidden="true" />
            See all options
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** The sheet WhatsApp opens for a message with more than three buttons. */
function AllOptions({
  buttons,
  onClose,
}: {
  buttons: readonly WhatsAppButton[];
  onClose: () => void;
}) {
  return (
    <div className="absolute inset-0 z-1 flex items-end bg-black/40">
      <section
        aria-label="All options"
        className="max-h-full w-full overflow-y-auto rounded-t-2xl bg-(--wa-bubble) pb-2 text-(--wa-text)"
      >
        <div className="flex items-center gap-2 px-3 py-2">
          <button
            type="button"
            aria-label="Close all options"
            autoFocus
            onClick={onClose}
            className="grid size-9 cursor-pointer place-items-center rounded-full border-none bg-transparent text-(--wa-grey) focus-visible:outline-2 focus-visible:outline-(--wa-link)"
          >
            <X size={18} aria-hidden="true" />
          </button>
          <h3 className="m-0 text-[14px] font-semibold">All options</h3>
        </div>
        <ul className="m-0 list-none p-0">
          {buttons.map((button, index) => {
            const { Icon, label } = buttonParts(button);
            return (
              <li
                key={index}
                className="flex min-h-10 items-center gap-3 px-5 text-[13.5px]"
              >
                <Icon
                  size={17}
                  aria-hidden="true"
                  className="shrink-0 text-(--wa-link)"
                />
                <span className="truncate">{label}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

/** The cards side by side, one in view, with a dot for each. */
function Cards({
  draft,
  filled,
  activeCard,
}: {
  draft: WhatsAppTemplateDraft;
  filled: Readonly<Record<string, string>>;
  activeCard: number | null;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [shown, setShown] = useState(0);

  useEffect(() => {
    if (activeCard === null) return;
    const card = list.current?.children[activeCard] as HTMLElement | undefined;
    list.current?.scrollTo({ left: card?.offsetLeft ?? 0, behavior: "smooth" });
  }, [activeCard]);

  return (
    <>
      <ul
        ref={list}
        aria-label="Carousel cards"
        tabIndex={0}
        onScroll={(event) => {
          const box = event.currentTarget;
          const width = (box.children[0] as HTMLElement).offsetWidth + 8;
          const atEnd = box.scrollLeft + box.clientWidth >= box.scrollWidth - 2;
          setShown(
            atEnd
              ? box.children.length - 1
              : Math.round(box.scrollLeft / width),
          );
        }}
        className="relative m-0 mt-2 flex snap-x snap-mandatory list-none gap-2 overflow-x-auto p-0 pb-1 [scrollbar-width:none]"
      >
        {draft.cards.map((card, index) => (
          <li
            key={index}
            className={cn(
              bubbleClass,
              "w-[84%] shrink-0 snap-start overflow-hidden",
            )}
          >
            <div className="grid gap-1.5 p-1.5">
              <Media
                header={card.header}
                url={("url" in card.header && card.header.url) || null}
              />
              {card.body ? (
                <p className={cn(textClass, "px-1")}>
                  {formatWhatsAppText(
                    fillWhatsAppVariables(
                      card.body,
                      `card.${index}.body`,
                      filled,
                    ),
                  )}
                </p>
              ) : null}
            </div>
            <Buttons buttons={card.buttons} />
          </li>
        ))}
      </ul>
      <div aria-hidden="true" className="mt-1.5 flex justify-center gap-1.5">
        {draft.cards.map((_, index) => (
          <span
            key={index}
            className={cn(
              "size-1.5 rounded-full",
              index === shown ? "bg-(--wa-link)" : "bg-(--wa-grey)/50",
            )}
          />
        ))}
      </div>
    </>
  );
}

function authenticationBody(draft: WhatsAppTemplateDraft) {
  const code = "123456";
  const auth = draft.authentication;
  return {
    body: `*${code}* is your verification code.${
      auth?.securityRecommendation
        ? " For your security, do not share this code."
        : ""
    }`,
    footer: auth?.codeExpirationMinutes
      ? `This code expires in ${auth.codeExpirationMinutes} minutes.`
      : "",
    buttons: [
      { type: "copy_code", sample: code } satisfies WhatsAppButton,
    ] as WhatsAppButton[],
    buttonText: auth?.buttonText || "Copy code",
  };
}

/** A phone-width WhatsApp chat showing one message as a learner gets it. */
export function WhatsAppPreview({
  draft,
  values,
  headerUrl,
  activeCard = null,
  className,
}: WhatsAppPreviewProps) {
  const [allOpen, setAllOpen] = useState(false);
  const filled = values ?? draft.samples;
  const isAuth = draft.category === "authentication";
  const auth = isAuth ? authenticationBody(draft) : null;
  const carousel = draft.kind === "carousel";
  const header = isAuth ? ({ type: "none" } as const) : draft.header;
  const mediaUrl = headerUrl ?? ("url" in header ? header.url : "") ?? "";
  const body = auth?.body ?? fillWhatsAppVariables(draft.body, "body", filled);
  const footer = auth?.footer ?? (carousel ? "" : draft.footer);
  const buttons = auth ? [] : carousel ? [] : draft.buttons;
  const code = draft.buttons.find((button) => button.type === "copy_code");
  const offer = draft.kind === "limited_time_offer" ? draft.offer : null;

  return (
    <div
      role="group"
      aria-label="Template preview"
      className={cn(
        paletteClass,
        "relative isolate w-full max-w-90 overflow-hidden rounded-2xl bg-(--wa-wall) px-3 py-5 text-left",
        className,
      )}
    >
      <div className="chat-wallpaper -z-1" aria-hidden="true" />
      <div className="relative ml-1.5 max-w-[92%]">
        <span
          aria-hidden="true"
          className="absolute top-0 -left-1.5 size-3 bg-(--wa-bubble) [clip-path:polygon(0_0,100%_0,100%_100%)]"
        />
        <div className={cn(bubbleClass, "overflow-hidden rounded-tl-none")}>
          <div className="grid gap-1 p-1.5">
            <Media header={header} url={mediaUrl || null} />
            {offer ? (
              <div className="flex min-w-0 items-center gap-2.5 rounded-md bg-(--wa-box) px-2.5 py-2">
                <Gift size={22} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 text-[12.5px]">
                  <strong className="block break-words">
                    {offer.text || "Offer heading"}
                  </strong>
                  {offer.hasExpiration ? (
                    <span className="flex items-center gap-1 text-(--wa-grey)">
                      <Clock size={12} aria-hidden="true" />
                      Ends in 23:59:59
                    </span>
                  ) : null}
                  {code?.type === "copy_code" ? (
                    <span className="block break-all text-(--wa-grey)">
                      Code {code.sample || "…"}
                    </span>
                  ) : null}
                </span>
              </div>
            ) : null}
            <div className="grid gap-1 px-1.5 pt-0.5">
              {header.type === "text" && header.text && !carousel ? (
                <p className={cn(textClass, "text-[14px] font-bold")}>
                  {fillWhatsAppVariables(header.text, "header", filled)}
                </p>
              ) : null}
              <p className={textClass}>
                {body ? (
                  formatWhatsAppText(body)
                ) : (
                  <span className="text-(--wa-grey)">Your message</span>
                )}
              </p>
              <div className="flex items-end justify-between gap-2">
                <p className="m-0 min-w-0 text-[12px] break-words text-(--wa-grey)">
                  {footer}
                </p>
                <span className="shrink-0 text-[10.5px] text-(--wa-grey)">
                  10:30
                </span>
              </div>
            </div>
          </div>
          {auth ? (
            <div className="border-t border-(--wa-line)">
              <span className={rowClass}>
                <Copy size={15} aria-hidden="true" />
                {auth.buttonText}
              </span>
            </div>
          ) : (
            <Buttons buttons={buttons} onSeeAll={() => setAllOpen(true)} />
          )}
        </div>
      </div>
      {carousel && draft.cards.length ? (
        <Cards draft={draft} filled={filled} activeCard={activeCard} />
      ) : null}
      {allOpen && buttons.length > 3 ? (
        <AllOptions buttons={buttons} onClose={() => setAllOpen(false)} />
      ) : null}
    </div>
  );
}
