import { ArrowBendUpLeftIcon as ArrowBendUpLeft } from "@phosphor-icons/react/ArrowBendUpLeft";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { CircleIcon as Circle } from "@phosphor-icons/react/Circle";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { ShareFatIcon as ShareFat } from "@phosphor-icons/react/ShareFat";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type {
  AssistantCard as AssistantCardData,
  ChatMessage,
  VeoAgentCard as VeoAgentCardData,
} from "@veolms/contracts";
import {
  memo,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";

import { cn } from "../lib/utils";
import { useHaptics } from "../native-bridge";
import { ContextMenu, ContextMenuTrigger } from "../components/ui/context-menu";
import { ChatAvatar } from "./ChatAvatar";
import { StatusTicks } from "./ChatTicks";
import { teamBadge } from "../team/teamBadge";
import { messageTime, nameTone } from "./chatFormat";
import {
  MessageAttachments,
  viewableMediaOf,
  type ViewableMedia,
} from "./MessageAttachments";
import {
  MessageContextMenu,
  MessageMenu,
  type MessageAction,
} from "./MessageMenu";
import { SelectionReactionBar } from "./SelectionReactionBar";
import { LinkPreviewCard } from "./LinkPreviewCard";
import { MessageText, closeCutCode } from "./MessageText";
import { TaskChip } from "./TaskChip";
import { readTask } from "./chatTasks";
import {
  CopyCodeButton,
  parseSignInCode,
  SignInCodeText,
} from "./SignInCodeNotice";
import { ReactionDetails } from "./ReactionDetails";
import { quoteTitle, ReplyQuoteBody } from "./ReplyQuote";
import { AssistantCard } from "./assistant/AssistantCard";
import { VeoAgentCard } from "./veo-agent/VeoAgentCard";
import { useSwipeToReply } from "./useSwipeToReply";
import {
  useCommentTapGestures,
  type TapPoint,
} from "../learning/useCommentTapGestures";

export interface BubbleContext {
  viewerId: string | null;
  isGroup: boolean;
  isDirect: boolean;
  /** How far the others have read / received (null: not shown). */
  peerReadSeq: number | null;
  peerDeliveredSeq: number | null;
  canModerate: boolean;
  isHelper: boolean;
  starred: ReadonlySet<string>;
  myReactions: ReadonlyMap<string, string>;
  /** Choosing messages (Forward several): a tap ticks instead. */
  selected?: ReadonlySet<number> | null;
  onToggleSelect?: (seq: number) => void;
  /** A double tap or double click on a message (a like). */
  onDoubleTap?: (message: ChatMessage, point: TapPoint) => void;
  /** A name, picture or @mention was clicked: show that person's card. */
  onOpenPerson?: (
    person: { id: string; name: string; avatarUrl: string | null },
    anchor: HTMLElement,
  ) => void;
  /** A person the chat has seen, with their picture. */
  knownPerson?: (
    id: string,
  ) => { id: string; name: string; avatarUrl: string | null } | null;
  /** In an assistant chat: status cards by the number of their message. */
  assistantCards?: ReadonlyMap<number, AssistantCardData>;
  /** A status card's Stop failed. */
  onAssistantError?: (message: string) => void;
  /** In the Veo Agent chat: its cards by the number of their message. */
  agentCards?: ReadonlyMap<number, VeoAgentCardData>;
  /** A card's action failed. */
  onAgentError?: (message: string) => void;
  /** File messages a reply shows inline (its pictures): not drawn again. */
  assistantInlineSeqs?: ReadonlySet<number>;
  /** A message of this chat, by its number (a reply's pictures). */
  findMessage?: (seq: number) => ChatMessage | undefined;
  /** In the notices chat: a sign-in code's "Copy code" button. */
  onCopyCode?: (code: string) => void;
  /** The message viewport: menus stay here, clear of the header and composer. */
  menuBoundary?: HTMLElement | null;
  /** Messages here can be made tasks (the chat is staff only). */
  tasksEnabled?: boolean;
}

/** Longer messages show this much, then "Read more". */
const LONG_MESSAGE_CHARS = 700;
/** Not folded for only a few more characters. */
const FOLD_SLACK = 200;

const EMOJI_ONLY =
  /^(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*\s*){1,3}$/u;

/** How many emoji a message of only emoji has (1-3), else 0. */
function emojiOnlyCount(body: string): number {
  const text = body.trim();
  if (!text || text.length > 40 || !EMOJI_ONLY.test(text)) return 0;
  return [
    ...text.matchAll(
      /\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|\uFE0F|\u200D\p{Extended_Pictographic})*/gu,
    ),
  ].length;
}

