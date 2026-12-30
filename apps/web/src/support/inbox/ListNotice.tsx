import { createContext, useEffect } from "react";
import { createPortal } from "react-dom";

export interface ListNoticeMessage {
  text: string;
  tone?: "error";
  onUndo?: () => void;
}

/**
 * Says in a few words what a press in the open report did ("Note added"),
 * where the list says it too.
 */
export const SaySupport = createContext<(text: string) => void>(() => {});

/**
 * What a change in the list did, with Undo, for eight seconds. `brief`: only
 * what was done, at the top, for three.
 */
export function ListNotice({
  notice,
  onDone,
  brief = false,
}: {
  notice: ListNoticeMessage | null;
  onDone: () => void;
  brief?: boolean;
}) {
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(onDone, brief ? 3_000 : 8_000);
    return () => window.clearTimeout(timer);
  }, [notice, onDone, brief]);

  return createPortal(
    // Always there, so that a screen reader hears each message put in it. Over
    // the open report, which on a phone hides all but aria-live from it, and
    // under questions and menus.
    <div
      role="status"
      aria-live="polite"
      className={`pointer-events-none fixed inset-x-0 z-200 flex justify-center px-4 ${brief ? "top-[calc(18px+var(--app-inset-top))]" : "bottom-[calc(1.5rem+var(--app-inset-bottom))] max-[1023px]:bottom-[calc(74px+var(--app-inset-bottom))]"}`}
    >
      {notice ? (
        <p
          className={`pointer-events-auto m-0 flex items-center gap-4 rounded-xl px-4 py-3 text-sm font-semibold shadow-(--card-floating-shadow) ${notice.tone === "error" ? "bg-rose-700 text-white" : "bg-(--text) text-(--canvas)"}`}
        >
          {notice.text}
          {notice.onUndo ? (
            <button
              type="button"
              onClick={notice.onUndo}
              className="-my-2 min-h-10 cursor-pointer font-bold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-current"
            >
              Undo
            </button>
          ) : null}
        </p>
      ) : null}
    </div>,
    document.body,
  );
}
