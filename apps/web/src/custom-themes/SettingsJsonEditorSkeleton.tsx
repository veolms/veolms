import { BracketsCurlyIcon as BracketsCurly } from "@phosphor-icons/react/BracketsCurly";

/**
 * The settings.json card before its editor is ready.
 *
 * Every stage that can wait — the route chunk, the editor chunk, the saved
 * document and Monaco — draws this same card, so the screen opens as the
 * finished shape and only its contents change. The file's tools are drawn as
 * plain placeholders: they cannot be pressed until the real header arrives.
 */
export function SettingsJsonEditorSkeleton({
  status = "Opening settings.json…",
}: {
  status?: string;
}) {
  return (
    <div className="settings-content flex min-h-0 flex-1 flex-col">
      <section
        aria-busy="true"
        className="flex min-h-96 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-(--border-strong) bg-(--card-surface) shadow-(--card-shadow)"
      >
        <header className="flex min-w-0 flex-col gap-2.5 border-b border-(--border) bg-(--surface-strong) px-3 py-2.5 sm:flex-row sm:items-center sm:gap-x-4 sm:gap-y-2 sm:px-4">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 flex items-center gap-2 text-[0.95rem] font-bold tracking-[-0.01em] text-(--text)">
              <span
                className="grid size-6 shrink-0 place-items-center rounded-md bg-(--accent-soft) text-(--accent-ink)"
                aria-hidden="true"
              >
                <BracketsCurly size={14} weight="bold" />
              </span>
              <span className="truncate">settings.json</span>
            </h2>
            <p className="m-0 mt-1 text-[0.7rem] text-(--muted)">
              <span>{status}</span>
            </p>
          </div>
          <div
            className="grid w-full grid-cols-3 items-center gap-1.5 sm:flex sm:w-auto sm:flex-wrap"
            aria-hidden="true"
          >
            <span className="h-8 w-full rounded-lg bg-(--border) opacity-50 sm:w-20" />
            <span className="h-8 w-full rounded-lg bg-(--border) opacity-50 sm:w-20" />
            <span className="h-8 w-full rounded-lg bg-(--accent) opacity-40 sm:w-16" />
          </div>
        </header>
        <div className="relative flex min-h-72 min-w-0 flex-1 flex-col bg-(--surface)">
          <SettingsJsonCodeSkeleton />
        </div>
      </section>
      <span className="sr-only">{status}</span>
    </div>
  );
}

/**
 * The code area on its own, for the Suspense boundary inside the real card.
 * It sits absolutely over the host so taking the editor's place never moves
 * the card.
 */
export function SettingsJsonCodeSkeleton() {
  const widths = ["46%", "68%", "38%", "74%", "57%", "81%", "43%", "64%"];
  return (
    <div
      className="absolute inset-0 flex flex-col gap-3.5 overflow-hidden bg-(--surface) px-4 py-4 pl-12 motion-safe:animate-pulse"
      aria-hidden="true"
    >
      {Array.from({ length: 10 }, (_, index) => (
        <div key={index} className="flex items-center gap-3">
          <span className="h-2.5 w-5 shrink-0 rounded bg-(--border) opacity-60" />
          <span
            className="h-2.5 rounded-full bg-(--surface-strong)"
            style={{ width: widths[index % widths.length] }}
          />
        </div>
      ))}
      <span className="sr-only">Loading the editor…</span>
    </div>
  );
}
