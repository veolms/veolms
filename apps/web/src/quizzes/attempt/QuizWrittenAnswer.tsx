import type { DragEvent } from "react";
import {
  countAnswerCharacters,
  hasUnsafeQuizAnswerContent,
  QUIZ_TEXT_RESPONSE_RAW_MAX,
  UNSAFE_QUIZ_ANSWER_MESSAGE,
  type QuizAnswerLimits,
} from "@veolms/contracts";

interface QuizWrittenAnswerProps {
  questionId: string;
  /** The id of the question text, which names this box. */
  labelledBy: string;
  value: string;
  /** The question's own limits, or the legacy ones when it has none. */
  answerLimits: QuizAnswerLimits;
  /**
   * AI scores the answer: under the minimum it can still be handed in, and
   * the meter says writing more earns more instead of counting down.
   */
  minIsGuide?: boolean;
  disabled?: boolean;
  /** A retry: whether the text is still last time's answer or a new one. */
  answerOrigin?: "last" | "new";
  onChange: (value: string) => void;
}

/** From this share of the maximum on, the meter warns that it is close. */
const NEAR_LIMIT_SHARE = 0.9;

function characters(count: number) {
  return `character${count === 1 ? "" : "s"}`;
}

type MeterTone = "neutral" | "caution" | "negative";

const METER_TONE_CLASS: Record<MeterTone, string> = {
  neutral: "",
  caution: "font-semibold text-(--quiz-caution)",
  negative: "font-semibold text-(--quiz-negative)",
};

/**
 * What the meter says about an answer of `count` characters: how much more
 * it needs, that it is enough, how much room is left near the maximum, or
 * how far over the maximum it is.
 */
function describeLength(
  count: number,
  { minLength, maxLength }: QuizAnswerLimits,
  minIsGuide: boolean,
): { text: string; tone: MeterTone } {
  if (minIsGuide && count < minLength) {
    return {
      text:
        count === 0
          ? "Write your answer"
          : "Explain in your own words for full marks",
      tone: "neutral",
    };
  }
  if (count < minLength) {
    const short = minLength - count;
    return {
      text: `${short} more ${characters(short)} to go`,
      tone: "neutral",
    };
  }
  if (count === 0) {
    return { text: "Write your answer", tone: "neutral" };
  }
  if (count > maxLength) {
    const over = count - maxLength;
    return {
      text: `${over} ${characters(over)} over the limit`,
      tone: "negative",
    };
  }
  if (count >= maxLength * NEAR_LIMIT_SHARE) {
    const left = maxLength - count;
    return { text: `${left} ${characters(left)} left`, tone: "caution" };
  }
  return { text: "Enough to submit", tone: "neutral" };
}

/**
 * Where a learner writes a short answer.
 *
 * A plain writing box, on purpose. A formatting editor would have the answer
 * stored and shown as markup, and with markup come pasted images, links and
 * script: every one of them something to filter on the way in and again on
 * the way out. Text has none of that. It is saved as text and shown as text,
 * and what the learner needs from an editor, room to write and line breaks,
 * the box gives.
 *
 * It starts tall enough for a few sentences, grows with the answer where the
 * browser can size a field to its content, and can be dragged taller or
 * shorter by its corner.
 */
export function QuizWrittenAnswer({
  questionId,
  labelledBy,
  value,
  answerLimits,
  minIsGuide = false,
  disabled = false,
  answerOrigin,
  onChange,
}: QuizWrittenAnswerProps) {
  // A file dropped on a text box is not an answer, and a browser left to
  // itself opens the file in place of the quiz. Text dragged in from
  // elsewhere is not touched.
  const refuseFiles = (event: DragEvent<HTMLTextAreaElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
  };

  const helpId = `question-help-${questionId}`;
  const meterId = `question-meter-${questionId}`;
  // Counted as the server counts: an emoji or a Hindi syllable is one.
  const count = countAnswerCharacters(value);
  const meter = describeLength(count, answerLimits, minIsGuide);
  // Said here, next to the answer and in plain words, as it is typed. The
  // server makes the same check and would refuse the save with the same
  // sentence; the learner should not have to find that out from a failed
  // save.
  const refused = hasUnsafeQuizAnswerContent(value);

  return (
    <div className="mt-5 sm:mt-6">
      {answerOrigin ? (
        <p
          className={`mb-2 text-[0.78rem] font-semibold ${answerOrigin === "new" ? "text-(--accent-ink,var(--accent))" : "text-(--muted)"}`}
        >
          {answerOrigin === "new" ? "Your new answer" : "Your last answer"}
        </p>
      ) : null}
      <textarea
        id={`question-input-${questionId}`}
        aria-labelledby={labelledBy}
        aria-describedby={`${helpId} ${meterId}`}
        aria-invalid={refused || count > answerLimits.maxLength || undefined}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onDragOver={refuseFiles}
        onDrop={refuseFiles}
        placeholder="Write your answer here"
        rows={6}
        // Only a guard against a runaway paste: the question's own maximum
        // is in characters, which an emoji or Hindi text takes several of
        // these units to make. The meter below holds the learner to it.
        maxLength={QUIZ_TEXT_RESPONSE_RAW_MAX}
        autoComplete="off"
        className="block max-h-[70dvh] min-h-40 w-full resize-y field-sizing-content rounded-[14px] bg-(--card-surface-raised,var(--surface-strong)) px-4 py-3.5 text-base leading-relaxed text-(--text) ring-1 ring-[color-mix(in_srgb,var(--text)_12%,transparent)] transition-shadow outline-none ring-inset placeholder:text-(--muted) focus:ring-2 focus:ring-(--accent) disabled:cursor-not-allowed disabled:resize-none disabled:opacity-60 aria-invalid:ring-2 aria-invalid:ring-(--quiz-negative) sm:min-h-44"
      />
      {refused ? (
        <p
          role="alert"
          className="mt-2 rounded-xl bg-[color-mix(in_srgb,var(--quiz-negative)_13%,transparent)] px-3.5 py-2.5 text-[0.8125rem] leading-relaxed font-medium text-(--quiz-negative)"
        >
          {UNSAFE_QUIZ_ANSWER_MESSAGE}
        </p>
      ) : null}
      <div className="mt-2 flex items-start justify-between gap-4 text-xs leading-relaxed text-(--muted)">
        <p id={helpId}>Write your answer in your own words, as plain text.</p>
        {/* The answer box is described by this text, so a screen reader
            says what the learner sees ("60 more characters to go"), then
            the count. A label here would replace the words with the count
            and never say how far the answer is from its minimum. */}
        <p
          id={meterId}
          className={`shrink-0 text-right tabular-nums ${METER_TONE_CLASS[meter.tone]}`}
        >
          {meter.text}
          <span className="sr-only">
            {` (${count} of ${answerLimits.maxLength} characters used)`}
          </span>
        </p>
      </div>
    </div>
  );
}
