import {
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type LazyExoticComponent,
} from "react";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { MonitorPlayIcon as MonitorPlay } from "@phosphor-icons/react/MonitorPlay";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { UserIcon as User } from "@phosphor-icons/react/User";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../../../components/Button";
import { createDiscussionDraft } from "../../../learning/discussion-editor/types";
import { useAuthStore } from "../../../store/auth.store";
import { formatCoursePricing } from "../../courseAdapter";
import { CourseCardPricing } from "../../CourseCardActionParts";
import { CourseThumbnailPlaceholder } from "../../CourseThumbnailPlaceholder";
import {
  buildPricingPayload,
  type PricingFormState,
} from "../../course-editor/pricingState";
import { PictureRowButton, UploadProgress } from "../basics/PictureRow";

/**
 * What the card's picture does on Basics: the thumbnail is added, changed
 * and removed there, through the page's one thumbnail upload (the hidden
 * "Upload thumbnail" input and the same handlers as before).
 */
export interface CardThumbnailActions {
  /** Locked while the course is not saved yet, or basics are saving. */
  disabled: boolean;
  /** An upload runs (sent, processed or saved). */
  busy: boolean;
  /** The upload's percent while the file is sent; null otherwise. */
  percent: number | null;
  /** Present while an upload runs: stops it, the old thumbnail stays. */
  onCancel?: () => void;
  /** After a failed upload whose file is still held: sends it again. */
  onRetry?: () => void;
  error: string | null;
  /** Opens the file picker (the hidden "Upload thumbnail" input). */
  onPick: () => void;
  /** Uploads and saves a dropped image as the thumbnail. */
  onDropFile: (file: File) => void;
  /** Present while a thumbnail is set: removes it (with Undo). */
  onRemove?: () => void;
  /**
   * Why a publish was blocked, while the thumbnail is still missing
   * ("Course thumbnail is required."); null otherwise.
   */
  required: string | null;
}

export interface CourseCardPanelProps {
  title: string;
  shortDescription: string;
  description: string;
  thumbnail: string | null;
  instructorAlias: string;
  showInstructorName: boolean;
  /** The Pricing part's form as it is now. */
  pricing: PricingFormState;
  sections: number;
  lessons: number;
  duration: string;
  DiscussionMarkdown: LazyExoticComponent<
    typeof import("../../../learning/discussion-editor/DiscussionMarkdown").DiscussionMarkdown
  >;
  /** On Basics: the picture adds, changes and removes the thumbnail. */
  thumbnailActions?: CardThumbnailActions;
}

/** The card's picture area, which the page scrolls to (a missing thumbnail). */
export const COURSE_CARD_PICTURE_ATTRIBUTE = "data-course-card-picture";

/**
 * Brings the card's picture into view, once its panel (or, below 1024 px,
 * its row) has opened and the page has stopped growing: the scroller's
 * height is read each frame and the picture is scrolled to once it holds
 * still for six frames. For two seconds, a page that grows again (a part
 * still loading) scrolls it there again. Instant with reduced motion.
 */
export function scrollToCardPicture() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let frames = 0;
  let lastHeight = -1;
  let steady = 0;
  let scrolledAt = -1;
  requestAnimationFrame(function look() {
    frames += 1;
    const picture = document.querySelector<HTMLElement>(
      `[${COURSE_CARD_PICTURE_ATTRIBUTE}]`,
    );
    if (picture && picture.getClientRects().length > 0) {
      let scroller: HTMLElement | null = picture.parentElement;
      while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
        scroller = scroller.parentElement;
      }
      const height = (scroller ?? document.documentElement).scrollHeight;
      steady = height === lastHeight ? steady + 1 : 0;
      lastHeight = height;
      if (steady >= 6 && height !== scrolledAt) {
        picture.scrollIntoView({
          block: "center",
          behavior: reduce || scrolledAt !== -1 ? "auto" : "smooth",
        });
        scrolledAt = height;
      }
    }
    if (frames < 120) requestAnimationFrame(look);
  });
}

