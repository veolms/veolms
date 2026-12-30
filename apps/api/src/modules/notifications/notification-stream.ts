import {
  CODING_CHECKED_EVENT,
  SESSION_ENDED_EVENT,
  type CodingCheckedEvent,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";
import pg from "pg";

import { AppError } from "../../lib/errors.ts";
import type { WatchSignIn } from "../auth/shared/sign-in-watch.ts";
import {
  CODING_SIGNAL_CHANNEL,
  decodeCodingSignal,
  decodeLearningSignal,
  decodeNotificationSignal,
  LEARNING_SIGNAL_CHANNEL,
  NOTIFICATION_SIGNAL_CHANNEL,
} from "./notification-signal.ts";

/**
 * Server-Sent Events for notifications (GET /notifications/stream).
 *
 * The stream carries no notifications, only "yours changed": the browser
 * then refetches the summary and list over REST, which stay the one source
 * of truth. Messages, in the text/event-stream format:
 *
 *   retry: 5000            how long the browser waits before reconnecting
 *   event: ready           sent once the stream is open (refetch now: a
 *   data: {}               change may have happened while disconnected)
 *
 *   event: changed         this user's notifications changed
 *   data: {}
 *
 *   event: learning.changed  this learner finished a lesson or submitted a
 *   data: {"courseId":"…"}    quiz in that course (the VS Code extension's
 *                             tree reads the course's outline again)
 *
 *   event: coding.checked  the server finished checking this learner's lab
 *   data: {assignmentId,…}  attempt (the extension and website show the verdict)
 *
 *   event: session.ended   this sign-in is over (the stream then ends)
 *   data: {}
 *
 *   : ping                 a comment every 25 s, so proxies (Cloudflare
 *                          closes idle connections after ~100 s) and phone
 *                          networks keep the connection open
 *
 * A stream ends after about 15 minutes; EventSource reconnects by itself,
 * which also re-checks the session, so a signed-out cookie stops the stream.
 * The extension's editor token is checked again every 5 minutes as well: a
 * revoked or refused token ends its stream within that time.
 */

const RECONNECT_MIN_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const HEARTBEAT_MS = 25_000;
const RETRY_MS = 5_000;
const MAX_STREAM_MS = 15 * 60 * 1000;
/** Spreads reconnects so streams opened together do not all return at once. */
const MAX_STREAM_JITTER_MS = 60 * 1000;
/** At most one "changed" a second per stream: a fan-out sends many. */
const CHANGED_THROTTLE_MS = 1_000;
/** How far back a verdict resend reaches past the moment LISTEN dropped. */
const CLOCK_SKEW_MS = 5_000;
/** A failed verdict resend is tried again after this long, doubling, up to this many times. */
const RESYNC_RETRY_MS = 2_000;
const RESYNC_MAX_RETRIES = 5;
/** How often a stream opened with an editor token checks the token again. */
const EDITOR_TOKEN_CHECK_MS = 5 * 60 * 1000;

interface HubLogger {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
}

interface StreamSubscriber {
  /** This user's notifications changed (or may have: after a lost signal). */
  changed(): void;
  /** This learner's progress in the course moved. */
  learningChanged(courseId: string): void;
  /** The server finished checking this learner's lab attempt. */
  codingChecked(event: CodingCheckedEvent): void;
  /** The process is shutting down: end the response. */
  close(): void;
}

export interface NotificationStreamHub {
  /** Starts listening on first use; returns the unsubscribe function. */
  subscribe(userId: string, subscriber: StreamSubscriber): () => void;
  /** Streams this user has open on this process. */
  countFor(userId: string): number;
  /** Whether the LISTEN connection is up. */
  isListening(): boolean;
  stop(): Promise<void>;
}

/**
 * One LISTEN connection per process, opened when the first stream does,
 * shared by every open stream. While it is down signals are missed, so when
 * it comes back every open stream is told to refetch.
 */
export function createNotificationStreamHub({
  connectionString,
  logger,
  settledCodingChecks,
}: {
  /** A direct (writer) connection string: LISTEN does not work on a replica. */
  connectionString: string;
  logger: HubLogger;
  /**
   * The lab checks these users had settled since `since`. Asked when LISTEN
   * comes back, because a "coding.checked" sent meanwhile is gone and a
   * client stops waiting for one only when it hears it.
   */
  settledCodingChecks?: (
    userIds: string[],
    since: Date,
  ) => Promise<{ userId: string; event: CodingCheckedEvent }[]>;
}): NotificationStreamHub {
  const subscribers = new Map<string, Set<StreamSubscriber>>();
  let client: pg.Client | null = null;
  let started = false;
  let listening = false;
  let hasListenedBefore = false;
  let stopped = false;
  let retryTimer: NodeJS.Timeout | undefined;
  let retryDelay = RECONNECT_MIN_MS;
  /** When signals started being missed; cleared once they are caught up. */
  let missedSince: Date | undefined;
  let resyncTimer: NodeJS.Timeout | undefined;
  let resyncRetries = 0;

  function notifyUsers(userIds: Iterable<string>) {
    for (const userId of userIds) {
      for (const subscriber of subscribers.get(userId) ?? []) {
        subscriber.changed();
      }
    }
  }

  function scheduleReconnect(): void {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void connect();
    }, retryDelay);
    retryTimer.unref();
    retryDelay = Math.min(retryDelay * 2, RECONNECT_MAX_MS);
  }

  function onConnectionLost(error?: unknown): void {
    if (stopped) return;
    if (listening) {
      logger.warn(
        { err: error },
        "Notification stream connection lost; reconnecting",
      );
    }
    listening = false;
    missedSince ??= new Date();
    const lost = client;
    client = null;
    lost?.removeAllListeners();
    // Keep a late error from the dead connection from being unhandled.
    lost?.on("error", () => {});
    void lost?.end().catch(() => {});
    scheduleReconnect();
  }

  async function connect(): Promise<void> {
    const next = new pg.Client({
      connectionString,
      application_name: "veolms-notification-stream",
      keepAlive: true,
    });
    next.on("error", (error) => onConnectionLost(error));
    next.on("end", () => onConnectionLost());
    next.on("notification", (notification) => {
      if (notification.channel === LEARNING_SIGNAL_CHANNEL) {
        const signal = decodeLearningSignal(notification.payload);
        if (!signal) return;
        for (const subscriber of subscribers.get(signal.userId) ?? []) {
          subscriber.learningChanged(signal.courseId);
        }
        return;
      }
      if (notification.channel === CODING_SIGNAL_CHANNEL) {
        const signal = decodeCodingSignal(notification.payload);
        if (!signal) return;
        for (const subscriber of subscribers.get(signal.userId) ?? []) {
          subscriber.codingChecked(signal.event);
        }
        return;
      }
      if (notification.channel !== NOTIFICATION_SIGNAL_CHANNEL) return;
      const userIds = decodeNotificationSignal(notification.payload);
      if (userIds) notifyUsers(userIds);
    });
    client = next;
    try {
      await next.connect();
      await next.query(`LISTEN ${NOTIFICATION_SIGNAL_CHANNEL}`);
      await next.query(`LISTEN ${LEARNING_SIGNAL_CHANNEL}`);
      await next.query(`LISTEN ${CODING_SIGNAL_CHANNEL}`);
    } catch (error) {
      logger.warn(
        { err: error },
        "Notification stream could not listen; retrying",
      );
      if (client === next) onConnectionLost();
      return;
    }
    if (stopped) {
      await next.end().catch(() => {});
      return;
    }
    listening = true;
    retryDelay = RECONNECT_MIN_MS;
    logger.info(
      { channel: NOTIFICATION_SIGNAL_CHANNEL },
      "Notification stream listening",
    );
    // Signals sent while not listening were missed.
    if (hasListenedBefore) notifyUsers(subscribers.keys());
    hasListenedBefore = true;
    void resyncCodingChecks();
  }

  let resyncing = false;
  let resyncAgain = false;

  /**
   * Sends the verdicts that settled while LISTEN was down. One resend runs
   * at a time (a reconnect and a retry timer could overlap); a request made
   * meanwhile runs once more when it ends, with whatever window is then kept.
   */
  async function resyncCodingChecks(): Promise<void> {
    if (resyncing) {
      resyncAgain = true;
      return;
    }
    resyncing = true;
    try {
      do {
        resyncAgain = false;
        await resyncOnce();
      } while (resyncAgain && !stopped);
    } finally {
      resyncing = false;
    }
  }

  async function resyncOnce(): Promise<void> {
    clearTimeout(resyncTimer);
    resyncTimer = undefined;
    const since = missedSince;
    missedSince = undefined;
    const users = [...subscribers.keys()];
    if (!since || !settledCodingChecks || users.length === 0) return;
    try {
      // A little earlier than the drop: the settling server's clock may differ.
      const missed = await settledCodingChecks(
        users,
        new Date(since.getTime() - CLOCK_SKEW_MS),
      );
      for (const { userId, event } of missed) {
        for (const subscriber of subscribers.get(userId) ?? []) {
          subscriber.codingChecked(event);
        }
      }
    } catch (error) {
      logger.warn({ err: error }, "Could not resend missed lab verdicts");
      // Kept for the next reconnect, and retried here a few times: LISTEN
      // may stay up, so no reconnect would come. The earliest time wins: a
      // drop during this attempt must not shorten the window.
      // Set again by a drop while we awaited; TypeScript cannot see that.
      const dropped = missedSince as Date | undefined;
      missedSince = dropped && dropped < since ? dropped : since;
      if (!stopped && resyncRetries < RESYNC_MAX_RETRIES) {
        resyncTimer = setTimeout(
          // While LISTEN is down the next reconnect resends, from the same window.
          () => void (listening && resyncCodingChecks()),
          RESYNC_RETRY_MS * 2 ** resyncRetries,
        );
        resyncTimer.unref();
        resyncRetries += 1;
        return;
      }
    }
    resyncRetries = 0;
  }

  return {
    subscribe(userId, subscriber) {
      if (!started && !stopped) {
        started = true;
        // Until the first LISTEN is up, signals are missed too.
        missedSince = new Date();
        void connect();
      }
      let forUser = subscribers.get(userId);
      if (!forUser) {
        forUser = new Set();
        subscribers.set(userId, forUser);
      }
      forUser.add(subscriber);
      return () => {
        const current = subscribers.get(userId);
        current?.delete(subscriber);
        if (current?.size === 0) subscribers.delete(userId);
      };
    },
    countFor: (userId) => subscribers.get(userId)?.size ?? 0,
    isListening: () => listening,
    async stop() {
      stopped = true;
      listening = false;
      clearTimeout(retryTimer);
      clearTimeout(resyncTimer);
      for (const forUser of [...subscribers.values()]) {
        for (const subscriber of [...forUser]) subscriber.close();
      }
      subscribers.clear();
      const current = client;
      client = null;
      current?.removeAllListeners();
      current?.on("error", () => {});
      await current?.end().catch(() => {});
    },
  };
}

