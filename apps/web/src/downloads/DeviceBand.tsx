import {
  bandTitleClasses,
  overviewCardClasses,
  overviewCardPaddingClasses,
  quietButtonClasses,
} from "../courses/overview/overviewStyles";
import { lessonWord } from "./downloadText";

/** What the course page says about this device, above the curriculum. */
export function DeviceBand({
  onDevice,
  total,
  size,
  offlineText,
  onRemoveAll,
}: {
  onDevice: number;
  total: number;
  /** "420 MB" */
  size: string;
  /** Set while there is no internet. */
  offlineText: string | null;
  onRemoveAll: () => void;
}) {
  return (
    <section
      aria-labelledby="downloads-device-heading"
      className={`${overviewCardClasses} ${overviewCardPaddingClasses} flex flex-col gap-3`}
      data-fixed-radius
    >
      <h2 id="downloads-device-heading" className={bandTitleClasses}>
        {onDevice} of {total} {lessonWord(total)} on this device
      </h2>
      <p className="m-0 text-[0.86rem] text-(--muted) tabular-nums">{size}</p>
      {offlineText ? (
        <p role="status" className="m-0 text-[0.86rem] font-medium">
          {offlineText}
        </p>
      ) : null}
      <button
        type="button"
        className={`${quietButtonClasses} self-start text-(--danger)!`}
        onClick={onRemoveAll}
      >
        Remove all
      </button>
    </section>
  );
}
