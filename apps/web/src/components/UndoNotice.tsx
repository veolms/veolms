/** The small message at the bottom after a change, with its Undo. */
export function UndoNotice({
  text,
  undo,
}: {
  text: string;
  undo?: () => void;
}) {
  return (
    <div
      role="status"
      className="fixed bottom-[calc(1.5rem+var(--app-inset-bottom,0px))] left-1/2 z-1500 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl bg-(--text) px-4 py-2.5 text-sm font-semibold text-(--canvas) shadow-lg max-[780px]:bottom-[calc(5rem+var(--app-inset-bottom,0px)+var(--side-panel-below-edge,0px))]"
    >
      {text}
      {undo ? (
        <button
          type="button"
          onClick={undo}
          className="min-h-8 cursor-pointer rounded-lg border-0 bg-transparent px-2 text-sm! font-bold! text-(--canvas) underline"
        >
          Undo
        </button>
      ) : null}
    </div>
  );
}
