import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { BellRingingIcon as BellRing } from "@phosphor-icons/react/BellRinging";
import { BellSlashIcon as BellSlash } from "@phosphor-icons/react/BellSlash";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CalendarXIcon as CalendarX } from "@phosphor-icons/react/CalendarX";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { GlobeHemisphereWestIcon as Globe } from "@phosphor-icons/react/GlobeHemisphereWest";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { MoonIcon as Moon } from "@phosphor-icons/react/Moon";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { PowerIcon as Power } from "@phosphor-icons/react/Power";
import { QuestionIcon as Question } from "@phosphor-icons/react/Question";
import { SpinnerIcon as Spinner } from "@phosphor-icons/react/Spinner";
import { SunHorizonIcon as SunHorizontal } from "@phosphor-icons/react/SunHorizon";
import { TimerIcon as Timer } from "@phosphor-icons/react/Timer";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { XIcon as X } from "@phosphor-icons/react/X";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  NOTIFICATION_QUIET_HOURS_DURATION_MINUTES,
  type NotificationQuietHoursOverride,
} from "@veolms/contracts";

import { filterChipClassName } from "../components/FilterChips";
import { RadioGroup } from "./SettingsControls";
import { ModalOverlay } from "../components/layers/ModalOverlay";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import { useAuthStore } from "../store/auth.store";
import { ToastNotification } from "../ToastNotification";
import "../styles/features/settings/quiet-hours.css";

/** Minutes in a day. */
const DAY = 1440;
/** The durations the API accepts for a timed override. */
const OVERRIDE_PRESETS = NOTIFICATION_QUIET_HOURS_DURATION_MINUTES;
/** Quick schedule lengths, counted from the start time. */
const SCHEDULE_PRESETS = [30, 60, 120] as const;
/** A daily window at least this long covers most of the day (2/3), which a
 *  subtle warning explains. It never changes the saved schedule. */
const LONG_SCHEDULE_MINUTES = 16 * 60;

/**
 * The loading placeholder every dynamic piece of the card uses while the
 * quiet-hours state is on its way. The same shimmer as the rest of VeoLMS
 * (see `@veolms/analytics-ui`'s `shimmerClass` and ChatSkeletons' `bar`):
 * a muted text-tinted block that gently pulses. `motion-safe:` keeps the
 * pulse off under prefers-reduced-motion, leaving the stable block.
 */
const QHT_SHIMMER =
  "motion-safe:animate-pulse rounded-md bg-[color-mix(in_srgb,var(--text)_8%,transparent)]";

/** The recurring schedule shown in the card (minutes-of-day). */
export interface QuietHoursSchedule {
  start: number;
  end: number;
  enabled: boolean;
}

export type QuietHoursOverride =
  | { type: "timed"; startedAt: number; endsAt: number }
  | { type: "today"; resumeAt: number }
  | null;

export type QuietHoursSaveStatus = "saved" | "saving" | "error";

export interface DailyQuietHoursCardProps {
  schedule: QuietHoursSchedule;
  override: QuietHoursOverride;
  timeZone: string;
  /** The API's effective state right now; null/undefined falls back locally. */
  active?: boolean;
  windowEndsAt?: number | null;
  hasSavedSchedule: boolean;
  saveStatus: QuietHoursSaveStatus;
  saveError: string | null;
  loading?: boolean;
  loadError?: boolean;
  onRetryLoad?: () => void;
  disabled?: boolean;
  onScheduleChange: (schedule: QuietHoursSchedule) => void;
  onSetOverride: (
    override: NotificationQuietHoursOverride,
  ) => Promise<QuietHoursOverride>;
  /** Returns whether the API confirms quiet hours are active again. */
  onRemoveOverride: () => Promise<boolean>;
  /** Returns whether the API confirms the override ended. */
  onOverrideExpired: () => Promise<boolean>;
  onRetrySave?: () => void;
  onRefreshState?: () => void;
  onValidationChange?: (invalid: boolean) => void;
}

/** Minutes since midnight in a wall-clock time zone. */
function nowMinutes(date: Date, timeZone?: string): number {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }).formatToParts(date);
      const read = (type: Intl.DateTimeFormatPartTypes) =>
        Number(parts.find((part) => part.type === type)?.value ?? 0);
      return (
        read("hour") * 60 +
        read("minute") +
        (read("second") + date.getMilliseconds() / 1000) / 60
      );
    } catch {
      // Invalid zone from an API edge case: fall back to device time.
    }
  }
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60;
}

/**
 * Reads a time typed by the learner in the editor. `HH:mm` is accepted in
 * either format (the canonical 24-hour form), and 12-hour mode also accepts
 * `h:mm AM/PM` / `h AM/PM` (the period case-insensitive and optional).
 * Returns minutes since midnight, or NaN when the text is not a time.
 */
function parseEditedTime(value: string, format: TimeFormat): number {
  const text = value.trim();
  const plain = /^(\d{1,2}):(\d{2})$/u.exec(text);
  if (plain) {
    const h = Number(plain[1]);
    const m = Number(plain[2]);
    return h >= 0 && h < 24 && m >= 0 && m < 60 ? h * 60 + m : NaN;
  }
  if (format !== "12h") return NaN;

  const period = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/iu.exec(text);
  if (!period) return NaN;
  const hour12 = Number(period[1]);
  const minute = period[2] === undefined ? 0 : Number(period[2]);
  const marker = period[3]?.toLowerCase();
  if (hour12 < 1 || hour12 > 12 || minute < 0 || minute > 59) return NaN;
  let hour24 = hour12 % 12;
  if (marker === "pm") hour24 += 12;
  return hour24 * 60 + minute;
}

/** How the card shows times: 12-hour with AM/PM, or 24-hour clock. */
export type TimeFormat = "12h" | "24h";

