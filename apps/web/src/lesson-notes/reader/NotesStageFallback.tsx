import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";

/**
 * What the notes stage shows while its code loads: the same spinner in the
 * same space as while the notes themselves load, so the two read as one
 * wait. Kept out of the stage's chunk, which is fetched only when the notes
 * are opened.
 */
export function NotesStageFallback() {
  return (
    <div
      role="status"
      aria-label="Loading lesson notes"
      className="flex w-full min-w-0 items-center justify-center border-b border-[color-mix(in_srgb,var(--text)_9%,transparent)] py-10 text-(--muted) sm:min-h-120"
    >
      <LoadingSpinnerIcon size={26} />
    </div>
  );
}
