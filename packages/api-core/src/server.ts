import type { ServerResponse } from "node:http";
import net from "node:net";

import type { FastifyInstance } from "fastify";

export interface StartApiServerOptions {
  app: FastifyInstance;
  /** Closed after the app, e.g. the Kysely instance the app was built on. */
  database: { destroy(): Promise<void> };
  host: string;
  port: number;
  /** Used in log lines, e.g. "VeoLMS Cloud API". */
  name?: string;
}

/**
 * How long a shutdown leaves event streams open. They never end by
 * themselves, and their clients connect again, to another process.
 */
const EVENT_STREAM_DRAIN_MS = 5000;
/**
 * Longest a shutdown waits for the other requests in progress to be answered.
 * The rest of SHUTDOWN_TIMEOUT_MS, 5 s, is for the onClose hooks, which write
 * out buffered work, and the database close.
 */
const DRAIN_TIMEOUT_MS = 9000;
/**
 * Shortest that wait lasts: a connection handed to this process just before
 * the shutdown may not have sent its request yet, and exiting at once loses
 * it.
 */
const MIN_DRAIN_MS = 250;
/**
 * Longest a whole shutdown may take before the process is ended anyway. Below
 * pm2's kill_timeout (15 s, ecosystem.config.cjs), so that the log says why.
 */
const SHUTDOWN_TIMEOUT_MS = 14_000;

/**
 * Whether the response is being sent as an event stream. Headers passed
 * straight to writeHead(), as the API's streams do, are not returned by
 * getHeader(), so the sent header block is read too (morgan and on-headers
 * rely on it). A response with neither counts as an ordinary request.
 */
function isEventStream(response: ServerResponse): boolean {
  const type = response.getHeader("content-type");
  if (type !== undefined) {
    return String(type).toLowerCase().startsWith("text/event-stream");
  }
  const { _header: head } = response as ServerResponse & { _header?: unknown };
  return (
    typeof head === "string" &&
    /^content-type:[ \t]*text\/event-stream/im.test(head)
  );
}

/**
 * Listens, and owns the process's life from then on: the shutdown on
 * SIGINT/SIGTERM (or pm2's "shutdown" message on Windows), and the policy
 * for unhandled rejections and uncaught exceptions. Shared by every API
 * entry point (core and editions), so that each one starts and stops the
 * same way.
 *
 * Built for zero-downtime reloads under pm2 cluster mode (see
 * ecosystem.config.cjs): after listen it sends "ready", which pm2 waits for
 * before it stops the old process; on shutdown it lets the requests in
 * progress finish before closing (see drainRequests for the limits).
 */
export async function startApiServer({
  app,
  database,
  host,
  port,
  name = "VeoLMS API",
}: StartApiServerOptions): Promise<void> {
  // Responses not yet finished, so that a shutdown can let them finish. Once
  // shutting down, every response says `Connection: close`, so clients and
  // proxies send their next request over a new connection, to another
  // process.
  const openResponses = new Set<ServerResponse>();
  let draining = false;
  app.server.on("request", (_request, response: ServerResponse) => {
    if (draining) response.setHeader("Connection", "close");
    openResponses.add(response);
    response.once("close", () => openResponses.delete(response));
  });

  /**
   * Stops taking connections and waits until every request in progress has
   * its answer. Event streams are cut after EVENT_STREAM_DRAIN_MS, and
   * whatever is still open after DRAIN_TIMEOUT_MS.
   * `app.close()` alone is not enough: http.Server#close also closes the
   * connections it counts as idle, and a request whose handler is still
   * running counts as idle. Measured during pm2 reloads, those requests were
   * cut off (ECONNRESET at the client).
   */
  async function drainRequests(): Promise<void> {
    draining = true;
    for (const response of openResponses) {
      if (!response.headersSent) response.setHeader("Connection", "close");
    }
    if (app.server.listening) {
      // net.Server#close: no new connections (under pm2 cluster mode they go
      // to the other processes) while the open ones are left alone.
      net.Server.prototype.close.call(app.server);
    }
    const start = Date.now();
    const atLeast = start + MIN_DRAIN_MS;
    const cutStreamsAt = start + EVENT_STREAM_DRAIN_MS;
    const deadline = start + DRAIN_TIMEOUT_MS;
    while (
      Date.now() < atLeast ||
      (openResponses.size > 0 && Date.now() < deadline)
    ) {
      if (Date.now() >= cutStreamsAt) {
        // On every turn: a connection kept alive may open another stream.
        for (const response of openResponses) {
          if (isEventStream(response)) response.destroy();
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    if (openResponses.size > 0) {
      app.log.warn(
        { open: openResponses.size },
        "Shutting down with requests still open.",
      );
      // http.Server#close, inside app.close(), waits for every connection,
      // and some requests never end by themselves: cut them off, or the
      // onClose hooks (which write out buffered work) and the database close
      // are never reached. Only here: otherwise this would also cut a
      // connection whose request has not arrived yet.
      app.server.closeAllConnections();
    }
  }

  let shuttingDown = false;

  async function shutdown(signal: string): Promise<void> {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    app.log.info({ signal }, `Initiating graceful shutdown of ${name}...`);

    const timeoutId = setTimeout(() => {
      app.log.error(
        "Shutdown timeout exceeded. Forcefully terminating process.",
      );
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    let shutdownFailed = false;

    try {
      await drainRequests();
      await app.close();
    } catch (err) {
      shutdownFailed = true;
      app.log.error({ err }, "Failed to close application");
    }

    try {
      await database.destroy();
    } catch (err) {
      shutdownFailed = true;
      app.log.error({ err }, "Failed to destroy database");
    }

    clearTimeout(timeoutId);
    if (shutdownFailed) {
      process.exit(1);
    }

    app.log.info("Graceful shutdown completed successfully.");
    // Explicit: under pm2 cluster mode the IPC channel to pm2 keeps the
    // event loop alive. No argument keeps a process.exitCode set earlier
    // (see uncaughtException below).
    process.exit();
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void shutdown(signal);
    });
  }
  // pm2 stops processes with this message instead of a signal on Windows.
  process.on("message", (message) => {
    if (message === "shutdown") void shutdown("shutdown message");
  });

  // A rejected promise nobody awaited — typically a background timer's work —
  // used to be fatal: Node's default is to crash the process, which dropped
  // every in-flight request because one poller tick failed. Log it and keep
  // serving; the individual jobs own their own retries.
  process.on("unhandledRejection", (reason) => {
    app.log.error({ err: reason }, "Unhandled promise rejection");
  });

  // A thrown error nobody caught leaves the process in an unknown state, so
  // this one still ends the process — but through the graceful path, with a
  // structured log line instead of a bare stack trace on stderr.
  process.on("uncaughtException", (error) => {
    app.log.fatal({ err: error }, "Uncaught exception; shutting down");
    process.exitCode = 1;
    void shutdown("uncaughtException");
  });

  try {
    await app.listen({ host, port });
  } catch (error) {
    app.log.error({ err: error }, `Failed to start ${name}`);
    try {
      // Background queues are started while the app is being composed. If
      // listen() fails (for example because another dev server owns the
      // port), close Fastify first so its onClose hooks stop those queues
      // before the shared Kysely driver is destroyed.
      await app.close();
    } catch (closeError) {
      app.log.error(
        { err: closeError },
        "Failed to close application after listen error",
      );
    }
    await database.destroy();
    process.exit(1);
  }

  app.log.info(`${name} listening on http://${host}:${port}`);
  // pm2 (wait_ready, see ecosystem.config.cjs) stops the old process during
  // a reload only after this one says it is ready.
  process.send?.("ready");
}