interface MessageBubbleProps {
  message: ChatMessage;
  ctx: BubbleContext;
  firstOfRun: boolean;
  /** The last of one person's run (the bubbles of a run join up). */
  lastOfRun: boolean;
  /**
   * The right-click menu is for a mouse. Without one it only made every
   * message cost several times what it needs.
   */
  rightClickMenu: boolean;
  onAction: (action: MessageAction, message: ChatMessage) => void;
  onOpenMedia: (items: ViewableMedia[], index: number) => void;
  onJumpTo: (seq: number, from?: number) => void;
  /** Opens another page (the chat a quote is from). */
  onFollow: (path: string) => void;
}

/** What a message of the viewer's shows of how far it has got. */
const tickState = (seq: number, ctx: BubbleContext) =>
  ctx.peerReadSeq !== null && ctx.peerReadSeq >= seq
    ? "read"
    : ctx.peerDeliveredSeq !== null && ctx.peerDeliveredSeq >= seq
      ? "delivered"
      : "sent";

/**
 * Whether a message is drawn the same as before. Its chat's context changes
 * all the time (someone reads a message, types, a star is set somewhere),
 * and each change drew every message of the chat again. What is compared is
 * what this message shows or does of it; what it calls is the same function
 * throughout and reads the newest (see MessageList).
 */
function sameBubble(before: MessageBubbleProps, after: MessageBubbleProps) {
  if (
    before.message !== after.message ||
    before.firstOfRun !== after.firstOfRun ||
    before.lastOfRun !== after.lastOfRun ||
    before.rightClickMenu !== after.rightClickMenu ||
    before.onAction !== after.onAction ||
    before.onOpenMedia !== after.onOpenMedia ||
    before.onJumpTo !== after.onJumpTo ||
    before.onFollow !== after.onFollow
  ) {
    return false;
  }
  const a = before.ctx;
  const b = after.ctx;
  if (a === b) return true;
  const { id, seq, sender } = after.message;
  return (
    a.viewerId === b.viewerId &&
    a.isGroup === b.isGroup &&
    a.isDirect === b.isDirect &&
    a.canModerate === b.canModerate &&
    a.isHelper === b.isHelper &&
    (!after.rightClickMenu || a.menuBoundary === b.menuBoundary) &&
    a.myReactions === b.myReactions &&
    a.onToggleSelect === b.onToggleSelect &&
    a.onDoubleTap === b.onDoubleTap &&
    a.onOpenPerson === b.onOpenPerson &&
    a.knownPerson === b.knownPerson &&
    a.onAssistantError === b.onAssistantError &&
    a.onAgentError === b.onAgentError &&
    a.agentCards?.get(seq) === b.agentCards?.get(seq) &&
    a.onCopyCode === b.onCopyCode &&
    a.assistantCards?.get(seq) === b.assistantCards?.get(seq) &&
    Boolean(a.assistantInlineSeqs?.has(seq)) ===
      Boolean(b.assistantInlineSeqs?.has(seq)) &&
    a.starred.has(id) === b.starred.has(id) &&
    a.tasksEnabled === b.tasksEnabled &&
    Boolean(a.selected) === Boolean(b.selected) &&
    Boolean(a.selected?.has(seq)) === Boolean(b.selected?.has(seq)) &&
    (!b.selected?.has(seq) ||
      (a.selected?.size === 1) === (b.selected.size === 1)) &&
    (sender?.id !== b.viewerId || tickState(seq, a) === tickState(seq, b))
  );
}

/**
 * One message: a leaf-shaped bubble (soft corners but one, tight at the
 * top on the sender's side, the same on every message), then
 * the sender's name (groups), reply quote, files, text, then time, "Edited"
 * and ticks in the corner. Hover shows the chevron menu and right-click
 * opens it; a long press selects the message, as on WhatsApp's phone app
 * (the selection bar then has its actions); swipe right replies (touch).
 */
