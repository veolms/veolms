import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { AtIcon as At } from "@phosphor-icons/react/At";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import type { ChatMessage } from "@veolms/contracts";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useNavigate } from "react-router";

import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import { cn } from "../lib/utils";
import type { ChatThread, OutgoingMessage } from "../services/chat";
import { StorageFullNotice } from "../storage/StorageFullNotice";
import { useHasMouse } from "./useHasMouse";
import { dayLabel, sameDay } from "./chatFormat";
import { asAttachment } from "./outgoingAttachment";
import { FlyAway } from "./schedule/FlyAway";
import { DAY_PILL } from "./chatTheme";
import { useFloatingDayChip } from "./useFloatingDayChip";
import { FailedMark } from "./BubbleMeta";
import { MessageBubble, type BubbleContext } from "./MessageBubble";
import type { MessageAction } from "./MessageMenu";
import type { ViewableMedia } from "./MessageAttachments";

const STICK_PX = 140;
/** How long a message opened from a link, reply or search blinks. */
const FLASH_MS = 2_600;

/** A message to bring into view (and blink), and the one it was opened from. */
export interface MessageFocus {
  seq: number;
  token: number;
  /** A reply's own message: the down arrow returns there first. */
  from?: number;
  /** Only brought into view for its file, which is at its top: no blink. */
  quiet?: boolean;
}

/** As far down a message as its file is looked for: a screen holds no more. */
export const fileMiddle = (row: HTMLElement, box: HTMLElement) =>
  Math.min(row.offsetHeight, box.clientHeight) / 2;

/** A scroll this soon after the reader's touch, wheel or key is theirs. */
const READER_SCROLL_MS = 3_000;

/**
 * Where each chat was left this visit: the message at the top of the view
 * and how far down it sat, or the bottom. Coming back to the chat (from a
 * lesson opened out of the mini player, from another page) shows the same
 * place; before, it jumped to the unread divider or the bottom.
 */
const leftAt = new Map<
  string,
  { seq: number; offset: number } | { atBottom: true }
>();

/** The first message row showing at the top of the list, and its offset. */
function topRow(box: HTMLElement): { seq: number; offset: number } | null {
  const rows = box.querySelectorAll<HTMLElement>('[id^="chat-message-"]');
  // The first row reaching below the top of the view, looked for by halves:
  // a long chat's rows were measured one by one each time it was scrolled.
  let first = 0;
  let last = rows.length;
  while (first < last) {
    const middle = (first + last) >> 1;
    const row = rows[middle]!;
    if (row.offsetTop + row.offsetHeight <= box.scrollTop) first = middle + 1;
    else last = middle;
  }
  for (let index = first; index < rows.length; index += 1) {
    const row = rows[index]!;
    const seq = Number(row.id.slice("chat-message-".length));
    if (!Number.isInteger(seq) || seq <= 0) continue;
    return { seq, offset: row.offsetTop - box.scrollTop };
  }
  return null;
}

/**
 * Draws the rows that are about to be on screen at their real height before
 * the list is placed. Rows skip layout off screen (content-visibility) and
 * stand at a guessed 56px until the browser has drawn them, a frame after
 * they first show: a chat opened at the bottom painted its last messages at
 * the guess, then at their real size (a video message 470px, not 56), and
 * everything above slid up by hundreds of pixels (production, 15 Nov). From
 * `start` (the bottom when null) about two screens of rows are drawn now;
 * each goes back to being skipped when off screen once it is off screen,
 * with its real size remembered. Given back while on screen, Chrome counted
 * the row as having jumped there.
 */
function drawRowsNow(box: HTMLElement, start: HTMLElement | null) {
  const rows = [...box.querySelectorAll<HTMLElement>('[id^="chat-message-"]')];
  if (rows.length === 0) return;
  let index = rows.length - 1;
  if (start) {
    const found = rows.findIndex(
      (row) =>
        row === start ||
        Boolean(
          start.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING,
        ),
    );
    if (found >= 0) index = found;
  }
  const drawn: HTMLElement[] = [];
  const draw = (row: HTMLElement) => {
    row.style.contentVisibility = "visible";
    // As `auto` has it: drawn from a whole pixel, not a fraction beside.
    row.style.contain = "layout style paint";
    drawn.push(row);
    return row.offsetHeight;
  };
  const screen = box.clientHeight;
  // Below the start (or above the bottom), one and a half screens; above
  // the start, one more screen for a place kept partway down a message.
  let height = 0;
  if (start) {
    for (let i = index; i < rows.length && height < screen * 1.5; i += 1) {
      height += draw(rows[i]!);
    }
    height = 0;
    for (let i = index - 1; i >= 0 && height < screen; i -= 1) {
      height += draw(rows[i]!);
    }
  } else {
    for (let i = index; i >= 0 && height < screen * 1.5; i -= 1) {
      height += draw(rows[i]!);
    }
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (isIntersecting) continue;
        const { style } = target as HTMLElement;
        style.contentVisibility = "";
        style.contain = "";
        observer.unobserve(target);
      }
    },
    { root: box },
  );
  for (const row of drawn) observer.observe(row);
}