/** One message in the text/event-stream format. */
export function formatServerSentEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * GET /notifications/stream for a signed-in user (the auth guards run
 * first, so a missing or expired session gets an ordinary 401).
 */
export function createNotificationStreamHandler({
  hub,
  enabled,
  maxStreamsPerUser,
  editorStillSignedIn,
  watchSignIn,
}: {
  hub: NotificationStreamHub;
  enabled: boolean;
  maxStreamsPerUser: number;
  /**
   * Whether the editor token behind this request is still good. Asked every
   * 5 minutes of a stream the VS Code extension opened with its token;
   * cookie streams are never asked.
   */
  editorStillSignedIn?: (request: FastifyRequest) => Promise<boolean>;
  /** Ends the stream the moment its sign-in, a cookie's or a token's, does. */
  watchSignIn?: WatchSignIn;
}) {
  return async function streamNotifications(
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    // EventSource does not retry a non-200 answer, so these leave the tab
    // polling instead of reconnecting in a loop.
    if (!enabled) {
      throw new AppError(
        503,
        "NOTIFICATION_STREAM_DISABLED",
        "Live notification updates are turned off.",
      );
    }
    const userId = request.user!.id;
    if (hub.countFor(userId) >= maxStreamsPerUser) {
      throw new AppError(
        429,
        "NOTIFICATION_STREAM_LIMIT",
        "Too many open notification streams.",
      );
    }

    // Fastify's CORS hook set these on the reply; the raw response written
    // below would otherwise go out without them, and the browser would
    // reject the separately hosted web app's EventSource.
    const passedHeaders: Record<string, string> = {};
    for (const name of [
      "Access-Control-Allow-Origin",
      "Access-Control-Allow-Credentials",
      "Vary",
    ]) {
      const value = reply.getHeader(name);
      if (typeof value === "string") passedHeaders[name] = value;
    }
    reply.hijack();
    const response = reply.raw;
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Tells nginx-style proxies not to buffer the stream.
      "X-Accel-Buffering": "no",
      ...passedHeaders,
    });

    let ended = false;
    let throttleTimer: NodeJS.Timeout | undefined;
    let changedPending = false;
    let lastChangedAt = 0;

    const write = (chunk: string) => {
      if (!ended) response.write(chunk);
    };
    const sendChanged = () => {
      changedPending = false;
      lastChangedAt = Date.now();
      write(formatServerSentEvent("changed", {}));
    };

    const unsubscribe = hub.subscribe(userId, {
      changed() {
        if (ended || changedPending) return;
        const wait = lastChangedAt + CHANGED_THROTTLE_MS - Date.now();
        if (wait <= 0) {
          sendChanged();
          return;
        }
        changedPending = true;
        throttleTimer = setTimeout(sendChanged, wait);
      },
      learningChanged(courseId) {
        write(formatServerSentEvent("learning.changed", { courseId }));
      },
      codingChecked(event) {
        write(formatServerSentEvent(CODING_CHECKED_EVENT, event));
      },
      close: () => end(),
    });

    const heartbeat = setInterval(() => write(": ping\n\n"), HEARTBEAT_MS);
    const lifetime = setTimeout(
      () => end(),
      MAX_STREAM_MS + Math.floor(Math.random() * MAX_STREAM_JITTER_MS),
    );

    const stopWatching = watchSignIn?.(request, () => {
      write(formatServerSentEvent(SESSION_ENDED_EVENT, {}));
      end();
    });
    // The extension's token is also asked about now and then.
    const tokenCheck =
      request.editorBearer && editorStillSignedIn
        ? setInterval(() => {
            void editorStillSignedIn(request)
              .then((stillGood) => {
                if (!stillGood) end();
              })
              .catch(() => {
                // Can't tell right now (database busy): keep the stream.
              });
          }, EDITOR_TOKEN_CHECK_MS)
        : undefined;

    function end() {
      if (ended) return;
      ended = true;
      clearInterval(heartbeat);
      clearInterval(tokenCheck);
      stopWatching?.();
      clearTimeout(lifetime);
      clearTimeout(throttleTimer);
      unsubscribe();
      response.end();
    }

    // The response's "close" is the client going away (the request's may
    // fire as soon as a GET has been read).
    response.on("close", end);

    write(`retry: ${RETRY_MS}\n\n`);
    write(formatServerSentEvent("ready", {}));
  };
}
