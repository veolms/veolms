/**
 * One browser for one case: a fresh profile in a throwaway folder, the
 * collector in every page, the lesson-file requests written down. The
 * profile folder is removed when the case ends (each is about 70 MB).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import {
  chromium,
  type BrowserContext,
  type CDPSession,
  type Page,
  type Request,
} from "@playwright/test";

import { collector, type CollectorConfig } from "./collector.ts";
import type { GateEnv } from "./env.ts";
import { limitProcessors } from "./machine.ts";
import { overlayBuild, type OverlayReport } from "./overlay.ts";
import { colourShares, patternSeconds, readPng } from "./png.ts";
import {
  classifyRequest,
  makeScrub,
  readReport,
  storable,
  type Scrub,
} from "./requests.ts";
import { readShakaPatch, type ShakaPatchReading } from "./shaka-markers.ts";
import {
  emptyRecording,
  type PageEvent,
  type Recording,
  type Sample,
  type TestAction,
} from "./types.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * "older-laptop": no AV1 hardware decoder, H.264 hardware decoding kept,
 * the browser held to two (slow) processors, and the page told the thread
 * and memory counts of PLAYER_GATE_OLDER_LAPTOP_REPORTS. It is the profile
 * the December 2026 audit used for a 2015-2020 laptop.
 */
export type DeviceProfile = "this-computer" | "older-laptop";

export interface LibraryReading {
  /** File name of the player library the page loaded. */
  file: string;
  bytes: number;
  sha256: string;
  patch: ShakaPatchReading;
}

export interface SessionStart {
  env: GateEnv;
  /** Used in the profile folder's name. */
  label: string;
  device: DeviceProfile;
}

export class GateSession {
  readonly recording: Recording = emptyRecording();
  /** Notes on how the run was taken (processor limit, CDP, ...). */
  readonly notes: string[] = [];
  library: LibraryReading | null = null;
  /** The older-laptop case: the browser is held to its few processors. */
  processorsLimited = false;
  /** Set when the site's own files come from a local build folder. */
  overlay: OverlayReport | null = null;
  /** Cleans what is written down or printed of addresses and tokens. */
  readonly scrub: Scrub;
  private playerBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null = null;
  private playerBoxReadAt = 0;
  /** Hosts of the files seen so far: the cleaner keeps their names out. */
  private readonly hosts: Set<string>;
  private closed = false;

  readonly context: BrowserContext;
  readonly page: Page;
  private readonly cdp: CDPSession | null;
  private readonly profileDirectory: string;

  private constructor(
    context: BrowserContext,
    page: Page,
    cdp: CDPSession | null,
    profileDirectory: string,
    scrub: Scrub,
    hosts: Set<string>,
  ) {
    this.scrub = scrub;
    this.hosts = hosts;
    this.context = context;
    this.page = page;
    this.cdp = cdp;
    this.profileDirectory = profileDirectory;
  }

  static async start(options: SessionStart): Promise<GateSession> {
    const { env, device } = options;
    if (
      env.buildDirectory &&
      !fs.existsSync(path.join(env.buildDirectory, "index.html"))
    ) {
      throw new Error(
        `PLAYER_GATE_BUILD_DIR has no index.html: ${env.buildDirectory} is not a build/client folder`,
      );
    }
    fs.mkdirSync(env.profilesDirectory, { recursive: true });
    const profileDirectory = fs.mkdtempSync(
      path.join(
        env.profilesDirectory,
        `${env.runId}-${options.label}-`.replace(/[^\w-]+/gu, "-"),
      ),
    );
    const args = [
      "--window-size=1400,900",
      "--window-position=40,40",
      "--no-first-run",
      "--no-default-browser-check",
      ...env.browserArgs,
    ];
    // A GPU workaround switch of Chrome: AV1 decodes in software, H.264
    // stays on the hardware decoder.
    if (device === "older-laptop")
      args.push("--disable_accelerated_av1_decode");

    const limit =
      device === "older-laptop"
        ? limitProcessors(env.olderLaptop.processors)
        : null;
    let context: BrowserContext;
    try {
      context = await chromium.launchPersistentContext(profileDirectory, {
        ...(env.browser === "path"
          ? { executablePath: env.browserPath ?? undefined }
          : { channel: env.browser }),
        // A window: hardware video decoding is what learners have.
        headless: false,
        args,
        viewport: { width: 1366, height: 800 },
        locale: "en-US",
        // With a build overlay no service worker may register: it fetches
        // on its own, past the overlay, and would bring in the live site's
        // files (the site registers /sw.js for the whole address).
        ...(env.buildDirectory ? { serviceWorkers: "block" as const } : {}),
      });
    } catch (error) {
      fs.rmSync(profileDirectory, { recursive: true, force: true });
      throw error;
    } finally {
      limit?.lift();
    }

    // A failure from here on must not leave the browser open.
    try {
      const page = context.pages()[0] ?? (await context.newPage());
      let cdp: CDPSession | null = null;
      try {
        cdp = await context.newCDPSession(page);
      } catch {
        // Not a Chromium browser: no media log.
      }
      const hosts = new Set<string>();
      const session = new GateSession(
        context,
        page,
        cdp,
        profileDirectory,
        makeScrub(
          env.origin,
          [
            ...env.lessons.map((lesson, index): [string, string] => [
              lesson,
              `lesson ${"ABCDEFGH"[index] ?? index + 1}`,
            ]),
            ...(env.hlsLesson
              ? [[env.hlsLesson, "the HLS lesson"] as [string, string]]
              : []),
            ...(env.refusedLesson
              ? [[env.refusedLesson, "the refused lesson"] as [string, string]]
              : []),
          ],
          hosts,
        ),
        hosts,
      );
      if (limit) {
        session.notes.push(limit.note);
        session.processorsLimited = limit.applied;
      }
      if (env.buildDirectory && env.origin) {
        session.overlay = await overlayBuild(
          context,
          env.origin,
          env.buildDirectory,
        );
        session.notes.push(
          "build overlay: the site's own pages and files came from a local build folder; service workers blocked",
        );
      }
      await session.listen(
        device === "older-laptop"
          ? {
              sampleMs: 100,
              cores: env.olderLaptop.reportCores,
              memoryGb: env.olderLaptop.reportMemoryGb,
            }
          : { sampleMs: 100 },
      );
      return session;
    } catch (error) {
      await context.close().catch(() => {});
      fs.rmSync(profileDirectory, { recursive: true, force: true });
      throw error;
    }
  }