/** Puts a message, or the file at its top, in the middle of the list. */
function centre(box: HTMLElement, row: HTMLElement, file = false) {
  box.scrollTop = Math.max(
    0,
    row.offsetTop -
      box.clientHeight / 2 +
      (file ? fileMiddle(row, box) : row.offsetHeight / 2),
  );
}

/**
 * WhatsApp's highlight on a message just opened (from a reply quote, a
 * notification, search, a pin): the whole row, the chat's full width, is
 * tinted and fades out. Restarts if already on.
 */
function flash(row: HTMLElement) {
  row.classList.remove("chat-row-flash");
  void row.offsetWidth;
  row.classList.add("chat-row-flash");
  setTimeout(() => row.classList.remove("chat-row-flash"), FLASH_MS);
}
const RUN_GAP_MS = 5 * 60_000;

/**
 * One row from sending to sent: a sent message keeps the id the app gave it.
 * A row that changed its key was drawn anew, and a menu open on it was gone.
 */
const rowKey = (message: ChatMessage) =>
  message.clientId
    ? `c${message.sender?.id}:${message.clientId}`
    : `m${message.seq}`;

/** A message on its way, drawn as a bubble (clock tick, local previews). */
function asMessage(
  outgoing: OutgoingMessage,
  viewer: BubbleContext["viewerId"],
): ChatMessage {
  return {
    id: outgoing.clientId,
    clientId: outgoing.clientId,
    roomId: outgoing.roomId,
    seq: 0,
    eventSeq: 0,
    kind: "text",
    sender: viewer
      ? { id: viewer, name: "You", avatarUrl: null, role: "learner" }
      : null,
    body: outgoing.body,
    replyTo: outgoing.replyTo ? { ...outgoing.replyTo, deleted: false } : null,
    mentions: outgoing.mentions,
    mentioned: outgoing.mentioned ?? [],
    mentionAll: outgoing.mentionAll,
    reactions: {},
    attachments: outgoing.files.map((file) =>
      asAttachment(file, outgoing.status === "failed"),
    ),
    pinned: false,
    createdAt: outgoing.createdAt,
    editedAt: null,
    deleted: null,
  };
}

