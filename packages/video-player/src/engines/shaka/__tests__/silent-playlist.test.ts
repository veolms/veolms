/// <reference types="node" />
/**
 * A playlist request that gets no answer is sent once more after 2 s, and the
 * first good answer is taken (`streaming.silentPlaylistAskedAgain`). The
 * network is a stand-in on a fake clock; requests go the way Shaka sends
 * them: through the source's filters, 10 s for an answer, two tries with 1 s
 * between, a 401 or 403 final.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  createShakaNetworkingFilters,
  type ShakaRuntimeLike,
} from "../shaka-internal";

const MANIFEST = 0;
const SEGMENT = 1;
const LICENSE = 2;
const RECOVERABLE = 1;
const CRITICAL = 2;
const MASTER = "https://cdn.test/v/master.m3u8";
const MEDIA = "https://cdn.test/v/720/index.m3u8";

const ON: VideoSource = { src: MASTER, kind: "hls" };
const OFF: VideoSource = {
  ...ON,
  streaming: { silentPlaylistAskedAgain: false },
};

const settle = async () => {
  for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
};
const wait = async (seconds: number) => {
  await settle();
  for (let step = 0; step < Math.round(seconds * 10); step += 1) {
    mock.timers.tick(100);
    await settle();
  }
};

class Operation {
  readonly promise: Promise<unknown>;
  readonly abort: () => Promise<unknown>;
  constructor(promise: Promise<unknown>, onAbort: () => Promise<unknown>) {
    this.promise = promise;
    this.abort = onAbort;
  }
}

/** What the network does with a request: when it answers, and what. */
type Answer = { after: number | null; status?: number };

interface Sent {
  uri: string;
  at: number;
  aborted: boolean;
  headersTold: boolean;
}

/** A page's Shaka: its fetch plugin, and where a scheme plugin is put. */
function createPage(answer: (nth: number, uri: string) => Answer) {
  const sent: Sent[] = [];
  const registered: string[] = [];
  const fetchPlugin = {
    parse: (
      uri: string,
      _request: unknown,
      _type: number,
      _progress: unknown,
      headersReceived: (headers: Record<string, string>) => void,
    ) => {
      const call: Sent = {
        uri,
        at: Date.now(),
        aborted: false,
        headersTold: false,
      };
      sent.push(call);
      const { after, status = 200 } = answer(sent.length, uri);
      let fail: (error: unknown) => void = () => undefined;
      const promise = new Promise((resolve, reject) => {
        fail = reject;
        if (after === null) return;
        setTimeout(() => {
          if (call.aborted) return;
          if (status === 200) {
            headersReceived({});
            call.headersTold = true;
            resolve({ uri, originalUri: uri, data: new ArrayBuffer(8) });
          } else {
            reject({
              code: 1001,
              severity:
                status === 401 || status === 403 ? CRITICAL : RECOVERABLE,
              data: [uri, status],
            });
          }
        }, after);
      });
      return new Operation(promise, async () => {
        call.aborted = true;
        fail({ code: 7001 });
      });
    },
  };
  const runtime = {
    net: {
      HttpFetchPlugin: fetchPlugin,
      NetworkingEngine: {
        RequestType: { MANIFEST, SEGMENT, LICENSE },
        registerScheme: (scheme: string) => registered.push(scheme),
      },
    },
    util: { AbortableOperation: Operation },
  } as unknown as ShakaRuntimeLike;

  /** One request as Shaka's networking engine makes it. */
  const request = (
    filters: ReturnType<typeof createShakaNetworkingFilters>,
    type: number,
    uri: string,
  ) => {
    const startedAt = Date.now();
    const shakaRequest = {
      uris: [uri],
      method: "GET",
      headers: {},
      attempt: 0,
      retryParameters: { connectionTimeout: 10_000 },
    };
    const result: { seconds?: number; status?: number | "timeout" | "ok" } = {};
    let stopped = false;
    let running: Operation | null = null;
    const run = async (): Promise<void> => {
      let last: { code?: number; severity?: number; data?: unknown[] } = {};
      for (; shakaRequest.attempt < 2; shakaRequest.attempt += 1) {
        if (shakaRequest.attempt > 0) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        if (stopped) return;
        await filters.requestFilter?.(type, shakaRequest);
        if (stopped) return;
        let timedOut = false;
        running = fetchPlugin.parse(
          shakaRequest.uris[0]!,
          shakaRequest,
          type,
          () => undefined,
          () => undefined,
        );
        const timer = setTimeout(() => {
          timedOut = true;
          void running?.abort();
        }, 10_000);
        try {
          await running.promise;
          result.status = "ok";
          return;
        } catch (error) {
          if (stopped) return;
          last = timedOut
            ? { code: 1003, severity: RECOVERABLE }
            : (error as typeof last);
          if (last.severity !== RECOVERABLE) break;
        } finally {
          clearTimeout(timer);
        }
      }
      result.status =
        last.code === 1003 ? "timeout" : (last.data?.[1] as number);
    };
    void run().then(() => {
      result.seconds = (Date.now() - startedAt) / 1000;
    });
    return {
      result,
      /** The learner left the lesson: Shaka aborts what is under way. */
      stop: () => {
        stopped = true;
        void running?.abort();
      },
    };
  };
  return { sent, registered, runtime, fetchPlugin, request };
}

