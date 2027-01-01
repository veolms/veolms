/**
 * Whether a purchase may be refunded at its buyer's own request, with no
 * staff review: within 30 days of the payment, and with no more of the
 * course watched than 10% of it or 10 hours, whichever is less.
 *
 * "Watched" is what the learner's lesson progress covers (each lesson's
 * video length times how far into it they got), the same estimate the
 * analytics use. A course with no video has nothing to measure, and is
 * judged on the 30 days alone.
 */

export const REFUND_WINDOW_DAYS = 30;
/** The share of the course a refundable purchase may have watched. */
export const REFUND_WATCH_SHARE = 0.1;
/** The most a refundable purchase may have watched, however long the course. */
export const REFUND_WATCH_HOURS = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Progress is what the learner's page reports, and a page can be kept from
 * reporting it. What the server itself saw (`lesson_playback_records`) is
 * therefore looked at too: past these, an eligible request is not refunded
 * at once but decided by staff. Kept well clear of the limits above, because
 * a video paused for a while counts here as if it played, and the player
 * asks for a lesson's neighbours before they are opened.
 */
export const REVIEW_WATCH_SHARE = 2 * REFUND_WATCH_SHARE;
/** Opening this many lessons, and more than this share of the videos. */
export const REVIEW_OPENED_LESSONS = 10;
export const REVIEW_OPENED_SHARE = 0.5;

/** Whether the server saw more of the purchase played than was reported. */
export function needsPlaybackReview({
  courseSeconds,
  playedSeconds,
  openedSeconds,
  openedLessons,
}: {
  courseSeconds: number;
  /** Each video's reported progress or time played, whichever is more. */
  playedSeconds: number;
  /** The length of the videos handed out since the purchase. */
  openedSeconds: number;
  openedLessons: number;
}): boolean {
  if (courseSeconds <= 0) return false;
  return (
    playedSeconds >
      Math.min(courseSeconds * REVIEW_WATCH_SHARE, REFUND_WATCH_HOURS * 3600) ||
    (openedLessons >= REVIEW_OPENED_LESSONS &&
      openedSeconds > courseSeconds * REVIEW_OPENED_SHARE)
  );
}

export type RefundIneligibleReason =
  | "watched_share"
  | "watched_hours"
  | "quizzes_attempted"
  | "window_passed"
  | "credited_to_upgrade";

export const REFUND_REASON_MESSAGES: Readonly<
  Record<RefundIneligibleReason, string>
> = {
  watched_share: "You've completed more than 10% of this course.",
  watched_hours: "You've watched more than 10 hours of this course.",
  quizzes_attempted: "You've attempted more than 10% of the quizzes.",
  window_passed: "Refunds are only available within 30 days of purchase.",
  credited_to_upgrade:
    "This purchase counts toward your upgrade to the full course, so it can't be refunded on its own.",
};

export interface RefundEligibilityInput {
  /**
   * When the purchase was made: the payment, or for a bank transfer when
   * the learner sent it (staff may confirm it days later).
   */
  paidAt: Date;
  now: Date;
  /** What the learner's progress covers of the purchase's videos. */
  watchedSeconds: number;
  /** The length of every video the purchase opens. */
  courseSeconds: number;
  /**
   * Part of a course whose price was later taken off the whole course's
   * (an upgrade). Refunding it would return money already spent as that
   * discount, with the whole course kept.
   */
  creditedToUpgrade?: boolean;
  /**
   * A quiz pass: of the quizzes it opens, how many the learner has started
   * an attempt on. More than 10% of them is too many to refund.
   */
  quizzesAttempted?: number;
  quizzesTotal?: number;
  /**
   * Each paid line of the order on its own, judged by the same limits: a
   * course watched past them is not refunded because the order also holds
   * something long and unwatched. The totals above are then those of the
   * paid lines together.
   */
  lines?: ReadonlyArray<{ watchedSeconds: number; courseSeconds: number }>;
  quizPasses?: ReadonlyArray<{ attempted: number; total: number }>;
}

export interface RefundEligibility {
  eligible: boolean;
  reasons: RefundIneligibleReason[];
}

/**
 * Whether a purchase gets a refund option at all. A free enrollment has
 * nothing to return, and an order that failed, is still being paid or was
 * already refunded is not a purchase to refund (the same rule as the staff
 * refund).
 */
export function isRefundOffered(order: {
  status: string;
  totalAmount: number;
  paidAt: Date | null;
}): boolean {
  return order.status === "paid" && order.totalAmount > 0 && !!order.paidAt;
}

export function evaluateRefundEligibility({
  paidAt,
  now,
  watchedSeconds,
  courseSeconds,
  creditedToUpgrade = false,
  quizzesAttempted = 0,
  quizzesTotal = 0,
  lines = [],
  quizPasses = [],
}: RefundEligibilityInput): RefundEligibility {
  const reasons: RefundIneligibleReason[] = [];

  // Said alone: watched and dates do not matter for it.
  if (creditedToUpgrade)
    return { eligible: false, reasons: ["credited_to_upgrade"] };

  const watchReason = (
    watched: number,
    total: number,
  ): RefundIneligibleReason | null => {
    if (total <= 0) return null;
    const shareLimit = total * REFUND_WATCH_SHARE;
    const hoursLimit = REFUND_WATCH_HOURS * 3600;
    // The lower limit is the one that applies, and the one the learner is
    // told about. Where both are the same, the share is the simpler to read.
    if (watched <= Math.min(shareLimit, hoursLimit)) return null;
    return shareLimit <= hoursLimit ? "watched_share" : "watched_hours";
  };
  const watched =
    watchReason(watchedSeconds, courseSeconds) ??
    lines
      .map((line) => watchReason(line.watchedSeconds, line.courseSeconds))
      .find((reason) => reason !== null) ??
    null;
  if (watched) reasons.push(watched);

  // The same 10%, counted in quizzes: a quiz pass has no video to watch.
  const tooManyQuizzes = (attempted: number, total: number) =>
    total > 0 && attempted > total * REFUND_WATCH_SHARE;
  if (
    tooManyQuizzes(quizzesAttempted, quizzesTotal) ||
    quizPasses.some((pass) => tooManyQuizzes(pass.attempted, pass.total))
  ) {
    reasons.push("quizzes_attempted");
  }

  if (now.getTime() - paidAt.getTime() > REFUND_WINDOW_DAYS * DAY_MS) {
    reasons.push("window_passed");
  }

  return { eligible: reasons.length === 0, reasons };
}
