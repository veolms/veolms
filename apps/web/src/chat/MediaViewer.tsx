import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { ImageBrokenIcon as ImageBroken } from "@phosphor-icons/react/ImageBroken";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { toPlayerPoint, type PlayerController } from "@veolms/video-player";

import { useModalLayer } from "../components/layers/useModalLayer";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { chatService } from "../services/chat";
import { ChatVideoFrame } from "./ChatVideoFrame";
import { cn } from "../lib/utils";
import { ChatAvatar } from "./ChatAvatar";
import { ChatIconTheme } from "./ChatControls";
import { dayLabel, formatBytes, messageTime } from "./chatFormat";
import { CHAT_THEME } from "./chatTheme";
import { ChatImage, LOST_PHOTO, retryChatPhoto } from "./ChatImage";
import { DocumentView } from "./FilePreview";
import type { ViewableMedia } from "./MessageAttachments";
import type { BubbleContext } from "./MessageBubble";
import { mediaKey, MediaThumb } from "./MediaThumb";
import { MediaViewerBar, type ViewerAction } from "./MediaViewerBar";
import { MessageText } from "./MessageText";
import { SidewaysViewer, type KeptSettings } from "./SidewaysViewer";
import { usePhoneLayout } from "./usePhoneLayout";
import { useLandscape, usePhone } from "../components/video/usePhone";
import { useViewerFullscreen } from "./useViewerFullscreen";
import { usePlatform } from "../native-bridge";
import { usePhotoZoom } from "../components/photo-viewer/usePhotoZoom";
import { useViewerSwipe } from "../components/photo-viewer/useViewerSwipe";
import { FullScreenLayer } from "../components/layers/FullScreenLayer";
import { markDrawerOpen } from "../components/ui/drawerPresence";

/**
 * Full screen photos, videos and documents (WhatsApp's media viewer): the
 * sender and time at the top with the message's actions (zoom, show in
 * chat, reply, star, pin, react, forward, download, more; see
 * MediaViewerBar), ‹ › or ← / → between every file of the chat, the
 * caption under the file, the chat's files along the foot, Esc or Back to
 * close. On a phone the file takes the whole screen under the bar, as in
 * WhatsApp: a swipe moves between files, with no arrows or strip. A photo zooms with a pinch, Ctrl + wheel, a double tap or the
 * bar's buttons (see usePhotoZoom); a PDF shows its pages one under
 * another (PdfPages).
 *
 * On a phone held sideways a photo or video fills the screen, with controls
 * of its own (SidewaysViewer); a document keeps this one.
 *
 * It lies under the chat's dialogs (z-250), so Forward, Delete or Report
 * opened from its bar appear over it.
 */
