import { useState, type ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { ArrowUpRightIcon as ArrowUpRight } from "@phosphor-icons/react/ArrowUpRight";
import { CalendarDotsIcon as CalendarDots } from "@phosphor-icons/react/CalendarDots";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { PuzzlePieceIcon as PuzzlePiece } from "@phosphor-icons/react/PuzzlePiece";
import { StackIcon as Stack } from "@phosphor-icons/react/Stack";
import { buttonClassName } from "../../../components/Button";
import { ChoiceButtons } from "../../../components/lesson-editor/ChoiceButtons";
import { IconTile } from "../../../components/lesson-editor/IconTile";
import type { TileColour } from "../../../components/lesson-editor/partIdentity";
import { Switch } from "../../../home-page-settings/homePageSettingsControls";
import { usePartialAccess, useLinkedCourses } from "../../../services/courses";
import { CourseLinkedCoursesCard } from "../../CourseLinkedCoursesCard";
import { CoursePartialAccessCard } from "../../CoursePartialAccessCard";
import {
  ClosedSettingsSection,
  SWITCH_PHONE_TOUCH,
} from "../CourseEditSection";

/** A row of its own: tile, name and line on the left, its control right. */
function SellRow({
  colour,
  icon,
  name,
  line,
  status,
  children,
}: {
  colour: TileColour;
  icon: Icon;
  name: string;
  line: string;
  /** A "Save failed" mark beside the name. */
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="le-card flex min-h-14 flex-wrap items-center gap-x-3.25 gap-y-2.5 rounded-xl bg-(--surface) px-4.5 py-2.5">
      <IconTile colour={colour} icon={icon} size="sm" />
      <div className="min-w-0 flex-1 basis-48">
        <p className="m-0 flex flex-wrap items-center gap-x-2 text-[calc(0.9375rem*var(--le-scale,1))] leading-snug font-bold text-(--text)">
          {name}
          {status}
        </p>
        <p className="m-0 mt-0.5 text-[calc(0.84375rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
          {line}
        </p>
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

import type { EmiPartCount } from "../../course-editor/pricingState";

/** What the "Linked courses" row says while closed. */
function useLinkedSummary(courseId: string | null, reads: boolean): string {
  const query = useLinkedCourses(courseId, { enabled: reads });
  if (!courseId) return "Save course basics before linking courses";
  if (query.isError) return "Could not load linked courses";
  if (!query.data) return "Loading…";
  const count = query.data.items.length;
  return count === 0
    ? "No courses come with this one"
    : `${plural(count, "course comes", "courses come")} with this one`;
}

/** What the "Partial access" row says while closed. */
function usePartialSummary(courseId: string | null, reads: boolean): string {
  const query = usePartialAccess(courseId, { enabled: reads });
  if (!courseId) return "Save course basics before adding partial access";
  if (query.isError) return "Could not load partial access";
  if (!query.data) return "Loading…";
  const items = query.data.items;
  if (items.length === 0) return "Sell some sections on their own";
  if (items.length === 1) return `1 plan: “${items[0]!.title}”`;
  return plural(items.length, "plan", "plans");
}

/**
 * "More ways to sell this course" (spec §9): "Linked course only", the
 * closed "Linked courses" and "Partial access" rows (each opens today's
 * form, which saves as before), and "Coupons" with "Go to coupons" (a new tab).
 */
export function MoreWaysToSell({
  courseId,
  linkedOnly,
  onLinkedOnlyChange,
  linkedOnlyStatus,
  emiParts,
  onEmiPartsChange,
  emiStatus,
  readsSellRows = true,
  couponsHref,
}: {
  courseId: string | null;
  linkedOnly: boolean;
  onLinkedOnlyChange: (checked: boolean) => void;
  /** "Save failed" beside "Linked course only" when its save failed. */
  linkedOnlyStatus?: ReactNode;
  emiParts: EmiPartCount;
  onEmiPartsChange: (emiParts: EmiPartCount) => void;
  /** "Save failed" beside "EMI" when its save failed. */
  emiStatus?: ReactNode;
  /**
   * The person may change this course's price: only then are its linked
   * courses and partial access read (they answer 403 otherwise).
   */
  readsSellRows?: boolean;
  /**
   * Where "Go to coupons" leads. It opens in a new tab, so the course being
   * edited stays open here.
   */
  couponsHref: string;
}) {
  const linkedSummary = useLinkedSummary(courseId, readsSellRows);
  const partialSummary = usePartialSummary(courseId, readsSellRows);
  return (
    <section
      aria-labelledby="more-ways-to-sell"
      className="flex flex-col gap-3"
    >
      <h3
        id="more-ways-to-sell"
        className="m-0 mt-2 text-[calc(0.84375rem*var(--le-scale,1))] font-semibold text-(--le-text-2)"
      >
        More ways to sell this course
      </h3>
      <SellRow
        colour="amber"
        icon={LinkSimple}
        name="Linked course only"
        status={linkedOnlyStatus}
        line={
          linkedOnly
            ? "Turn off to give this course its own price again."
            : "No price and not for sale. Hidden from the course list; learners get it only through a course that links it."
        }
      >
        <Switch
          checked={linkedOnly}
          onChange={onLinkedOnlyChange}
          label="Linked course only"
          className={SWITCH_PHONE_TOUCH}
        />
      </SellRow>
      <SellRow
        colour="green"
        icon={CalendarDots}
        name="EMI"
        status={emiStatus}
        line="No interest. Each EMI opens its share of the lessons."
      >
        <ChoiceButtons
          label="EMI"
          value={emiParts === 0 ? "off" : emiParts === 2 ? "2" : "3"}
          onChange={(value) =>
            onEmiPartsChange(value === "2" ? 2 : value === "3" ? 3 : 0)
          }
          options={[
            { value: "off", label: "Off" },
            { value: "2", label: "2 EMIs" },
            { value: "3", label: "3 EMIs" },
          ]}
          touchSize
        />
      </SellRow>
      <ClosedSettingsSection
        colour="violet"
        icon={Stack}
        title="Linked courses"
        summary={linkedSummary}
      >
        <CourseLinkedCoursesCard courseId={courseId} bare />
      </ClosedSettingsSection>
      <ClosedSettingsSection
        colour="teal"
        icon={PuzzlePiece}
        title="Partial access"
        summary={partialSummary}
      >
        <CoursePartialAccessCard courseId={courseId} bare />
      </ClosedSettingsSection>
      <SellRow
        colour="slate"
        icon={Info}
        name="Coupons"
        line="Discount codes are made on the Coupons page."
      >
        <a
          href={couponsHref}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClassName({
            variant: "quiet",
            className:
              "h-9 px-3 text-[calc(0.84rem*var(--le-scale,1))] whitespace-nowrap max-sm:h-11",
          })}
        >
          Go to coupons
          <span className="sr-only"> (opens in a new tab)</span>
          <ArrowUpRight size={15} weight="bold" aria-hidden="true" />
        </a>
      </SellRow>
    </section>
  );
}
