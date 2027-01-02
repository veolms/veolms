/** How far the picture may be behind the sound before it counts. */
const LAG_SECONDS = 0.15;
/** Looks in a row (one a second) that must find it behind. */
const LAG_LOOKS = 3;
/** A step of the playhead this far beyond the time that passed. */
const JUMP_SECONDS = 2;

/** Sound and picture apart, or a playhead that landed somewhere else. */
export interface SyncFault {
  /** Where the picture (or the playhead) was, in seconds of the video. */
  from: number;
  /** Where the sound (or the playhead) is. */
  to: number;
  /** How far the picture was behind; 0 for a jump of the playhead. */
  lagMs: number;
}

/**
 * Follows one video's playhead and picture for the health report: the
 * largest lag of the picture, and faults of sound and picture. It only
 * reads, and never touches playback.
 */
export class PictureClock {
  /** The largest lag that two looks in a row found: one odd frame is none. */
  maxLagMs: number | null = null;
  #lastLagMs: number | null = null;
  #lagLooks = 0;
  #last: { time: number; at: number } | null = null;

  /**
   * One frame as the browser reports it (`requestVideoFrameCallback`).
   * `lateMs`: how long after the frame was due on screen the page got to
   * hear of it. A busy page hears late, and the playhead went on meanwhile.
   */
  frame(
    mediaTime: number,
    playhead: number,
    lateMs: number,
    rate: number,
  ): SyncFault | null {
    const lag = (playhead - mediaTime) / rate - Math.max(0, lateMs) / 1000;
    if (!Number.isFinite(lag)) return null;
    const lagMs = Math.max(0, Math.round(lag * 1000));
    if (this.#lastLagMs !== null) {
      this.maxLagMs = Math.max(
        this.maxLagMs ?? 0,
        Math.min(this.#lastLagMs, lagMs),
      );
    }
    this.#lastLagMs = lagMs;
    this.#lagLooks = lag > LAG_SECONDS ? this.#lagLooks + 1 : 0;
    return this.#lagLooks === LAG_LOOKS
      ? { from: mediaTime, to: playhead, lagMs }
      : null;
  }

  /** The playhead while the video plays, looked at about once a second. */
  playhead(time: number, now: number, rate: number): SyncFault | null {
    const last = this.#last;
    this.#last = { time, at: now };
    if (!last) return null;
    const step = time - last.time;
    const passed = ((now - last.at) / 1000) * rate;
    return step > passed + JUMP_SECONDS || step < -JUMP_SECONDS
      ? { from: last.time, to: time, lagMs: 0 }
      : null;
  }

  /** A seek, or no play: the next look starts anew. */
  interrupt(): void {
    this.#last = null;
    this.#lastLagMs = null;
    this.#lagLooks = 0;
  }
}
