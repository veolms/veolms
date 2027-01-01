import type { ReactNode, Ref } from "react";
import type { ChallengeItemState } from "@veolms/contracts";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { Link } from "react-router";
import { ElevatedCard } from "../../components/ElevatedCard";
import { practicePath } from "../../coding-practice/lab/practicePaths";
import { PracticeMarkdown } from "../../coding-practice/shared/PracticeMarkdown";
import {
  CODE_TONES,
  FOCUS_RING,
  HAIRLINE,
  RAISED,
} from "../../coding-practice/shared/ui";
import { PatternPicture } from "../shared/PatternPicture";
import { patternStateText, type MapPattern } from "./patternState";
import { Pips } from "./Pips";
import { canOpen } from "../shared/challenge";

/** 16px for reading, as the owner asked of this panel. */
const PROSE =
  "[&>div]:text-base! [&>div]:leading-relaxed! [&>div]:text-(--text)!";

const STATE_WORDS: Record<ChallengeItemState, string> = {
  passed: "Passed",
  open: "Open",
  locked: "Locked",
  pending_check: "Being checked",
  needs_check: "Submit again to confirm",
  unavailable: "Not available",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <h3 className="text-sm font-bold text-(--text-secondary)">{title}</h3>
      {children}
    </div>
  );
}

function Practise({
  items,
  courseSlug,
  returnPath,
}: {
  items: MapPattern["practise"];
  courseSlug: string;
  returnPath: string;
}) {
  return (
    <ul className="m-0 grid list-none gap-2 p-0">
      {items.map((item) => {
        const shut = !canOpen(item);
        const row = `flex min-h-12 items-center gap-3 rounded-xl px-3.5 py-2.5 text-base ${RAISED}`;
        const content = (
          <>
            <span className="min-w-0 flex-1 font-semibold">{item.title}</span>
            <span className="flex shrink-0 items-center gap-1.5 text-sm text-(--text-secondary)">
              {item.state === "passed" ? (
                <Check
                  size={14}
                  weight="bold"
                  aria-hidden="true"
                  className="text-(--code-pass)"
                />
              ) : shut ? (
                <Lock size={14} weight="fill" aria-hidden="true" />
              ) : null}
              {STATE_WORDS[item.state]}
            </span>
          </>
        );
        return (
          <li key={item.assignmentId}>
            {shut ? (
              <div className={`${row} text-(--muted)`}>{content}</div>
            ) : (
              <Link
                to={practicePath(courseSlug, item.assignmentId)}
                state={{ practiceFrom: returnPath }}
                className={`${row} text-(--text) no-underline hover:bg-(--hover) ${FOCUS_RING}`}
              >
                {content}
                <CaretRight
                  size={16}
                  weight="bold"
                  aria-hidden="true"
                  className="shrink-0 text-(--muted)"
                />
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function PatternPanel({
  pattern,
  solvesToFind,
  courseSlug,
  returnPath,
  ref,
}: {
  pattern: MapPattern;
  solvesToFind: number;
  courseSlug: string;
  returnPath: string;
  ref?: Ref<HTMLElement>;
}) {
  const met = pattern.metIn;
  return (
    <ElevatedCard
      ref={ref}
      aria-labelledby="pattern-panel-title"
      className={`grid min-w-0 gap-8 p-6 min-[1400px]:p-8 ${CODE_TONES}`}
    >
      {/* A tile click says the name and state, not the whole panel. */}
      <div aria-live="polite" aria-atomic="true" className="grid gap-3.5">
        <p className="flex items-center gap-2.5 text-sm text-(--text-secondary)">
          <Pips
            done={pattern.finds}
            of={solvesToFind}
            className="text-(--code-pass)"
          />
          {patternStateText(pattern, solvesToFind)}
        </p>
        <div className="flex items-center justify-between gap-4">
          <h2
            id="pattern-panel-title"
            className="text-[1.75rem] leading-tight font-bold tracking-[-0.03em] text-balance text-(--text)"
          >
            {pattern.name}
          </h2>
          <PatternPicture
            picture={pattern.picture}
            number={pattern.number}
            className="h-10 w-17 text-(--text-secondary) min-[621px]:h-12 min-[621px]:w-21"
          />
        </div>
      </div>
      <div className={PROSE}>
        <PracticeMarkdown text={pattern.meaning} label="What it means" />
      </div>
      <Section title="When to reach for it">
        <div className={PROSE}>
          <PracticeMarkdown
            text={pattern.whenToUse}
            label="When to reach for it"
          />
        </div>
      </Section>
      <Section title="A tiny example">
        <div
          className={`min-w-0 rounded-[10px] bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-5 py-4.5 ${PROSE}`}
        >
          <PracticeMarkdown text={pattern.example} label="A tiny example" />
        </div>
      </Section>
      {met ? (
        <Section title={`Where you met it in ${met.projectName}`}>
          <p className="text-base leading-relaxed text-(--text)">
            <b>{met.partName}.</b> {met.job}
          </p>
        </Section>
      ) : (
        <Section title="Where it shows up in real work">
          <p className="text-base leading-relaxed text-(--text)">
            {pattern.realWork}
          </p>
        </Section>
      )}
      <div className={`grid gap-3 border-t pt-7 ${HAIRLINE}`}>
        <h3 className="text-base font-bold text-(--text)">
          Practise this pattern
        </h3>
        {pattern.practise.length ? (
          <Practise
            items={pattern.practise}
            courseSlug={courseSlug}
            returnPath={returnPath}
          />
        ) : (
          <p className="text-base text-(--text-secondary)">
            {pattern.phaseLocked
              ? `Its problems open at Day ${pattern.opensAtDay}.`
              : "No problem shows this pattern's name yet."}
          </p>
        )}
        <p className="text-sm text-(--text-secondary)">
          Practice here shows the pattern&apos;s name, so it doesn&apos;t fill
          the tile. Tiles fill when a problem hides its pattern.
        </p>
      </div>
    </ElevatedCard>
  );
}