export const MessageBubble = memo(function MessageBubble({
  message,
  ctx,
  firstOfRun,
  lastOfRun,
  rightClickMenu,
  onAction,
  onOpenMedia,
  onJumpTo,
  onFollow,
}: MessageBubbleProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  // WhatsApp folds a very long message: the start, then "Read more".
  const [expanded, setExpanded] = useState(false);
  const collapsed =
    !expanded && message.body.length > LONG_MESSAGE_CHARS + FOLD_SLACK;
  const shownBody = collapsed
    ? closeCutCode(
        message.body.slice(0, LONG_MESSAGE_CHARS).replace(/\s+\S*$/, ""),
      )
    : message.body;
  const bigEmoji = emojiOnlyCount(message.body);
  // An assistant's status card: drawn from the card's own data.
  const card = ctx.assistantCards?.get(message.seq) ?? null;
  // The Veo Agent's card: drawn from the card's own data.
  const agentCard = ctx.agentCards?.get(message.seq) ?? null;
  // A reply in blocks reads like the Claude app: full width, no bubble.
  const asReply = Boolean(card && card.blocks.length > 0);
  const codeNotice = ctx.onCopyCode ? parseSignInCode(message.body) : null;
  const [menuMounted, setMenuMounted] = useState(false);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  // Its rows mount with it the first time it opens, and stay for its close.
  const [contextMenuMounted, setContextMenuMounted] = useState(false);
  const [menuOffset, setMenuOffset] = useState<{ x: number; y: number } | null>(
    null,
  );
  const menuTriggerRef = useRef<HTMLDivElement>(null);
  const openMenu = () => {
    setMenuMounted(true);
    setMenuOpen(true);
  };
  const touch = useRef<{
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout> | null;
    /** Held long enough: the message is selected when the finger lifts. */
    long: boolean;
  } | null>(null);
  /**
   * Where and when a long press just selected this message. iPhone and iPad
   * Safari click the spot where a hold began once the finger lifts (their
   * own long-press gesture, which `preventDefault` on the lift does not
   * stop); that click would land on the row's select button, drawn by then,
   * and untick the message again.
   */
  const heldAt = useRef<{ x: number; y: number; at: number } | null>(null);
  const outgoing = message.sender?.id === ctx.viewerId;
  // Swiping replies (any message) or shows your own message's info, as on
  // WhatsApp; not while choosing messages, nor on a deleted one.
  const swipeable =
    message.kind !== "system" && message.deleted === null && !ctx.selected;
  const swipe = useSwipeToReply({
    canReply: swipeable,
    canInfo: swipeable && outgoing && message.seq > 0,
  });
  const haptic = useHaptics();
  const { onDoubleTap } = ctx;
  const tapGestures = useCommentTapGestures({
    onDoubleTap: (point) => onDoubleTap?.(message, point),
    enabled: Boolean(onDoubleTap) && swipeable && message.seq > 0,
  });

  // Its pictures are drawn inside the reply that made them.
  if (ctx.assistantInlineSeqs?.has(message.seq)) return null;

  if (message.kind === "system") {
    return (
      <div className="my-1.5 flex justify-center px-4">
        <span className="rounded-lg bg-(--chat-in) px-3 py-1.5 text-center text-[0.78rem] text-(--text-secondary) shadow-sm">
          {message.body}
        </span>
      </div>
    );
  }

  const deleted = message.deleted !== null;
  const task = readTask(message.task);
  const chevron = (
    <span
      className={cn(
        // WhatsApp: the chevron sits on a soft fade of the bubble.
        "inline-flex h-6 w-8 items-start justify-end rounded-tr-lg pt-1 pr-1 text-(--muted)",
        outgoing
          ? "bg-[radial-gradient(at_top_right,var(--chat-out)_55%,transparent_75%)]"
          : "bg-[radial-gradient(at_top_right,var(--chat-in)_55%,transparent_75%)]",
      )}
    >
      <CaretDown size={16} />
    </span>
  );
  const ticks =
    outgoing && !deleted ? <Ticks message={message} ctx={ctx} /> : null;
  const roleLabel = message.sender
    ? teamBadge(message.sender.role, message.sender.title)
    : undefined;
  const reactions = Object.entries(message.reactions).filter(
    ([, count]) => count > 0,
  );
  const hasMedia =
    !deleted &&
    message.attachments.some((a) => a.kind === "image" || a.kind === "video");
  const onlyMedia =
    !deleted &&
    message.body === "" &&
    // "This file was deleted" sits under the photos, where the time goes.
    !message.removedFiles?.length &&
    message.attachments.some((a) => a.kind === "image" || a.kind === "video");
  const selecting = Boolean(ctx.selected);
  const isSelected = Boolean(ctx.selected?.has(message.seq));
  const selectable = selecting && !deleted && message.seq > 0;
  // WhatsApp: the one message long-pressed gets the reaction bar over it.
  const showReactionBar = isSelected && ctx.selected?.size === 1 && selectable;
  // The pointer, expressed relative to the message, so the menu follows its
  // row if the chat scrolls while it is open.
  const menuTrigger = menuTriggerRef.current;
  const menuAnchor =
    menuOffset && menuTrigger
      ? {
          getBoundingClientRect: () => {
            const rect = menuTrigger.getBoundingClientRect();
            return DOMRect.fromRect({
              x: rect.left + menuOffset.x,
              y: rect.top + menuOffset.y,
              width: 0,
              height: 0,
            });
          },
          contextElement: menuTrigger,
        }
      : undefined;

  const row: HTMLAttributes<HTMLDivElement> & { ref: Ref<HTMLDivElement> } = {
    ref: menuTriggerRef,
    id: `chat-message-${message.seq}`,
    className: cn(
      // No colour fade: selecting tints the row at once, as on WhatsApp.
      "group/message relative flex px-2 sm:px-3",
      // Off-screen messages skip layout and paint (sizes are remembered),
      // so a chat with thousands of messages scrolls as lightly as a short one.
      // The row with the reaction bar paints outside itself (the bar
      // floats over the message above), which `auto` would clip.
      showReactionBar
        ? "z-30 [content-visibility:visible]"
        : "[contain-intrinsic-size:auto_56px] [content-visibility:auto]",
      // A long press selects the message (WhatsApp), not the phone's own
      // text selection and callout; Copy is in the selection bar.
      "[-webkit-touch-callout:none] [@media(hover:none)]:select-none",
      // A sideways drag is the swipe to reply, never a sideways scroll;
      // up and down (and a pinch) stay the browser's.
      "touch-pan-y touch-pinch-zoom",
      outgoing ? "justify-end" : "justify-start",
      // Even gaps: 4px within one person's run, 10px between people.
      // Padding, not margin: a selected or highlighted row is tinted
      // edge to edge with no gaps between rows (WhatsApp).
      // A run of one person's messages stacks close; 12px between people.
      firstOfRun ? "pt-3" : "pt-0.5",
      reactions.length > 0 && "pb-3.5",
      selecting &&
        isSelected &&
        "bg-[color-mix(in_srgb,var(--accent)_20%,transparent)]",
    ),
    onContextMenu: (event) => {
      if (window.getSelection()?.toString()) return;
      if (touch.current) event.preventDefault();
    },
    onTouchStart: (event) => {
      const t = event.touches[0]!;
      // A second finger (a pinch): neither a long press nor a swipe.
      if (event.touches.length > 1) {
        if (touch.current?.timer) clearTimeout(touch.current.timer);
        touch.current = null;
        swipe.end(true);
        return;
      }
      const start = {
        x: t.clientX,
        y: t.clientY,
        timer: null as ReturnType<typeof setTimeout> | null,
        long: false,
      };
      start.timer = setTimeout(() => {
        start.long = true;
        haptic("long-press", 12);
      }, 450);
      touch.current = start;
      swipe.begin(t, event.target);
    },
    onTouchMove: (event) => {
      const start = touch.current;
      const t = event.touches[0]!;
      if (!start) return;
      if (
        Math.abs(t.clientY - start.y) > 10 ||
        Math.abs(t.clientX - start.x) > 10
      ) {
        if (start.timer) clearTimeout(start.timer);
        start.timer = null;
        start.long = false;
      }
      swipe.move(t);
    },
    onTouchEnd: (event) => {
      const start = touch.current;
      if (start?.timer) clearTimeout(start.timer);
      touch.current = null;
      const swiped = swipe.end();
      if (swiped) onAction(swiped, message);
      else if (start?.long && !deleted && message.seq > 0) {
        // WhatsApp: a long press selects the message (or adds it to the
        // selection). No click follows the lift, so the row's selection
        // button under the finger does not toggle it straight back.
        event.preventDefault();
        heldAt.current = { x: start.x, y: start.y, at: Date.now() };
        if (!ctx.selected?.has(message.seq)) ctx.onToggleSelect?.(message.seq);
      }
    },
    onClickCapture: (event) => {
      const held = heldAt.current;
      if (!held) return;
      heldAt.current = null;
      // Only the browser's own click for that hold: at once and on the spot.
      if (
        Date.now() - held.at < 700 &&
        Math.abs(event.clientX - held.x) <= 12 &&
        Math.abs(event.clientY - held.y) <= 12
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    onTouchCancel: () => {
      if (touch.current?.timer) clearTimeout(touch.current.timer);
      touch.current = null;
      swipe.end(true);
    },
  };
  const content = (
    <>
      {selectable ? (
        // WhatsApp shows no tick boxes: the whole row is the checkbox, and
        // a chosen row is tinted edge to edge.
        <button
          type="button"
          role="checkbox"
          aria-checked={isSelected}
          aria-label={`Select message: ${message.body.slice(0, 60) || "media"}`}
          onClick={() => ctx.onToggleSelect?.(message.seq)}
          className="absolute inset-0 z-10 cursor-pointer border-0 bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)"
        />
      ) : null}
      {showReactionBar ? (
        <SelectionReactionBar
          outgoing={outgoing}
          inset={ctx.isGroup && !outgoing}
          mine={ctx.myReactions.get(message.id) ?? null}
          onPick={(emoji) => {
            onAction(`react:${emoji}`, message);
            // Reacting ends the selection (WhatsApp).
            ctx.onToggleSelect?.(message.seq);
          }}
          onMore={() => {
            onAction("react-more", message);
            ctx.onToggleSelect?.(message.seq);
          }}
        />
      ) : null}
      {swipe.icon ? (
        // In the gap the swiped bubble leaves (moved by useSwipeToReply).
        <span
          ref={swipe.iconRef}
          aria-hidden="true"
          className="pointer-events-none absolute flex size-8 items-center justify-center rounded-full bg-(--chat-panel) text-(--text-secondary) opacity-0 shadow-[0_1px_2px_rgb(0_0_0/0.18)]"
          style={{ left: swipe.icon.left, top: swipe.icon.top }}
        >
          {swipe.icon.action === "reply" ? (
            <ArrowBendUpLeft size={18} />
          ) : (
            <Info size={18} />
          )}
        </span>
      ) : null}
      {ctx.isGroup && !outgoing ? (
        // Groups: the sender's picture at the foot of their run, beside
        // its last bubble; tapping it shows their card.
        <span className="mr-2 w-8 shrink-0 self-end">
          {lastOfRun && message.sender ? (
            <button
              type="button"
              aria-label={`${message.sender.name}’s profile`}
              onClick={(event) =>
                ctx.onOpenPerson?.(message.sender!, event.currentTarget)
              }
              className="cursor-pointer rounded-full border-0 bg-transparent p-0"
            >
              <ChatAvatar
                name={message.sender.name}
                url={message.sender.avatarUrl}
                size="sm"
              />
            </button>
          ) : null}
        </span>
      ) : null}
      <div
        className={cn(
          "relative max-w-[min(68%,560px)] min-w-24 rounded-[20px] px-2.5 pt-2 pb-1.5 text-(length:--chat-text,0.92rem) leading-[1.4] max-[640px]:max-w-[84%]",
          outgoing
            ? "bg-(--chat-out) text-(--text) [--accent-ink:var(--chat-out-link)] [--chat-mention:var(--chat-out-mention)] [--muted:var(--chat-out-muted)]"
            : "bg-(--chat-in) text-(--text)",
          // Leaf: soft corners all round but one, the same on every
          // message: tight at the top on the sender's side.
          outgoing ? "rounded-tr-[6px]" : "rounded-tl-[6px]",
          hasMedia && "p-1",
          // A photo or video with a caption: the caption wraps at the
          // photo's width instead of widening the bubble (WhatsApp).
          hasMedia && !onlyMedia && "w-min max-w-[min(19rem,85vw)] min-w-0",
          reactions.length > 0 && "pb-3.5",
          // Claude's reply: wide like the Claude app, but on the bubble's
          // own background so it never sits on the chat wallpaper.
          asReply &&
            "w-full max-w-[min(100%,46rem)] px-2.5 pt-2 pb-1.5 max-[640px]:max-w-[94%]",
        )}
        data-bubble
        data-tap-gesture
        onMouseDown={tapGestures.onMouseDown}
        onClick={tapGestures.onClick}
        ref={swipe.bubbleRef}
      >
        {firstOfRun && ctx.isGroup && !outgoing && message.sender ? (
          <div
            className={cn(
              "mb-0.5 flex items-baseline gap-1.5 text-[0.8rem] font-semibold",
              hasMedia && "px-1.5 pt-1 pb-0.5",
            )}
          >
            {ctx.onOpenPerson ? (
              <button
                type="button"
                onClick={(event) =>
                  ctx.onOpenPerson!(message.sender!, event.currentTarget)
                }
                className={cn(
                  "cursor-pointer border-0 bg-transparent p-0 text-left font-semibold hover:underline",
                  nameTone(message.sender.id),
                )}
              >
                {message.sender.name}
              </button>
            ) : (
              <span className={nameTone(message.sender.id)}>
                {message.sender.name}
              </span>
            )}
            {roleLabel ? (
              <span className="text-[0.7rem] font-medium text-(--muted)">
                {roleLabel}
              </span>
            ) : null}
          </div>
        ) : null}

        {message.forwarded && !deleted ? (
          // WhatsApp: a small "Forwarded" over the message.
          <div
            className={cn(
              "mb-0.5 flex items-center gap-1 text-[0.74rem] text-(--muted) italic",
              hasMedia && "px-1.5 pt-1",
            )}
          >
            <ShareFat size={12} aria-hidden="true" />
            Forwarded
          </div>
        ) : null}

        {task && !deleted && message.seq > 0 ? (
          <TaskChip
            task={task}
            className={hasMedia ? "mx-1.5 mt-1" : undefined}
            onStatus={(status) => onAction(`task-${status}`, message)}
            onOpen={() => onAction("task-open", message)}
            onForward={() => onAction("task-forward", message)}
          />
        ) : null}

        {message.replyTo && !deleted ? (
          <button
            type="button"
            onClick={() =>
              message.replyTo!.roomId
                ? // "Reply privately": the quote is in the group (opened at
                  // it, as "Copy link" does).
                  onFollow(
                    `/chat/${message.replyTo!.roomId}?seq=${message.replyTo!.seq}`,
                  )
                : onJumpTo(message.replyTo!.seq, message.seq)
            }
            className={cn(
              "mb-1 block w-full cursor-pointer overflow-hidden rounded-lg border-0 border-l-4 border-solid border-(--accent) bg-[color-mix(in_srgb,var(--text)_7%,transparent)] px-2 py-1 text-left",
              hasMedia && "mx-1 mt-0.5 w-[calc(100%-0.5rem)]",
            )}
          >
            <ReplyQuoteBody
              title={quoteTitle(
                message.replyTo.senderName ?? "Message",
                message.replyTo.roomName,
              )}
              text={message.replyTo.preview}
              media={message.replyTo.media}
              deleted={message.replyTo.deleted}
            />
          </button>
        ) : null}

        {deleted ? (
          <div className="flex items-center gap-1.5 pr-14 text-[0.88rem] text-(--muted) italic">
            <Prohibit size={15} aria-hidden="true" />
            {message.deleted!.by === "admin"
              ? `This message was deleted by admin${message.deleted!.byName ? ` ${message.deleted!.byName}` : ""}`
              : outgoing
                ? "You deleted this message"
                : "This message was deleted"}
          </div>
        ) : (
          <>
            {message.attachments.length > 0 ? (
              <MessageAttachments
                attachments={message.attachments}
                outgoing={outgoing}
                onOpenMedia={onOpenMedia}
              />
            ) : null}
            {message.removedFiles?.length ? (
              // WhatsApp: the message stays; its file is gone for everyone
              // (the sender deleted it to free their storage).
              <div
                className={cn(
                  "text-[0.88rem] break-words text-(--muted) italic",
                  hasMedia && "px-1.5 pt-1.5 pb-1",
                )}
              >
                <Prohibit
                  size={15}
                  aria-hidden="true"
                  className="mr-1.5 inline-block align-[-0.15em]"
                />
                {message.removedFiles.length === 1
                  ? "This file was deleted"
                  : `${message.removedFiles.length} files were deleted`}
                {/* The last line: room for the time and ticks, exactly as
                     wide as they are (as text has), so they never run into
                     the words on a narrow phone. */}
                {!message.body && !card ? (
                  <Meta
                    spacer
                    inset={hasMedia && !onlyMedia && !asReply}
                    overlay={false}
                    edited={message.editedAt !== null}
                    pinned={message.pinned}
                    starred={ctx.starred.has(message.id)}
                    time={messageTime(message.createdAt)}
                    ticks={ticks}
                  />
                ) : null}
              </div>
            ) : null}
            {card ? (
              <div>
                <AssistantCard
                  card={card}
                  onError={ctx.onAssistantError ?? (() => {})}
                  pictures={{
                    pictureOf: (block) => {
                      const source = ctx.findMessage?.(block.messageSeq);
                      return (
                        source?.attachments.find(
                          (item) => item.id === block.attachmentId,
                        ) ??
                        source?.attachments.find(
                          (item) => item.kind === "image",
                        ) ??
                        null
                      );
                    },
                    open: (pictures, index) =>
                      onOpenMedia(viewableMediaOf(pictures), index),
                  }}
                />
                <Meta
                  spacer
                  overlay={false}
                  edited={false}
                  pinned={message.pinned}
                  starred={ctx.starred.has(message.id)}
                  time={messageTime(message.createdAt)}
                  ticks={ticks}
                />
              </div>
            ) : agentCard ? (
              <div>
                <VeoAgentCard
                  card={agentCard}
                  onError={ctx.onAgentError ?? (() => {})}
                />
                <Meta
                  spacer
                  overlay={false}
                  edited={false}
                  pinned={message.pinned}
                  starred={ctx.starred.has(message.id)}
                  time={messageTime(message.createdAt)}
                  ticks={ticks}
                />
              </div>
            ) : codeNotice ? (
              <SignInCodeText notice={codeNotice} />
            ) : message.body ? (
              <div
                className={cn(
                  "whitespace-pre-wrap break-words",
                  hasMedia && "px-1.5 pt-1.5 pb-1",
                  // WhatsApp: a message of only 1-3 emoji is shown large.
                  bigEmoji === 1 && "text-[2.6rem] leading-[1.15]",
                  bigEmoji > 1 && "text-[2rem] leading-[1.2]",
                )}
              >
                {!hasMedia && !asReply && !bigEmoji ? (
                  <LinkPreviewCard text={shownBody} />
                ) : null}
                <MessageText
                  text={shownBody}
                  mentions={{
                    people: message.mentioned ?? [],
                    everyone: message.mentionAll,
                    ...(ctx.onOpenPerson
                      ? {
                          onOpen: (person, anchor) =>
                            ctx.onOpenPerson!(
                              ctx.knownPerson?.(person.id) ?? {
                                ...person,
                                avatarUrl: null,
                              },
                              anchor,
                            ),
                        }
                      : {}),
                  }}
                />
                {collapsed ? (
                  <>
                    {"… "}
                    <button
                      type="button"
                      onClick={() => setExpanded(true)}
                      className="cursor-pointer border-0 bg-transparent p-0 text-[0.88em] font-semibold text-(--accent-ink) hover:underline"
                    >
                      Read more
                    </button>
                  </>
                ) : null}
                {/* Room for "Edited", the time and ticks, exactly as wide as
                    they are, so the last line never runs under them. */}
                <Meta
                  spacer
                  inset={hasMedia && !onlyMedia && !asReply}
                  overlay={false}
                  edited={message.editedAt !== null}
                  pinned={message.pinned}
                  starred={ctx.starred.has(message.id)}
                  time={messageTime(message.createdAt)}
                  ticks={ticks}
                />
              </div>
            ) : null}
          </>
        )}

        <Meta
          overlay={onlyMedia}
          inset={hasMedia && !onlyMedia && !asReply}
          // A status card changes as the work goes on: not an "edit".
          edited={!deleted && !card && message.editedAt !== null}
          pinned={message.pinned}
          starred={ctx.starred.has(message.id)}
          time={messageTime(message.createdAt)}
          ticks={ticks}
        />

        {codeNotice && !deleted ? (
          <CopyCodeButton onCopy={() => ctx.onCopyCode?.(codeNotice.code)} />
        ) : null}

        {!deleted ? (
          // Shown at once, never faded: a fading piece is a layer of its own
          // for as long as it fades, and the browser lays the page out in
          // layers again when it starts and when it ends. In a recording of
          // 1 Dec 2026 (Chrome, a display at 125%) the chat list, the header
          // and the message box jumped 2 pixels together as the pointer passed
          // over messages, mostly in the frames where a fade changed.
          <div
            className={cn(
              "absolute top-0 right-0 opacity-0 group-hover/message:opacity-100 focus-within:opacity-100",
              // Touch: holding the message selects it; the unseen arrow
              // must not take taps meant for what is under it.
              "[@media(hover:none)]:pointer-events-none",
              menuOpen && "opacity-100",
            )}
          >
            {menuMounted ? (
              <MessageMenu
                message={message}
                ctx={ctx}
                outgoing={outgoing}
                open={menuOpen}
                onOpenChange={setMenuOpen}
                onAction={(action) => onAction(action, message)}
                trigger={chevron}
              />
            ) : (
              // The menu itself mounts on first use: a chat of hundreds of
              // messages then draws without hundreds of menus.
              <button
                type="button"
                aria-label="Message options"
                aria-haspopup="menu"
                onClick={openMenu}
                className="cursor-pointer border-0 bg-transparent p-0"
              >
                {chevron}
              </button>
            )}
          </div>
        ) : null}

        {reactions.length > 0 ? (
          <ReactionDetails
            message={message}
            reactions={reactions}
            viewerId={ctx.viewerId}
            outgoing={outgoing}
            onAction={onAction}
          />
        ) : null}
      </div>
    </>
  );

  if (!rightClickMenu) {
    return (
      <div
        data-slot="context-menu-trigger"
        {...row}
        // As the menu's own trigger has it: a finger on a message is the
        // message's (nothing around it sees the touch begin), and the
        // browser's own menu never opens on it.
        onTouchStart={(event) => {
          row.onTouchStart?.(event);
          if (!deleted && event.touches.length === 1) event.stopPropagation();
        }}
        onContextMenu={(event) => {
          row.onContextMenu?.(event);
          if (deleted) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {content}
      </div>
    );
  }

  return (
    <ContextMenu
      disabled={deleted}
      open={contextMenuOpen}
      onOpenChange={(nextOpen, details) => {
        if (nextOpen) {
          const event = details.event;
          // Base UI also opens on long press; here a long press selects the
          // message, and selected text keeps its own browser menu.
          const touchOpen =
            "touches" in event ||
            ("pointerType" in event &&
              (event as PointerEvent).pointerType === "touch");
          if (touchOpen || window.getSelection()?.toString()) {
            details.cancel();
            return;
          }
          const eventRect = menuTriggerRef.current?.getBoundingClientRect();
          const point = details.event as MouseEvent;
          setMenuOffset(
            eventRect && "clientX" in point && "clientY" in point
              ? {
                  x: point.clientX - eventRect.left,
                  y: point.clientY - eventRect.top,
                }
              : { x: eventRect?.width ?? 0, y: eventRect?.height ?? 0 },
          );
          setContextMenuMounted(true);
        }
        setContextMenuOpen(nextOpen);
      }}
    >
      <ContextMenuTrigger render={<div {...row} />}>
        {content}
      </ContextMenuTrigger>
      {!deleted && contextMenuMounted ? (
        <MessageContextMenu
          message={message}
          ctx={ctx}
          outgoing={outgoing}
          anchor={menuAnchor}
          boundary={ctx.menuBoundary}
          onAction={(action) => onAction(action, message)}
        />
      ) : null}
    </ContextMenu>
  );
}, sameBubble);

function Meta({
  overlay,
  inset = false,
  edited,
  pinned,
  starred,
  time,
  ticks,
  spacer = false,
}: {
  overlay: boolean;
  /** Keep captioned media metadata clear of the bubble's rounded corner. */
  inset?: boolean;
  edited: boolean;
  pinned: boolean;
  starred: boolean;
  time: string;
  ticks: ReactNode;
  /** An invisible copy at the end of the text that keeps its room free. */
  spacer?: boolean;
}) {
  if (spacer) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "invisible ml-2 inline-flex items-center gap-1 align-baseline text-[0.68rem] leading-none tabular-nums select-none",
          inset && "pr-0.5",
        )}
      >
        {starred ? <Star size={11} /> : null}
        {pinned ? <PushPin size={11} /> : null}
        {edited ? <span>Edited</span> : null}
        <span>{time}</span>
        {ticks}
      </span>
    );
  }
  return (
    <span
      data-meta
      className={cn(
        "float-right -mt-3.5 ml-2 flex items-center gap-1 text-[0.68rem] leading-none tabular-nums",
        overlay
          ? "absolute right-2.5 bottom-2 mt-0 rounded-full bg-black/40 px-1.5 py-0.5 text-white"
          : inset
            ? "relative -top-0.5 mr-2 text-(--muted)"
            : "relative top-1 text-(--muted)",
      )}
    >
      {starred ? <Star size={11} weight="fill" aria-label="Starred" /> : null}
      {pinned ? <PushPin size={11} weight="fill" aria-label="Pinned" /> : null}
      {edited ? <span>Edited</span> : null}
      <span>{time}</span>
      {ticks}
    </span>
  );
}

/** Clock, ✓ sent, ✓✓ delivered, blue ✓✓ read (groups: by everyone). */
function Ticks({ message, ctx }: { message: ChatMessage; ctx: BubbleContext }) {
  return (
    <StatusTicks
      seq={message.seq}
      deliveredSeq={ctx.peerDeliveredSeq}
      readSeq={ctx.peerReadSeq}
    />
  );
}

export function FailedMark() {
  return (
    <WarningCircle
      size={15}
      weight="fill"
      className="text-red-500"
      aria-label="Not sent"
    />
  );
}
