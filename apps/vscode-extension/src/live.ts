import {
  CODING_CHECKED_EVENT,
  EDITOR_LEARNING_CHANGED_EVENT,
  codingCheckedEventSchema,
  editorLearningChangedEventSchema,
  type CodingCheckedEvent,
} from "@veolms/contracts";

import { ApiError } from "./api.ts";
import { FLAVOUR } from "./flavour.ts";

/** `unavailable`: the site has the live stream switched off (503); the tree is read again on Refresh. */
export type LiveState =
  "off" | "live" | "reconnecting" | "signed-out" | "unavailable";

export interface LiveStatus {
  state: LiveState;
  /** The site the stream is for; undefined when off. */
  site: string | undefined;
  /** When something last arrived on the stream (ms since 1970). */
  lastSync: number | undefined;
  /** Why the last try failed; only set while reconnecting after a failure. */
  reason?: string;
}

export interface LiveDeps {
  api: {
    stream(
      site: string,
      path: string,
      signal: AbortSignal,
    ): Promise<ReadableStream<Uint8Array>>;
  };
  /** This learner's progress moved in that course: read its outline again. */
  onLearningChanged(courseId: string): void;
  /** The server finished checking an attempt on that site. */
  onCodingChecked(event: CodingCheckedEvent, site: string): void;
  /** The stream opened: read everything again, signals may have been lost. */
  onReady(): void;
  onStatus(status: LiveStatus): void;
  timers: {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(id: unknown): void;
  };
  random(): number;
  now(): number;
}

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_CAP_MS = 60_000;
const RECONNECT_SPREAD_MS = 4_000;
/** The server pings every 25 s; this long with nothing at all and the connection is dead. */
const SILENCE_MS = 60_000;
const MAX_PENDING_CHARS = 1_000_000;
/** One event's data: a progress signal is tiny, so this is far more than it needs. */
const MAX_EVENT_CHARS = 64 * 1024;

export interface SseEvent {
  event: string;
  data: string;
}

/** Reads text/event-stream: give it text as it arrives. */
export function createSseParser(
  onEvent: (event: SseEvent) => void,
  onRetry: (ms: number) => void,
) {
  let buffer = "";
  let event = "";
  let data: string[] = [];
  let dataChars = 0;
  return (chunk: string): void => {
    buffer += chunk.replace(/\r\n?/g, "\n");
    if (buffer.length > MAX_PENDING_CHARS)
      throw new Error("The event stream sent a line that is too long.");
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line === "") {
        if (data.length > 0)
          onEvent({ event: event || "message", data: data.join("\n") });
        event = "";
        data = [];
        dataChars = 0;
      } else if (!line.startsWith(":")) {
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? "" : line.slice(colon + 1);
        if (value.startsWith(" ")) value = value.slice(1);
        if (field === "event") event = value;
        else if (field === "data") {
          dataChars += value.length + 1;
          if (dataChars > MAX_EVENT_CHARS)
            throw new Error("The event stream sent an event that is too long.");
          data.push(value);
        } else if (field === "retry" && /^\d+$/.test(value))
          onRetry(Number(value));
      }
    }
  };
}

/**
 * The live stream: `GET <site>/v1/notifications/stream` with the bearer. It
 * keeps one stream for one site, reconnects after a drop, and tells the tree
 * when the learner's progress moved.
 */