export function MediaViewer({
  items,
  index,
  onIndex,
  onClose,
  onNearStart,
  ctx,
  onAction,
}: {
  items: ViewableMedia[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** The strip reached the chat's first loaded file: load earlier messages. */
  onNearStart?: () => void;
  /** The chat's rights and state (stars, reactions): without it, no actions. */
  ctx?: BubbleContext;
  /** An action from the bar, on the open file's message. */
  onAction?: (action: ViewerAction, item: ViewableMedia) => void;
}) {
  useBackDismiss({ open: true, onDismiss: onClose });
  // Step the learning mini-player out of the HTML top layer while the media
  // viewer is open so it never floats above full-screen photos or videos.
  useEffect(() => markDrawerOpen(), []);
  const item = items[index];
  const phone = usePhoneLayout();
  const platform = usePlatform();
  const [chromeVisible, setChromeVisible] = useState(true);
  const tapTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(tapTimerRef.current), []);
  // The viewer itself: its keys, and where its bar's menus open (above it).
  const rootRef = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  // Focus in, kept in, and back afterwards; Escape and Back are its own.
  useModalLayer(rootRef);
  const setRootRef = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node;
    setRoot(node);
  }, []);

  const exitViewerFullscreen = useCallback(() => {
    if (
      typeof document !== "undefined" &&
      document.fullscreenElement === rootRef.current
    ) {
      void document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  // A phone held sideways, or turned so by the video's full screen button.
  const isPhone = usePhone();
  const landscape = useLandscape();
  const screen = useViewerFullscreen(root);
  const [locked, setLocked] = useState(false);
  const sideways =
    isPhone &&
    item !== undefined &&
    item.kind !== "file" &&
    // Locked, it stays as it is whichever way the phone is held.
    (landscape || screen.turned || locked);
  const [controller, setController] = useState<PlayerController | null>(null);
  const keptSettingsRef = useRef<KeptSettings>({});
  const sidewaysKeys = useRef<((event: KeyboardEvent) => boolean) | null>(null);
  // On a phone the player's full screen button fills the screen with the
  // viewer, not with the video alone.
  const { enter: enterFullscreen, enteredBy, leave: leaveFullscreen } = screen;
  useEffect(() => {
    if (!controller || !isPhone) return undefined;
    // The player does not know it is full screen: asked again (F), it leaves.
    controller.setFullscreenRequestHandler(() => {
      if (enteredBy === "button") leaveFullscreen();
      else void enterFullscreen("button");
    });
    return () => controller.setFullscreenRequestHandler(null);
  }, [controller, enteredBy, enterFullscreen, isPhone, leaveFullscreen]);
  // Turned upright, the browser's bars come back with today's viewer; a
  // document is never shown turned.
  const isDocument = item?.kind === "file";
  useEffect(() => {
    if (enteredBy && !sideways && (enteredBy === "tap" || isDocument))
      leaveFullscreen();
  }, [enteredBy, isDocument, leaveFullscreen, sideways]);

  const closeViewer = useCallback(() => {
    exitViewerFullscreen();
    leaveFullscreen();
    onClose();
  }, [exitViewerFullscreen, leaveFullscreen, onClose]);

  useEffect(() => {
    if (!phone || platform.data) return;
    const onFullscreenChange = () => {
      if (document.fullscreenElement !== rootRef.current) {
        setChromeVisible(true);
      }
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      exitViewerFullscreen();
    };
  }, [exitViewerFullscreen, phone, platform.data]);
  const stageRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLDivElement>(null);
  const toLocal = useCallback(
    (x: number, y: number) => toPlayerPoint(x, y, rootRef.current),
    [],
  );
  const zoom = usePhotoZoom(
    stageRef,
    photoRef,
    item?.kind === "image" ? mediaKey(item) : `${index}:`,
    { toLocal },
  );
  // A finger swipes between the files (WhatsApp); a zoomed photo pans.
  const slideRef = useRef<HTMLDivElement>(null);
  useViewerSwipe(stageRef, slideRef, {
    canPrevious: index > 0,
    canNext: index < items.length - 1,
    onPrevious: () => onIndex(index - 1),
    onNext: () => onIndex(index + 1),
    onDismiss: phone && item?.kind !== "file" ? closeViewer : undefined,
    // Sideways a drag has other work (SidewaysViewer).
    isZoomed: () => sideways || zoom.isZoomed(),
  });

  // Opened on (or moved to) one of the first files: earlier ones are probably
  // wanted next. Here, not in the strip, which a phone does not draw.
  const nearStart = useRef(onNearStart);
  useEffect(() => {
    nearStart.current = onNearStart;
  }, [onNearStart]);
  useEffect(() => {
    if (index < 3) nearStart.current?.();
  }, [index]);

  useEffect(() => {
    // First, and only: Esc closes the viewer, not the chat behind it.
    const onKey = (event: KeyboardEvent) => {
      // A dialog opened over it (Forward, Delete…) or one of its own menus
      // has the keys: Esc closes that first.
      const target = event.target instanceof Element ? event.target : null;
      const viewer = rootRef.current;
      if (
        target &&
        target !== document.body &&
        (!viewer?.contains(target) || target.closest('[role="menu"]'))
      ) {
        return;
      }
      if (sidewaysKeys.current?.(event)) {
        event.stopImmediatePropagation();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      // On a video the arrows seek it (the player's keys), as in a lesson;
      // the buttons either side still move between items.
      if (items[index]?.kind === "video") return;
      if (event.key === "ArrowRight" && index < items.length - 1)
        onIndex(index + 1);
      if (event.key === "ArrowLeft" && index > 0) onIndex(index - 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [index, items, onClose, onIndex]);

  if (!item) return null;
  // Over the photo or page beside them (they come before it in the page):
  // a click on them must reach them, not the space around the photo.
  // Dark and round, so they show on a white page as on a dark photo.
  const arrow =
    "absolute top-1/2 z-10 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0 bg-[#2a2b2e]/90 text-white shadow-md hover:bg-[#3a3b3f]";
  const sender = item.senderName;
  const title =
    item.kind === "file"
      ? sender
        ? `${sender} · ${item.name}`
        : item.name
      : (sender ?? item.name);
  const when = item.sentAt
    ? `${dayLabel(item.sentAt)}${phone ? ", " : " at "}${messageTime(item.sentAt)}`
    : item.kind === "file"
      ? formatBytes(item.attachment.size)
      : null;

  const caption = item.message?.body.trim() ? item.message.body : null;
  const overlayPhoneImageChrome = phone && item.kind === "image";

  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!phone) return;
    event.stopPropagation();
    if (item.kind !== "image" || sideways) return;
    // Defer single-tap toggle briefly so a double-tap zoom doesn't flash the bars.
    if (event.detail >= 2) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = undefined;
      return;
    }
    window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = undefined;
      setChromeVisible((visible) => {
        const next = !visible;
        // In a mobile browser / WebAPK, full-preview mode hides the OS status
        // bar like WhatsApp; native builds already draw under --app-inset-top.
        if (!platform.data) {
          if (!next) {
            void rootRef.current
              ?.requestFullscreen?.({ navigationUI: "hide" })
              .catch(() => {});
          } else {
            exitViewerFullscreen();
          }
        }
        return next;
      });
    }, 220);
  };

  return createPortal(
    <ChatIconTheme>
      <FullScreenLayer
        ref={setRootRef}
        role="dialog"
        aria-modal="true"
        // A drag here is the viewer's, not the page menu's behind it.
        data-sidebar-swipe-ignore={sideways || undefined}
        aria-label={item.name}
        tabIndex={-1}
        // Let photos and videos extend edge-to-edge behind the status bar and
        // home indicator; the header and caption clear the insets themselves.
        insets={sideways ? "none" : "sides"}
        className={cn("z-240 bg-black outline-none", CHAT_THEME)}
        onClick={phone || sideways ? undefined : closeViewer}
      >
        {sideways ? null : (
          <div
            className={cn(
              "flex items-center gap-2 pt-[max(0.5rem,var(--app-inset-top))] pr-2 pb-2 pl-2 text-white sm:gap-3 sm:pt-[max(0.75rem,var(--app-inset-top))] sm:pr-3 sm:pb-3 sm:pl-4",
              overlayPhoneImageChrome &&
                "absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/85 via-black/50 to-transparent transition-opacity duration-200",
              overlayPhoneImageChrome &&
                (chromeVisible
                  ? "opacity-100"
                  : "pointer-events-none opacity-0"),
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {phone ? (
              <button
                type="button"
                aria-label="Back"
                title="Back"
                onClick={closeViewer}
                className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-white/90 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white"
              >
                <ArrowLeft size={24} />
              </button>
            ) : null}
            {sender ? (
              <ChatAvatar
                name={item.senderAvatarName ?? sender}
                url={item.senderAvatarUrl}
                size={phone ? "sm" : "md"}
                className="text-white"
              />
            ) : null}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[15px] font-semibold">
                {title}
              </span>
              <span className="flex min-w-0 items-center text-xs text-white/70">
                {when ? <span className="min-w-0 truncate">{when}</span> : null}
                {items.length > 1 ? (
                  <span className="shrink-0 whitespace-pre">
                    {when
                      ? ` · ${index + 1} of ${items.length}`
                      : `${index + 1} of ${items.length}`}
                  </span>
                ) : null}
              </span>
            </span>
            <MediaViewerBar
              item={item}
              ctx={ctx}
              phone={phone}
              zoom={item.kind === "image" ? zoom : null}
              menuContainer={root}
              onAction={(action) => onAction?.(action, item)}
              onClose={closeViewer}
            />
          </div>
        )}
        <div
          ref={stageRef}
          onClick={handleStageClick}
          className={cn(
            "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden",
            // The photo takes pinches and drags itself (and on a phone,
            // photos/videos take downward swipe-to-dismiss): the browser must
            // not zoom or scroll the page under it. Documents scroll as usual.
            item.kind === "image" || sideways || (phone && item.kind !== "file")
              ? "touch-none"
              : "touch-pan-y",
            // A phone's photo or video takes the whole width (WhatsApp); a
            // wider screen leaves a margin round it. Give a phone video bottom
            // clearance so its scrubber dot (translated half-height below the
            // video box) is never clipped by overflow-hidden.
            item.kind !== "file" && !phone && !sideways ? "p-4" : "",
            phone && !sideways && item.kind === "video"
              ? caption
                ? "pb-3"
                : "pb-[max(0.75rem,var(--app-inset-bottom))]"
              : "",
            phone && item.kind === "file" ? "pb-(--app-inset-bottom)" : "",
          )}
        >
          {index > 0 && !phone && !sideways ? (
            <button
              type="button"
              className={`${arrow} left-3 sm:left-4`}
              aria-label="Previous"
              onClick={(e) => {
                e.stopPropagation();
                onIndex(index - 1);
              }}
            >
              <CaretLeft size={24} />
            </button>
          ) : null}
          <div
            ref={slideRef}
            className="flex size-full items-center justify-center"
          >
            {item.kind === "image" ? (
              <div
                ref={photoRef}
                key={mediaKey(item)}
                className="flex size-full items-center justify-center"
                // On desktop, clicks on the photo stay here and clicks on the
                // space around it close the viewer; on phones, taps anywhere
                // on the stage toggle the chrome bars.
                onClick={(e) => {
                  if (!phone && !sideways && e.target !== e.currentTarget)
                    e.stopPropagation();
                }}
              >
                <ChatImage
                  src={item.url}
                  alt={item.name}
                  width={item.width}
                  height={item.height}
                  holdingClassName="bg-white/10"
                  className="max-h-full max-w-full object-contain select-none"
                  draggable={false}
                  failure={
                    <span
                      data-photo-state="failed"
                      className="flex flex-col items-center gap-3 px-6 text-center text-white/90"
                    >
                      <ImageBroken size={32} aria-hidden="true" />
                      <span className="text-[0.95rem]">
                        Couldn’t load this photo.
                      </span>
                      {item.url === LOST_PHOTO ? null : (
                        <button
                          type="button"
                          className="h-10 cursor-pointer rounded-full border border-solid border-white/30 bg-transparent px-5 text-[0.88rem] font-semibold text-white hover:bg-white/10"
                          onClick={(e) => {
                            e.stopPropagation();
                            retryChatPhoto(item.url);
                          }}
                        >
                          Try again
                        </button>
                      )}
                    </span>
                  }
                />
              </div>
            ) : item.kind === "video" ? (
              // The app's player (download is in the bar above), as large as
              // the room allows at the video's own shape.
              <ChatVideoFrame
                key={item.url}
                src={item.url}
                mimeType={item.mimeType}
                title={item.name}
                width={item.width}
                height={item.height}
                autoPlay
                showSettings={false}
                fillScreen={sideways}
                onController={setController}
                downloadUrl={chatService.fileUrl(item.attachment, true)}
              />
            ) : (
              // A document stays open whatever is clicked on it (WhatsApp).
              <div
                key={item.url}
                className="size-full"
                onClick={(e) => e.stopPropagation()}
              >
                <DocumentView attachment={item.attachment} />
              </div>
            )}
          </div>
          {index < items.length - 1 && !phone && !sideways ? (
            <button
              type="button"
              className={`${arrow} right-3 sm:right-4`}
              aria-label="Next"
              onClick={(e) => {
                e.stopPropagation();
                onIndex(index + 1);
              }}
            >
              <CaretRight size={24} />
            </button>
          ) : null}
        </div>
        {caption && !sideways ? (
          // The message's text under the file, as WhatsApp shows a caption.
          <div
            className={cn(
              "max-h-24 shrink-0 overflow-y-auto px-4 pb-[max(0.75rem,var(--app-inset-bottom))] text-center text-[0.92rem] leading-snug break-words whitespace-pre-wrap text-white/90 [scrollbar-width:thin]",
              overlayPhoneImageChrome &&
                "absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/65 to-transparent pt-6 transition-opacity duration-200",
              overlayPhoneImageChrome &&
                (chromeVisible
                  ? "opacity-100"
                  : "pointer-events-none opacity-0"),
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <MessageText
              text={caption}
              mentions={{
                people: item.message?.mentioned ?? [],
                everyone: item.message?.mentionAll ?? false,
              }}
            />
          </div>
        ) : null}
        {!phone && !sideways && (items.length > 1 || onNearStart) ? (
          <div className="pb-(--app-inset-bottom)">
            <MediaStrip
              items={items}
              index={index}
              onIndex={onIndex}
              onNearStart={onNearStart}
            />
          </div>
        ) : null}
        {sideways ? (
          <SidewaysViewer
            items={items}
            index={index}
            onIndex={onIndex}
            onBack={closeViewer}
            onNearStart={onNearStart}
            root={rootRef}
            controller={item.kind === "video" ? controller : null}
            downloadUrl={chatService.fileUrl(item.attachment, true)}
            isPhotoZoomed={zoom.isZoomed}
            screen={screen}
            mayFillScreen={!platform.data}
            locked={locked}
            onLockedChange={setLocked}
            keys={sidewaysKeys}
            keptRef={keptSettingsRef}
          />
        ) : null}
      </FullScreenLayer>
    </ChatIconTheme>,
    document.body,
  );
}

/** Scrolled this close to the strip's start, earlier files are loaded. */
const NEAR_START_PX = 160;

/**
 * The row of the chat's files along the viewer's foot, as in WhatsApp: the
 * open one framed and kept in view, any other a tap away. A mouse wheel
 * scrolls it sideways; reaching its start loads earlier messages' files.
 */
function MediaStrip({
  items,
  index,
  onIndex,
  onNearStart,
}: {
  items: ViewableMedia[];
  index: number;
  onIndex: (index: number) => void;
  onNearStart?: () => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLButtonElement>(null);
  const open = items[index];
  const openKey = open && mediaKey(open);
  const nearStart = useRef(onNearStart);
  useEffect(() => {
    nearStart.current = onNearStart;
  }, [onNearStart]);

  // Kept in view when another file opens, not when earlier ones are added
  // in front of it (that would pull the strip away from where you scrolled).
  useEffect(() => {
    currentRef.current?.scrollIntoView({
      block: "nearest",
      inline: "center",
      behavior: "smooth",
    });
  }, [openKey]);

  // Earlier files added in front keep what you see where it was (as older
  // messages do in the chat): the strip moves by the room they took.
  const anchor = useRef<{ key?: string; left: number }>({ left: 0 });
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const current = currentRef.current;
    if (!strip || !current) return;
    const before = anchor.current;
    if (before.key === openKey && current.offsetLeft !== before.left)
      strip.scrollLeft += current.offsetLeft - before.left;
    anchor.current = { key: openKey, left: current.offsetLeft };
  }, [items, openKey]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    // An up/down wheel (a mouse) scrolls the row sideways.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX))
        return;
      if (strip.scrollWidth <= strip.clientWidth) {
        // Nothing to scroll: rolling back still asks for earlier files.
        if (event.deltaY < 0) nearStart.current?.();
        return;
      }
      event.preventDefault();
      strip.scrollLeft += event.deltaY;
      if (event.deltaY < 0 && strip.scrollLeft <= NEAR_START_PX)
        nearStart.current?.();
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <div
      ref={stripRef}
      className="flex shrink-0 justify-center-safe gap-1.5 overflow-x-auto overscroll-x-contain border-0 border-t border-solid border-white/10 px-4 py-2.5 [scrollbar-color:rgb(255_255_255/0.25)_transparent] [scrollbar-width:thin]"
      onClick={(e) => e.stopPropagation()}
      onScroll={(e) => {
        if (e.currentTarget.scrollLeft <= NEAR_START_PX) nearStart.current?.();
      }}
      role="listbox"
      aria-label="Photos, videos and documents in this chat"
    >
      {items.map((media, at) => {
        const current = at === index;
        return (
          <button
            key={mediaKey(media)}
            ref={current ? currentRef : undefined}
            type="button"
            role="option"
            aria-selected={current}
            aria-label={`${media.kind === "video" ? "Video" : media.kind === "file" ? "Document" : "Photo"} ${media.name}`}
            title={media.name}
            onClick={() => onIndex(at)}
            className={cn(
              "relative size-14 shrink-0 cursor-pointer overflow-hidden rounded-md border-0 bg-white/10 p-0 transition-opacity sm:size-16",
              current
                ? "opacity-100 outline-2 outline-offset-1 outline-(--accent-on-dark) outline-solid"
                : "opacity-60 hover:opacity-100",
            )}
          >
            <MediaThumb media={media} root={stripRef} />
          </button>
        );
      })}
    </div>
  );
}
