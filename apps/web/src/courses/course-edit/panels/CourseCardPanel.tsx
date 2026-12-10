import {
  Suspense,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type LazyExoticComponent,
} from "react";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { MonitorPlayIcon as MonitorPlay } from "@phosphor-icons/react/MonitorPlay";
import { UserIcon as User } from "@phosphor-icons/react/User";
import { createDiscussionDraft } from "../../../learning/discussion-editor/types";
import { useAuthStore } from "../../../store/auth.store";
import { formatCoursePricing } from "../../courseAdapter";
import { CourseCardPricing } from "../../CourseCardActionParts";
import { CourseThumbnailPlaceholder } from "../../CourseThumbnailPlaceholder";
import {
  buildPricingPayload,
  type PricingFormState,
} from "../../course-editor/pricingState";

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
 * cut to six lines with "Show more". A picture only: nothing in the card
 * can be pressed.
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
      <p className="m-0 text-[0.8125rem] text-(--le-text-3)">
        In the course list
      </p>
      <div className="le-card overflow-hidden rounded-xl bg-(--surface)">
        <div className="aspect-video w-full overflow-hidden bg-(--le-field)">
          {thumbnail ? (
            <img
              src={thumbnail}
              alt=""
              className="block h-full w-full object-cover"
            />
          ) : (
            <CourseThumbnailPlaceholder />
          )}
        </div>
        <div className="flex flex-col gap-2 px-3.5 pt-3 pb-3.5">
          <p className="m-0 text-[0.9375rem] leading-snug font-bold break-words text-(--text)">
            {title.trim() || "Course Title"}
          </p>
          {shortDescription.trim() ? (
            <p className="m-0 line-clamp-3 text-[0.8125rem] leading-normal break-words text-(--le-text-2)">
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
            <p className="m-0 flex items-center gap-1.5 text-[0.8125rem] text-(--le-text-2)">
              <User size={14} aria-hidden="true" />
              {instructor}
            </p>
          ) : null}
          {listPricing ? (
            <CourseCardPricing pricing={listPricing} studentHome={false} />
          ) : null}
        </div>
      </div>
      <p className="m-0 mt-2 text-[0.8125rem] text-(--le-text-3)">
        About this course
      </p>
      <AboutThisCourse
        description={description}
        DiscussionMarkdown={DiscussionMarkdown}
      />
    </div>
  );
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
          className={`min-w-0 text-[0.8125rem] wrap-anywhere ${expanded ? "" : "line-clamp-6"}`}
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
        <p className="m-0 text-[0.8125rem] leading-normal text-(--le-text-3)">
          The course description shows here as learners read it.
        </p>
      )}
      {text && (cut || expanded) ? (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={textId}
          onClick={() => setExpanded((was) => !was)}
          className="mt-2 cursor-pointer border-none bg-transparent p-0 text-[0.8125rem] font-semibold text-(--accent) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:min-h-11"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}
