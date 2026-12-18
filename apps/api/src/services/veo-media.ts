import type { ServerConfig } from "@veolms/config";

type VeoMediaConfig = Pick<
  ServerConfig,
  "VIDEO_DISPATCH_STRATEGY" | "MEDIACONVERT_ENDPOINT"
>;

const CONNECTED_FOR_MS = 5 * 60_000;
const NOT_CONNECTED_FOR_MS = 30_000;
const PROBE_TIMEOUT_MS = 3_000;

let cached: {
  endpoint: string;
  until: number;
  result: Promise<boolean>;
} | null = null;

/** Asks the encoder's `/healthz` whether it is Veo Media. Never throws. */
async function probe(endpoint: string, fetchImpl: typeof fetch) {
  const base = endpoint.replace(/\/+$/u, "").replace(/\/2017-08-29$/u, "");
  try {
    const response = await fetchImpl(`${base}/healthz`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (response.status !== 200) return false;
    const body = (await response.json()) as { service?: unknown } | null;
    return body?.service === "veo-media";
  } catch {
    return false;
  }
}

/**
 * Whether VeoLMS encodes through Veo Media (its MediaConvert-compatible
 * service): the MediaConvert strategy, an endpoint, and that endpoint
 * saying it is Veo Media. The answer is kept 5 minutes (30 s when no),
 * per endpoint, so a course page does not ask on every read.
 */
export function isVeoMediaConnected(
  config: VeoMediaConfig,
  options: { fetch?: typeof fetch; now?: () => number } = {},
): Promise<boolean> {
  const endpoint = config.MEDIACONVERT_ENDPOINT?.trim();
  const strategy = config.VIDEO_DISPATCH_STRATEGY;
  if (!endpoint || (strategy !== "mediaconvert" && strategy !== "inbuilt")) {
    return Promise.resolve(false);
  }
  const now = options.now ?? Date.now;
  if (cached?.endpoint === endpoint && now() < cached.until) {
    return cached.result;
  }
  // Callers arriving while the probe runs share it (until: Infinity).
  const entry = {
    endpoint,
    until: Number.POSITIVE_INFINITY,
    result: probe(endpoint, options.fetch ?? fetch),
  };
  cached = entry;
  void entry.result.then((connected) => {
    entry.until = now() + (connected ? CONNECTED_FOR_MS : NOT_CONNECTED_FOR_MS);
  });
  return entry.result;
}
