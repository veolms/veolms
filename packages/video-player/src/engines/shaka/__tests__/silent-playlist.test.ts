/// <reference types="node" />
/**
 * A playlist request that gets no answer is sent once more after 2 s, and the
 * first good answer is taken (`streaming.silentPlaylistAskedAgain`). The
 * network is a stand-in on a fake clock; requests go the way Shaka sends
 * them: to the plugin its scheme table holds, through the source's filters,
 * 10 s for an answer, two tries with 1 s between, whatever the status (Shaka
 * 5.2.7 tries a refused playlist again too).
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

import type { VideoSource } from "../../../core/types";
import {
  createShakaNetworkingFilters,
  prepareShakaRuntime,
  type ShakaRuntimeLike,
} from "../shaka-internal";
import { onShakaRuntimeLoaded } from "../shaka-runtime-hooks";

const MANIFEST = 0;
const SEGMENT = 1;
const LICENSE = 2;
const RECOVERABLE = 1;
const PREFERRED = 2;
const APPLICATION = 3;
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
  /** The fetch cache mode it went out with; Shaka's own requests name none. */
  cache: string | undefined;
  headers: unknown;
  method: unknown;
  credentials: unknown;
}

type Plugin = (
  uri: string,
  request: unknown,
  type: number,
  progress: unknown,
  headersReceived: (headers: Record<string, string>) => void,
) => Operation;

/**
 * What else changes Shaka's requests on the page: an add-on that keeps a copy
 * of the fetch plugin and registers a plugin of its own (at Shaka's default
 * priority, or the fetch plugin's), and the lesson page's segment cache,
 * which puts itself in the fetch plugin's place before any add-on.
 */
type Extension = "add-on" | "add-on, preferred" | "segment cache";