const silentThenQuick = (nth: number): Answer =>
  nth === 1 ? { after: null } : { after: 200 };

describe("a playlist request that gets no answer", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
  });
  afterEach(() => {
    mock.timers.reset();
    Reflect.deleteProperty(globalThis, "navigator");
  });

  it("switched off: the learner waits 10 s and the second try brings it", async () => {
    const page = createPage(silentThenQuick);
    const filters = createShakaNetworkingFilters(OFF, page.runtime);
    const { result } = page.request(filters, MANIFEST, MEDIA);
    await wait(30);
    assert.deepEqual(result, { status: "ok", seconds: 11.2 });
    assert.deepEqual(
      page.sent.map((call) => call.at),
      [0, 11_000],
    );
  });

  it("is asked again after 2 s, and the answer to that is taken", async () => {
    const page = createPage(silentThenQuick);
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    const { result } = page.request(filters, MANIFEST, MEDIA);
    await wait(30);
    assert.deepEqual(result, { status: "ok", seconds: 2.2 });
    assert.deepEqual(
      page.sent.map((call) => [call.at, call.aborted]),
      [
        [0, true],
        [2000, false],
      ],
    );
  });

  for (const seconds of [3, 5]) {
    it(`only slow (${seconds} s): one more request, dropped when the first answers`, async () => {
      const page = createPage(() => ({ after: seconds * 1000 }));
      const filters = createShakaNetworkingFilters(ON, page.runtime);
      const { result } = page.request(filters, MANIFEST, MEDIA);
      await wait(30);
      assert.deepEqual(result, { status: "ok", seconds });
      assert.deepEqual(
        page.sent.map((call) => [call.at, call.aborted, call.headersTold]),
        [
          [0, false, true],
          [2000, true, false],
        ],
      );
    });
  }

  it("never answered: fails when it does today, with one more request", async () => {
    for (const [source, requests] of [
      [OFF, [0, 11_000]],
      [ON, [0, 2000, 11_000]],
    ] as const) {
      mock.timers.reset();
      mock.timers.enable({ apis: ["setTimeout", "Date"] });
      const page = createPage(() => ({ after: null }));
      const filters = createShakaNetworkingFilters(source, page.runtime);
      const { result } = page.request(filters, MANIFEST, MEDIA);
      await wait(30);
      assert.deepEqual(result, { status: "timeout", seconds: 21 });
      assert.deepEqual(
        page.sent.map((call) => call.at),
        requests,
      );
      assert.ok(page.sent.every((call) => call.aborted));
    }
  });

  it("refused: final at once, and never asked again", async () => {
    const page = createPage(() => ({ after: 100, status: 403 }));
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    const { result } = page.request(filters, MANIFEST, MEDIA);
    await wait(30);
    assert.deepEqual(result, { status: 403, seconds: 0.1 });
    assert.equal(page.sent.length, 1);
  });

  it("refused late: final then, and the request beside it is dropped", async () => {
    const page = createPage(() => ({ after: 3000, status: 403 }));
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    const { result } = page.request(filters, MANIFEST, MEDIA);
    await wait(30);
    assert.deepEqual(result, { status: 403, seconds: 3 });
    assert.deepEqual(
      page.sent.map((call) => call.aborted),
      [false, true],
    );
  });

  it("a failure of the second request does not fail the first", async () => {
    const page = createPage((nth) =>
      nth === 1 ? { after: 4000 } : { after: 100, status: 503 },
    );
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    const { result } = page.request(filters, MANIFEST, MEDIA);
    await wait(30);
    assert.deepEqual(result, { status: "ok", seconds: 4 });
    assert.equal(page.sent.length, 2);
  });

  it("a server error is tried again as today, not sooner or more often", async () => {
    for (const source of [OFF, ON]) {
      mock.timers.reset();
      mock.timers.enable({ apis: ["setTimeout", "Date"] });
      const page = createPage(() => ({ after: 300, status: 503 }));
      const filters = createShakaNetworkingFilters(source, page.runtime);
      const { result } = page.request(filters, MANIFEST, MEDIA);
      await wait(30);
      assert.deepEqual(result, { status: 503, seconds: 1.6 });
      assert.equal(page.sent.length, 2);
    }
  });

  it("the learner leaves the lesson: both requests end and none follows", async () => {
    const page = createPage(() => ({ after: null }));
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    const load = page.request(filters, MANIFEST, MEDIA);
    await wait(1);
    const early = page.request(filters, MANIFEST, MASTER);
    await wait(0.5);
    early.stop();
    await wait(1);
    assert.equal(page.sent.length, 3);
    load.stop();
    await wait(30);
    assert.equal(page.sent.length, 3);
    assert.ok(page.sent.every((call) => call.aborted));
  });

  it("is not done for a key or a piece of video", async () => {
    const page = createPage(() => ({ after: 5000 }));
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    page.request(filters, LICENSE, "https://keys.test/licence");
    page.request(filters, SEGMENT, "https://cdn.test/v/720/1.m4s");
    await wait(30);
    assert.equal(page.sent.length, 2);
  });

  it("once per playlist: not on the second try, not when it is read again", async () => {
    const page = createPage(() => ({ after: 3000 }));
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    page.request(filters, MANIFEST, MEDIA);
    await wait(4);
    assert.equal(page.sent.length, 2);
    // A live lesson reads its playlist again every few seconds.
    page.request(filters, MANIFEST, MEDIA);
    page.request(filters, MANIFEST, `${MEDIA}?v=2`);
    await wait(4);
    assert.equal(page.sent.length, 4);
  });

  it("a slow line is left alone after two requests that brought nothing", async () => {
    const page = createPage(() => ({ after: 3000 }));
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    for (const name of ["a", "b", "c", "d"]) {
      page.request(filters, MANIFEST, `https://cdn.test/v/${name}.m3u8`);
      await wait(4);
    }
    assert.equal(page.sent.length, 6);
  });

  it("is not sent while the browser says it is offline", async () => {
    Object.defineProperty(globalThis, "navigator", {
      value: { onLine: false },
      configurable: true,
    });
    const page = createPage(() => ({ after: 5000 }));
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    page.request(filters, MANIFEST, MEDIA);
    await wait(30);
    assert.equal(page.sent.length, 1);
  });

  it("a playlist the page already holds is not fetched at all", async () => {
    const page = createPage(() => ({ after: null }));
    const filters = createShakaNetworkingFilters(
      {
        ...ON,
        inlinedManifest: "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\na.m3u8",
      },
      page.runtime,
    );
    page.request(filters, MANIFEST, MASTER);
    await wait(5);
    assert.equal(page.sent.length, 1);
    assert.match(page.sent[0]!.uri, /^data:/);
  });

  it("is put into Shaka once, however many videos a page loads", () => {
    const page = createPage(() => ({ after: null }));
    const before = page.fetchPlugin.parse;
    createShakaNetworkingFilters(ON, page.runtime);
    const after = page.fetchPlugin.parse;
    createShakaNetworkingFilters(ON, page.runtime);
    assert.notEqual(after, before);
    assert.equal(page.fetchPlugin.parse, after);
    assert.deepEqual(page.registered, ["http", "https"]);
  });
});
