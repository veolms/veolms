import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { type CSSProperties, useEffect, useId, useRef } from "react";
import {
  clampPlaybackRate,
  formatPlaybackRate,
  MAX_CUSTOM_PLAYBACK_RATE,
  MIN_CUSTOM_PLAYBACK_RATE,
  PLAYBACK_RATE_SLIDER_STEPS,
  PLAYBACK_RATE_SLIDER_TICKS,
  playbackRatesMatch,
  playbackRateToSliderPosition,
  PRESET_PLAYBACK_RATES,
  sliderPositionToPlaybackRate,
  stepPlaybackRate,
} from "../playback/playbackRates";
import { classNames } from "../utils/classNames";
import { usePlayerController } from "../react/context";
import { usePlayerMobileInteraction } from "../react/PlayerInteractionMode";

export interface PlaybackRateSliderProps {
  playbackRate: number;
  onRateChange: (rate: number) => void;
  quickRates?: readonly number[];
}

/**
 * Where a tick sits along the slider: the labels spread over the whole
 * track, the first at its start and the last at its end.
 */
/** How close the thumb goes to a number, in slider steps (of 1000), to be
 * pulled onto it: a very light pull, so the slider stays easy to steer. */
const TICK_PULL_STEPS = 6;

const tickLeft = (rate: number) =>
  `${(playbackRateToSliderPosition(rate) / PLAYBACK_RATE_SLIDER_STEPS) * 100}%`;

/**
 * The steps either side stand as tall as the slider and its ticks together,
 * so the three read as one row (a chip's own height, which some themes
 * set, is overridden).
 */
const stepButtonClass =
  // The empty corner above the button, and the card's padding around it,
  // press it too (the extra area is the pseudo-element).
  "relative grid !size-9 !min-h-0 !min-w-0 shrink-0 self-end place-items-center !rounded-[min(var(--video-player-control-radius,9999px),9999px)] before:absolute before:-inset-x-2.5 before:-top-[2.125rem] before:-bottom-2.5 before:content-[''] grid !size-9 shrink-0 self-end place-items-center !rounded-[min(var(--video-player-control-radius,9999px),9999px)] bg-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_10%,transparent)] text-(--video-player-menu-text) transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_16%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-menu-text) disabled:cursor-not-allowed disabled:opacity-35";

/**
 * The speed panel, the same in every theme: the speed large, a slider from
 * 0.25× to 16× (logarithmic, so each doubling is the same length and the
 * usual speeds are not crowded into its start) with a step either side,
 * and the common speeds as buttons. The buttons are settings chips, so each
 * theme draws them as its own.
 */