  private async listen(config: CollectorConfig): Promise<void> {
    const { recording } = this;
    // A page load has its own time origin: number the loads by it.
    const documents = new Map<number, number>();
    const documentOf = (origin: number) => {
      let doc = documents.get(origin);
      if (doc === undefined) {
        doc = documents.size + 1;
        documents.set(origin, doc);
      }
      return doc;
    };
    await this.context.exposeBinding(
      "__playerGateReport",
      (_source, message: string) => {
        // Cleaned before anything of it is kept.
        const [kind, origin, payload] = readReport(message, this.scrub) as [
          string,
          number,
          unknown,
        ];
        const doc = documentOf(origin);
        if (kind === "ev") {
          const { t, ...rest } = payload as { t: number } & Omit<
            PageEvent,
            "w" | "doc"
          >;
          recording.events.push({ w: Math.round(origin + t), doc, ...rest });
        } else if (kind === "sm") {
          for (const reading of payload as ({ t: number } & Omit<
            Sample,
            "w" | "doc"
          >)[]) {
            const { t, ...rest } = reading;
            recording.samples.push({ w: Math.round(origin + t), doc, ...rest });
          }
        }
      },
    );
    await this.context.addInitScript(collector, config);

    const seen = new Map<Request, Recording["requests"][number]>();
    this.context.on("request", (request) => {
      let pageLoad = false;
      try {
        pageLoad =
          request.isNavigationRequest() &&
          request.frame() === this.page.mainFrame();
      } catch {
        // A service worker's request has no frame.
      }
      const classified = classifyRequest(request.url(), pageLoad);
      if (!classified) return;
      // Its bare name can stand in an error text later.
      this.hosts.add(classified.host);
      const record = {
        w: Date.now(),
        method: request.method(),
        ...storable(classified, this.scrub),
      };
      seen.set(request, record);
      recording.requests.push(record);
    });
    this.context.on("response", (response) => {
      const record = seen.get(response.request());
      if (!record) return;
      record.status = response.status();
      if (record.kind === "library" && response.ok()) {
        void response
          .text()
          .then((source) => {
            this.library = {
              file: record.path.split("/").pop() ?? "",
              bytes: Buffer.byteLength(source),
              sha256: createHash("sha256").update(source).digest("hex"),
              patch: readShakaPatch(source),
            };
          })
          .catch(() => {});
      }
    });
    this.context.on("requestfailed", (request) => {
      const record = seen.get(request);
      const text = request.failure()?.errorText ?? "failed";
      // The player cancels requests all the time (a seek, a quality change).
      if (record && !/ABORTED|cancel/iu.test(text)) record.failure = text;
    });

    this.page.on("console", (message) => {
      if (message.type() === "error" && recording.errors.length < 40) {
        recording.errors.push(this.scrub(message.text()).slice(0, 200));
      }
    });
    this.page.on("pageerror", (error) => {
      if (recording.errors.length < 40) {
        recording.errors.push(
          `page error: ${this.scrub(String(error)).slice(0, 200)}`,
        );
      }
    });

    if (this.cdp) {
      // Chrome's media log names the decoder really in use.
      const last = new Map<string, Recording["decoders"][number]>();
      this.cdp.on("Media.playerPropertiesChanged", (changed) => {
        for (const property of changed.properties ?? []) {
          const value = String(property.value ?? "").replace(/"/gu, "");
          if (property.name === "kVideoDecoderName" && value) {
            const reading = { w: Date.now(), name: value };
            last.set(changed.playerId, reading);
            recording.decoders.push(reading);
          } else if (property.name === "kIsPlatformVideoDecoder") {
            const reading = last.get(changed.playerId);
            if (reading) reading.platform = value === "true";
          }
        }
      });
      await this.cdp.send("Media.enable").catch(() => {
        this.notes.push("no media log from this browser");
      });
    } else {
      this.notes.push("no DevTools session: no decoder names");
    }
  }

  /** Writes down something the test did. */
  act(kind: TestAction["kind"], detail?: string): number {
    const w = Date.now();
    this.recording.actions.push({
      w,
      kind,
      detail: detail === undefined ? undefined : this.scrub(detail),
    });
    return w;
  }

  latest(): Sample | undefined {
    return this.recording.samples.at(-1);
  }

  /**
   * Waits until the recording satisfies `check`. The page is not asked
   * anything: a script run from outside counts as a user's touch there, and
   * would unlock play that a real visitor has not unlocked.
   */
  async until(
    check: (recording: Recording) => boolean,
    timeoutMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (check(this.recording)) return true;
      if (Date.now() >= deadline) return false;
      await sleep(100);
    }
  }