/** A page's Shaka, loaded as the default loader loads it. */
function createPage(
  answer: (nth: number, uri: string) => Answer,
  extensions: readonly Extension[] = [],
) {
  const sent: Sent[] = [];
  const registered: string[] = [];
  const through: Extension[] = [];
  const schemes = new Map<string, { priority: number; plugin: Plugin }>();
  const registerScheme = (
    scheme: string,
    plugin: Plugin,
    priority = APPLICATION,
  ) => {
    registered.push(scheme);
    const existing = schemes.get(scheme);
    if (!existing || priority >= existing.priority) {
      schemes.set(scheme, { priority, plugin });
    }
  };
  /** The network both Shaka's fetch plugin and the page's `fetch` reach. */
  const network = (
    uri: string,
    how: Pick<Sent, "cache" | "headers" | "method" | "credentials">,
    headersReceived?: (headers: Record<string, string>) => void,
  ) => {
    const call: Sent = {
      uri,
      at: Date.now(),
      aborted: false,
      headersTold: false,
      ...how,
    };
    sent.push(call);
    const { after, status = 200 } = answer(sent.length, uri);
    let fail: (error: unknown) => void = () => undefined;
    const promise = new Promise<number>((resolve, reject) => {
      fail = reject;
      if (after === null) return;
      setTimeout(() => {
        if (call.aborted) return;
        if (status === 200 && headersReceived) {
          headersReceived({});
          call.headersTold = true;
        }
        resolve(status);
      }, after);
    });
    const abort = () => {
      call.aborted = true;
      fail({ code: 7001 });
    };
    return { promise, abort };
  };
  const fetchPlugin = {
    parse: (
      uri: string,
      request: unknown,
      _type: number,
      _progress: unknown,
      headersReceived: (headers: Record<string, string>) => void,
    ) => {
      const asked = request as {
        headers: unknown;
        method: unknown;
        allowCrossSiteCredentials?: boolean;
      };
      const { promise, abort } = network(
        uri,
        {
          cache: undefined,
          headers: { ...(asked.headers as object) },
          method: asked.method,
          credentials: asked.allowCrossSiteCredentials ? "include" : undefined,
        },
        headersReceived,
      );
      return new Operation(
        promise.then((status) => {
          if (status === 200) {
            return { uri, originalUri: uri, data: new ArrayBuffer(8) };
          }
          throw { code: 1001, severity: RECOVERABLE, data: [uri, status] };
        }),
        async () => abort(),
      );
    },
  };
  Object.assign(globalThis, {
    fetch: (uri: string, init: RequestInit = {}) => {
      const { promise, abort } = network(uri, {
        cache: init.cache,
        headers: init.headers,
        method: init.method,
        credentials: init.credentials,
      });
      init.signal?.addEventListener("abort", abort);
      return promise.then((status) => ({
        ok: status === 200,
        status,
        url: uri,
        headers: new Headers({ "content-type": "application/x-mpegurl" }),
        arrayBuffer: async () => new ArrayBuffer(8),
      }));
    },
  });
  const runtime = {
    net: {
      HttpFetchPlugin: fetchPlugin,
      NetworkingEngine: {
        RequestType: { MANIFEST, SEGMENT, LICENSE },
        registerScheme,
        PluginPriority: { PREFERRED },
      },
    },
    util: { AbortableOperation: Operation },
  } as unknown as ShakaRuntimeLike;
  // Shaka registers its fetch plugin when it is loaded.
  for (const scheme of ["http", "https"]) {
    schemes.set(scheme, { priority: PREFERRED, plugin: fetchPlugin.parse });
  }
  const hooks = extensions.map((extension) =>
    onShakaRuntimeLoaded(
      () => {
        const copy: Plugin = fetchPlugin.parse;
        const plugin: Plugin = (...args) => {
          through.push(extension);
          return copy(...args);
        };
        if (extension === "segment cache") fetchPlugin.parse = plugin;
        for (const scheme of ["http", "https"]) {
          registerScheme(
            scheme,
            plugin,
            extension === "add-on" ? undefined : PREFERRED,
          );
        }
      },
      { first: extension === "segment cache" },
    ),
  );
  prepareShakaRuntime(runtime);
  for (const remove of hooks) remove();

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
        running = schemes.get("https")!.plugin(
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
  return { sent, registered, through, runtime, fetchPlugin, request };
}

const silentThenQuick = (nth: number): Answer =>
  nth === 1 ? { after: null } : { after: 200 };

const realFetch = globalThis.fetch;

describe("a playlist request that gets no answer", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["setTimeout", "Date"] });
  });
  afterEach(() => {
    mock.timers.reset();
    Reflect.deleteProperty(globalThis, "navigator");
    globalThis.fetch = realFetch;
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

  it("the second request goes past the browser's cache, with nothing else changed", async () => {
    // Chrome holds a request for an address back while another for the same
    // address has no answer, unless it is told not to use the cache.
    const page = createPage(silentThenQuick);
    const filters = createShakaNetworkingFilters(
      {
        ...ON,
        networking: {
          requestFilter: (request) => {
            request.uris = [`${request.uris[0]}?t=token`];
            request.headers.authorization = "Bearer learner";
            request.allowCrossSiteCredentials = true;
          },
        },
      },
      page.runtime,
    );
    const { result } = page.request(filters, MANIFEST, MEDIA);
    page.request(filters, SEGMENT, "https://cdn.test/v/720/1.m4s");
    page.request(filters, LICENSE, "https://keys.test/licence");
    await wait(5);
    assert.deepEqual(result, { status: "ok", seconds: 2.2 });
    const how = (call: Sent) => ({
      ...call,
      at: 0,
      aborted: 0,
      headersTold: 0,
    });
    const [first, segment, licence, second] = page.sent;
    assert.deepEqual(
      [first!.cache, segment!.cache, licence!.cache],
      [undefined, undefined, undefined],
    );
    assert.equal(page.sent.length, 4);
    assert.deepEqual(how(second!), { ...how(first!), cache: "no-store" });
    assert.equal(second!.uri, `${MEDIA}?t=token`);
    assert.deepEqual(second!.headers, { authorization: "Bearer learner" });
    assert.equal(second!.credentials, "include");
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

  it("refused: tried again as today, and not asked beside it", async () => {
    for (const source of [OFF, ON]) {
      mock.timers.reset();
      mock.timers.enable({ apis: ["setTimeout", "Date"] });
      const page = createPage(() => ({ after: 100, status: 403 }));
      const filters = createShakaNetworkingFilters(source, page.runtime);
      const { result } = page.request(filters, MANIFEST, MEDIA);
      await wait(30);
      assert.deepEqual(result, { status: 403, seconds: 1.2 });
      assert.deepEqual(
        page.sent.map((call) => call.at),
        [0, 1100],
      );
    }
  });

  it("refused late: the request beside it is dropped, the rest is as today", async () => {
    for (const [source, requests] of [
      [OFF, [0, 4000]],
      [ON, [0, 2000, 4000]],
    ] as const) {
      mock.timers.reset();
      mock.timers.enable({ apis: ["setTimeout", "Date"] });
      const page = createPage(() => ({ after: 3000, status: 403 }));
      const filters = createShakaNetworkingFilters(source, page.runtime);
      const { result } = page.request(filters, MANIFEST, MEDIA);
      await wait(30);
      assert.deepEqual(result, { status: 403, seconds: 7 });
      assert.deepEqual(
        page.sent.map((call) => call.at),
        requests,
      );
    }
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

  /** A lesson's start: the master and the two playlists it names. */
  const startLesson = async (page: ReturnType<typeof createPage>) => {
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    const before = page.sent.length;
    for (const name of ["master", "video", "audio"]) {
      page.request(filters, MANIFEST, `https://cdn.test/v/${name}.m3u8`);
      await wait(4);
    }
    return page.sent.length - before;
  };

  it("a slow line: after two lessons with a slow playlist, none for 5 minutes", async () => {
    const page = createPage(() => ({ after: 3000 }));
    assert.equal(await startLesson(page), 6);
    // Its first slow playlist is the second lesson in a row: rest from here.
    assert.equal(await startLesson(page), 4);
    assert.equal(await startLesson(page), 3);
    await wait(5 * 60);
    assert.equal(await startLesson(page), 6);
  });

  it("a lesson the learner left says nothing about the line", async () => {
    const page = createPage((nth) => ({ after: nth === 6 ? 200 : null }));
    for (const name of ["a", "b"]) {
      const filters = createShakaNetworkingFilters(ON, page.runtime);
      const load = page.request(
        filters,
        MANIFEST,
        `https://cdn.test/v/${name}.m3u8`,
      );
      await wait(2.3);
      load.stop();
      await wait(1);
    }
    assert.equal(page.sent.length, 4);
    const filters = createShakaNetworkingFilters(ON, page.runtime);
    const { result } = page.request(filters, MANIFEST, MEDIA);
    await wait(4);
    assert.deepEqual(result, { status: "ok", seconds: 2.2 });
  });

  for (const extensions of [
    ["add-on"],
    ["add-on, preferred"],
    ["segment cache"],
    ["segment cache", "add-on"],
    ["add-on", "segment cache"],
  ] as const) {
    it(`beside ${extensions.join(" and ")}: both still see every request`, async () => {
      for (const source of [OFF, ON]) {
        mock.timers.reset();
        mock.timers.enable({ apis: ["setTimeout", "Date"] });
        const page = createPage(silentThenQuick, extensions);
        const filters = createShakaNetworkingFilters(source, page.runtime);
        const { result } = page.request(filters, MANIFEST, MEDIA);
        await wait(30);
        page.request(filters, SEGMENT, "https://cdn.test/v/720/1.m4s");
        await wait(1);
        assert.equal(result.seconds, source === ON ? 2.2 : 11.2);
        for (const extension of extensions) {
          assert.ok(
            // Not the request sent beside the first: that one is beneath it.
            page.through.filter((seen) => seen === extension).length >= 2,
            `${extension} saw the playlist and the piece`,
          );
        }
      }
    });
  }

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

  it("is put into Shaka once, when it is loaded, whatever the switch says", () => {
    const page = createPage(() => ({ after: null }));
    const loaded = page.fetchPlugin.parse;
    createShakaNetworkingFilters(OFF, page.runtime);
    createShakaNetworkingFilters(ON, page.runtime);
    assert.equal(page.fetchPlugin.parse, loaded);
    assert.deepEqual(page.registered, ["http", "https"]);
  });
});