/** The Basics part's right panel: its name and tile. */
export const COURSE_CARD_PANEL = {
  title: "Course card",
  tile: { colour: "sky", icon: Eye },
} as const;

function count(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The Basics part's right panel (spec §9): the course as the course list
 * shows it, drawn from what the form holds now, and "About this course"
 * cut to six lines with "Show more". Nothing in the card can be pressed
 * but its picture, which adds or changes the thumbnail (`thumbnailActions`).
 */
export function CourseCardPanel({
  title,
  shortDescription,
  description,
  thumbnail,
  instructorAlias,
  showInstructorName,
  pricing,
  sections,
  lessons,
  duration,
  DiscussionMarkdown,
  thumbnailActions,
}: CourseCardPanelProps) {
  // As the course page's preview names the instructor: the alias, or the
  // account's name when there is none.
  const user = useAuthStore((state) => state.user);
  const instructor = showInstructorName
    ? instructorAlias.trim() ||
      user?.displayName ||
      user?.username ||
      "Instructor"
    : null;
  const listPricing = cardPricing(pricing);
  const facts = [
    { Icon: BookOpen, text: count(sections, "Section", "Sections") },
    { Icon: MonitorPlay, text: count(lessons, "Lecture", "Lectures") },
    { Icon: Clock, text: duration },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
        In the course list
      </p>
      <div className="le-card overflow-hidden rounded-xl bg-(--surface)">
        {thumbnailActions ? (
          <CardThumbnail thumbnail={thumbnail} actions={thumbnailActions} />
        ) : (
          <div className="aspect-video w-full overflow-hidden bg-(--le-field)">
            <CardPicture thumbnail={thumbnail} />
          </div>
        )}
        <div className="flex flex-col gap-2 px-3.5 pt-3 pb-3.5">
          <p className="m-0 text-[calc(0.9375rem*var(--le-scale,1))] leading-snug font-bold break-words text-(--text)">
            {title.trim() || "Course Title"}
          </p>
          {shortDescription.trim() ? (
            <p className="m-0 line-clamp-3 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal break-words text-(--le-text-2)">
              {shortDescription}
            </p>
          ) : null}
          <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-(--le-text-3)">
            {facts.map(({ Icon, text }) => (
              <span key={text} className="inline-flex items-center gap-1">
                <Icon size={13} aria-hidden="true" />
                {text}
              </span>
            ))}
          </p>
          {instructor ? (
            <p className="m-0 flex items-center gap-1.5 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-2)">
              <User size={14} aria-hidden="true" />
              {instructor}
            </p>
          ) : null}
          {listPricing ? (
            <CourseCardPricing pricing={listPricing} studentHome={false} />
          ) : null}
        </div>
      </div>
      {thumbnailActions ? (
        <CardThumbnailStatus thumbnail={thumbnail} actions={thumbnailActions} />
      ) : null}
      <p className="m-0 mt-2 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
        About this course
      </p>
      <AboutThisCourse
        description={description}
        DiscussionMarkdown={DiscussionMarkdown}
      />
    </div>
  );
}

/** The thumbnail as the course list shows it, or the empty placeholder. */
function CardPicture({ thumbnail }: { thumbnail: string | null }) {
  return thumbnail ? (
    <img src={thumbnail} alt="" className="block h-full w-full object-cover" />
  ) : (
    <CourseThumbnailPlaceholder />
  );
}

/**
 * The card's picture as the thumbnail's upload button. At rest it looks as
 * the course list draws it; on hover, keyboard focus or a file held over
 * it, a dark layer fades in with "Upload thumbnail" (or "Change
 * thumbnail") and what to drop. Where nothing can hover, a small corner
 * button says "Upload" or "Change" instead. A set thumbnail has a bin at
 * the top right. The button's name comes from its own words (visually
 * hidden), so the hidden input stays the one thing labelled "Upload
 * thumbnail".
 */
function CardThumbnail({
  thumbnail,
  actions,
}: {
  thumbnail: string | null;
  actions: CardThumbnailActions;
}) {
  const [dragging, setDragging] = useState(false);
  const locked = actions.disabled || actions.busy;
  const holdsFile = (event: DragEvent) =>
    event.dataTransfer.types.includes("Files");
  const verb = thumbnail ? "Change thumbnail" : "Upload thumbnail";
  // The layer shows on hover (only where a pointer hovers: Tailwind's
  // hover variant), on keyboard focus and while a file is held over it.
  const layerShown = dragging
    ? "opacity-100"
    : "opacity-0 group-hover/picture:opacity-100 group-focus-visible/picture:opacity-100";

  return (
    // The drop is taken on the whole picture (the button gets no drag
    // events while disabled). While the card is locked or busy a dropped
    // file is refused, so the browser does not open it in the tab.
    <div
      className="relative aspect-video w-full overflow-hidden bg-(--le-field)"
      onDragEnter={(event) => {
        if (!holdsFile(event)) return;
        event.preventDefault();
        if (!locked) setDragging(true);
      }}
      onDragOver={(event) => {
        if (!holdsFile(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = locked ? "none" : "copy";
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        setDragging(false);
      }}
      onDrop={(event) => {
        if (!holdsFile(event)) return;
        event.preventDefault();
        setDragging(false);
        if (locked) return;
        const file = event.dataTransfer.files[0];
        if (file) actions.onDropFile(file);
      }}
    >
      <button
        type="button"
        {...{ [COURSE_CARD_PICTURE_ATTRIBUTE]: "" }}
        onClick={actions.onPick}
        disabled={locked}
        className="group/picture relative block h-full w-full cursor-pointer border-none bg-transparent p-0 text-inherit focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed"
      >
        <CardPicture thumbnail={thumbnail} />
        <span className="sr-only">
          {thumbnail
            ? "Change thumbnail"
            : "Upload thumbnail, 1280 by 720, up to 10 MB"}
        </span>
        {locked ? null : (
          <>
            <span
              aria-hidden="true"
              className={`absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[rgb(17_21_28/0.72)] px-3 text-center backdrop-blur-[2px] transition-opacity duration-[160ms] ease-out motion-reduce:transition-none ${layerShown}`}
            >
              <span
                className={`inline-flex items-center gap-2 rounded-[10px] border bg-(--surface-strong) px-4 py-2 text-[calc(0.875rem*var(--le-scale,1))] font-semibold ${
                  dragging
                    ? "border-(--accent) text-(--accent-ink,var(--accent))"
                    : "border-(--le-field-line) text-(--text)"
                }`}
              >
                <UploadSimple size={16} weight="bold" />
                {verb}
              </span>
              <span className="text-[calc(0.75rem*var(--le-scale,1))] text-white/75">
                Drop a picture or click. 1280 × 720, up to 10 MB.
              </span>
            </span>
            {/* No hover (phones, tablets): a small button stays in the
                corner. */}
            <span
              aria-hidden="true"
              className="absolute right-2.5 bottom-2.5 hidden items-center gap-1.5 rounded-[10px] border border-white/15 bg-[rgb(23_27_34/0.85)] px-3 py-2 text-[calc(0.8125rem*var(--le-scale,1))] font-bold text-white [@media(hover:none)]:inline-flex"
            >
              <UploadSimple size={14} weight="bold" />
              {thumbnail ? "Change" : "Upload"}
            </span>
          </>
        )}
      </button>
      {thumbnail && actions.onRemove && !locked ? (
        <button
          type="button"
          onClick={actions.onRemove}
          aria-label="Remove thumbnail"
          title="Remove thumbnail"
          className="absolute top-2.5 right-2.5 z-10 inline-grid size-[34px] cursor-pointer place-items-center rounded-[9px] border border-white/15 bg-[rgb(23_27_34/0.85)] text-white transition-colors duration-150 hover:bg-[rgb(23_27_34/0.95)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none max-sm:size-11"
        >
          <Trash size={16} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Under the card: the upload's percent and "Cancel upload", why an upload
 * failed with "Try again" (or "Choose another"), and why a publish was
 * blocked while the thumbnail is missing.
 */
function CardThumbnailStatus({
  thumbnail,
  actions,
}: {
  thumbnail: string | null;
  actions: CardThumbnailActions;
}) {
  if (actions.busy) {
    return (
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 [&>[role=status]]:mt-0">
          <UploadProgress percent={actions.percent} />
        </div>
        {actions.onCancel ? (
          <Button
            variant="quiet"
            onClick={actions.onCancel}
            className="h-9 shrink-0 px-3.5 max-sm:h-11"
          >
            Cancel upload
          </Button>
        ) : null}
      </div>
    );
  }
  if (actions.error) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p
          role="alert"
          className="m-0 flex min-w-0 flex-1 basis-48 items-start gap-1 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--danger)"
        >
          <WarningCircle
            size={13}
            weight="fill"
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          {actions.error}
        </p>
        {actions.onRetry ? (
          <Button
            variant="helper"
            disabled={actions.disabled}
            onClick={actions.onRetry}
            className="h-9 shrink-0 px-3.5 max-sm:h-11"
          >
            <ArrowClockwise size={16} weight="bold" aria-hidden="true" />
            Try again
          </Button>
        ) : (
          <PictureRowButton
            label="Choose another"
            onClick={actions.onPick}
            disabled={actions.disabled}
          />
        )}
      </div>
    );
  }
  if (actions.required && !thumbnail) {
    return (
      <p
        role="alert"
        className="m-0 flex items-start gap-1 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal font-medium text-(--status-changes)"
      >
        <WarningCircle
          size={13}
          weight="fill"
          aria-hidden="true"
          className="mt-0.5 shrink-0"
        />
        {actions.required}
      </p>
    );
  }
  return null;
}

/**
 * The price line as the course list draws it, worked out from the form
 * the way the list works it out from the saved price (`formatCoursePricing`
 * on the payload Save sends). None before a price is typed, or for a
 * course sold only with a linked course. Domestic price only: the list
 * picks the international line by the visitor's region.
 */
export function cardPricing(form: PricingFormState) {
  if (form.linkedOnly || !form.sellingPrice.trim()) return undefined;
  return formatCoursePricing({
    ...buildPricingPayload(form),
    international: undefined,
  });
}

/** The description, cut to six lines until "Show more" is pressed. */
function AboutThisCourse({
  description,
  DiscussionMarkdown,
}: Pick<CourseCardPanelProps, "description" | "DiscussionMarkdown">) {
  const textRef = useRef<HTMLDivElement | null>(null);
  const textId = useId();
  const [expanded, setExpanded] = useState(false);
  const [cut, setCut] = useState(false);
  const text = description.trim();

  // Whether six lines hide anything: measured while the text is cut.
  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || expanded) return;
    const measure = () =>
      setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <div className="le-card rounded-xl bg-(--surface) px-3.5 py-3">
      {text ? (
        <div
          ref={textRef}
          id={textId}
          className={`min-w-0 text-[calc(0.8125rem*var(--le-scale,1))] wrap-anywhere ${expanded ? "" : "line-clamp-6"}`}
        >
          <Suspense fallback={<p className="m-0">{text}</p>}>
            <DiscussionMarkdown
              content={createDiscussionDraft(text)}
              label="Course description preview"
              className="max-w-none [&>:first-child]:mt-0"
            />
          </Suspense>
        </div>
      ) : (
        <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-3)">
          The course description shows here as learners read it.
        </p>
      )}
      {text && (cut || expanded) ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={textId}
          onClick={() => setExpanded((was) => !was)}
          className="mt-2 cursor-pointer border-none bg-transparent p-0 text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--accent-ink,var(--accent)) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:min-h-11"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}