export function MessageList({
  roomId,
  thread,
  outgoing,
  ctx,
  unreadAfterSeq,
  openedAtSeq,
  focus,
  loadingOlder,
  onLoadOlder,
  onAction,
  onOpenMedia,
  onJumpTo,
  onAtBottom,
  onRetry,
  onDiscard,
  typing = [],
  recording = false,
  reading = false,
}: {
  /** Who is typing now: a bubble of moving dots under the last message. */
  typing?: readonly string[];
  /** Those people are recording a voice message: a microphone, not dots. */
  recording?: boolean;
  /** The Veo Agent is reading the last message: the same moving dots. */
  reading?: boolean;
  /** The chat shown, for where it was left (see `leftAt`). */
  roomId: string;
  thread: ChatThread;
  outgoing: OutgoingMessage[];
  ctx: BubbleContext;
  /** Your read position when the chat opened: the "unread" divider goes after it. */
  unreadAfterSeq: number;
  /** The chat's newest message number on the server when it was opened. */
  openedAtSeq: number;
  /** Bring this message into view and blink it. */
  focus: MessageFocus | null;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onAction: (action: MessageAction, message: ChatMessage) => void;
  onOpenMedia: (items: ViewableMedia[], index: number) => void;
  onJumpTo: (seq: number, from?: number) => void;
  onAtBottom: (lastSeq: number) => void;
  onRetry: (clientId: string) => void;
  onDiscard: (clientId: string) => void;
}) {
  // What the messages call: the same functions at every render, reading the
  // newest, so that a message is drawn again only for a change of its own
  // (see `sameBubble`).
  const navigate = useNavigate();
  const rightClickMenu = useHasMouse();
  const liveRef = useRef({ ctx, onAction, onOpenMedia, onJumpTo, navigate });
  liveRef.current = { ctx, onAction, onOpenMedia, onJumpTo, navigate };
  const [calls] = useState(() => ({
    onAction: (action: MessageAction, message: ChatMessage) =>
      liveRef.current.onAction(action, message),
    onOpenMedia: (items: ViewableMedia[], index: number) =>
      liveRef.current.onOpenMedia(items, index),
    onJumpTo: (seq: number, from?: number) =>
      liveRef.current.onJumpTo(seq, from),
    onFollow: (path: string) => void liveRef.current.navigate(path),
    onToggleSelect: (seq: number) => liveRef.current.ctx.onToggleSelect?.(seq),
    onDoubleTap: (
      ...args: Parameters<NonNullable<BubbleContext["onDoubleTap"]>>
    ) => liveRef.current.ctx.onDoubleTap?.(...args),
    onOpenPerson: (
      ...args: Parameters<NonNullable<BubbleContext["onOpenPerson"]>>
    ) => liveRef.current.ctx.onOpenPerson?.(...args),
    knownPerson: (id: string) => liveRef.current.ctx.knownPerson?.(id) ?? null,
    onAssistantError: (message: string) =>
      liveRef.current.ctx.onAssistantError?.(message),
    onAgentError: (message: string) =>
      liveRef.current.ctx.onAgentError?.(message),
  }));
  const bubbleCtx: BubbleContext = {
    ...ctx,
    onToggleSelect: ctx.onToggleSelect && calls.onToggleSelect,
    onDoubleTap: ctx.onDoubleTap && calls.onDoubleTap,
    onOpenPerson: ctx.onOpenPerson && calls.onOpenPerson,
    knownPerson: ctx.knownPerson && calls.knownPerson,
    onAssistantError: ctx.onAssistantError && calls.onAssistantError,
    onAgentError: ctx.onAgentError && calls.onAgentError,
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const firstSeqRef = useRef<number | null>(null);
  const heightBeforeRef = useRef(0);
  /**
   * The message at the top of the view, and how far down it sat, as the list
   * stood just before older history was added above it (see below).
   */
  const placeBeforeRef = useRef<{ seq: number; offset: number } | null>(null);
  const headInRenderRef = useRef<number | null>(
    thread.messages[0]?.seq ?? null,
  );
  /** The messages a requested message was centred in (see below). */
  const focusCentredInRef = useRef<unknown>(null);
  const initialisedRef = useRef(false);
  // The list as the reader sees it, read while the new messages are being
  // drawn (the screen still shows the old ones): older history can arrive
  // from the scroll, and from the media viewer, which loads earlier files
  // for its swipe with no scroll at all.
  const headNow = thread.messages[0]?.seq ?? null;
  if (headInRenderRef.current !== headNow) {
    headInRenderRef.current = headNow;
    const box = scrollRef.current;
    placeBeforeRef.current = box ? topRow(box) : null;
    if (box) heightBeforeRef.current = box.scrollHeight;
  }
  /**
   * Where the view is held while rows settle: rows render at a guessed
   * height (content-visibility) and photos load after the first paint, so
   * the list keeps growing for a moment. Until the reader scrolls, the view
   * stays at the bottom (or at the unread divider), as in WhatsApp.
   */
  const anchorRef = useRef<
    | "bottom"
    | "divider"
    | { seq: number; offset?: number; file?: boolean }
    | null
  >("bottom");
  /** Held somewhere other than the bottom until the reader scrolls. */
  const held = () =>
    anchorRef.current !== null && anchorRef.current !== "bottom";
  const contentRef = useRef<HTMLDivElement>(null);
  const floatingDayRef = useRef<HTMLDivElement>(null);
  const dayChip = useFloatingDayChip(scrollRef, contentRef, floatingDayRef);
  const [showJump, setShowJump] = useState(false);
  /** After following a reply to its quote: the message to come back to. */
  const [returnSeq, setReturnSeq] = useState<number | null>(null);
  /** @mentions of you already jumped to (or scrolled past) this visit. */
  const [seenMentions, setSeenMentions] = useState<ReadonlySet<number>>(
    () => new Set(),
  );
  const [newBelow, setNewBelow] = useState(0);
  const lastSeq = thread.messages.at(-1)?.seq ?? 0;
  const lastSeenSeqRef = useRef(lastSeq);
  const lastSeqRef = useRef(lastSeq);
  lastSeqRef.current = lastSeq;
  const onAtBottomRef = useRef(onAtBottom);
  onAtBottomRef.current = onAtBottom;

  /** The newest message is on screen (the list's bottom is in view). */
  function bottomInView(): boolean {
    const box = scrollRef.current;
    if (!box) return false;
    return box.scrollHeight - box.scrollTop - box.clientHeight < STICK_PX;
  }

  /**
   * Seen is what is on screen, as in WhatsApp: once the newest message is
   * in view, the chat is read (blue ticks for the sender), whether or not
   * the view is held at the unread divider. A chat too short to scroll
   * never gets a scroll event, so this is also checked after the first
   * paint, when rows settle and when the tab comes back into view.
   */
  function readIfInView() {
    if (lastSeqRef.current > 0 && bottomInView()) {
      onAtBottomRef.current(lastSeqRef.current);
    }
  }
  // Only messages already there when the chat opened count as unread:
  // one arriving while you watch is read. "There" is the server's count at
  // opening: the list first drawn may be the copy kept on the device, older
  // than the server, and taking its newest message left everything after
  // it out of the count ("5 unread" above many more).
  const openedAtSeqRef = useRef(Math.max(lastSeq, openedAtSeq));
  if (openedAtSeqRef.current === 0 && lastSeq > 0)
    openedAtSeqRef.current = lastSeq;

  const pending = useMemo(() => {
    // Already in the chat (the live stream can bring it before the send
    // reply): drawn once, not twice for a moment.
    const arrived = new Set(
      thread.messages
        .map((m) => m.clientId)
        .filter((id): id is string => Boolean(id)),
    );
    return outgoing
      .filter((o) => !arrived.has(o.clientId))
      .map((o) => ({
        outgoing: o,
        message: asMessage(o, ctx.viewerId),
      }));
  }, [outgoing, ctx.viewerId, thread.messages]);
  const unreadCount = thread.messages.filter(
    (m) =>
      m.seq > unreadAfterSeq &&
      m.seq <= openedAtSeqRef.current &&
      m.sender?.id !== ctx.viewerId,
  ).length;

  // First paint: at the first unread message, else at the bottom.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box || initialisedRef.current || thread.messages.length === 0) return;
    initialisedRef.current = true;
    // The place the chat was left this visit comes first, unless a message
    // was asked for (that one is shown instead).
    const left = focus ? undefined : leftAt.get(roomId);
    const leftRow =
      left && "seq" in left
        ? document.getElementById(`chat-message-${left.seq}`)
        : null;
    const divider = box.querySelector<HTMLElement>("[data-unread-divider]");
    drawRowsNow(
      box,
      left && "seq" in left && leftRow
        ? leftRow
        : !left && divider && unreadCount > 0
          ? divider
          : null,
    );
    if (left && "seq" in left && leftRow) {
      anchorRef.current = { seq: left.seq, offset: left.offset };
      atBottomRef.current = false;
      box.scrollTop = Math.max(0, leftRow.offsetTop - left.offset);
    } else if (left && "atBottom" in left) {
      anchorRef.current = "bottom";
      box.scrollTop = box.scrollHeight;
    } else if (divider && unreadCount > 0) {
      anchorRef.current = "divider";
      atBottomRef.current = false;
      box.scrollTop = Math.max(0, divider.offsetTop - 80);
    } else {
      anchorRef.current = "bottom";
      box.scrollTop = box.scrollHeight;
    }
    readIfInView();
    // WhatsApp shows the date at the top as the chat opens, then hides it.
    dayChip.show();
  }, [thread.messages.length, unreadCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // The date at the top follows the days as they are added (after the
  // view is positioned, before paint).
  const placeDayChips = dayChip.place;
  useLayoutEffect(() => {
    placeDayChips();
  }, [placeDayChips, thread.messages.length, pending.length]);

  // Rows growing to their real height (and photos loading) keep the view
  // where it was put: at the bottom while the reader is there, or at the
  // unread divider until they scroll.
  useEffect(() => {
    const box = scrollRef.current;
    const content = contentRef.current;
    if (!box || !content || typeof ResizeObserver === "undefined") return;
    // A row switching between skipped and drawn (content-visibility) changes
    // the list by a fraction of a pixel; acting on that put the reader back
    // at the bottom on every frame of a swipe (the chat "shook", seen on an
    // Android phone at devicePixelRatio 3). Only a real change of 1px or
    // more counts; small steps that add up still do.
    let lastHeight = content.getBoundingClientRect().height;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.contentRect.height ?? lastHeight;
      if (Math.abs(height - lastHeight) < 1) return;
      lastHeight = height;
      if (!initialisedRef.current) return;
      const anchor = anchorRef.current;
      if (anchor === "divider") {
        const divider = box.querySelector<HTMLElement>("[data-unread-divider]");
        if (divider) box.scrollTop = Math.max(0, divider.offsetTop - 80);
      } else if (anchor && typeof anchor === "object") {
        const row = document.getElementById(`chat-message-${anchor.seq}`);
        if (row && anchor.offset !== undefined) {
          box.scrollTop = Math.max(0, row.offsetTop - anchor.offset);
        } else if (row) centre(box, row, anchor.file);
      } else if (atBottomRef.current) {
        box.scrollTop = box.scrollHeight;
      }
      readIfInView();
    });
    observer.observe(content);
    // The message box growing (files waiting in it, a reply) takes height
    // from the list: the last message stays in view over it.
    let lastBoxHeight = box.clientHeight;
    const boxObserver = new ResizeObserver(() => {
      const height = box.clientHeight;
      if (Math.abs(height - lastBoxHeight) < 1) return;
      lastBoxHeight = height;
      if (initialisedRef.current && atBottomRef.current)
        box.scrollTop = box.scrollHeight;
    });
    boxObserver.observe(box);
    // The reader taking over ends the hold at the divider or a message.
    const release = () => {
      readerScrolledAtRef.current = Date.now();
      if (anchorRef.current !== "bottom") anchorRef.current = null;
    };
    box.addEventListener("wheel", release, { passive: true });
    box.addEventListener("touchmove", release, { passive: true });
    box.addEventListener("keydown", release);
    box.addEventListener("pointerdown", release);
    const onShown = () => {
      if (document.visibilityState === "visible") readIfInView();
    };
    document.addEventListener("visibilitychange", onShown);
    return () => {
      observer.disconnect();
      boxObserver.disconnect();
      document.removeEventListener("visibilitychange", onShown);
      box.removeEventListener("wheel", release);
      box.removeEventListener("touchmove", release);
      box.removeEventListener("keydown", release);
      box.removeEventListener("pointerdown", release);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A message asked for (notification, reply quote, search, pin, @): in the
  // middle of the list, blinking, held there while rows settle. Waits for
  // the message when it is still being fetched.
  const handledFocusRef = useRef(0);
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box || !focus || handledFocusRef.current === focus.token) return;
    const row = document.getElementById(`chat-message-${focus.seq}`);
    if (!row) return;
    handledFocusRef.current = focus.token;
    initialisedRef.current = true;
    anchorRef.current = { seq: focus.seq, file: focus.quiet };
    atBottomRef.current = false;
    drawRowsNow(box, row);
    centre(box, row, focus.quiet);
    if (!focus.quiet) flash(row);
    focusCentredInRef.current = thread.messages;
    setReturnSeq(focus.from ?? null);
    setSeenMentions((seen) =>
      seen.has(focus.seq) ? seen : new Set([...seen, focus.seq]),
    );
  }, [focus, thread.messages]);

  // Older history loaded above: keep the reader where they were. The
  // message that was at the top is put back at the same place. Counting the
  // height added instead was out by the rows that had grown since the last
  // count (and by the browser's own scroll anchoring), so opening a photo or
  // video, whose viewer loads earlier files, threw the list far from where
  // the reader was.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const first = thread.messages[0]?.seq ?? null;
    if (
      box &&
      firstSeqRef.current !== null &&
      first !== null &&
      first < firstSeqRef.current &&
      // The message asked for was just centred: that place stands.
      focusCentredInRef.current !== thread.messages
    ) {
      const place = placeBeforeRef.current;
      const row = place
        ? document.getElementById(`chat-message-${place.seq}`)
        : null;
      if (place && row) {
        box.scrollTop = Math.max(0, row.offsetTop - place.offset);
      } else {
        box.scrollTop += box.scrollHeight - heightBeforeRef.current;
      }
    }
    firstSeqRef.current = first;
    if (box) heightBeforeRef.current = box.scrollHeight;
  }, [thread.messages]);

  // New messages: follow them when already at the bottom, else count them.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box || !initialisedRef.current) return;
    const mineJustSent = pending.length > 0;
    if (atBottomRef.current || mineJustSent) {
      box.scrollTop = box.scrollHeight;
      lastSeenSeqRef.current = lastSeq;
      setNewBelow(0);
    } else if (lastSeq > lastSeenSeqRef.current) {
      setNewBelow(
        thread.messages.filter(
          (m) =>
            m.seq > lastSeenSeqRef.current && m.sender?.id !== ctx.viewerId,
        ).length,
      );
    }
  }, [lastSeq, pending.length, thread.messages, ctx.viewerId]);

  useEffect(() => {
    if (lastSeq <= 0) return;
    if (atBottomRef.current) onAtBottom(lastSeq);
    else readIfInView();
  }, [lastSeq, onAtBottom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the chat was left: noted shortly after the reader scrolls (a
  // touch, the wheel, a key or a click on the list, momentum included). A
  // scroll the page makes is not the reader's: leaving the chat resizes
  // the list, and the scroll that caused read as "at the bottom".
  const placeFrameRef = useRef<number | null>(null);
  const readerScrolledAtRef = useRef(0);
  function rememberPlace() {
    const box = scrollRef.current;
    if (!box || !initialisedRef.current) return;
    // A list already hidden (the page changing) has no height: it would
    // read as "at the bottom". What scrolling noted stands.
    if (box.clientHeight === 0) return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < STICK_PX) {
      leftAt.set(roomId, { atBottom: true });
      return;
    }
    const top = topRow(box);
    if (top) leftAt.set(roomId, top);
  }
  function rememberPlaceSoon() {
    if (Date.now() - readerScrolledAtRef.current > READER_SCROLL_MS) return;
    if (placeFrameRef.current !== null) return;
    placeFrameRef.current = window.setTimeout(() => {
      placeFrameRef.current = null;
      rememberPlaceRef.current();
    }, 120);
  }
  const rememberPlaceRef = useRef(rememberPlace);
  rememberPlaceRef.current = rememberPlace;
  useLayoutEffect(
    () => () => {
      if (placeFrameRef.current !== null) {
        window.clearTimeout(placeFrameRef.current);
      }
    },
    [],
  );

  function onScroll() {
    const box = scrollRef.current;
    if (!box) return;
    const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
    const atBottom = distance < STICK_PX;
    rememberPlaceSoon();
    // Held at the divider or a message, a scroll the page made (not the
    // reader) leaves the bottom flag alone. The reader's own scroll leaves
    // the bottom as soon as it moves up at all, and comes back to it only
    // at the very bottom: a scroll up of one wheel notch (about 110px, less
    // than STICK_PX) still counted as "at the bottom", and the next row to
    // reach its real height put the list straight back down (the chat
    // "moved a little" and would not scroll up, 2026-11-17).
    const readerScrolling =
      Date.now() - readerScrolledAtRef.current < READER_SCROLL_MS;
    if (!held()) {
      atBottomRef.current = readerScrolling ? distance < 2 : atBottom;
    }
    dayChip.onScroll(readerScrolling);
    setShowJump(distance > 400);
    if (atBottom && !held()) {
      lastSeenSeqRef.current = lastSeq;
      setNewBelow(0);
      setReturnSeq(null);
      if (unreadMentions.length > 0) {
        setSeenMentions(new Set([...seenMentions, ...unreadMentions]));
      }
    }
    // Read once the newest message is in view, even while held.
    if (atBottom && lastSeq > 0) onAtBottom(lastSeq);
    // About two screens before the top: older messages are usually in
    // before the reader gets there, so scrolling up a long group never
    // stops at a spinner.
    if (
      box.scrollTop < box.clientHeight * 2 &&
      thread.hasMoreBefore &&
      !loadingOlder
    ) {
      heightBeforeRef.current = box.scrollHeight;
      onLoadOlder();
    }
  }

  // Telegram's @ button: unread messages that mention you, oldest first.
  const unreadMentions = ctx.viewerId
    ? thread.messages
        .filter(
          (m) =>
            m.seq > unreadAfterSeq &&
            m.deleted === null &&
            m.sender?.id !== ctx.viewerId &&
            (m.mentions.includes(ctx.viewerId!) || m.mentionAll) &&
            !seenMentions.has(m.seq),
        )
        .map((m) => m.seq)
    : [];

  function toBottom() {
    const box = scrollRef.current;
    if (!box) return;
    if (returnSeq !== null) {
      const row = document.getElementById(`chat-message-${returnSeq}`);
      setReturnSeq(null);
      if (row) {
        anchorRef.current = { seq: returnSeq };
        centre(box, row);
        flash(row);
        return;
      }
    }
    anchorRef.current = "bottom";
    atBottomRef.current = true;
    box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  }

  const rows = [...thread.messages, ...pending.map((p) => p.message)];
  // One block per day, opened by its date.
  const days: Array<{ key: string; label: string; start: number }> = [];
  rows.forEach((message, index) => {
    const previous = rows[index - 1];
    if (!previous || !sameDay(previous.createdAt, message.createdAt)) {
      // By its date, not its first message: sending that one, or loading
      // earlier ones of the day, must not draw the whole day anew. (A wrong
      // device clock can open one date twice.)
      const date = new Date(message.createdAt).toDateString();
      const again = days.filter((day) => day.key.startsWith(date)).length;
      days.push({
        key: again ? `${date} ${again}` : date,
        label: dayLabel(message.createdAt),
        start: index,
      });
    }
  });

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        // Up and down only: nothing in a message may push the list sideways
        // (it drifted right while scrolling on phones).
        className="absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain py-3 [scrollbar-gutter:stable] [overscroll-behavior-x:none]"
        role="log"
        data-chat-thread={roomId}
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Messages"
      >
        {/* The date floating at the top (useFloatingDayChip writes its
            text): held at the list's top edge (past its padding), taking no room, and
            centred over the messages as the separators are. WhatsApp's
            motion: in 0.5 s from 130% above, out 0.3 s the same way. */}
        <div
          aria-hidden="true"
          className="pointer-events-none sticky -top-3 z-20 -mt-3 h-0"
        >
          <div
            ref={floatingDayRef}
            className="flex -translate-y-[130%] justify-center pt-2 opacity-0 transition-[opacity,translate] duration-300 ease-[cubic-bezier(0.69,0,0.79,0.14)] data-shown:translate-y-0 data-shown:opacity-100 data-shown:duration-500 data-shown:ease-[cubic-bezier(0.1,0.82,0.25,1)] motion-reduce:translate-y-0 motion-reduce:transition-opacity"
          >
            <span className={DAY_PILL} />
          </div>
        </div>
        {thread.hasMoreBefore ? (
          <div className="flex justify-center py-3">
            {loadingOlder ? <LoadingSpinnerIcon /> : null}
          </div>
        ) : (
          // WhatsApp's note at the top of a chat: amber text on a soft
          // panel, a lock, and room on both sides.
          <div className="chat-privacy-note mx-6 mt-1 mb-3 flex justify-center sm:mx-auto sm:max-w-md">
            <p className="m-0 rounded-lg px-3.5 py-2 text-center text-[0.75rem] leading-snug shadow-sm">
              {thread.oldestSeq && thread.oldestSeq > 1 ? (
                "Older messages are removed after the retention period."
              ) : (
                <>
                  <LockSimple
                    size={12}
                    weight="fill"
                    aria-hidden="true"
                    className="mr-1 inline-block -translate-y-px align-middle"
                  />
                  {ctx.isDirect
                    ? "Your messages are private. Only you and the other person in this chat can read them."
                    : "Messages are visible to everyone in this group. Be kind and keep it on topic."}
                </>
              )}
            </p>
          </div>
        )}
        <div ref={contentRef}>
          {days.map((day, dayIndex) => (
            <section key={day.key} aria-label={day.label}>
              <div data-day-chip className="mt-3 mb-0.5 flex justify-center">
                <span className={DAY_PILL}>{day.label}</span>
              </div>
              {rows
                .slice(day.start, days[dayIndex + 1]?.start ?? rows.length)
                .map((message, offset) => {
                  const index = day.start + offset;
                  const previous = rows[index - 1];
                  const next = rows[index + 1];
                  // One person's run: same sender, same day, close in time.
                  const firstOfRun = startsRun(previous, message);
                  const lastOfRun = !next || startsRun(message, next);
                  const showUnread =
                    unreadCount > 0 &&
                    message.seq > unreadAfterSeq &&
                    (previous?.seq ?? 0) <= unreadAfterSeq &&
                    message.sender?.id !== ctx.viewerId &&
                    message.seq > 0;
                  const pendingInfo =
                    message.seq === 0
                      ? pending.find((p) => p.message.id === message.id)
                          ?.outgoing
                      : undefined;
                  // Scheduled a moment ago: seen here once, then gone.
                  const Frame = pendingInfo?.schedule ? FlyAway : Fragment;
                  return (
                    <Frame key={rowKey(message)}>
                      {showUnread ? (
                        <div
                          data-unread-divider
                          className="my-2 flex justify-center bg-[color-mix(in_srgb,var(--chat-in)_70%,transparent)] py-1"
                        >
                          <span className="rounded-full bg-(--chat-in) px-3 py-1 text-[0.72rem] font-semibold tracking-wide text-(--accent-ink) uppercase shadow-sm">
                            {unreadCount} unread message
                            {unreadCount === 1 ? "" : "s"}
                          </span>
                        </div>
                      ) : null}
                      <MessageBubble
                        message={message}
                        ctx={bubbleCtx}
                        firstOfRun={firstOfRun}
                        lastOfRun={lastOfRun}
                        rightClickMenu={rightClickMenu}
                        onAction={calls.onAction}
                        onOpenMedia={calls.onOpenMedia}
                        onJumpTo={calls.onJumpTo}
                        onFollow={calls.onFollow}
                      />
                      {pendingInfo && !pendingInfo.schedule ? (
                        <PendingStatus
                          outgoing={pendingInfo}
                          onRetry={() => onRetry(pendingInfo.clientId)}
                          onDiscard={() => onDiscard(pendingInfo.clientId)}
                        />
                      ) : null}
                    </Frame>
                  );
                })}
            </section>
          ))}
          {typing.length > 0 || reading ? (
            <div className="mt-2.5 flex px-2 sm:px-3" aria-live="polite">
              {/* The leaf of a received message (MessageBubble). */}
              <div
                className="rounded-[20px] rounded-tl-[6px] bg-(--chat-in) px-3.5 py-3"
                role="status"
                aria-label={
                  ctx.isGroup
                    ? `${typing.slice(0, 2).join(", ")} ${recording ? "recording audio" : "typing"}`
                    : recording
                      ? "Recording audio"
                      : reading
                        ? "Reading your message"
                        : "Typing"
                }
              >
                {ctx.isGroup ? (
                  <span className="mb-1 block max-w-48 truncate text-[0.72rem] font-semibold text-(--accent-ink)">
                    {typing.length === 1
                      ? typing[0]
                      : `${typing.slice(0, 2).join(", ")}${typing.length > 2 ? " +" + (typing.length - 2) : ""}`}
                  </span>
                ) : null}
                {recording ? (
                  <span className="chat-recording-mic" aria-hidden="true">
                    <Microphone size={20} weight="fill" />
                  </span>
                ) : (
                  <span className="chat-typing-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
      {unreadMentions.length > 0 ? (
        <button
          type="button"
          onClick={() => onJumpTo(unreadMentions[0]!)}
          aria-label={`${unreadMentions.length} unread mention${unreadMentions.length === 1 ? "" : "s"}, go to the first`}
          title="Go to your mention"
          className={cn(
            "absolute right-5 inline-flex size-11 cursor-pointer items-center justify-center rounded-full border-0 bg-(--chat-in) text-(--accent-ink) shadow-[0_2px_8px_rgb(0_0_0/0.25)] hover:text-(--text)",
            showJump || newBelow > 0 || returnSeq !== null
              ? "bottom-[4.5rem]"
              : "bottom-4",
          )}
        >
          <At size={22} />
          <span className="absolute -top-1.5 -right-1 min-w-5 rounded-full bg-(--accent) px-1.5 text-[0.68rem] leading-5 font-bold text-(--on-accent)">
            {unreadMentions.length}
          </span>
        </button>
      ) : null}
      {showJump || newBelow > 0 || returnSeq !== null ? (
        <button
          type="button"
          onClick={toBottom}
          aria-label={
            returnSeq !== null
              ? "Back to the reply"
              : newBelow > 0
                ? `${newBelow} new messages, scroll to bottom`
                : "Scroll to bottom"
          }
          title={returnSeq !== null ? "Back to the reply" : undefined}
          className="absolute right-5 bottom-4 inline-flex size-11 cursor-pointer items-center justify-center rounded-full border-0 bg-(--chat-in) text-(--muted) shadow-[0_2px_8px_rgb(0_0_0/0.25)] hover:text-(--text)"
        >
          <CaretDown size={22} />
          {newBelow > 0 ? (
            <span className="absolute -top-1.5 -right-1 min-w-5 rounded-full bg-(--accent) px-1.5 text-[0.68rem] leading-5 font-bold text-(--on-accent)">
              {newBelow}
            </span>
          ) : null}
        </button>
      ) : null}
    </div>
  );
}

function PendingStatus({
  outgoing,
  onRetry,
  onDiscard,
}: {
  outgoing: OutgoingMessage;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const uploading = outgoing.files.filter((f) => f.progress < 1);
  if (outgoing.status === "failed") {
    // Refused for the sender's storage space: the notice says why and
    // offers "Request more space"; Retry works once there is room again.
    const storageCode = outgoing.errorCode ?? null;
    return (
      <>
        {storageCode ? (
          <div className="flex justify-end px-2 pt-1 sm:px-3">
            <StorageFullNotice
              code={storageCode}
              message={outgoing.error}
              className="max-w-90"
            />
          </div>
        ) : null}
        <div className="flex items-center justify-end gap-2 px-2 pt-0.5 text-[0.75rem] text-red-500 sm:px-3">
          <FailedMark />
          <span>
            {storageCode ? "Not sent." : (outgoing.error ?? "Not sent.")}
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="cursor-pointer border-0 bg-transparent font-semibold text-(--accent-ink) underline"
          >
            Retry
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className="cursor-pointer border-0 bg-transparent text-(--muted) underline"
          >
            Discard
          </button>
        </div>
      </>
    );
  }
  if (outgoing.status === "waiting") {
    // No connection: kept on this device, and sent by itself when the
    // connection is back (or the app is opened again). Not sent yet.
    return (
      <div
        className="flex items-center justify-end gap-2 px-2 pt-0.5 text-[0.72rem] text-(--muted) sm:px-3"
        aria-live="polite"
      >
        <span>Waiting for connection. It sends when you’re back online.</span>
        <button
          type="button"
          onClick={onDiscard}
          className="cursor-pointer border-0 bg-transparent text-(--muted) underline"
        >
          Discard
        </button>
      </div>
    );
  }
  if (uploading.length === 0) return null;
  // A video being made smaller (Standard) before it goes up.
  const preparing = uploading.find((f) => f.preparing !== undefined);
  const progress =
    uploading.reduce((sum, f) => sum + f.progress, 0) / uploading.length;
  return (
    <div
      className="flex justify-end px-2 pt-0.5 text-[0.72rem] text-(--muted) sm:px-3"
      aria-live="polite"
    >
      {preparing
        ? `Preparing ${Math.round((preparing.preparing ?? 0) * 100)}%`
        : `Uploading ${Math.round(progress * 100)}%`}
    </div>
  );
}

/** Whether `message` begins a new run after `previous` (a new person, a new
 * day, a system line between, or a long pause). */
function startsRun(
  previous: ChatMessage | undefined,
  message: ChatMessage,
): boolean {
  return (
    !previous ||
    !sameDay(previous.createdAt, message.createdAt) ||
    previous.kind === "system" ||
    message.kind === "system" ||
    previous.sender?.id !== message.sender?.id ||
    new Date(message.createdAt).getTime() -
      new Date(previous.createdAt).getTime() >
      RUN_GAP_MS
  );
}
