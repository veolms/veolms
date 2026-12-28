import { useEffect } from "react";
import { createPortal } from "react-dom";

export interface ListNoticeMessage {
  text: string;
  tone?: "error";
  onUndo?: () => void;
}

const SHOWN_MS = 8_000;

/** What a change in the list did, with Undo, for eight seconds. */
export function ListNotice({
  notice,
  onDone,
}: {
  notice: ListNoticeMessage | null;
  onDone: () => void;
}) {
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(onDone, SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [notice, onDone]);

  return createPortal(
    // Always there, so that a screen reader hears each message put in it.
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(1.5rem+var(--app-inset-bottom))] z-60 flex justify-center px-4 max-[1023px]:bottom-[calc(74px+var(--app-inset-bottom))]"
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
