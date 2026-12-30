import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { flushSync } from "react-dom";

import { CenteredLoadingSpinner } from "../components/LoadingSpinner";

/**
 * The send-media screen with its editor, downloaded when a file is picked
 * (or about to be), so opening a chat costs nothing more.
 */
type Screen = typeof import("./media-editor");

let loaded: Screen | null = null;
let loading: Promise<Screen> | null = null;

export function preloadMediaScreen(): Promise<Screen> {
  loading ??= import("./media-editor").then(
    (screen) => {
      loaded = screen;
      return screen;
    },
    (error: unknown) => {
      // Offline: asked for again the next time.
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** The screen's code, when it has been used (edits exist only then). */
export function loadedMediaScreen(): Screen | null {
  return loaded;
}

/** A tap's click can come a moment after the finger is lifted. */
const CLICK_AFTER_RELEASE_MS = 100;

/**
 * Runs `action` once nothing is pressed. The screen replaces this one with
 * its Send button: a press that began on the old button would be lost.
 */
function useAfterPress() {
  const pressed = useRef(false);
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const press = () => {
      clearTimeout(timer);
      pressed.current = true;
    };
    const release = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        pressed.current = false;
        waiting.current?.();
        waiting.current = null;
      }, CLICK_AFTER_RELEASE_MS);
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    return () => {
      clearTimeout(timer);
      waiting.current = null;
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    };
  }, []);
  return useCallback((action: () => void) => {
    if (pressed.current) waiting.current = action;
    else action();
  }, []);
}

type Props = ComponentProps<Screen["MediaSendScreen"]>;

export function MediaSendLoader(props: Props) {
  const [screen, setScreen] = useState<Screen | null>(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const afterPress = useAfterPress();
  useEffect(() => {
    if (screen) return;
    let live = true;
    setFailed(false);
    preloadMediaScreen()
      .then((ready) => {
        afterPress(() => {
          // At once: a press heard before a later swap would be lost.
          if (live) flushSync(() => setScreen(() => ready));
        });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [screen, attempt, afterPress]);

  if (screen) return <screen.MediaSendScreen {...props} />;
  const button =
    "h-10 cursor-pointer rounded-full border border-solid border-(--chat-line-strong) bg-transparent px-5 text-[0.88rem] font-semibold text-(--accent-ink) hover:bg-(--chat-hover)";
  return (
    <div
      className="pointer-events-auto absolute inset-0 flex flex-col bg-(--chat-panel)"
      role="region"
      aria-label="Files to send"
    >
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 p-6 text-center text-(--text)">
        {failed ? (
          <>
            <p className="m-0 text-[0.95rem]">
              The preview couldn’t be opened. Check your connection.
            </p>
            <div className="flex gap-2">
              <button type="button" className={button} onClick={props.onClear}>
                Discard
              </button>
              <button
                type="button"
                className={button}
                onClick={() => setAttempt((n) => n + 1)}
              >
                Try again
              </button>
            </div>
          </>
        ) : (
          <CenteredLoadingSpinner label="Opening the preview" />
        )}
      </div>
      <div className="flex shrink-0 items-end gap-2 px-3 pb-[max(0.5rem,var(--app-inset-bottom))] min-[641px]:[:root[data-content-layout=framed]_&]:pb-2">
        <div className="min-w-0 flex-1">{props.caption}</div>
        {props.sendButton}
      </div>
    </div>
  );
}
