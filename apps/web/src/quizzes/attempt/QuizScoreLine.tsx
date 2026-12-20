import { useContext, useEffect, useRef, useState } from "react";
import {
  MotionConfigContext,
  animate,
  motion,
  useMotionValue,
  useTransform,
} from "motion/react";
import { formatMarks } from "../quizMarks";
import { QUIZ_RAISED_SURFACE } from "./QuizStage";

const share = (value: number) => Math.min(100, Math.max(0, value));
/** 66.666 reads "66.7"; 70 reads "70". */
const shown = (value: number) => String(Number(value.toFixed(1)));

/** The bar's strips: all sit on the same row of the track. */
const STRIP = "absolute top-11 h-2.5";

/**
 * A score on a 0 to 100 line with the pass mark on it. The pass zone is
 * tinted; a try that did not pass shows the missing stretch hatched, and a
 * try that gained on the last one shows the gain as a solid strip with a
 * thin tick where the last score was.
 */
export function QuizScoreLine({
  percentage,
  score,
  maxScore,
  passPercentage,
  previousPercentage = null,
  comparison = null,
  className = "mt-5",
  onSettled,
}: {
  percentage: number;
  score?: number;
  maxScore?: number;
  passPercentage: number;
  /** Set only when this try gained: the gain is drawn from here. */
  previousPercentage?: number | null;
  /** "+5 this try" and its kind, said in words. */
  comparison?: string | null;
  /** Spacing above the line. */
  className?: string;
  /** Called once the line has drawn and its ticks have landed. */
  onSettled?: () => void;
}) {
  const at = share(percentage);
  const pass = share(passPercentage);
  const gained = previousPercentage !== null && previousPercentage < percentage;
  // The timing comes from the quiz's MotionConfig, and has no length at all
  // under reduced motion: then everything is drawn at its final value.
  const { transition } = useContext(MotionConfigContext);
  const instant = transition?.duration === 0;
  // The gap and the gain are drawn once the line has filled.
  const [filled, setFilled] = useState(instant);
  // The ticks land after the gap or the gain has drawn.
  const [landed, setLanded] = useState(instant);
  const hasDraw = at < pass || gained;
  const count = useMotionValue(
    instant ? percentage : gained ? share(previousPercentage) : 0,
  );
  const counted = useTransform(count, (value) => `${Math.round(value)}%`);
  useEffect(() => {
    const controls = animate(count, percentage, transition);
    return () => controls.stop();
    // The number counts when the score changes, not when the timing object does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, percentage]);
  const draw = {
    initial: instant ? false : { clipPath: "inset(0 100% 0 0)" },
    animate: { clipPath: `inset(0 ${filled ? 0 : 100}% 0 0)` },
    onAnimationComplete: () => filled && setLanded(true),
  } as const;
  // The ticks and their labels fade in while rising a little.
  const land = {
    initial: instant ? false : { opacity: 0, y: 5 },
    animate: { opacity: landed ? 1 : 0, y: landed ? 0 : 5 },
  } as const;
  // The number and caption follow the marker, but never leave the track: the
  // block is kept half its own measured width away from either end.
  const captionRef = useRef<HTMLDivElement>(null);
  const [captionHalf, setCaptionHalf] = useState(70);
  useEffect(() => {
    const caption = captionRef.current;
    if (!caption) return;
    const measure = () => setCaptionHalf(Math.ceil(caption.offsetWidth / 2));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(caption);
    return () => observer.disconnect();
  }, []);
  const marks =
    score !== undefined && maxScore !== undefined
      ? `${formatMarks(score)} of ${formatMarks(maxScore)} marks`
      : null;

  return (
    <div
      role="img"
      aria-label={[
        `Score ${Math.round(percentage)}%, pass mark ${shown(passPercentage)}%`,
        marks,
        comparison,
      ]
        .filter(Boolean)
        .join(", ")}
      className={`${className} mb-1 rounded-xl px-3 pt-1 pb-0.5 sm:px-4.5 ${QUIZ_RAISED_SURFACE}`}
    >
      <div className="relative h-34 text-left sm:h-29.5">
        <span className="absolute top-5.5 left-0 font-mono text-[0.71875rem] leading-none font-medium text-(--muted)">
          0
        </span>
        <span className="absolute top-5.5 right-0 font-mono text-[0.71875rem] leading-none font-medium text-(--muted)">
          100
        </span>
        <div
          className={`${STRIP} right-0 left-0 rounded-[3px] bg-[color-mix(in_srgb,var(--text)_9%,transparent)]`}
        />
        <div
          className={`${STRIP} right-0 rounded-r-[3px] bg-[color-mix(in_srgb,var(--quiz-positive)_18%,transparent)] ring-1 ring-[color-mix(in_srgb,var(--quiz-positive)_45%,transparent)] ring-inset`}
          style={{ left: `${pass}%` }}
        />
        <motion.div
          className={`${STRIP} origin-left rounded-l-[3px] bg-(--muted)`}
          style={{ width: `${gained ? share(previousPercentage) : at}%` }}
          initial={instant ? false : { scaleX: 0 }}
          animate={{ scaleX: 1 }}
          onAnimationComplete={() => {
            setFilled(true);
            if (!hasDraw) setLanded(true);
          }}
        />
        {at < pass ? (
          <motion.div
            {...draw}
            className={`${STRIP} bg-[repeating-linear-gradient(135deg,var(--quiz-negative)_0_2px,transparent_2px_6px)]`}
            style={{ left: `${at}%`, width: `${pass - at}%` }}
          />
        ) : null}
        {gained ? (
          <motion.div
            {...draw}
            className={`${STRIP} bg-(--quiz-positive)`}
            style={{
              left: `${share(previousPercentage)}%`,
              width: `${at - share(previousPercentage)}%`,
            }}
          />
        ) : null}

        <motion.div
          {...land}
          onAnimationComplete={() => landed && onSettled?.()}
          className="absolute top-7.5 h-9.5 w-0.5 -ml-px bg-(--text)"
          style={{ left: `${pass}%` }}
        />
        <motion.span
          {...land}
          className="absolute top-2 -translate-x-1/2 font-mono text-xs leading-none font-semibold whitespace-nowrap text-(--text)"
          style={{ left: `clamp(32px, ${pass}%, calc(100% - 32px))` }}
        >
          Pass {shown(passPercentage)}%
        </motion.span>

        {gained ? (
          <div
            className="absolute top-10 h-4 w-0.5 -ml-px rounded-[1px] bg-(--muted)"
            style={{ left: `${share(previousPercentage)}%` }}
          />
        ) : null}
        <motion.div
          {...land}
          className="absolute top-9 h-6.5 w-[3px] -ml-[1.5px] rounded-[1.5px] bg-(--text)"
          style={{ left: `${at}%` }}
        />
        <motion.div
          {...land}
          ref={captionRef}
          className="absolute top-18.5 -translate-x-1/2 text-center text-[0.78125rem] leading-snug font-semibold whitespace-nowrap text-(--muted)"
          style={{
            left: `clamp(${captionHalf}px, ${at}%, calc(100% - ${captionHalf}px))`,
          }}
        >
          <motion.b className="block font-mono text-[1.3125rem] leading-[1.15] font-semibold text-(--text) tabular-nums">
            {counted}
          </motion.b>
          {marks}
          {comparison ? (
            <>
              <span className={marks ? "max-sm:hidden" : "hidden"}>,</span>{" "}
              <em
                className={`font-bold not-italic max-sm:block ${gained ? "text-(--quiz-positive)" : ""}`}
              >
                {comparison}
              </em>
            </>
          ) : null}
        </motion.div>
      </div>
    </div>
  );
}
