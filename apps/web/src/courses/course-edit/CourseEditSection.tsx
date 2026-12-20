import {
  useId,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { motion, useReducedMotion } from "motion/react";
import type { Icon } from "@phosphor-icons/react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { IconTile } from "../../components/lesson-editor/IconTile";
import {
  LESSON_EDITOR_HAIRLINE,
  type TileColour,
} from "../../components/lesson-editor/partIdentity";
import { SectionBar } from "../../components/lesson-editor/SectionBar";

/**
 * A switch's touch area on phones: 44px tall and wide around its 42 by
 * 24 track, without changing how it looks.
 */
export const SWITCH_PHONE_TOUCH =
  "max-sm:after:absolute max-sm:after:-inset-x-0.5 max-sm:after:-inset-y-2.5 max-sm:after:content-['']";

/** A section card of a course part: the kit's card with its bar on top. */
const SECTION_CARD = "le-card min-w-0 rounded-xl bg-(--surface)";

/**
 * One section of a course part (spec §7.4): a card with its own tile,
 * name and purpose line (`SectionBar`), then its contents with the kit's
 * inner padding. The name is an `h3`: the part's name above is the `h2`.
 */
export function CourseEditSection({
  colour,
  icon,
  title,
  purpose,
  trailing,
  bodyClassName = "flex flex-col gap-4 px-4.5 py-4",
  children,
}: {
  colour: TileColour;
  icon: Icon;
  title: string;
  purpose: ReactNode;
  trailing?: ReactNode;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={SECTION_CARD}>
      <SectionBar
        colour={colour}
        icon={icon}
        title={title}
        purpose={purpose}
        trailing={trailing}
        trailingBelowOnPhone
        level={3}
      />
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/**
 * A rarely used group of settings, closed until asked for (spec §7.4):
 * one row with its tile, its name and a line that says what is set. It
 * opens in 220 ms (with less motion it only appears). `inset` draws it as
 * a row inside another section's card (a hairline above, no card of its
 * own, its name an `h4`).
 */
export function ClosedSettingsSection({
  colour,
  icon,
  title,
  summary,
  inset = false,
  children,
}: {
  colour: TileColour;
  icon: Icon;
  title: string;
  /** What is set, in a few words ("Instructor shown as Asha Rao"). */
  summary: string;
  inset?: boolean;
  children: ReactNode;
}) {
  const Heading = inset ? "h4" : "h3";
  const [open, setOpen] = useState(false);
  // Once opened, the body stays mounted while closed (hidden, and out of
  // reach of focus), so a half-typed change in it survives closing the row.
  const [opened, setOpened] = useState(false);
  if (open && !opened) setOpened(true);
  const bodyId = useId();
  // MotionConfig's "user" setting stops only movement; height and fade
  // would still run, so with less motion the row opens at once.
  const reduceMotion = useReducedMotion();
  return (
    <section
      className={
        inset ? `-mx-4.5 border-t ${LESSON_EDITOR_HAIRLINE}` : SECTION_CARD
      }
    >
      <Heading className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((was) => !was)}
          className="flex min-h-14 w-full cursor-pointer items-center gap-3.25 rounded-xl px-4.5 py-2.5 text-left transition-colors duration-150 hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none"
        >
          <IconTile colour={colour} icon={icon} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block text-[calc(0.9375rem*var(--le-scale,1))] leading-snug font-bold text-(--text)">
              {title}
            </span>
            <span className="mt-0.5 block text-[calc(0.84375rem*var(--le-scale,1))] leading-normal font-normal text-(--le-text-2) sm:truncate">
              {summary}
            </span>
          </span>
          <CaretDown
            size={16}
            weight="bold"
            aria-hidden="true"
            className={`shrink-0 text-(--le-text-3) transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          />
        </button>
      </Heading>
      {opened ? (
        <motion.div
          id={bodyId}
          initial={{ height: 0, opacity: 0 }}
          // Hidden by visibility, not display: none, so Motion can still
          // measure "auto" when the row opens again.
          animate={
            open
              ? { visibility: "visible", height: "auto", opacity: 1 }
              : {
                  height: 0,
                  opacity: 0,
                  transitionEnd: { visibility: "hidden" },
                }
          }
          transition={{ duration: reduceMotion ? 0 : 0.22 }}
          inert={!open}
          className="overflow-hidden"
        >
          <div className="px-4.5 pb-2 sm:pl-15.75">{children}</div>
        </motion.div>
      ) : null}
    </section>
  );
}

/**
 * A dashed row that adds an item where it will appear ("Add Lesson" at the
 * end of a section, "Add section" at the end of the list).
 */
export function DashedAddRow({
  icon: Glyph,
  busy,
  children,
  ...props
}: {
  icon: Icon;
  /** While adding: the icon spins in place of the plus. */
  busy?: ReactNode;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children">) {
  return (
    <button
      type="button"
      {...props}
      className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-(--le-field-line) bg-transparent px-4 text-sm font-semibold whitespace-nowrap text-(--le-text-2) transition-colors duration-150 hover:border-(--le-field-line-hover) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none"
    >
      {busy ?? <Glyph size={16} weight="bold" aria-hidden="true" />}
      {children}
    </button>
  );
}