export function PlaybackRateSlider({
  onRateChange,
  playbackRate,
  quickRates = PRESET_PLAYBACK_RATES,
}: PlaybackRateSliderProps) {
  const controller = usePlayerController();
  const sliderId = useId();
  const lastSliderPositionRef = useRef<number | null>(null);
  const mobileInteraction = usePlayerMobileInteraction();
  const rate = clampPlaybackRate(playbackRate);
  const position = playbackRateToSliderPosition(rate);
  const valueLabel = formatPlaybackRate(rate);
  const normalizedQuickRates = Array.from(
    new Set(
      quickRates.filter(
        (quickRate) =>
          Number.isFinite(quickRate) &&
          quickRate >= MIN_CUSTOM_PLAYBACK_RATE &&
          quickRate <= MAX_CUSTOM_PLAYBACK_RATE,
      ),
    ),
  ).sort((left, right) => left - right);
  const change = (next: number) => {
    if (!playbackRatesMatch(next, playbackRate)) onRateChange(next);
  };
  // A finger or pointer on the row of numbers picks the nearest one, as it
  // moves along the row; each new number is felt as a short buzz.
  const pickTickAt = (strip: HTMLElement, clientX: number) => {
    const box = strip.getBoundingClientRect();
    if (box.width <= 0) return;
    const at = (clientX - box.left) / box.width;
    let nearest: number = PLAYBACK_RATE_SLIDER_TICKS[0];
    let nearestGap = Infinity;
    for (const tick of PLAYBACK_RATE_SLIDER_TICKS) {
      const gap = Math.abs(
        playbackRateToSliderPosition(tick) / PLAYBACK_RATE_SLIDER_STEPS - at,
      );
      if (gap < nearestGap) {
        nearest = tick;
        nearestGap = gap;
      }
    }
    if (playbackRatesMatch(nearest, playbackRate)) return;
    controller.haptic("tick", 8);
    change(nearest);
  };
  const slower = stepPlaybackRate(rate, -1);
  const faster = stepPlaybackRate(rate, 1);

  // Held down, a step button keeps stepping, quickly, until it is let go.
  const latestRateRef = useRef(rate);
  useEffect(() => {
    latestRateRef.current = rate;
  });
  const holdRef = useRef<{
    delay: ReturnType<typeof setTimeout>;
    repeat: ReturnType<typeof setInterval> | null;
  } | null>(null);
  const stopHold = () => {
    const hold = holdRef.current;
    if (!hold) return;
    clearTimeout(hold.delay);
    if (hold.repeat !== null) clearInterval(hold.repeat);
    holdRef.current = null;
  };
  const stepBy = (direction: 1 | -1) => {
    const next = stepPlaybackRate(latestRateRef.current, direction);
    if (playbackRatesMatch(next, latestRateRef.current)) return;
    latestRateRef.current = next;
    onRateChange(next);
  };
  const startHold = (direction: 1 | -1) => {
    stopHold();
    stepBy(direction);
    const hold: NonNullable<typeof holdRef.current> = {
      delay: setTimeout(() => {
        hold.repeat = setInterval(() => stepBy(direction), 45);
      }, 380),
      repeat: null,
    };
    holdRef.current = hold;
    window.addEventListener("pointerup", stopHold, { once: true });
    window.addEventListener("pointercancel", stopHold, { once: true });
  };
  useEffect(() => stopHold, []);

  return (
    <div
      role="none"
      className="px-2.5 pt-3 pb-3.5"
      data-playback-rate-control=""
    >
      <div role="none" className="mb-4 flex justify-center">
        {/* The speed stays in the middle; "Normal" hangs off its right. */}
        <span role="none" className="relative inline-block">
          <output
            htmlFor={sliderId}
            aria-live="polite"
            data-playback-rate-value=""
            className="block text-[2.25rem] leading-none font-bold text-(--video-player-menu-text) tabular-nums"
          >
            {valueLabel}
          </output>
          {playbackRatesMatch(rate, 1) ? (
            <span className="absolute top-1/2 left-full ml-2 -translate-y-1/2 text-sm font-medium whitespace-nowrap text-(--video-player-menu-text-muted)">
              Normal
            </span>
          ) : null}
        </span>
      </div>

      <div
        role="none"
        className="flex items-stretch gap-2.5 rounded-[min(calc(var(--video-player-control-radius,16px)*1.5),16px)] bg-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_4%,transparent)] p-2.5 ring-1 ring-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_12%,transparent)] ring-inset"
      >
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          data-menu-keep-open=""
          data-settings-chip=""
          data-playback-rate-step="slower"
          aria-label={`Slower, ${formatPlaybackRate(slower)}`}
          disabled={rate <= MIN_CUSTOM_PLAYBACK_RATE}
          className={classNames(
            stepButtonClass,
            mobileInteraction && "!size-10 !min-h-0",
          )}
          // A press steps at once and keeps stepping while held; a click with
          // no pointer (from a key) steps once.
          onPointerDown={(event) => {
            if (event.button === 0) startHold(-1);
          }}
          onClick={(event) => {
            if (event.detail === 0) stepBy(-1);
          }}
        >
          <Minus aria-hidden="true" size={16} weight="bold" />
        </button>

        <div role="none" className="relative min-w-0 flex-1 pt-6">
          <label className="sr-only" htmlFor={sliderId}>
            Playback speed
          </label>
          <input
            id={sliderId}
            data-menu-keep-open=""
            type="range"
            min={0}
            max={PLAYBACK_RATE_SLIDER_STEPS}
            step={1}
            value={position}
            aria-valuetext={valueLabel}
            className={classNames(
              "player-playback-rate-slider block h-9 w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--video-player-menu-text)",
              // As tall as the step buttons beside it, so their centres meet.
              mobileInteraction && "!h-10",
            )}
            style={
              {
                "--video-player-playback-rate-progress": `${(position / PLAYBACK_RATE_SLIDER_STEPS) * 100}%`,
              } as CSSProperties
            }
            onPointerDown={() => {
              lastSliderPositionRef.current = position;
            }}
            onChange={(event) => {
              const moved = event.currentTarget.valueAsNumber;
              const previous = lastSliderPositionRef.current ?? moved;
              let next = moved;
              let passed = false;
              for (const tick of PLAYBACK_RATE_SLIDER_TICKS) {
                const at = playbackRateToSliderPosition(tick);
                const crossed =
                  (previous < at && moved >= at) ||
                  (previous > at && moved <= at);
                const near = Math.abs(moved - at) <= TICK_PULL_STEPS;
                if (crossed || near) passed = true;
                // A very light pull: right on a number it lands exactly there.
                if (near) next = at;
              }
              lastSliderPositionRef.current = next;
              // A short buzz as the thumb goes over a number.
              if (passed && Math.round(next) !== Math.round(previous)) {
                controller.haptic("tick", 6);
              }
              change(sliderPositionToPlaybackRate(next));
            }}
            // A key moves one step of the speed, as - and + do: moved one
            // slider position, the speed rounded back to where it was.
            onKeyDown={(event) => {
              const step =
                event.key === "ArrowLeft" || event.key === "ArrowDown"
                  ? slower
                  : event.key === "ArrowRight" || event.key === "ArrowUp"
                    ? faster
                    : null;
              if (step === null) return;
              event.preventDefault();
              change(step);
            }}
          />
          <span
            role="none"
            data-playback-rate-ticks=""
            className="absolute inset-x-0 top-0 z-10 h-3.5 touch-none before:absolute before:inset-x-0 before:-top-2 before:bottom-0 before:content-['']"
            onPointerDown={(event) => {
              try {
                event.currentTarget.setPointerCapture?.(event.pointerId);
              } catch {
                // Not a pointer that can be captured: the move is still followed.
              }
              pickTickAt(event.currentTarget, event.clientX);
            }}
            onPointerMove={(event) => {
              if (event.buttons !== 0 || event.pointerType === "touch") {
                pickTickAt(event.currentTarget, event.clientX);
              }
            }}
          >
            {PLAYBACK_RATE_SLIDER_TICKS.map((tick) => {
              const picked = playbackRatesMatch(rate, tick);
              return (
                // A tap on a number sets that speed, and a slide along the
                // row moves between them (the row above handles both).
                <button
                  key={tick}
                  type="button"
                  tabIndex={-1}
                  data-menu-keep-open=""
                  data-playback-rate-tick=""
                  aria-label={`Speed ${formatPlaybackRate(tick)}`}
                  className={classNames(
                    "absolute top-2.5 !h-5 !min-h-0 -translate-x-1/2 cursor-pointer isolate before:absolute before:top-1/2 before:left-1/2 before:-z-10 before:size-6 before:-translate-x-1/2 before:-translate-y-1/2 before:rounded-full before:transition-colors before:duration-150 before:content-[''] hover:before:bg-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_14%,transparent)] px-0.5 pt-0.5 pb-1.5 leading-none tabular-nums transition-[font-size,text-shadow,top] duration-150",
                    // The picked number is a little larger, lifted a little (it grows up,
                    // not down), and glows a little.
                    picked
                      ? "!top-1.5 !text-[0.8125rem] font-semibold text-(--video-player-menu-text) [text-shadow:0_0_6px_color-mix(in_srgb,var(--video-player-menu-text,#fff)_55%,transparent)]"
                      : rate >= tick - 0.001
                        ? "!text-[0.6875rem] text-(--video-player-menu-text)"
                        : "!text-[0.6875rem] text-(--video-player-menu-text-muted)",
                  )}
                  style={{
                    left: tickLeft(tick),
                    // The first label's dot, not its middle, is at the slider's start.
                    ...(tick === PLAYBACK_RATE_SLIDER_TICKS[0]
                      ? { translate: "calc(-50% + 0.3em) 0" }
                      : undefined),
                  }}
                  onClick={() => change(tick)}
                >
                  {tick}
                </button>
              );
            })}
          </span>
        </div>

        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          data-menu-keep-open=""
          data-settings-chip=""
          data-playback-rate-step="faster"
          aria-label={`Faster, ${formatPlaybackRate(faster)}`}
          disabled={rate >= MAX_CUSTOM_PLAYBACK_RATE}
          className={classNames(
            stepButtonClass,
            mobileInteraction && "!size-10 !min-h-0",
          )}
          // A press steps at once and keeps stepping while held; a click with
          // no pointer (from a key) steps once.
          onPointerDown={(event) => {
            if (event.button === 0) startHold(1);
          }}
          onClick={(event) => {
            if (event.detail === 0) stepBy(1);
          }}
        >
          <Plus aria-hidden="true" size={16} weight="bold" />
        </button>
      </div>

      <div
        role="group"
        aria-label="Common speeds"
        className="mt-4 grid grid-cols-3 gap-2"
      >
        {normalizedQuickRates.map((quickRate) => {
          const selected = playbackRatesMatch(quickRate, playbackRate);
          return (
            <button
              key={quickRate}
              type="button"
              role="menuitemradio"
              tabIndex={-1}
              aria-checked={selected}
              // A speed is often tried and changed again, so picking one
              // leaves the menu open, as the slider beside it does.
              data-menu-keep-open=""
              data-settings-chip=""
              className={classNames(
                "h-10 min-w-0 !rounded-[min(var(--video-player-control-radius,9999px),9999px)] px-1 text-sm leading-none font-semibold whitespace-nowrap tabular-nums ring-1 transition-colors duration-150 ring-inset focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--video-player-menu-text)",
                mobileInteraction && "!h-11",
                // Each state names its own text colour: two colour classes
                // on one element leave the winner to the stylesheet's order.
                selected
                  ? "bg-(--video-player-accent) text-(--video-player-accent-contrast) ring-(--video-player-accent)"
                  : "text-(--video-player-menu-text) ring-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_22%,transparent)] hover:bg-[color-mix(in_srgb,var(--video-player-menu-text,#fff)_9%,transparent)]",
              )}
              onClick={() => change(quickRate)}
            >
              {formatPlaybackRate(quickRate)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