function formatTime(
  minutes: number,
  format: TimeFormat,
  compact = false,
): string {
  const m = ((Math.round(minutes) % DAY) + DAY) % DAY;
  const hour24 = Math.floor(m / 60);
  const mins = m % 60;
  if (format === "24h") {
    return `${String(hour24).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
  }
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour = hour24 % 12 || 12;
  return compact && mins === 0
    ? `${hour} ${period}`
    : `${hour}:${String(mins).padStart(2, "0")} ${period}`;
}

/** The length of the daily window (crosses midnight when end < start). */
function durationBetween(start: number, end: number): number {
  return (((end - start) % DAY) + DAY) % DAY;
}

/** Equal times are an empty window; any nonempty window needs 10+ minutes. */
function validDraftPair(start: number, end: number): boolean {
  return start === end || durationBetween(start, end) >= 10;
}

function formatDuration(minutes: number, short = false): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (short) {
    if (h && m) return `${h}h ${m}m`;
    if (h) return h === 1 ? "1 hour" : `${h} hours`;
    return `${m} min`;
  }
  const parts: string[] = [];
  if (h) parts.push(`${h} ${h === 1 ? "hour" : "hours"}`);
  if (m || !h) parts.push(`${m} ${m === 1 ? "minute" : "minutes"}`);
  return parts.join(" ");
}

/** Whether `date` falls inside the quiet window (crossing midnight ok). */
function isQuietAt(
  date: Date,
  schedule: QuietHoursSchedule,
  timeZone?: string,
): boolean {
  if (!schedule.enabled) return false;
  const minutes = nowMinutes(date, timeZone);
  const { start, end } = schedule;
  if (start === end) return false;
  return start < end
    ? minutes >= start && minutes < end
    : minutes >= start || minutes < end;
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

function formatDateTime(
  timestamp: number,
  format: TimeFormat,
  timeZone: string,
): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: format === "24h" ? "2-digit" : "numeric",
    minute: "2-digit",
    hour12: format === "12h",
    timeZone,
  }).format(new Date(timestamp));
}

/** The shared "muted caption" label under a control or section head. */
function Caption({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5 text-(--text-secondary) text-[0.68rem] font-semibold">
      {children}
    </span>
  );
}

/** The digit faces on a lottery drum: 0-9, repeated three times so a roll
 *  can travel through values and past its target with room to settle. */
const DIGIT_FACES = Array.from({ length: 3 }, (_, cycle) =>
  Array.from({ length: 10 }, (_, digit) => String(digit)),
).flat();

/** The first letter of the period on its drum (A=0, P=1), repeated so a
 *  roll-in, a letter change, and a roll-out stay inside the strip. */
const PERIOD_FIRST_FACES = ["A", "P", "A", "P", "A", "P"];

/** The second letter of the period is always M; the strip is repeated M so
 *  the drum can roll in/out like its partner. */
const PERIOD_SECOND_FACES = ["M", "M", "M", "M"];

interface RollingDrumProps {
  /** Index into `faces` of the value to show. */
  valueIndex: number;
  /** When this key changes the drum rolls; otherwise the face snaps. */
  rollKey: string;
  faces?: readonly string[];
  /** Distinct faces in one cycle of `faces` (default 10 for digits). */
  cycle?: number;
  /** Add one full extra revolution when the face changes. */
  spin?: boolean;
  /** Explicit travel in slots; overrides the computed distance. */
  rollDistance?: number;
  durationMs?: number;
  delayMs?: number;
  /** On first mount, roll from the other face into place (AM/PM appearing
   *  on a format switch). */
  mountRoll?: boolean;
}

/**
 * One lottery-machine drum: a vertical strip of faces in an overflow-hidden
 * window. When its `rollKey` changes it rolls upward from the previous face,
 * travelling through intermediate faces and decelerating into place with a
 * slight settle. Every drum is independent — its own previous value, transform
 * and timing. With `prefers-reduced-motion` the drum snaps instead (final face
 * is always exact).
 */
function RollingDrum({
  valueIndex,
  rollKey,
  faces = DIGIT_FACES,
  cycle = 10,
  spin = false,
  rollDistance,
  durationMs = 650,
  delayMs = 0,
  mountRoll = false,
}: RollingDrumProps) {
  const prevKeyRef = useRef(rollKey);
  const prevValueRef = useRef(valueIndex);
  // Survives StrictMode's setup → cleanup → setup cycle so a mount roll always
  // re-arms its settle timer instead of being left with a live transition.
  const mountPendingRef = useRef(mountRoll);
  const settleTimerRef = useRef<number | null>(null);
  // Read the latest travel/timing inside the effect without making unrelated
  // re-renders cancel a roll that is in flight.
  const rollParamsRef = useRef({
    rollDistance,
    cycle,
    spin,
    durationMs,
    delayMs,
  });
  rollParamsRef.current = { rollDistance, cycle, spin, durationMs, delayMs };
  // A mount roll parks the drum one face behind its target so it can roll in
  // (used by AM/PM when it appears on a format switch).
  const [offset, setOffset] = useState(() =>
    mountRoll ? valueIndex + 1 : valueIndex,
  );
  const [rolling, setRolling] = useState(false);

  useEffect(() => {
    const params = rollParamsRef.current;
    const rollDuration = params.durationMs;
    const rollDelay = params.delayMs;

    if (mountPendingRef.current) {
      // The strip is parked one face behind (initial state); roll it into
      // the correct face now.
      setRolling(true);
      setOffset(valueIndex);
      const timer = window.setTimeout(
        () => {
          mountPendingRef.current = false;
          setRolling(false);
        },
        rollDuration + rollDelay + 40,
      );
      return () => window.clearTimeout(timer);
    }

    const keyChanged = rollKey !== prevKeyRef.current;
    const from = prevValueRef.current;
    prevKeyRef.current = rollKey;
    prevValueRef.current = valueIndex;

    if (!keyChanged) {
      // A steady update (e.g. the live clock ticking without changing this
      // face): snap only if the face actually changed. Otherwise a re-render
      // must NOT cancel a roll that is still running.
      if (valueIndex !== from) {
        setOffset(valueIndex);
        setRolling(false);
      }
      return;
    }

    const base =
      (((valueIndex - from) % params.cycle) + params.cycle) % params.cycle;
    const travel =
      params.rollDistance ??
      (base === 0 ? 0 : base + (params.spin ? params.cycle : 0));

    if (travel <= 0) {
      setOffset(valueIndex);
      setRolling(false);
      return;
    }

    // Roll upward. The strip must first paint at `from` with no transition,
    // then on the NEXT frame move to `from + travel` with the transition,
    // or the browser batches both into one render and nothing animates.
    setRolling(false);
    setOffset(from);

    const raf = window.requestAnimationFrame(() => {
      setRolling(true);
      setOffset(from + travel);

      // Once the roll settles, park the strip exactly on the target face so
      // the next roll starts from the right place (same face modulo the
      // cycle, so this snap is invisible).
      settleTimerRef.current = window.setTimeout(
        () => {
          setRolling(false);
          setOffset(valueIndex);
        },
        rollDuration + rollDelay + 40,
      );
    });

    return () => {
      window.cancelAnimationFrame(raf);
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
    // Only a roll-key or face change retriggers; travel/timing are read via
    // rollParamsRef, so they intentionally are not dependencies.
  }, [rollKey, valueIndex, mountRoll]);

  return (
    <span
      className="qht-drum select-none"
      aria-hidden="true"
      style={{
        display: "inline-block",
        overflow: "hidden",
        height: "1em",
        lineHeight: 1,
        verticalAlign: "baseline",
      }}
    >
      <span
        className="qht-drum__strip"
        style={{
          display: "block",
          transform: `translateY(${-offset}em)`,
          transition: rolling
            ? `transform ${durationMs}ms cubic-bezier(0.22, 1.36, 0.36, 1) ${delayMs}ms`
            : "none",
        }}
      >
        {faces.map((face, index) => (
          <span
            key={index}
            style={{
              display: "block",
              height: "1em",
              lineHeight: 1,
              whiteSpace: "nowrap",
            }}
          >
            {face}
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * The AM/PM indicator as two independent letter drums (A/P and M). It rolls
 * in with a stagger when the 12-hour format is chosen and rolls out (spinning
 * up while fading) when the 24-hour format replaces it — never vanishing
 * instantly.
 */
function PeriodIndicator({ period }: { period: "AM" | "PM" | null }) {
  const [phase, setPhase] = useState<"shown" | "exiting" | "hidden">(() =>
    period ? "shown" : "hidden",
  );
  const [entrySession, setEntrySession] = useState(0);
  const wasShownRef = useRef(period !== null);
  // Remember the last period so the exit roll keeps the right letter (P, not
  // a forced default) while `period` has already become null.
  const lastPeriodRef = useRef<"AM" | "PM">(period ?? "AM");
  if (period) lastPeriodRef.current = period;

  useEffect(() => {
    const isShown = period !== null;
    const wasShown = wasShownRef.current;
    wasShownRef.current = isShown;

    if (isShown) {
      // A fresh entry remounts the drums so both roll in (mountRoll).
      if (!wasShown) setEntrySession((session) => session + 1);
      setPhase("shown");
      return;
    }
    if (wasShown) {
      setPhase("exiting");
      const timer = window.setTimeout(() => setPhase("hidden"), 520);
      return () => window.clearTimeout(timer);
    }
  }, [period]);

  if (phase === "hidden") return null;

  const exiting = phase === "exiting";
  const resolvedPeriod = exiting
    ? lastPeriodRef.current
    : (period ?? lastPeriodRef.current);
  const firstIndex = resolvedPeriod === "PM" ? 1 : 0;

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "baseline",
        marginLeft: "0.35em",
        opacity: exiting ? 0 : 1,
        transition: "opacity 240ms ease-out",
      }}
    >
      <RollingDrum
        key={`${entrySession}-a`}
        valueIndex={firstIndex}
        rollKey={exiting ? "__period_exit__" : `period:${resolvedPeriod}`}
        rollDistance={exiting ? 2 : undefined}
        faces={PERIOD_FIRST_FACES}
        cycle={2}
        spin
        delayMs={0}
        durationMs={exiting ? 420 : 500}
        mountRoll
      />
      <RollingDrum
        key={`${entrySession}-m`}
        valueIndex={0}
        rollKey={exiting ? "__period_exit__" : "period-m"}
        rollDistance={exiting ? 2 : 0}
        faces={PERIOD_SECOND_FACES}
        cycle={1}
        delayMs={exiting ? 60 : 80}
        durationMs={exiting ? 360 : 500}
        mountRoll
      />
    </span>
  );
}

/**
 * A time rendered as independent lottery drums: `HH:MM` (colon static) plus
 * an AM/PM indicator in 12-hour mode. Each drum rolls independently with a
 * per-position stagger whenever its own digit changes — hours, minutes, or
 * the format switch:
 * - The **hour** drums roll when the format switches *or* the hour value
 *   changes (a manual edit or a box drag), spinning through intermediate
 *   digits.
 * - The **minute** drums roll the same way when the minute value changes
 *   (manual edit or box drag), and stay put when it does not.
 * - The **colon** never animates.
 * - The **AM/PM** indicator rolls in letter by letter when 12-hour is chosen
 *   and rolls out when 24-hour replaces it.
 */
function RollingTime({
  minutes,
  format,
  fontClass = "text-(--text) text-[clamp(2.1rem,3.1vw,3rem)] font-extrabold tracking-[-0.03em] leading-none",
  className,
}: {
  minutes: number;
  format: TimeFormat;
  /** The font/size styling applied to the whole time (defaults to the big
   *  schedule-summary look). */
  fontClass?: string;
  className?: string;
}) {
  // HH is always two digits in both formats, so the drum count is identical
  // between them (no layout shift on switch).
  const m = ((Math.round(minutes) % DAY) + DAY) % DAY;
  const hour24 = Math.floor(m / 60);
  const mins = m % 60;
  const hour12 = hour24 % 12 || 12;
  const h = format === "24h" ? hour24 : hour12;
  const hDigits = [Math.floor(h / 10), h % 10];
  const mDigits = [Math.floor(mins / 10), mins % 10];
  const period = format === "12h" ? (hour24 >= 12 ? "PM" : "AM") : null;

  // Every digit drum rolls independently when its own value changes; the
  // colon is static chrome between the hour and minute drums.
  const hourRollKey = `${format}:${h}`;
  const minutesRollKey = `${mins}`;

  return (
    <span
      className={cn(fontClass, className ?? "inline-flex items-baseline")}
      style={{
        display: "inline-flex",
        alignItems: "baseline",
        position: "relative",
      }}
    >
      <span
        aria-hidden="true"
        className="inline-flex items-baseline select-none"
        style={{ display: "inline-flex", alignItems: "baseline" }}
      >
        {[0, 1].map((index) => (
          <RollingDrum
            key={index}
            valueIndex={hDigits[index]!}
            rollKey={hourRollKey}
            spin
            delayMs={index * 45}
            durationMs={700 + index * 70}
          />
        ))}
        <span
          className="text-(--muted)"
          style={{
            width: "0.32em",
            display: "inline-block",
            textAlign: "center",
          }}
        >
          :
        </span>
        {[0, 1].map((index) => (
          <RollingDrum
            key={`m${index}`}
            valueIndex={mDigits[index]!}
            rollKey={minutesRollKey}
            delayMs={index * 45}
            durationMs={700 + index * 70}
          />
        ))}
        <PeriodIndicator period={period} />
      </span>
      {/*
        A transparent, selectable copy of the real time sits over the drums.
        The animated faces are decorative and non-selectable, so copying the
        clock yields "10:00 PM" instead of every face on every strip, and
        assistive tech reads one clean time instead of a stack of digits.
      */}
      <span
        className="absolute inset-0 whitespace-nowrap"
        style={{ color: "transparent" }}
      >
        {formatTime(minutes, format)}
      </span>
    </span>
  );
}

/**
 * Daily quiet hours. NotificationSettings owns the API-backed schedule and
 * temporary override; this card renders the summary, a 24-hour preview, the
 * editor and the overrides, and reports every change back up through props.
 */
export default function DailyQuietHoursCard({
  schedule,
  override,
  timeZone,
  active,
  windowEndsAt = null,
  hasSavedSchedule,
  saveStatus,
  saveError,
  loading = false,
  loadError = false,
  onRetryLoad,
  disabled = false,
  onScheduleChange,
  onSetOverride,
  onRemoveOverride,
  onOverrideExpired,
  onRetrySave,
  onRefreshState,
  onValidationChange,
}: DailyQuietHoursCardProps) {
  const accountId = useAuthStore((state) => state.user?.id ?? null);
  const accountIdRef = useRef(accountId);
  const [timeFormat, setTimeFormat] = useState<TimeFormat>("12h");
  const [now, setNow] = useState(() => new Date());
  const [editing, setEditing] = useState(false);
  const [startDraft, setStartDraft] = useState("22:00");
  const [endDraft, setEndDraft] = useState("07:00");
  // Canonical minute drafts are kept separately from the raw text so a
  // format switch, preset or drag always has a valid time to format, even
  // while a field holds an incomplete or invalid typing draft.
  const [startDraftMinutes, setStartDraftMinutes] = useState<number | null>(
    null,
  );
  const [endDraftMinutes, setEndDraftMinutes] = useState<number | null>(null);
  // Which fields the learner has changed in this editing session. Untouched
  // fields follow the latest schedule value instead of the stale snapshot
  // taken when the editor opened.
  const [startEdited, setStartEdited] = useState(false);
  const [endEdited, setEndEdited] = useState(false);
  const [startInvalid, setStartInvalid] = useState(false);
  const [endInvalid, setEndInvalid] = useState(false);
  const [durationInvalid, setDurationInvalid] = useState(false);
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [isTodayDialogOpen, setIsTodayDialogOpen] = useState(false);
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [notice, setNotice] = useState<ToastMessageState>(null);
  const lastSaveErrorRef = useRef<string | null>(null);
  const startInputId = useId();
  const endInputId = useId();
  const startErrorId = useId();
  const endErrorId = useId();
  const durationErrorId = useId();
  const expiryTimerRef = useRef<number | null>(null);
  const expiryInFlightRef = useRef(false);
  const expiryAttemptRef = useRef(0);
  const [expiryRefreshTick, setExpiryRefreshTick] = useState(0);

  function commitSchedule(start: number, end: number) {
    if (disabled) return;
    onScheduleChange({ ...schedule, start, end });
  }

  function resizeSchedule(start: number, end: number) {
    if (editing) {
      setStartDraft(formatTime(start, timeFormat));
      setEndDraft(formatTime(end, timeFormat));
      setStartEdited(false);
      setEndEdited(false);
    }
    setStartDraftMinutes(start);
    setEndDraftMinutes(end);
    setStartInvalid(false);
    setEndInvalid(false);
    setDurationInvalid(false);
    commitSchedule(start, end);
  }

  // The editor belongs to one authenticated account. When the account changes,
  // reset drafts, dialogs and notices so nothing from the previous account is
  // shown or saved for the next one.
  useEffect(() => {
    if (accountIdRef.current === accountId) return;
    accountIdRef.current = accountId;
    setEditing(false);
    setStartDraft("22:00");
    setEndDraft("07:00");
    setStartDraftMinutes(null);
    setEndDraftMinutes(null);
    setStartEdited(false);
    setEndEdited(false);
    setStartInvalid(false);
    setEndInvalid(false);
    setDurationInvalid(false);
    if (expiryTimerRef.current !== null) {
      window.clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }
    expiryAttemptRef.current = 0;
    expiryInFlightRef.current = false;
    setIsInfoOpen(false);
    setIsTodayDialogOpen(false);
    setOverrideBusy(false);
    setNotice(null);
    lastSaveErrorRef.current = null;
  }, [accountId]);

  // A live clock: the "now" marker and any timed override countdown move.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // An autosave failure is reported even when the editor is closed.
  useEffect(() => {
    if (saveStatus === "error" && saveError) {
      if (lastSaveErrorRef.current !== saveError) {
        lastSaveErrorRef.current = saveError;
        setNotice({
          title: "Couldn’t save quiet hours",
          message: saveError,
          type: "error",
        });
      }
      return;
    }
    lastSaveErrorRef.current = null;
  }, [saveStatus, saveError]);

  const wallClockQuiet = schedule.enabled && isQuietAt(now, schedule, timeZone);
  const currentMinute = nowMinutes(now, timeZone);
  const hasOverride = override !== null;
  // Prefer the API's effective state when it is available; the local clock
  // check remains the preview for the schedule card and overrides.
  const quietNow =
    schedule.enabled && !hasOverride && (active ?? wallClockQuiet);
  const hasInvalidDraft =
    editing && (startInvalid || endInvalid || durationInvalid);
  const startDescribedBy =
    [
      startInvalid ? startErrorId : null,
      durationInvalid ? durationErrorId : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const endDescribedBy =
    [endInvalid ? endErrorId : null, durationInvalid ? durationErrorId : null]
      .filter(Boolean)
      .join(" ") || undefined;
  const overnight = schedule.start > schedule.end;
  const duration = durationBetween(schedule.start, schedule.end);
  const draftStartMinutes = startEdited ? startDraftMinutes : schedule.start;
  const draftEndMinutes = endEdited ? endDraftMinutes : schedule.end;
  const draftDuration =
    draftStartMinutes !== null && draftEndMinutes !== null
      ? durationBetween(draftStartMinutes, draftEndMinutes)
      : duration;
  const customHours = Math.floor(draftDuration / 60);
  const customMinutes = draftDuration % 60;

  useEffect(() => {
    onValidationChange?.(hasInvalidDraft);
  }, [hasInvalidDraft, onValidationChange]);

  const remainingMs =
    override?.type === "timed"
      ? Math.max(0, override.endsAt - now.getTime())
      : override?.type === "today"
        ? Math.max(0, override.resumeAt - now.getTime())
        : 0;

  // Refresh the effective state at schedule boundaries (both wall-clock
  // edges and the API's absolute window end, including DST fall-back).
  const wallClockQuietRef = useRef(wallClockQuiet);
  useEffect(() => {
    if (wallClockQuietRef.current === wallClockQuiet) return;
    wallClockQuietRef.current = wallClockQuiet;
    if (schedule.enabled && !override) onRefreshState?.();
  }, [wallClockQuiet, schedule.enabled, override, onRefreshState]);

  // Retry at a bounded cadence while the API still reports active past its
  // window end: a same-`windowEndsAt` active answer must not silence later
  // boundary checks (the device can reach the boundary before the server).
  const pastReportedWindowEnd =
    schedule.enabled &&
    !hasOverride &&
    active === true &&
    windowEndsAt !== null &&
    now.getTime() >= windowEndsAt;
  const refreshedWindowEndRef = useRef<number | null>(null);
  useEffect(() => {
    if (!pastReportedWindowEnd || windowEndsAt === null) {
      refreshedWindowEndRef.current = null;
      return;
    }
    if (refreshedWindowEndRef.current !== windowEndsAt) {
      refreshedWindowEndRef.current = windowEndsAt;
      onRefreshState?.();
    }
    const timer = window.setInterval(() => onRefreshState?.(), 30_000);
    return () => window.clearInterval(timer);
  }, [pastReportedWindowEnd, windowEndsAt, onRefreshState]);

  // If the device clock is ahead of the server, the start-boundary refresh
  // can run while the API still reports inactive. Recheck on a bounded
  // cadence while the card is visible so the API remains authoritative once
  // the server reaches the window start.
  useEffect(() => {
    if (!schedule.enabled || override || !wallClockQuiet || active !== false) {
      return;
    }
    const timer = window.setInterval(() => onRefreshState?.(), 30_000);
    return () => window.clearInterval(timer);
  }, [schedule.enabled, override, wallClockQuiet, active, onRefreshState]);

  useEffect(
    () => () => {
      if (expiryTimerRef.current !== null) {
        window.clearTimeout(expiryTimerRef.current);
        expiryTimerRef.current = null;
      }
    },
    [],
  );

  // When an override ends, ask the API to confirm before announcing it and
  // retry with bounded backoff until confirmed.
  useEffect(() => {
    if (!override || remainingMs > 0) {
      if (!override) {
        if (expiryTimerRef.current !== null) {
          window.clearTimeout(expiryTimerRef.current);
          expiryTimerRef.current = null;
        }
        expiryAttemptRef.current = 0;
      }
      return;
    }
    if (expiryInFlightRef.current) return;
    const requestAccountId = accountIdRef.current;
    expiryInFlightRef.current = true;
    const scheduleRetry = () => {
      expiryAttemptRef.current = Math.min(expiryAttemptRef.current + 1, 12);
      const delay = Math.min(5000 * expiryAttemptRef.current, 60_000);
      if (expiryTimerRef.current !== null) {
        window.clearTimeout(expiryTimerRef.current);
      }
      expiryTimerRef.current = window.setTimeout(() => {
        expiryTimerRef.current = null;
        setExpiryRefreshTick((tick) => tick + 1);
      }, delay);
    };
    void onOverrideExpired()
      .then((confirmed) => {
        if (accountIdRef.current !== requestAccountId) return;
        if (confirmed) {
          expiryAttemptRef.current = 0;
          setNotice({
            title: "Quiet hours resumed",
            message: "Your recurring daily schedule is effective again.",
            type: "info",
          });
        } else {
          scheduleRetry();
        }
      })
      .catch(() => {
        if (accountIdRef.current !== requestAccountId) return;
        scheduleRetry();
      })
      .finally(() => {
        expiryInFlightRef.current = false;
      });
  }, [override, remainingMs, expiryRefreshTick, onOverrideExpired]);

  // == Actions == //

  function toggleEnabled(enabled: boolean) {
    if (disabled) return;
    onScheduleChange({ ...schedule, enabled });
  }

  // Keep untouched draft fields in step with the latest schedule (for
  // example after a boundary refresh while the editor is open).
  useEffect(() => {
    if (!editing) return;
    if (!startEdited) {
      setStartDraft(formatTime(schedule.start, timeFormat));
      setStartDraftMinutes(schedule.start);
      setStartInvalid(false);
    }
    if (!endEdited) {
      setEndDraft(formatTime(schedule.end, timeFormat));
      setEndDraftMinutes(schedule.end);
      setEndInvalid(false);
    }
  }, [
    editing,
    schedule.start,
    schedule.end,
    timeFormat,
    startEdited,
    endEdited,
  ]);

  function beginEditing() {
    setStartDraft(formatTime(schedule.start, timeFormat));
    setEndDraft(formatTime(schedule.end, timeFormat));
    setStartDraftMinutes(schedule.start);
    setEndDraftMinutes(schedule.end);
    setStartEdited(false);
    setEndEdited(false);
    setStartInvalid(false);
    setEndInvalid(false);
    setDurationInvalid(false);
    setEditing(true);
  }

  function changeTimeFormat(next: TimeFormat) {
    if (next === timeFormat) return;
    setTimeFormat(next);
    if (!editing) return;
    if (!startInvalid && startDraftMinutes !== null) {
      setStartDraft(formatTime(startDraftMinutes, next));
    }
    if (!endInvalid && endDraftMinutes !== null) {
      setEndDraft(formatTime(endDraftMinutes, next));
    }
  }

  /** Validates a draft field while typing; the commit happens on blur/Enter. */
  function updateStart(value: string) {
    setStartDraft(value);
    setStartEdited(true);
    const start = parseEditedTime(value, timeFormat);
    if (Number.isNaN(start)) {
      setStartInvalid(true);
      setDurationInvalid(false);
      return;
    }
    setStartDraftMinutes(start);
    setStartInvalid(false);
    const end = endEdited
      ? parseEditedTime(endDraft, timeFormat)
      : schedule.end;
    if (Number.isNaN(end)) {
      setDurationInvalid(false);
      return;
    }
    setDurationInvalid(!validDraftPair(start, end));
  }

  function updateEnd(value: string) {
    setEndDraft(value);
    setEndEdited(true);
    const end = parseEditedTime(value, timeFormat);
    if (Number.isNaN(end)) {
      setEndInvalid(true);
      setDurationInvalid(false);
      return;
    }
    setEndDraftMinutes(end);
    setEndInvalid(false);
    const start = startEdited
      ? parseEditedTime(startDraft, timeFormat)
      : schedule.start;
    if (Number.isNaN(start)) {
      setDurationInvalid(false);
      return;
    }
    setDurationInvalid(!validDraftPair(start, end));
  }

  /**
   * Commits the edited field on blur or Enter. Untouched blurs write
   * nothing, and the untouched opposite edge comes from the latest schedule.
   */
  function normalizeStartDraft() {
    if (!startEdited) return;
    const start = parseEditedTime(startDraft, timeFormat);
    if (Number.isNaN(start)) {
      setStartInvalid(true);
      return;
    }
    const end = endEdited
      ? parseEditedTime(endDraft, timeFormat)
      : schedule.end;
    if (Number.isNaN(end)) {
      setDurationInvalid(false);
      return;
    }
    const valid = validDraftPair(start, end);
    setStartDraftMinutes(start);
    setStartDraft(formatTime(start, timeFormat));
    setEndDraftMinutes(end);
    setEndDraft(formatTime(end, timeFormat));
    setStartInvalid(false);
    setEndInvalid(false);
    setDurationInvalid(!valid);
    if (valid) {
      setStartEdited(false);
      setEndEdited(false);
      commitSchedule(start, end);
    }
  }

  function normalizeEndDraft() {
    if (!endEdited) return;
    const end = parseEditedTime(endDraft, timeFormat);
    if (Number.isNaN(end)) {
      setEndInvalid(true);
      return;
    }
    const start = startEdited
      ? parseEditedTime(startDraft, timeFormat)
      : schedule.start;
    if (Number.isNaN(start)) {
      setDurationInvalid(false);
      return;
    }
    const valid = validDraftPair(start, end);
    setStartDraftMinutes(start);
    setStartDraft(formatTime(start, timeFormat));
    setEndDraftMinutes(end);
    setEndDraft(formatTime(end, timeFormat));
    setStartInvalid(false);
    setEndInvalid(false);
    setDurationInvalid(!valid);
    if (valid) {
      setStartEdited(false);
      setEndEdited(false);
      commitSchedule(start, end);
    }
  }

  function applyScheduleDuration(totalMinutes: number) {
    const parsedStart = parseEditedTime(startDraft, timeFormat);
    const start = startEdited
      ? Number.isNaN(parsedStart)
        ? startDraftMinutes
        : parsedStart
      : schedule.start;
    if (start === null) return;
    // A real quiet window is at least 10 minutes; equal start/end (an empty
    // interval) is set by typing the same time in both fields, never here.
    const clamped = Math.min(Math.max(Math.round(totalMinutes), 10), DAY - 1);
    const end = (((start + clamped) % DAY) + DAY) % DAY;
    setStartDraft(formatTime(start, timeFormat));
    setEndDraft(formatTime(end, timeFormat));
    setStartDraftMinutes(start);
    setEndDraftMinutes(end);
    setStartEdited(false);
    setEndEdited(false);
    setStartInvalid(false);
    setEndInvalid(false);
    setDurationInvalid(false);
    commitSchedule(start, end);
  }

  async function startTimedOverride(
    minutes: (typeof OVERRIDE_PRESETS)[number],
  ) {
    if (!schedule.enabled || disabled || overrideBusy) return;
    const requestAccountId = accountIdRef.current;
    setOverrideBusy(true);
    try {
      await onSetOverride({ kind: "duration", durationMinutes: minutes });
      if (accountIdRef.current !== requestAccountId) return;
      setNotice({
        title: "Quiet hours temporarily ignored",
        message: `Normal schedule resumes in ${formatDuration(minutes, true)}. Your saved times are unchanged.`,
        type: "warning",
      });
    } catch (error) {
      if (accountIdRef.current !== requestAccountId) return;
      setNotice({
        title: "Could not ignore quiet hours",
        message: getApiError(error).message,
        type: "error",
      });
    } finally {
      if (accountIdRef.current === requestAccountId) setOverrideBusy(false);
    }
  }

  async function extendTimedOverride(
    minutes: (typeof OVERRIDE_PRESETS)[number],
  ) {
    if (!schedule.enabled || disabled || overrideBusy) return;
    const requestAccountId = accountIdRef.current;
    setOverrideBusy(true);
    try {
      const applied = await onSetOverride({
        kind: "duration",
        durationMinutes: minutes,
      });
      if (accountIdRef.current !== requestAccountId) return;
      const endsAt =
        applied?.type === "timed"
          ? applied.endsAt
          : Date.now() + minutes * 60_000;
      setNotice({
        title: "Quiet hours extended",
        message: `Normal schedule resumes ${formatDateTime(endsAt, timeFormat, timeZone)}. Your saved times are unchanged.`,
        type: "warning",
      });
    } catch (error) {
      if (accountIdRef.current !== requestAccountId) return;
      setNotice({
        title: "Could not extend quiet hours",
        message: getApiError(error).message,
        type: "error",
      });
    } finally {
      if (accountIdRef.current === requestAccountId) setOverrideBusy(false);
    }
  }

  async function confirmTodayOverride() {
    if (!schedule.enabled || disabled || overrideBusy) return;
    const requestAccountId = accountIdRef.current;
    setOverrideBusy(true);
    try {
      const applied = await onSetOverride({ kind: "today" });
      if (accountIdRef.current !== requestAccountId) return;
      setIsTodayDialogOpen(false);
      const resumeAt =
        applied?.type === "today" ? applied.resumeAt : Date.now();
      setNotice({
        title: "Today’s quiet hours skipped",
        message: `Your recurring schedule resumes ${formatDateTime(resumeAt, timeFormat, timeZone)}.`,
        type: "warning",
      });
    } catch (error) {
      if (accountIdRef.current !== requestAccountId) return;
      setNotice({
        title: "Could not skip quiet hours today",
        message: getApiError(error).message,
        type: "error",
      });
    } finally {
      if (accountIdRef.current === requestAccountId) setOverrideBusy(false);
    }
  }

  async function resumeQuietHours() {
    if (disabled || overrideBusy) return;
    const requestAccountId = accountIdRef.current;
    setOverrideBusy(true);
    try {
      const activeNow = await onRemoveOverride();
      if (accountIdRef.current !== requestAccountId) return;
      setNotice({
        title: "Quiet hours resumed",
        message: activeNow
          ? "Your saved daily quiet-hours window is active now."
          : "Your saved daily schedule will begin at its usual time.",
        type: "info",
      });
    } catch (error) {
      if (accountIdRef.current !== requestAccountId) return;
      setNotice({
        title: "Could not resume quiet hours",
        message: getApiError(error).message,
        type: "error",
      });
    } finally {
      if (accountIdRef.current === requestAccountId) setOverrideBusy(false);
    }
  }

  if (loading) {
    return (
      <div
        className="space-y-4"
        aria-busy="true"
        aria-label="Loading quiet hours"
      >
        <div className="grid gap-x-7 gap-y-5 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div className="min-w-0">
            {/* Status badge */}
            <div className="mb-3">
              <span
                className={`${QHT_SHIMMER} block h-6.5 w-32 rounded-full`}
              />
            </div>
            {/* Large start → end times */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className={`${QHT_SHIMMER} h-12 w-28 rounded-lg`} />
              <span className={`${QHT_SHIMMER} h-4 w-4 rounded-full`} />
              <span className={`${QHT_SHIMMER} h-12 w-28 rounded-lg`} />
            </div>
            {/* Metadata: duration, cadence, timezone */}
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
              <span className={`${QHT_SHIMMER} h-3.5 w-20`} />
              <span className={`${QHT_SHIMMER} h-3.5 w-16`} />
              <span className={`${QHT_SHIMMER} h-3.5 w-24`} />
            </div>
            {/* Description */}
            <span className={`${QHT_SHIMMER} mt-3 block h-3.5 w-4/5`} />
            <span className={`${QHT_SHIMMER} mt-2 block h-3.5 w-3/5`} />
            {/* Edit button */}
            <span
              className={`${QHT_SHIMMER} mt-4 block h-9 w-28 rounded-[10px]`}
            />
          </div>

          <div className="qht-panel min-w-0">
            {/* Panel heading + time-format selector + clock */}
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className={`${QHT_SHIMMER} block h-4 w-40`} />
                <div className="mt-2 flex gap-1">
                  <span className={`${QHT_SHIMMER} h-7 w-16 rounded-full`} />
                  <span className={`${QHT_SHIMMER} h-7 w-16 rounded-full`} />
                </div>
              </div>
              <span className={`${QHT_SHIMMER} h-4 w-32`} />
            </div>
            {/* 24-hour timeline */}
            <span className={`${QHT_SHIMMER} block h-10 w-full`} />
            {/* Axis labels */}
            <div className="mt-4 flex justify-between">
              {Array.from({ length: 5 }, (_, index) => (
                <span key={index} className={`${QHT_SHIMMER} h-2 w-8`} />
              ))}
            </div>
            {/* Legend */}
            <div className="mt-3.5 flex flex-wrap items-center gap-4">
              <span className={`${QHT_SHIMMER} h-3 w-20`} />
              <span className={`${QHT_SHIMMER} h-3 w-28`} />
              <span className={`${QHT_SHIMMER} h-3 w-12`} />
            </div>
          </div>
        </div>

        {/* Temporarily ignore quiet hours */}
        <div className="border-t border-[color-mix(in_srgb,var(--surface-strong)_50%,transparent)] pt-3.5">
          <div className="flex items-start gap-2.5">
            <span className={`${QHT_SHIMMER} size-5 shrink-0`} />
            <div className="min-w-0 flex-1">
              <span className={`${QHT_SHIMMER} block h-4 w-44`} />
              <span
                className={`${QHT_SHIMMER} mt-1.5 block h-3 w-64 max-w-full`}
              />
            </div>
            <span className={`${QHT_SHIMMER} size-7 shrink-0`} />
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--surface-strong)_62%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_30%,transparent)] p-3.5">
              <span className={`${QHT_SHIMMER} block h-3 w-32`} />
              <span
                className={`${QHT_SHIMMER} mt-2.5 block h-9 w-40 rounded-full`}
              />
              <span
                className={`${QHT_SHIMMER} mt-2 block h-3 w-56 max-w-full`}
              />
            </div>
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--surface-strong)_62%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_30%,transparent)] p-3.5">
              <span className={`${QHT_SHIMMER} block h-3 w-36`} />
              <div className="mt-2.5 flex flex-wrap gap-2">
                {Array.from({ length: 4 }, (_, index) => (
                  <span
                    key={index}
                    className={`${QHT_SHIMMER} h-8 w-16 rounded-full`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-xl bg-(--surface-soft) p-4 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--surface-strong)_70%,transparent)]"
      >
        <WarningCircle
          size={18}
          weight="bold"
          className="size-4.5 shrink-0 text-red-400"
          aria-hidden="true"
        />
        <div className="min-w-0 flex-1">
          <strong className="block text-(--text) text-[0.84rem] font-bold">
            Couldn’t load quiet hours
          </strong>
          <p className="mt-0.5 text-(--muted) text-[0.76rem]">
            Check your connection and try again.
          </p>
        </div>
        {onRetryLoad ? (
          <button
            type="button"
            className="settings-action"
            onClick={onRetryLoad}
          >
            Try again
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!schedule.enabled ? (
        <div className="flex items-center gap-3 rounded-xl bg-(--surface-soft) p-3.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--surface-strong)_70%,transparent)]">
          <BellSlash
            size={18}
            className="size-4.5 text-(--muted)"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <strong className="block text-(--text) text-[0.84rem] font-bold">
              Quiet hours are not being applied
            </strong>
            <p className="mt-0.5 text-(--muted) text-[0.76rem]">
              {hasSavedSchedule
                ? "Your saved daily schedule is kept and will be ready when you turn it back on."
                : "Turn it on to start a daily quiet-hours window that you can adjust."}
            </p>
          </div>
          <button
            type="button"
            className="settings-action"
            disabled={disabled}
            onClick={() => toggleEnabled(true)}
          >
            <Power size={15} aria-hidden="true" /> Enable schedule
          </button>
        </div>
      ) : null}

      {saveStatus === "error" && onRetrySave ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl bg-[color-mix(in_srgb,var(--danger)_9%,var(--surface-strong))] p-3.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--danger)_26%,transparent)]"
        >
          <WarningCircle
            size={18}
            weight="bold"
            className="size-4.5 shrink-0 text-red-400"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <strong className="block text-(--text) text-[0.84rem] font-bold">
              Couldn’t save quiet hours
            </strong>
            <p className="mt-0.5 text-(--muted) text-[0.76rem]">
              {saveError ?? "Check your connection and try again."}
            </p>
          </div>
          <button
            type="button"
            className="settings-action"
            onClick={onRetrySave}
          >
            Retry
          </button>
        </div>
      ) : null}

      <div className="grid gap-x-7 gap-y-5 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center gap-2" role="status">
            <span
              className={cn(
                "inline-flex h-6.5 items-center gap-2 rounded-full px-2.5 text-[0.72rem] font-semibold",
                !schedule.enabled
                  ? "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--muted)"
                  : hasOverride
                    ? "bg-(--accent-soft) text-(--accent-ink)"
                    : quietNow
                      ? "bg-[color-mix(in_srgb,var(--success)_13%,transparent)] text-(--success)"
                      : "bg-(--accent-soft) text-(--text-secondary)",
              )}
            >
              <span
                className={cn(
                  "quiet-hours__dot",
                  !schedule.enabled && "bg-(--muted)",
                  schedule.enabled && hasOverride && "bg-(--accent-ink)",
                  schedule.enabled &&
                    quietNow &&
                    "bg-(--success) quiet-hours__dot--live",
                  schedule.enabled &&
                    !hasOverride &&
                    !quietNow &&
                    "bg-(--accent-ink)",
                )}
                aria-hidden="true"
              />
              {!schedule.enabled
                ? "Schedule disabled"
                : hasOverride
                  ? override?.type === "today"
                    ? "Today’s quiet hours skipped"
                    : "Temporary override active"
                  : quietNow
                    ? "Quiet hours active now"
                    : "Schedule on · not quiet now"}
            </span>
          </div>

          <div
            className="flex flex-wrap items-center gap-x-2 gap-y-1.5"
            aria-label="Daily quiet hours schedule"
          >
            <RollingTime minutes={schedule.start} format={timeFormat} />
            <ArrowRight
              size={20}
              className="text-(--muted)"
              aria-hidden="true"
            />
            <RollingTime minutes={schedule.end} format={timeFormat} />
            {overnight ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-(--accent-soft) px-2 py-0.5 text-[0.65rem] font-bold text-(--accent-ink)">
                <Moon size={11} aria-hidden="true" /> Crosses midnight
              </span>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-(--muted) text-[0.76rem]">
            <span className="inline-flex items-center gap-1.5">
              <Timer size={13} className="text-(--muted)" aria-hidden="true" />
              {formatDuration(duration)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CalendarBlank
                size={13}
                className="text-(--muted)"
                aria-hidden="true"
              />{" "}
              Every day
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Globe size={13} className="text-(--muted)" aria-hidden="true" />{" "}
              {timeZone}
            </span>
          </div>

          {schedule.enabled && duration >= LONG_SCHEDULE_MINUTES ? (
            <p className="mt-3 inline-flex max-w-[44ch] items-start gap-2 rounded-lg bg-[color-mix(in_srgb,var(--danger)_9%,var(--surface-strong))] px-3 py-2 text-[0.74rem] leading-5 text-(--text-secondary)">
              <WarningCircle
                size={14}
                weight="bold"
                className="mt-0.5 shrink-0 text-[color-mix(in_srgb,var(--danger)_85%,var(--text))]"
                aria-hidden="true"
              />
              Quiet hours cover most of the day. Notifications will be
              restricted for about {formatDuration(duration)} — only essential
              updates will get through.
            </p>
          ) : null}

          <p className="mt-3 max-w-[42ch] text-(--muted) text-[0.76rem] leading-5">
            {!schedule.enabled
              ? hasSavedSchedule
                ? "Quiet hours are off. This saved schedule is preserved and is not currently being applied."
                : "Quiet hours are off. Turn them on to start a daily quiet window."
              : hasOverride
                ? "Updates follow your normal delivery preferences during this temporary override. Your recurring schedule is unchanged."
                : quietNow
                  ? "Optional notifications are quiet right now. They return automatically at the end of this window."
                  : "Optional notifications stay quiet during this window. Your saved schedule repeats automatically every day."}
          </p>

          {!editing ? (
            <button
              type="button"
              className="settings-action settings-action--quiet mt-4"
              disabled={disabled}
              onClick={beginEditing}
            >
              <PencilSimple size={15} aria-hidden="true" /> Edit schedule
            </button>
          ) : null}
        </div>

        <div className="qht-panel">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-(--text-secondary) text-[0.8rem] font-bold">
                Today’s 24-hour schedule
              </h4>
              <RadioGroup
                label="Time format"
                className="mt-2 inline-flex items-center gap-0.5 rounded-full border border-[color-mix(in_srgb,var(--surface-strong)_82%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_42%,transparent)] p-0.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={timeFormat === "12h"}
                  tabIndex={timeFormat === "12h" ? 0 : -1}
                  className={cn(
                    filterChipClassName,
                    "min-h-7! rounded-full! px-2.5! py-1! text-[0.7rem]!",
                    timeFormat === "12h" &&
                      "aria-checked:bg-(--accent)! aria-checked:text-(--on-accent)! aria-checked:shadow-[0_1px_2px_rgb(0_0_0/25%)]!",
                  )}
                  onClick={() => changeTimeFormat("12h")}
                >
                  12-hour
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={timeFormat === "24h"}
                  tabIndex={timeFormat === "24h" ? 0 : -1}
                  className={cn(
                    filterChipClassName,
                    "min-h-7! rounded-full! px-2.5! py-1! text-[0.7rem]!",
                    timeFormat === "24h" &&
                      "aria-checked:bg-(--accent)! aria-checked:text-(--on-accent)! aria-checked:shadow-[0_1px_2px_rgb(0_0_0/25%)]!",
                  )}
                  onClick={() => changeTimeFormat("24h")}
                >
                  24-hour
                </button>
              </RadioGroup>
            </div>
            <span className="inline-flex items-center gap-1.5 text-(--muted) text-[0.72rem]">
              <Clock size={13} aria-hidden="true" />
              <RollingTime
                minutes={Math.floor(currentMinute)}
                format={timeFormat}
                fontClass="text-(--text) text-[0.72rem] font-semibold leading-none"
              />{" "}
              · {timeZone}
            </span>
          </div>
          <QuietHoursTimeline
            enabled={schedule.enabled && !disabled}
            start={schedule.start}
            end={schedule.end}
            now={now}
            timeZone={timeZone}
            format={timeFormat}
            onResize={disabled ? undefined : resizeSchedule}
          />
        </div>
      </div>

      {editing ? (
        <div className="space-y-3.5 border-t border-[color-mix(in_srgb,var(--surface-strong)_50%,transparent)] pt-3.5">
          <div>
            <h4 className="text-[0.9rem] font-bold text-(--text)">
              Edit daily schedule
            </h4>
            <p className="mt-0.5 text-(--muted) text-[0.76rem]">
              Adjust either time, or choose a duration to calculate the end
              time.
            </p>
          </div>
          <div className="grid gap-x-6 gap-y-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <label htmlFor={startInputId} className="w-fit cursor-pointer">
                  <Caption>
                    <Moon size={13} aria-hidden="true" /> Start time
                  </Caption>
                </label>
                <input
                  id={startInputId}
                  className={cn(
                    "h-11 w-full rounded-[10px] border border-[color-mix(in_srgb,var(--surface-strong)_72%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_42%,transparent)] px-3 text-(--text) text-[0.95rem] font-bold [color-scheme:dark] transition-[border-color,background-color] hover:border-(--surface-strong) focus:border-(--accent-border) focus:bg-(--surface) focus:outline-none",
                    startInvalid && "border-red-400!",
                  )}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={timeFormat === "24h" ? "22:00" : "10:00 PM"}
                  value={startDraft}
                  disabled={disabled}
                  aria-invalid={startInvalid || durationInvalid}
                  aria-describedby={startDescribedBy}
                  onChange={(event) => updateStart(event.target.value)}
                  onBlur={normalizeStartDraft}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    normalizeStartDraft();
                  }}
                />
                {startInvalid ? (
                  <p
                    id={startErrorId}
                    role="alert"
                    className="text-red-400 text-[0.7rem]"
                  >
                    Enter a valid start time, like{" "}
                    {timeFormat === "24h" ? "22:00" : "10:00 PM"}.
                  </p>
                ) : null}
              </div>
              <div className="grid gap-1.5">
                <label htmlFor={endInputId} className="w-fit cursor-pointer">
                  <Caption>
                    <SunHorizontal size={13} aria-hidden="true" /> End time
                  </Caption>
                </label>
                <input
                  id={endInputId}
                  className={cn(
                    "h-11 w-full rounded-[10px] border border-[color-mix(in_srgb,var(--surface-strong)_72%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_42%,transparent)] px-3 text-(--text) text-[0.95rem] font-bold [color-scheme:dark] transition-[border-color,background-color] hover:border-(--surface-strong) focus:border-(--accent-border) focus:bg-(--surface) focus:outline-none",
                    endInvalid && "border-red-400!",
                  )}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={timeFormat === "24h" ? "07:00" : "7:00 AM"}
                  value={endDraft}
                  disabled={disabled}
                  aria-invalid={endInvalid || durationInvalid}
                  aria-describedby={endDescribedBy}
                  onChange={(event) => updateEnd(event.target.value)}
                  onBlur={normalizeEndDraft}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    normalizeEndDraft();
                  }}
                />
                {endInvalid ? (
                  <p
                    id={endErrorId}
                    role="alert"
                    className="text-red-400 text-[0.7rem]"
                  >
                    Enter a valid end time, like{" "}
                    {timeFormat === "24h" ? "07:00" : "7:00 AM"}.
                  </p>
                ) : null}
              </div>
              {durationInvalid ? (
                <p
                  id={durationErrorId}
                  role="alert"
                  className="text-red-400 text-[0.7rem] sm:col-span-2"
                >
                  Quiet hours must last at least 10 minutes, or start and end at
                  the same time.
                </p>
              ) : null}
            </div>
            <div className="grid gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Caption>Duration</Caption>
                <div
                  className="flex flex-wrap gap-2"
                  aria-label="Quick schedule durations"
                >
                  {SCHEDULE_PRESETS.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      className={cn(filterChipClassName, "cursor-pointer")}
                      disabled={disabled}
                      onClick={() => applyScheduleDuration(minutes)}
                    >
                      {formatDuration(minutes, true)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Caption>Custom duration</Caption>
                <DurationStepper
                  label="Hours"
                  value={customHours}
                  min={0}
                  max={23}
                  step={1}
                  disabled={disabled}
                  onChange={(value) =>
                    applyScheduleDuration(value * 60 + customMinutes)
                  }
                />
                <DurationStepper
                  label="Minutes"
                  value={customMinutes}
                  min={0}
                  max={59}
                  step={5}
                  disabled={disabled}
                  onChange={(value) =>
                    applyScheduleDuration(customHours * 60 + value)
                  }
                />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-[color-mix(in_srgb,var(--surface-strong)_50%,transparent)] pt-3.5">
            <span className="mr-auto inline-flex items-center gap-1.5 text-(--muted) text-[0.72rem]">
              <Info size={13} aria-hidden="true" /> Your temporary override, if
              active, is not changed.
            </span>
            <span
              className="inline-flex items-center gap-1.5 text-[0.72rem] font-semibold"
              role="status"
              aria-live="polite"
            >
              {hasInvalidDraft ? (
                <>
                  <WarningCircle
                    size={14}
                    weight="bold"
                    className="text-red-400"
                    aria-hidden="true"
                  />
                  <span className="text-red-400">Check the times</span>
                </>
              ) : saveStatus === "saving" ? (
                <>
                  <Spinner
                    size={14}
                    weight="bold"
                    className="animate-spin text-(--accent-ink)"
                    aria-hidden="true"
                  />
                  Saving…
                </>
              ) : saveStatus === "error" ? (
                <>
                  <WarningCircle
                    size={14}
                    weight="bold"
                    className="text-red-400"
                    aria-hidden="true"
                  />
                  <span className="text-red-400" title={saveError ?? undefined}>
                    Not saved
                  </span>
                  {onRetrySave ? (
                    <button
                      type="button"
                      className="cursor-pointer font-semibold text-(--accent-ink) underline underline-offset-2"
                      onClick={onRetrySave}
                    >
                      Retry
                    </button>
                  ) : null}
                </>
              ) : (
                <>
                  <Check
                    size={14}
                    weight="bold"
                    className="text-(--success)"
                    aria-hidden="true"
                  />
                  <span className="text-(--text-secondary)">Saved</span>
                </>
              )}
            </span>
            <button
              type="button"
              className="settings-action settings-action--quiet"
              onClick={() => setEditing(false)}
            >
              Done
            </button>
          </div>
        </div>
      ) : null}

      <div className="border-t border-[color-mix(in_srgb,var(--surface-strong)_50%,transparent)] pt-3.5">
        <div className="relative flex items-start gap-2.5">
          <BellRing
            size={17}
            className="mt-0.5 text-(--accent-ink)"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h4 className="text-[0.9rem] font-bold text-(--text)">
              Temporarily ignore quiet hours
            </h4>
            <p className="mt-0.5 text-(--muted) text-[0.76rem]">
              Need updates for a while? Bypass quiet hours without changing your
              saved daily schedule.
            </p>
          </div>
          <div className="relative ml-auto">
            <button
              type="button"
              className="grid size-7 cursor-help place-items-center rounded-lg text-(--muted) hover:bg-(--hover) hover:text-(--text)"
              aria-expanded={isInfoOpen}
              aria-controls="quiet-override-help"
              aria-label="About temporary overrides"
              onClick={() => setIsInfoOpen((open) => !open)}
            >
              <Question size={15} aria-hidden="true" />
            </button>
            <div
              id="quiet-override-help"
              className="qht-tooltip"
              role="tooltip"
              hidden={!isInfoOpen}
            >
              An override only affects the current quiet-hours state. It never
              edits or disables your recurring start and end times.
            </div>
          </div>
        </div>

        {!override ? (
          <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--surface-strong)_62%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_30%,transparent)] p-3.5">
              <Caption>
                <CalendarX size={13} aria-hidden="true" /> Skip this daily
                occurrence
              </Caption>
              <button
                type="button"
                className={cn(filterChipClassName, "mt-2.5 cursor-pointer")}
                disabled={!schedule.enabled || disabled || overrideBusy}
                onClick={() => setIsTodayDialogOpen(true)}
              >
                <CalendarX size={15} aria-hidden="true" /> Ignore for today
              </button>
              <p className="mt-2 text-(--muted) text-[0.72rem] leading-5">
                {schedule.enabled
                  ? "Keeps every other day unchanged. Your normal schedule resumes automatically."
                  : "Enable your daily schedule to use temporary overrides."}
              </p>
            </div>
            <div className="rounded-xl border border-[color-mix(in_srgb,var(--surface-strong)_62%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_30%,transparent)] p-3.5">
              <Caption>
                <Timer size={13} aria-hidden="true" /> Ignore for a set amount
                of time
              </Caption>
              <div
                className="mt-2.5 flex flex-wrap gap-2"
                aria-label="Temporary override durations"
              >
                {OVERRIDE_PRESETS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className={cn(filterChipClassName, "cursor-pointer")}
                    disabled={!schedule.enabled || disabled || overrideBusy}
                    onClick={() => void startTimedOverride(minutes)}
                  >
                    {formatDuration(minutes, true)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div
            className="mt-3.5 rounded-xl bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))] p-4 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_26%,transparent)]"
            role="status"
            aria-live="polite"
          >
            <div className="flex flex-wrap items-start gap-3">
              <div className="grid size-8 place-items-center rounded-[10px] bg-(--accent-soft) text-(--accent-ink)">
                <BellRing size={16} aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <strong className="block text-(--text) text-[0.84rem]">
                  {override.type === "today"
                    ? "Today’s quiet hours are skipped"
                    : "Quiet hours temporarily ignored"}
                </strong>
                <p className="mt-0.5 text-(--muted) text-[0.76rem]">
                  Regular schedule resumes{" "}
                  {formatDateTime(
                    override.type === "timed"
                      ? override.endsAt
                      : override.resumeAt,
                    timeFormat,
                    timeZone,
                  )}
                  . Daily {formatTime(schedule.start, timeFormat)} →{" "}
                  {formatTime(schedule.end, timeFormat)} is unchanged.
                </p>
              </div>
              {override.type === "timed" ? (
                <div className="text-right" aria-hidden="true">
                  <strong className="block text-(--accent-ink) text-[1.4rem] font-extrabold tabular-nums leading-none">
                    {formatCountdown(remainingMs)}
                  </strong>
                  <span className="mt-1 block text-(--muted) text-[0.64rem] font-bold">
                    remaining
                  </span>
                </div>
              ) : null}
            </div>
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              {override.type === "timed" ? (
                <>
                  <span className="text-(--muted) text-[0.72rem]">
                    Extend by
                  </span>
                  {OVERRIDE_PRESETS.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      className={cn(filterChipClassName, "cursor-pointer")}
                      disabled={disabled || overrideBusy}
                      onClick={() => void extendTimedOverride(minutes)}
                    >
                      {formatDuration(minutes, true)}
                    </button>
                  ))}
                </>
              ) : null}
              <button
                type="button"
                className={cn(
                  "settings-action settings-action--quiet",
                  "ml-auto",
                )}
                disabled={disabled || overrideBusy}
                onClick={() => void resumeQuietHours()}
              >
                <Bell size={15} aria-hidden="true" /> Resume quiet hours
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmTodayDialog
        open={isTodayDialogOpen}
        busy={overrideBusy || disabled}
        schedule={schedule}
        format={timeFormat}
        onConfirm={() => void confirmTodayOverride()}
        onClose={() => setIsTodayDialogOpen(false)}
      />

      <ToastNotification message={notice} onDismiss={() => setNotice(null)} />
    </div>
  );
}

/** A small -/N/+ control for hours or minutes of a custom duration. */
function DurationStepper({
  label,
  value,
  min,
  max,
  step,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  return (
    <div className="grid gap-1">
      <span className="flex items-center gap-1.5 text-(--text-secondary) text-[0.68rem] font-semibold">
        {label}
      </span>
      <div className="grid h-9 grid-cols-[30px_minmax(0,1fr)_30px] items-center overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--surface-strong)_72%,transparent)] bg-[color-mix(in_srgb,var(--surface-strong)_42%,transparent)]">
        <button
          type="button"
          aria-label={`Decrease ${label.toLowerCase()}`}
          disabled={disabled}
          className="grid h-full place-items-center text-(--muted) hover:bg-(--hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => onChange(clamp(value - step))}
        >
          <Minus size={13} aria-hidden="true" />
        </button>
        <span
          className="border-x border-[color-mix(in_srgb,var(--surface-strong)_70%,transparent)] text-center text-(--text) text-[0.78rem] font-bold tabular-nums"
          aria-live="polite"
        >
          {value}
        </span>
        <button
          type="button"
          aria-label={`Increase ${label.toLowerCase()}`}
          disabled={disabled}
          className="grid h-full place-items-center text-(--muted) hover:bg-(--hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => onChange(clamp(value + step))}
        >
          <Plus size={13} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** The 24-hour bar with the quiet segment drawn from the schedule. */
function QuietHoursTimeline({
  enabled,
  start,
  end,
  now,
  timeZone,
  format,
  onResize,
}: {
  enabled: boolean;
  start: number;
  end: number;
  now: Date;
  timeZone: string;
  format: TimeFormat;
  /** Called while an edge is dragged; pass the updated start/end minutes. */
  onResize?: (start: number, end: number) => void;
}) {
  const overnight = start > end;
  const duration = durationBetween(start, end);
  const minute = nowMinutes(now, timeZone);
  const displayMinute = Math.floor(minute);
  const previousMinuteRef = useRef(minute);
  const [discontinuous, setDiscontinuous] = useState(false);
  useEffect(() => {
    const previous = previousMinuteRef.current;
    previousMinuteRef.current = minute;
    const jumpedAcrossMidnight =
      Math.abs(minute - previous) > 1 &&
      (previous > DAY - 5 || minute < 5 || previous < 5 || minute > DAY - 5);
    if (!jumpedAcrossMidnight) {
      setDiscontinuous(false);
      return;
    }
    setDiscontinuous(true);
    const timer = window.setTimeout(() => setDiscontinuous(false), 750);
    return () => window.clearTimeout(timer);
  }, [minute]);

  // The always-visible "now" readout above the track. Its width varies with
  // the chosen format, so it is measured and the tooltip is kept centred on
  // the line until it would leave the timeline, then nudged inward so it is
  // never clipped at either edge.
  const nowTipId = useId();
  const timelineRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const [tipHalfPx, setTipHalfPx] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const tip = tipRef.current;
      if (tip) setTipHalfPx(tip.getBoundingClientRect().width / 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (timelineRef.current) observer.observe(timelineRef.current);
    // The width changes when the format does (12h is wider than 24h).
    return () => observer.disconnect();
  }, [format]);

  const markerPct = (minute / DAY) * 100;
  const timelineWidth = timelineRef.current?.getBoundingClientRect().width ?? 0;
  const halfPct = timelineWidth > 0 ? (tipHalfPx / timelineWidth) * 100 : 0;
  // The line follows the exact minute; only the floating time label is
  // clamped so it stays inside the timeline.
  const clampedTipPct = Math.min(Math.max(markerPct, halfPct), 100 - halfPct);

  const axisLabel = (hour: number) =>
    format === "24h"
      ? `${String(hour).padStart(2, "0")}:00`
      : `${hour % 12 || 12} ${hour % 24 >= 12 ? "PM" : "AM"}`;

  // Drag-to-resize: the edge being dragged and the live preview times.
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    edge: "start" | "end";
    pointerId: number;
    /** Minute-of-day the pointer was at when the grab started. */
    grabMinutes: number;
    startMinutes: number;
    endMinutes: number;
  } | null>(null);
  const previewRef = useRef({ start, end });
  const [drag, setDrag] = useState<{
    edge: "start" | "end";
    start: number;
    end: number;
  } | null>(null);
  previewRef.current = drag ?? { start, end };

  const preview = drag ?? { start, end };
  const previewOvernight = preview.start > preview.end;
  const previewDuration = durationBetween(preview.start, preview.end);
  const previewA =
    previewDuration === 0
      ? { left: preview.start, width: 0 }
      : previewOvernight
        ? { left: preview.start, width: DAY - preview.start }
        : { left: preview.start, width: previewDuration };
  const previewB =
    previewOvernight && previewDuration > 0
      ? { left: 0, width: preview.end }
      : null;

  const pointerToMinutes = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return NaN;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    return ratio * DAY;
  };

  const beginDrag =
    (edge: "start" | "end") => (event: ReactPointerEvent<HTMLSpanElement>) => {
      if (!enabled || !onResize) return;
      event.preventDefault();
      trackRef.current?.setPointerCapture?.(event.pointerId);
      dragRef.current = {
        edge,
        pointerId: event.pointerId,
        grabMinutes: pointerToMinutes(event.clientX),
        startMinutes: start,
        endMinutes: end,
      };
      setDrag({ edge, start, end });
    };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    // The edge follows the pointer 1:1 in minutes: the delta is measured in
    // the same unit as the grab position (both minutes-of-day), so a small
    // mouse move shifts the window by a small amount.
    const deltaMinutes = pointerToMinutes(event.clientX) - active.grabMinutes;
    // 15-minute snapping keeps the numbers friendly while dragging. Clamp
    // to the day (0..1440) BEFORE rounding, so a position at the very end
    // of the day rounds to 1440 and is then wrapped to midnight minute 0 —
    // never submitted as 1440.
    const clamp = (minutes: number) => Math.min(Math.max(minutes, 0), DAY);
    const snap = (minutes: number) =>
      (((Math.round(clamp(minutes) / 15) * 15) % DAY) + DAY) % DAY;
    if (active.edge === "start") {
      const nextStart = snap(active.startMinutes + deltaMinutes);
      // Keep the window at least 10 minutes long, against the latest end.
      if (durationBetween(nextStart, end) < 10) return;
      setDrag({ edge: "start", start: nextStart, end });
    } else {
      const nextEnd = snap(active.endMinutes + deltaMinutes);
      if (durationBetween(start, nextEnd) < 10) return;
      setDrag({ edge: "end", start, end: nextEnd });
    }
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    dragRef.current = null;
    // Commit the dragged edge from the live preview and the untouched edge
    // from its latest prop value, so both edges are current.
    const latest = previewRef.current;
    const committed =
      active.edge === "start"
        ? { start: latest.start, end }
        : { start, end: latest.end };
    setDrag(null);
    // Validate the full pair against the refreshed props edge before commit;
    // reject an invalid window and keep the refreshed schedule.
    if (
      committed.start === committed.end ||
      durationBetween(committed.start, committed.end) < 10
    ) {
      return;
    }
    onResize?.(committed.start, committed.end);
  };

  const cancelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
  };

  return (
    <div className="qht">
      <div className="qht-timeline" ref={timelineRef}>
        <div
          ref={trackRef}
          className={cn(
            "qht-track",
            !enabled && "is-disabled",
            drag && "is-grabbing",
          )}
          role="img"
          aria-describedby={nowTipId}
          aria-label={`Quiet hours from ${formatTime(start, format)} to ${formatTime(end, format)}, ${formatDuration(duration)}${overnight ? ", crossing midnight" : ""}. Current time ${formatTime(displayMinute, format)}.`}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={cancelDrag}
          onLostPointerCapture={cancelDrag}
        >
          {Array.from({ length: 24 }, (_, hour) => (
            <span
              key={hour}
              className="qht-hour"
              style={{ left: `${(hour / 24) * 100}%` }}
              aria-hidden="true"
            />
          ))}
          <span
            className={cn(
              "qht-segment",
              drag && "is-dragging",
              previewOvernight ? "qht-segment--start" : "qht-segment--only",
            )}
            style={{
              left: `${(previewA.left / DAY) * 100}%`,
              width: `${(previewA.width / DAY) * 100}%`,
            }}
            aria-hidden="true"
          />
          {previewB ? (
            <span
              className={cn(
                "qht-segment qht-segment--end",
                drag && "is-dragging",
              )}
              style={{
                left: `${(previewB.left / DAY) * 100}%`,
                width: `${(previewB.width / DAY) * 100}%`,
              }}
              aria-hidden="true"
            />
          ) : null}
          {duration > 0 && !drag && enabled && onResize ? (
            <>
              <span
                className="qht-handle qht-handle--start"
                style={{ left: `${(previewA.left / DAY) * 100}%` }}
                onPointerDown={beginDrag("start")}
                aria-hidden="true"
              />
              <span
                className="qht-handle qht-handle--end"
                style={{
                  left: `${(((previewB?.left ?? previewA.left) + (previewB?.width ?? previewA.width)) / DAY) * 100}%`,
                }}
                onPointerDown={beginDrag("end")}
                aria-hidden="true"
              />
            </>
          ) : null}
        </div>
        <span
          className="qht-now"
          data-discontinuity={discontinuous ? "true" : undefined}
          style={{ left: `${markerPct}%` }}
          aria-hidden="true"
        />
        <span
          className="qht-now__tip"
          id={nowTipId}
          data-discontinuity={discontinuous ? "true" : undefined}
          role="tooltip"
          style={{ left: `${clampedTipPct}%` }}
        >
          <Clock size={12} aria-hidden="true" />
          {formatTime(displayMinute, format)}
        </span>
      </div>
      <div className="qht-axis" aria-hidden="true">
        <span>{axisLabel(0)}</span>
        <span>{axisLabel(6)}</span>
        <span>{axisLabel(12)}</span>
        <span>{axisLabel(18)}</span>
        <span>{axisLabel(24)}</span>
      </div>
      <div className="qht-legend">
        <span className="qht-legend__quiet">
          <i className="qht-swatch qht-swatch--quiet" aria-hidden="true" />{" "}
          Quiet hours
        </span>
        <span>
          <i className="qht-swatch qht-swatch--usual" aria-hidden="true" />{" "}
          Notifications as usual
        </span>
        <span>
          <i className="qht-now-dot" aria-hidden="true" /> Now
        </span>
        {overnight ? (
          <span className="ml-auto inline-flex items-center gap-1 text-(--muted)">
            <Moon size={11} aria-hidden="true" /> Continues past midnight
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** A short, screen-reader-friendly toast state. */
type ToastMessageState = {
  title: string;
  message: string;
  type?: "success" | "info" | "warning" | "error";
} | null;

/** Confirms skipping today's quiet hours before it is applied. */
function ConfirmTodayDialog({
  open,
  busy = false,
  schedule,
  format,
  onConfirm,
  onClose,
}: {
  open: boolean;
  busy?: boolean;
  schedule: QuietHoursSchedule;
  format: TimeFormat;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const close = useCallback(() => onClose(), [onClose]);
  const dismiss = useBackDismiss({ open, onDismiss: close });

  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = window.requestAnimationFrame(() => {
      dialogRef.current
        ?.querySelector<HTMLButtonElement>('[data-autofocus="true"]')
        ?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      const opener = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);

  // Escape closes the dialog; Tab stays inside it.
  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss(() => undefined);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => !element.hasAttribute("hidden"));
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const current = document.activeElement;
      if (event.shiftKey) {
        if (current === first || !dialog.contains(current)) {
          event.preventDefault();
          last.focus();
        }
      } else if (current === last || !dialog.contains(current)) {
        event.preventDefault();
        first.focus();
      }
    },
    [dismiss],
  );

  if (!open) return null;

  return createPortal(
    <ModalOverlay
      tone="page"
      className="fixed inset-0 z-[1500] grid place-items-center p-4"
      onKeyDown={onKeyDown}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="w-full max-w-sm overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-(--surface) p-6 text-(--text) shadow-[0_20px_48px_rgb(0_0_0/50%),0_4px_16px_rgb(0_0_0/30%),inset_0_1px_0_rgb(255_255_255/8%)]"
      >
        <div className="flex items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--accent-soft) text-(--accent-ink)">
            <CalendarX size={18} aria-hidden="true" />
          </div>
          <div>
            <h3
              id={titleId}
              className="text-[1.02rem] font-bold tracking-[-0.01em]"
            >
              Ignore quiet hours for today?
            </h3>
            <p
              id={descriptionId}
              className="mt-1.5 text-(--muted) text-[0.8rem] leading-5"
            >
              This daily{" "}
              <strong className="text-(--text)">
                {formatTime(schedule.start, format)} →{" "}
                {formatTime(schedule.end, format)}
              </strong>{" "}
              occurrence will be skipped, including any time that continues
              after midnight. Your saved schedule stays unchanged and returns
              for the next applicable day.
            </p>
          </div>
          <button
            type="button"
            className="ml-auto grid size-7 shrink-0 place-items-center rounded-lg text-(--muted) hover:bg-(--hover) hover:text-(--text)"
            aria-label="Close"
            onClick={() => dismiss(() => undefined)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            className="settings-action settings-action--quiet"
            disabled={busy}
            data-autofocus="true"
            onClick={() => dismiss(() => undefined)}
          >
            Keep quiet hours
          </button>
          <button
            type="button"
            className="settings-action"
            disabled={busy}
            onClick={onConfirm}
          >
            Ignore for today
          </button>
        </div>
      </div>
    </ModalOverlay>,
    document.body,
  );
}
