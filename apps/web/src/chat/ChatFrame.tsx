import "./chat.css";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  type DragEvent as ReactDragEvent,
  type ReactNode,
} from "react";

import { OfflineLine } from "../components/OfflineLine";
import { cn } from "../lib/utils";
import { MOBILE_NAV_KEEP_ATTRIBUTE } from "../shell/academyShellConstants";
import { useChatPrefs } from "../store/chatPrefs.store";
import { ChatIconTheme } from "./ChatControls";
import { CHAT_THEME } from "./chatTheme";
import { CHAT_TEXT_SIZES, CHAT_WALLPAPERS } from "./chatWallpapers";
import { useChatListWidth } from "./useChatListWidth";

/**
 * The frame of a chats page: the list beside the open chat from 720 px of
 * the main area (its edge dragged wider or narrower), one pane at a time
 * below that, with the chats' colours, wallpaper and text size.
 */
export function ChatFrame({
  paneOpen,
  swipesMessages = false,
  list,
  thread,
  onDragOver,
  onDrop,
  children,
}: {
  /** A chat is open in the right pane. */
  paneOpen: boolean;
  /** The open chat's messages are swiped sideways (not in WhatsApp chats). */
  swipesMessages?: boolean;
  list: ReactNode;
  thread: ReactNode;
  onDragOver?: (event: ReactDragEvent<HTMLDivElement>) => void;
  onDrop?: (event: ReactDragEvent<HTMLDivElement>) => void;
  /** Drawers, dialogs and toasts over both panes. */
  children?: ReactNode;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  // The shell's padding comes off while Chats is open (chat.css). Before the
  // list is measured, and with no paint without it between Chats and WhatsApp.
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-chat-page", "");
    return () => root.removeAttribute("data-chat-page");
  }, []);
  const { width: listWidth, handleProps } = useChatListWidth(areaRef);
  const prefs = useChatPrefs();

  // A file dropped where Chats has no use for it is ignored, not opened by
  // the browser in place of the page (or in a new tab).
  useEffect(() => {
    const ignore = (event: DragEvent) => {
      if (
        event.dataTransfer?.types.includes("Files") &&
        !event.defaultPrevented
      ) {
        event.preventDefault();
        if (event.type === "dragover") event.dataTransfer.dropEffect = "none";
      }
    };
    window.addEventListener("dragover", ignore);
    window.addEventListener("drop", ignore);
    return () => {
      window.removeEventListener("dragover", ignore);
      window.removeEventListener("drop", ignore);
    };
  }, []);

  return (
    <ChatIconTheme>
      <div
        ref={areaRef}
        onDragOver={onDragOver}
        onDrop={onDrop}
        className={cn(
          CHAT_THEME,
          "@container/chat relative flex overflow-hidden bg-(--chat-panel) text-(--text)",
          // Fills the shell's main area (its padding is off, see chat.css).
          "min-[641px]:absolute min-[641px]:inset-0",
          // Edge to edge it reaches the top and right of the screen: its
          // colour runs under the status bar and the Dynamic Island, its
          // content starts inside them (iPad, a sideways iPhone; 0 elsewhere).
          // Framed, the frame already keeps clear of them.
          "min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:pt-(--app-inset-top) min-[641px]:[:root[data-content-layout=edge-to-edge]_&]:pr-(--app-inset-right)",
          // Phones: a fixed screen down to the bottom bar (58 px + the safe
          // area), so nothing scrolls behind it, as in WhatsApp.
          "max-[640px]:fixed max-[640px]:inset-x-0 max-[640px]:top-0 max-[640px]:bottom-[calc(58px+var(--app-viewport-safe-area-max-bottom,0px))]",
          // It reaches the top and sides of the screen, under the status bar
          // where the app draws edge to edge; its content starts inside them.
          "max-[640px]:pt-(--app-inset-top) max-[640px]:pr-(--app-inset-right) max-[640px]:pl-(--app-inset-left)",
          // An open chat covers the bar too (the bar is z-140): this screen is
          // a stacking context of its own, so its full-screen chat and drawers
          // only rise above the bar when the screen does.
          paneOpen && "max-[640px]:z-150",
        )}
        // On a phone this screen stops at the bottom menu's top edge (or an
        // open chat covers it), so its scrolling must not hide the menu: that
        // left an empty band under the list once a chat was closed.
        {...{ [MOBILE_NAV_KEEP_ATTRIBUTE]: "" }}
        // Settings › Chats: wallpaper, its pattern and the text size.
        data-chat-pattern={prefs.pattern}
        style={
          {
            "--chat-list-w": `${listWidth}px`,
            "--chat-wall": CHAT_WALLPAPERS[prefs.wallpaper].value,
            "--chat-text": CHAT_TEXT_SIZES[prefs.textSize].size,
          } as React.CSSProperties
        }
      >
        <div
          className={cn(
            "relative h-full w-full shrink-0 flex-col border-solid border-(--chat-line) bg-(--chat-panel) @[720px]/chat:flex @[720px]/chat:w-(--chat-list-w) @[720px]/chat:border-r",
            paneOpen ? "hidden" : "flex",
          )}
        >
          <OfflineLine className="m-2 mb-0" />
          {list}
          <div
            {...handleProps}
            title="Drag to resize · double-click to reset"
            className="absolute inset-y-0 -right-1.5 z-20 hidden w-3 cursor-col-resize touch-none outline-none @[720px]/chat:block [&:focus-visible>span]:bg-(--accent) [&:hover>span]:bg-(--accent)"
          >
            <span
              aria-hidden="true"
              className="absolute inset-y-0 left-1.25 w-0.5 bg-transparent transition-colors"
            />
          </div>
        </div>

        <div
          className={cn(
            // Phones: the open chat's own panel colour runs under the status
            // bar and to the sides, the chat inside them (while none is open,
            // this is hidden).
            "max-[640px]:bg-(--chat-panel) max-[640px]:pt-(--app-inset-top) max-[640px]:pr-(--app-inset-right) max-[640px]:pl-(--app-inset-left)",
            "min-w-0 flex-1",
            paneOpen ? "flex" : "hidden @[720px]/chat:flex",
            // Phones: the open chat covers the screen, as in WhatsApp's app.
            paneOpen &&
              "max-[640px]:fixed max-[640px]:inset-0 max-[640px]:z-200",
          )}
          // There a sideways swipe in the open chat is the message's (Reply,
          // Message info): it never opens or closes the side panel.
          {...(paneOpen && swipesMessages
            ? { "data-sidebar-swipe-ignore": "" }
            : {})}
        >
          {thread}
        </div>

        {children}
      </div>
    </ChatIconTheme>
  );
}
