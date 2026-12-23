import { createHmac } from "node:crypto";
import {
  chmodSync,
  chownSync,
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isDeepStrictEqual, parseEnv } from "node:util";
import {
  connectConfirm,
  FEATURES,
  retireOldKeys,
  type ConnectLink,
} from "./settings.ts";

/** Connecting VeoLMS Media to an academy that runs from source, without Docker. */

type Env = Record<string, string | undefined>;

export function readEnv(file: string): Env {
  if (!existsSync(file))
    throw new Error(
      `There is no ${file}. Set up your academy first (see .env.example).`,
    );
  return parseEnv(readFileSync(file, "utf8"));
}

/** The academy's address, as VeoLMS Media wants it. */
export function sourceOrigin(env: Env): string {
  const url = URL.canParse(env.WEB_URL ?? "") ? new URL(env.WEB_URL!) : null;
  if (url?.protocol !== "https:")
    throw new Error(
      "VeoLMS Media must reach your academy at a public https address: set WEB_URL in .env to it first.",
    );
  return url.origin;
}

/** Where the API is reached from outside: the website's API address without /v1. */
export function publicApiUrl(env: Env): string {
  return new URL(env.VITE_API_BASE_URL || "/v1", env.WEB_URL).href.replace(
    /(\/v1)?\/*$/,
    "",
  );
}

/** Sets values in .env text; comments, order and other lines stay. */
export function withValues(
  text: string,
  values: Record<string, string>,
): string {
  const left = new Set(Object.keys(values));
  const line = (key: string) => `${key}='${values[key]}'`;
  const lines = text
    .replace(/\n$/, "")
    .split("\n")
    .flatMap((old) => {
      const key = old.match(/^\s*(?:export\s+)?([\w.-]+)\s*=/)?.[1];
      if (!key || !Object.hasOwn(values, key)) return [old];
      return left.delete(key) ? [line(key)] : [];
    });
  const result = `${[...lines, ...[...left].map(line)].join("\n")}\n`;
  // A value over several lines, or a quote left open, can break a line edit.
  if (
    !isDeepStrictEqual(
      { ...parseEnv(result) },
      { ...parseEnv(text), ...values },
    )
  )
    throw new Error(
      "a value over several lines or an open quote is in the way.",
    );
  return result;
}

function replaceFile(
  path: string,
  data: string | Buffer,
  { uid, gid }: { uid: number; gid: number },
  mode = 0o600,
): void {
  const temp = `${path}.new`;
  rmSync(temp, { force: true });
  try {
    writeFileSync(temp, data, { mode: 0o600, flag: "wx" });
    // The API may run as another user than the one running this.
    chownSync(temp, uid, gid);
    chmodSync(temp, mode);
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export interface SavedSource {
  env: Env;
  /** Puts the earlier .env back, byte for byte. */
  restore(): void;
}

/** Writes the connected settings to .env. The new keys are turned off if that fails. */
export async function saveSource(
  file: string,
  connected: Record<string, string>,
  link: ConnectLink,
): Promise<SavedSource> {
  try {
    const target = realpathSync(file);
    const old = readFileSync(target);
    const owner = statSync(target);
    const text = old.toString("utf8");
    const before: Env = parseEnv(text);
    const next = withValues(text, {
      ...FEATURES.storage.fixed,
      ...connected,
      // The website build reads this one before CDN_URL.
      ...(connected.CDN_URL && { VITE_CDN_URL: connected.CDN_URL }),
      ...(link.services.includes("videos") &&
        !before.API_PUBLIC_URL && { API_PUBLIC_URL: publicApiUrl(before) }),
    });
    replaceFile(`${file}.before-settings`, old, owner);
    replaceFile(target, next, owner);
    return {
      env: parseEnv(next),
      restore: () => replaceFile(target, old, owner, owner.mode & 0o777),
    };
  } catch (error) {
    await connectConfirm(link, false);
    throw new Error(
      `Could not change ${file}: ${(error as Error).message}\n  Nothing was changed.`,
      { cause: error },
    );
  }
}

/**
 * Which settings the API at `base` runs with: sends a signed event about no
 * video, which the API only answers. The answer names its video and storage
 * keys, as a hash.
 */
export async function probeApi(
  base: string,
  env: Env,
  timeoutMs = 10_000,
): Promise<"new" | "old" | "down"> {
  const sign = (text: string) =>
    createHmac("sha256", env.VEO_MEDIA_WEBHOOK_SECRET!)
      .update(text)
      .digest("hex");
  const body = JSON.stringify({
    id: "evt_connect_check",
    type: "video.ready",
    created_at: new Date().toISOString(),
    data: { video: { id: "vid_none", status: "ready" } },
  });
  const t = Math.floor(Date.now() / 1000);
  try {
    const response = await fetch(`${base}/v1/webhooks/veo-media`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "veolms-signature": `t=${t},v1=${sign(`${t}.${body}`)}`,
        // A kept connection would always reach the same API process.
        connection: "close",
      },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status >= 500) return "down";
    const answer: any = await response.json().catch(() => null);
    return response.ok &&
      answer?.data?.keyCheck ===
        sign(
          `${env.VEO_MEDIA_API_KEY ?? ""}:${env.STORAGE_ACCESS_KEY_ID ?? ""}`,
        )
      ? "new"
      : "old";
  } catch {
    return "down";
  }
}

// shortcut: pm2 shares connections out in turn, so this many answers in a row
// covers that many API processes; raise it if an academy runs more.
const PROBES = 20;

/** Gives a restarting API about 15 seconds to answer with the new settings. */
export async function waitForApi(
  env: Env,
  waitMs = 15_000,
): Promise<"new" | "old" | "down"> {
  const base = `http://127.0.0.1:${env.API_PORT || 4000}`;
  const end = Date.now() + waitMs;
  const probe = () => probeApi(base, env, Math.max(1, end - Date.now()));
  for (;;) {
    let state = await probe();
    for (let more = 1; state === "new" && more < PROBES; more++)
      state = await probe();
    // The next try needs a second to wait and one to ask.
    if (state === "new" || Date.now() + 2_000 >= end) return state;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

/**
 * Waits for the owner to restart the API. The older keys are turned off only
 * once the running API proves it has the new ones; the new keys only once
 * .env no longer holds them. False: undone.
 */
export async function finishSource(
  { env, restore }: SavedSource,
  link: ConnectLink,
  ask: (question: string, fallback: string) => Promise<string>,
  waitMs?: number,
): Promise<boolean> {
  console.log(`
  The new settings are saved in .env. The earlier ones are in .env.before-settings.

  Now restart the API and any other VeoLMS process you run. With pm2:

     pm2 reload ecosystem.config.cjs --only veolms-api --update-env

  If you stop here, the new settings stay saved and older keys keep working.
`);
  for (;;) {
    const answer = await ask("Press Enter after the restart, or type undo", "");
    if (answer.toLowerCase() === "undo") {
      restore();
      await connectConfirm(link, false);
      console.log(
        "\n  The earlier .env is back. If you already restarted the API, restart it again.\n",
      );
      return false;
    }
    if (answer) continue;
    console.log("  Checking the API (up to 15 seconds) ...");
    const state = await waitForApi(env, waitMs);
    if (state === "new") break;
    console.log(
      state === "old"
        ? "  The API still runs with the old settings. Restart it, then press Enter.\n  If you did restart it, pm2 or systemd may set some of these values itself: they win over .env."
        : `  The API is not answering on port ${env.API_PORT || 4000}. Start it, then press Enter. If it does not start, check its log or type undo.`,
    );
  }
  const oldKeys = await retireOldKeys(link);
  console.log("  The API uses the new settings.");
  if (oldKeys) console.log(`  ${oldKeys}`);
  if (!link.services.includes("videos")) return true;
  const base = env.API_PUBLIC_URL!.replace(/\/+$/, "");
  if (!base.startsWith("https://") || (await probeApi(base, env)) !== "new")
    console.log(
      `  Warning: your API did not answer at ${base}/v1/webhooks/veo-media, where VeoLMS Media reports finished videos.\n  Until it does, new videos stay "processing". Check API_PUBLIC_URL in .env and your web server.`,
    );
  return true;
}
