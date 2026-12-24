/*
 * The test API for Node-lab script checks: the website's (apps/web/.../sandbox/node.js,
 * "tests" section; same matchers, same words) running in real Node, plus server().
 * Only the harness imports this.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { pristine } from "./pristine.ts";
import { snapshot } from "./snapshot.ts";

export interface Veo {
  equal(a: unknown, b: unknown, approx?: boolean): boolean;
  describe(value: unknown): string;
  errorText(error: unknown): string;
  slug(name: string): string;
}

export interface ApiContext {
  veo: Veo;
  dir: string;
  entryFile: string;
  /** Node used to run the lab's programs. */
  node: string;
  hookFile: string;
  /** server() tells the harness while it waits for the server, which is not the test's time. */
  onWait?(waiting: boolean): void;
}

export interface Registered {
  name: string;
  fn: () => unknown;
  hidden: boolean;
}

// Captured at load: the learner can replace Promise.resolve / then before the callbacks run.
const NativePromise = Promise;
const nativeResolve = Promise.resolve;
const nativeThen = Promise.prototype.then;
const nativeApply = Reflect.apply;
const NativeRegExp = RegExp;
// instanceof asks the class's Symbol.hasInstance, which the learner can add to Map, Date ...
const nativeHasInstance = Function.prototype[Symbol.hasInstance];
const instanceOf = (value: unknown, type: unknown) =>
  nativeApply(nativeHasInstance, type, [value]) as boolean;

function fail(message: string): never {
  const error: any = new Error(message);
  error.name = "AssertionError";
  error.code = "ERR_ASSERTION";
  throw error;
}

/** Stops a program and what it started (Windows has no process groups). */
function killTree(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32")
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  else child.kill("SIGKILL");
}