  async watch(ms: number): Promise<void> {
    await sleep(ms);
  }

  /**
   * Cuts the page's line, or brings it back. The page is told, as on a real
   * computer (`offline` / `online` events).
   */
  async setLine(up: boolean): Promise<void> {
    if (this.cdp) {
      await this.cdp.send("Network.enable");
      await this.cdp.send("Network.emulateNetworkConditions", {
        offline: !up,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    } else {
      await this.context.setOffline(!up);
    }
    this.act(up ? "line-back" : "line-cut");
  }

  /**
   * Takes a small screenshot of the player area and writes down what it
   * shows (png.ts). This sees what the learner sees, whatever draws it: the
   * video, a layer over it, an error message.
   */
  async look(): Promise<void> {
    if (!this.cdp) return;
    try {
      // The player's place on the page, read in one question: a locator
      // waits for the page, and a look that waits misses what it is for.
      // Where the player was last, when a page shows none: a picture left
      // there is still seen. Asked once a second only: the question costs
      // as much time as the screenshot.
      if (!this.playerBox || Date.now() - this.playerBoxReadAt >= 1_000) {
        const { result } = await this.cdp.send("Runtime.evaluate", {
          expression: `(() => {
            const box = document.querySelector("[data-video-player-root]")?.getBoundingClientRect();
            return box ? [box.x + scrollX, box.y + scrollY, box.width, box.height].join(" ") : "";
          })()`,
          returnByValue: true,
        });
        const [x = 0, y = 0, width = 0, height = 0] = String(result.value ?? "")
          .split(" ")
          .map(Number);
        if (width >= 16 && height >= 9) {
          this.playerBox = { x, y, width, height };
        }
        this.playerBoxReadAt = Date.now();
      }
      const box = this.playerBox;
      if (!box) return;
      // The time is written down before the screenshot is asked for: what
      // it shows was on screen at that time or later, never before.
      const w = Date.now();
      const shot = await this.cdp.send("Page.captureScreenshot", {
        format: "png",
        optimizeForSpeed: true,
        clip: { ...box, scale: 48 / box.width },
      });
      const ms = Date.now() - w;
      const picture = readPng(Buffer.from(shot.data, "base64"));
      (this.recording.looks ??= []).push({
        w,
        ms,
        ...colourShares(picture),
        t: patternSeconds(picture),
      });
    } catch {
      // No player on the page just now, or the page is going away.
    }
  }

  /**
   * Looks at the player every `everyMs`, counted from the start of one
   * look to the start of the next, until the returned function is called.
   */
  watchPicture(everyMs = 200): () => Promise<void> {
    let stopped = false;
    const loop = (async () => {
      while (!stopped && !this.closed) {
        const startedAt = Date.now();
        await this.look();
        // Never one screenshot on the heels of the last: the page has to
        // play a video meanwhile.
        await sleep(Math.max(50, everyMs - (Date.now() - startedAt)));
      }
    })();
    return async () => {
      stopped = true;
      await loop;
    };
  }

  /** Slows the page's main thread by `rate` (Chromium only). */
  async slowMainThread(rate: number): Promise<void> {
    if (!this.cdp) {
      this.notes.push("main thread not slowed: no DevTools session");
      return;
    }
    await this.cdp.send("Emulation.setCPUThrottlingRate", { rate });
    this.notes.push(`main thread slowed ${rate}x`);
  }

  /** Sorted, for reading. */
  finished(): Recording {
    const byTime = (a: { w: number }, b: { w: number }) => a.w - b.w;
    this.recording.samples.sort(byTime);
    this.recording.events.sort(byTime);
    this.recording.requests.sort(byTime);
    this.recording.looks?.sort(byTime);
    return this.recording;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    // Let the last readings arrive.
    await sleep(300);
    await Promise.race([this.context.close().catch(() => {}), sleep(15_000)]);
    // A browser short of memory takes its time to let go of its files.
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        fs.rmSync(this.profileDirectory, { recursive: true, force: true });
        if (!fs.existsSync(this.profileDirectory)) return;
      } catch {
        // Chrome may still hold a file for a moment.
      }
      await sleep(1_000);
    }
    this.notes.push(`profile folder left behind: ${this.profileDirectory}`);
  }
}