export function createLive(deps: LiveDeps) {
  let current: { site: string; abort: AbortController } | undefined;
  let lastSync: number | undefined;

  const emit = (state: LiveState, site: string | undefined, reason?: string) =>
    deps.onStatus({ state, site, lastSync, ...(reason ? { reason } : {}) });

  function wait(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const id = deps.timers.setTimeout(resolve, ms);
      signal.addEventListener(
        "abort",
        () => {
          deps.timers.clearTimeout(id);
          resolve();
        },
        { once: true },
      );
    });
  }

  /** One connection, until it ends. Throws when it cannot open or breaks. */
  async function connect(
    site: string,
    signal: AbortSignal,
    onRetry: (ms: number) => void,
    onReady: () => void,
  ): Promise<void> {
    const connection = new AbortController();
    const close = () => connection.abort();
    signal.addEventListener("abort", close, { once: true });
    let silence: unknown;
    const watch = () => {
      deps.timers.clearTimeout(silence);
      silence = deps.timers.setTimeout(close, SILENCE_MS);
    };
    try {
      watch(); // also covers a site that takes the connection and never answers
      const body = await deps.api.stream(
        site,
        "/notifications/stream",
        connection.signal,
      );
      emit("live", site);
      watch();
      const decoder = new TextDecoder();
      const parse = createSseParser((event) => {
        if (event.event === "ready") {
          lastSync = deps.now();
          emit("live", site);
          onReady();
          deps.onReady();
        } else if (event.event === EDITOR_LEARNING_CHANGED_EVENT) {
          let payload: unknown;
          try {
            payload = JSON.parse(event.data);
          } catch {
            return;
          }
          const parsed = editorLearningChangedEventSchema.safeParse(payload);
          if (!parsed.success) return;
          lastSync = deps.now();
          emit("live", site);
          deps.onLearningChanged(parsed.data.courseId);
        } else if (event.event === CODING_CHECKED_EVENT) {
          let payload: unknown;
          try {
            payload = JSON.parse(event.data);
          } catch {
            return;
          }
          const parsed = codingCheckedEventSchema.safeParse(payload);
          if (!parsed.success) return;
          lastSync = deps.now();
          emit("live", site);
          deps.onCodingChecked(parsed.data, site);
        }
      }, onRetry);
      const reader = body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        watch();
        parse(decoder.decode(value, { stream: true }));
      }
    } finally {
      deps.timers.clearTimeout(silence);
      signal.removeEventListener("abort", close);
      connection.abort();
    }
  }

  async function run(site: string, abort: AbortController): Promise<void> {
    const { signal } = abort;
    let serverRetry = 0;
    // Refusals in a row (429 and other 4xx): each doubles the wait.
    let refused = 0;
    emit("reconnecting", site);
    while (!signal.aborted) {
      let reason: string | undefined;
      try {
        await connect(
          site,
          signal,
          (ms) => void (serverRetry = ms),
          () => void (refused = 0),
        );
      } catch (error) {
        if (signal.aborted) return;
        reason = describeError(error);
        if (error instanceof ApiError && error.status === 401) {
          // The token is gone (api.ts already dropped it): nothing to retry with.
          if (current?.abort === abort) current = undefined;
          emit("signed-out", site);
          return;
        }
        if (error instanceof ApiError && error.status === 503) {
          // The site has the stream switched off: polling is the way, not retrying.
          if (current?.abort === abort) current = undefined;
          emit("unavailable", site);
          return;
        }
        if (
          error instanceof ApiError &&
          error.status >= 400 &&
          error.status < 500
        )
          refused++;
      }
      if (signal.aborted) return;
      emit("reconnecting", site, reason);
      // The server's retry is the floor (clamped, it is untrusted); a refusal
      // doubles it each time; the jitter goes on top so clients do not all
      // return at the same moment.
      const floor = Math.min(
        Math.max(
          serverRetry,
          RECONNECT_MIN_MS * 2 ** Math.max(0, Math.min(refused, 10) - 1),
        ),
        RECONNECT_CAP_MS,
      );
      await wait(floor + deps.random() * RECONNECT_SPREAD_MS, signal);
    }
  }

  function end(): void {
    current?.abort.abort();
    current = undefined;
  }

  function stop(): void {
    end();
    emit("off", undefined);
  }

  return {
    /** Keep a stream open for `site` (none: stop). A stream already open for it stays. */
    start(site: string | undefined): void {
      if (!site) return stop();
      if (current?.site === site) return;
      end();
      lastSync = undefined;
      const abort = new AbortController();
      current = { site, abort };
      void run(site, abort);
    },
    stop,
    /** A call elsewhere found this site's token dead: close the stream, say signed out. */
    signedOut(site: string): void {
      if (current?.site !== site) return;
      end();
      emit("signed-out", site);
    },
  };
}

/** An error's message, plus its cause's code or message: `fetch failed (ECONNREFUSED)`. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error ? error.cause : undefined;
  if (typeof cause !== "object" || cause === null) return message;
  const { code, message: causeMessage } = cause as {
    code?: unknown;
    message?: unknown;
  };
  const detail = typeof code === "string" ? code : causeMessage;
  return typeof detail === "string" ? `${message} (${detail})` : message;
}

export type Live = ReturnType<typeof createLive>;

const clock = (ms: number) => new Date(ms).toLocaleTimeString();

/** What the status bar shows for a status; undefined means hide it. */
export function describeStatus(
  { state, site, lastSync, reason }: LiveStatus,
  formatTime: (ms: number) => string = clock,
  name = FLAVOUR.displayName,
): { text: string; tooltip: string } | undefined {
  if (state === "off") return undefined;
  const synced =
    lastSync === undefined ? "" : ` Last sync ${formatTime(lastSync)}.`;
  switch (state) {
    case "live":
      return {
        text: `● ${name} live`,
        tooltip: `Connected to ${site}.${synced} Click to open the ${name} view.`,
      };
    case "reconnecting":
      return {
        text: `● ${name} reconnecting…`,
        tooltip: reason
          ? `Connecting to ${site}…${synced} Last try failed: ${reason}. Click to open the ${name} view.`
          : `Connecting to ${site}…${synced} Click to open the ${name} view.`,
      };
    case "signed-out":
      return {
        text: `● ${name} signed out`,
        tooltip: `Signed out of ${site}. Click, then press Sign in.`,
      };
    case "unavailable":
      return {
        text: `● ${name} live updates off`,
        tooltip: `${site} has live updates switched off.${synced} Press Refresh in the ${name} view to see new progress.`,
      };
  }
}