export function createTestApi(ctx: ApiContext) {
  const { veo } = ctx;
  const registered: Registered[] = [];
  const running = new Set<ChildProcess>();
  // Messages are built even when a check passes. describe() runs JSON.stringify, which would
  // call a toJSON the learner added to Object.prototype / Array.prototype on the live
  // actual and expected values and could rewrite them for the next check, so describe a
  // prototype-less copy instead.
  const inspect = (value: unknown) => {
    if (typeof value === "string") return "'" + value + "'";
    try {
      return veo.describe(snapshot(value));
    } catch {
      return "[a value that could not be printed]";
    }
  };
  const d = inspect;

  function matchesError(error: any, expected: any): boolean {
    if (!expected) return true;
    if (typeof expected === "function")
      return expected.prototype !== undefined && instanceOf(error, expected);
    if (instanceOf(expected, NativeRegExp))
      return expected.test(String(error && error.message));
    if (typeof expected === "object")
      return Object.keys(expected).every((key) =>
        veo.equal(error && error[key], expected[key], false),
      );
    return true;
  }

  // Both run with the original built-ins: expect() is called after learner code loaded,
  // and the wrapping below must not depend on anything the learner can replace.
  const matchers = (actual: any, negate: boolean) =>
    pristine(() => buildMatchers(actual, negate));

  function buildMatchers(actual: any, negate: boolean): Record<string, any> {
    const check = (ok: boolean, message: string, negated: string) => {
      if (negate ? ok : !ok) fail(negate ? negated : message);
    };
    const compare = (ok: boolean, word: string, expected: unknown) =>
      check(
        ok,
        "Expected " + d(actual) + " to be " + word + " " + d(expected) + ".",
        "Expected " +
          d(actual) +
          " not to be " +
          word +
          " " +
          d(expected) +
          ".",
      );
    const calls = (name: string) => {
      const list = actual && actual.mock && actual.mock.calls;
      if (!list) fail(name + "() needs a function made with fn().");
      return list as unknown[][];
    };
    const api: Record<string, any> = {
      toBe: (expected: unknown) =>
        check(
          Object.is(actual, expected),
          "Expected " + d(expected) + ", got " + d(actual) + ".",
          "Expected anything but " + d(expected) + ".",
        ),
      toEqual: (expected: unknown) =>
        check(
          veo.equal(actual, expected, false),
          "Expected " + d(expected) + ", got " + d(actual) + ".",
          "Expected anything but " + d(expected) + ".",
        ),
      toStrictEqual: (expected: unknown) => api.toEqual(expected),
      toBeTruthy: () =>
        check(
          Boolean(actual),
          "Expected a truthy value, got " + d(actual) + ".",
          "Expected a falsy value, got " + d(actual) + ".",
        ),
      toBeFalsy: () =>
        check(
          !actual,
          "Expected a falsy value, got " + d(actual) + ".",
          "Expected a truthy value, got " + d(actual) + ".",
        ),
      toBeNull: () =>
        check(
          actual === null,
          "Expected null, got " + d(actual) + ".",
          "Expected anything but null.",
        ),
      toBeUndefined: () =>
        check(
          actual === undefined,
          "Expected undefined, got " + d(actual) + ".",
          "Expected a value, got undefined.",
        ),
      toBeDefined: () =>
        check(
          actual !== undefined,
          "Expected a value, got undefined.",
          "Expected undefined, got " + d(actual) + ".",
        ),
      toBeNaN: () =>
        check(
          Number.isNaN(actual),
          "Expected NaN, got " + d(actual) + ".",
          "Expected a number, got NaN.",
        ),
      toBeGreaterThan: (e: any) => compare(actual > e, "greater than", e),
      toBeGreaterThanOrEqual: (e: any) => compare(actual >= e, "at least", e),
      toBeLessThan: (e: any) => compare(actual < e, "less than", e),
      toBeLessThanOrEqual: (e: any) => compare(actual <= e, "at most", e),
      toBeCloseTo: (expected: number, digits?: number) => {
        const precision = digits === undefined ? 2 : digits;
        compare(
          Math.abs(expected - actual) < Math.pow(10, -precision) / 2,
          "close to",
          expected,
        );
      },
      toContain: (item: unknown) => {
        const ok =
          typeof actual === "string"
            ? actual.indexOf(item as string) >= 0
            : actual != null &&
              typeof actual[Symbol.iterator] === "function" &&
              Array.from(actual as Iterable<unknown>).some((entry) =>
                veo.equal(entry, item, false),
              );
        check(
          ok,
          "Expected " + d(actual) + " to contain " + d(item) + ".",
          "Expected " + d(actual) + " not to contain " + d(item) + ".",
        );
      },
      toHaveLength: (length: number) => {
        const size = actual == null ? undefined : actual.length;
        check(
          size === length,
          "Expected length " + length + ", got " + d(size) + ".",
          "Expected a length other than " + length + ".",
        );
      },
      toHaveProperty: (...args: any[]) => {
        const [pathArg, value] = args;
        const keys: string[] = Array.isArray(pathArg)
          ? pathArg
          : String(pathArg).split(".");
        let target = actual;
        let found = true;
        for (const key of keys) {
          if (target == null || !(key in Object(target))) {
            found = false;
            break;
          }
          target = target[key];
        }
        const ok =
          found && (args.length < 2 || veo.equal(target, value, false));
        check(
          ok,
          "Expected " +
            d(actual) +
            " to have property " +
            keys.join(".") +
            (args.length > 1 ? " = " + d(value) : "") +
            ".",
          "Expected " +
            d(actual) +
            " not to have property " +
            keys.join(".") +
            ".",
        );
      },
      toMatch: (pattern: any) => {
        const ok = instanceOf(pattern, NativeRegExp)
          ? pattern.test(String(actual))
          : String(actual).indexOf(pattern) >= 0;
        check(
          ok,
          "Expected " + d(actual) + " to match " + d(pattern) + ".",
          "Expected " + d(actual) + " not to match " + d(pattern) + ".",
        );
      },
      toMatchObject: (expected: any) => {
        const ok =
          actual != null &&
          Object.keys(expected).every((key) =>
            veo.equal(actual[key], expected[key], false),
          );
        check(
          ok,
          "Expected " + d(actual) + " to match " + d(expected) + ".",
          "Expected " + d(actual) + " not to match " + d(expected) + ".",
        );
      },
      toBeInstanceOf: (type: any) =>
        check(
          instanceOf(actual, type),
          "Expected an instance of " +
            (type && type.name) +
            ", got " +
            d(actual) +
            ".",
          "Expected it not to be an instance of " + (type && type.name) + ".",
        ),
      toThrow: (expected?: any) => {
        if (typeof actual !== "function") fail("toThrow() needs a function.");
        let thrown: any = null;
        let threw = false;
        try {
          actual();
        } catch (error) {
          threw = true;
          thrown = error;
        }
        const ok =
          threw &&
          (expected === undefined ||
            (typeof expected === "string"
              ? String(thrown && thrown.message).indexOf(expected) >= 0
              : matchesError(thrown, expected)));
        check(
          ok,
          threw
            ? "It threw " + veo.errorText(thrown) + ", not the expected error."
            : "Expected it to throw an error.",
          "Expected it not to throw, but it threw " +
            veo.errorText(thrown) +
            ".",
        );
      },
      toHaveBeenCalled: () =>
        check(
          calls("toHaveBeenCalled").length > 0,
          "Expected it to be called.",
          "Expected it not to be called.",
        ),
      toHaveBeenCalledTimes: (times: number) => {
        const list = calls("toHaveBeenCalledTimes");
        check(
          list.length === times,
          "Expected " + times + " calls, got " + list.length + ".",
          "Expected other than " + times + " calls.",
        );
      },
      toHaveBeenCalledWith: (...args: unknown[]) => {
        const list = calls("toHaveBeenCalledWith");
        check(
          list.some((call) => veo.equal(call, args, false)),
          "Expected a call with " + d(args) + ", got " + d(list) + ".",
          "Expected no call with " + d(args) + ".",
        );
      },
    };
    // Each check runs with the originals too.
    for (const name of Object.keys(api)) {
      const matcher = api[name];
      api[name] = (...args: unknown[]) => pristine(() => matcher(...args));
    }
    return api;
  }

  const expect = (actual: unknown) => pristine(() => buildExpect(actual));

  function buildExpect(actual: unknown) {
    const api: Record<string, any> = matchers(actual, false);
    api.not = matchers(actual, true);
    api.resolves = {};
    api.rejects = {};
    Object.keys(api).forEach((name) => {
      if (typeof api[name] !== "function") return;
      // Every part runs with the originals: it executes after expect() has returned.
      api.resolves[name] = (...args: unknown[]) =>
        pristine(() =>
          nativeApply(
            nativeThen,
            nativeApply(nativeResolve, NativePromise, [actual]),
            [
              (value: unknown) =>
                pristine(() => matchers(value, false)[name]!(...args)),
            ],
          ),
        );
      api.rejects[name] = (...args: unknown[]) =>
        pristine(() =>
          nativeApply(
            nativeThen,
            nativeApply(nativeResolve, NativePromise, [actual]),
            [
              () => fail("Expected the promise to reject."),
              (error: unknown) =>
                pristine(() => matchers(error, false)[name]!(...args)),
            ],
          ),
        );
    });
    return api;
  }

  function fn(implementation?: (...args: any[]) => unknown) {
    const mock: any = function (this: unknown, ...args: unknown[]) {
      mock.mock.calls.push(args);
      return implementation ? implementation.apply(this, args) : undefined;
    };
    mock.mock = { calls: [] as unknown[][] };
    return mock;
  }

  function register(name: string, body: () => unknown, hidden: boolean) {
    registered.push({ name: String(name), fn: body, hidden });
  }
  const prefix: string[] = [];
  const describe = (name: string, body: () => void) => {
    prefix.push(String(name));
    try {
      body();
    } finally {
      prefix.pop();
    }
  };
  const test: any = (name: string, body: () => unknown) =>
    register([...prefix, String(name)].join(" › "), body, false);
  test.hidden = (name: string, body: () => unknown) =>
    register([...prefix, String(name)].join(" › "), body, true);

  const entryAbs = path.join(ctx.dir, ctx.entryFile);
  const spawnEntry = (
    args: string[],
    env: Record<string, string>,
    pre: string[] = [],
  ) => {
    const child = spawn(ctx.node, [...pre, entryAbs, ...args], {
      cwd: ctx.dir,
      env: { ...jobEnv, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    running.add(child);
    return child;
  };

  /** `node entry args…`: returns its output; a program still running after waitMs is stopped (exitCode null). */
  function run(
    argv?: unknown[],
    options?: { env?: Record<string, string>; waitMs?: number },
  ) {
    return new Promise<{
      stdout: string;
      stderr: string;
      exitCode: number | null;
    }>((resolve) => {
      const child = spawnEntry(
        Array.isArray(argv) ? argv.map(String) : [],
        options?.env ?? {},
      );
      let stdout = "";
      let stderr = "";
      child.stdout!.on("data", (c) => (stdout += c));
      child.stderr!.on("data", (c) => (stderr += c));
      let stopped = false;
      const timer = setTimeout(() => {
        stopped = true;
        killTree(child);
      }, options?.waitMs || 1000);
      child.on("close", (code) => {
        clearTimeout(timer);
        running.delete(child);
        resolve({ stdout, stderr, exitCode: stopped ? null : code });
      });
    });
  }

  /** Starts the entry as a web server on a free PORT and answers requests to it. */
  async function server(options?: { env?: Record<string, string> }) {
    ctx.onWait?.(true);
    try {
      return await startServer(options);
    } finally {
      ctx.onWait?.(false);
    }
  }

  async function startServer(options?: { env?: Record<string, string> }) {
    const port = await freePort();
    const child = spawnEntry(
      [],
      { ...options?.env, PORT: String(port), HOST: "127.0.0.1" },
      ["--require", ctx.hookFile],
    );
    let output = "";
    let fixedPort = false;
    let exited = false;
    const onData = (c: Buffer) => {
      output += c;
      if (output.includes("@@veo-fixed-port@@")) fixedPort = true;
    };
    child.stdout!.on("data", onData);
    child.stderr!.on("data", onData);
    child.on("close", () => {
      exited = true;
      running.delete(child);
    });
    const stop = async () => {
      if (exited) return;
      const closed = new Promise((r) => child.once("close", r));
      killTree(child);
      await closed;
    };
    const until = Date.now() + 5000;
    for (;;) {
      if (fixedPort) {
        await stop();
        throw new Error("Your server must listen on process.env.PORT.");
      }
      if (await canConnect(port)) break;
      if (exited)
        throw new Error(
          "Your server stopped before it started listening." + tail(output),
        );
      if (Date.now() >= until) {
        await stop();
        throw new Error("Your server did not start listening within 5 s.");
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    const url = `http://127.0.0.1:${port}`;
    return {
      port,
      url,
      output: () => output.replace(/@@veo-fixed-port@@ \d+\n?/g, ""),
      stop,
      async request(
        p: string,
        init: {
          method?: string;
          headers?: Record<string, string>;
          body?: string | object;
        } = {},
      ) {
        const headers = { ...init.headers };
        let body: string | undefined;
        if (typeof init.body === "string") body = init.body;
        else if (init.body !== undefined) {
          body = JSON.stringify(init.body);
          headers["content-type"] ??= "application/json";
        }
        const res = await fetch(url + p, {
          method: init.method,
          headers,
          body,
        });
        const text = await res.text();
        return {
          status: res.status,
          headers: Object.fromEntries(res.headers),
          text,
          json: () => JSON.parse(text) as unknown,
        };
      },
    };
  }

  const stopAll = () => running.forEach(killTree);

  return { registered, test, describe, expect, fn, run, server, stopAll };
}

// The env this harness was started with (already without the API's secrets).
const jobEnv = { ...process.env };

/** The end of the output; a missing file or package is named first by Node, far above the end. */
const tail = (text: string) => {
  const missing = /Cannot find (?:module|package) '[^']+'/.exec(text)?.[0];
  if (missing) return ` ${missing}`;
  return text.trim() ? " " + text.trim().slice(-300) : "";
};

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

function canConnect(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => (socket.destroy(), resolve(false)));
  });
}
