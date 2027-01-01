import { createHmac, timingSafeEqual } from "node:crypto";
import type { ServerConfig } from "@veolms/config";

type VeoMediaConfig = Pick<
  ServerConfig,
  "VIDEO_DISPATCH_STRATEGY" | "MEDIACONVERT_ENDPOINT"
> &
  Partial<Pick<ServerConfig, "VEO_MEDIA_API_URL" | "VEO_MEDIA_API_KEY">>;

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
 * per endpoint, so a course page does not ask on every read. Always yes
 * when lesson videos go to Veo Media directly (VEO_MEDIA_API_URL).
 */
export function isVeoMediaConnected(
  config: VeoMediaConfig,
  options: { fetch?: typeof fetch; now?: () => number } = {},
): Promise<boolean> {
  if (config.VEO_MEDIA_API_URL && config.VEO_MEDIA_API_KEY) {
    return Promise.resolve(true);
  }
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

type VeoMediaApiConfig = Partial<
  Pick<ServerConfig, "VEO_MEDIA_API_URL" | "VEO_MEDIA_API_KEY">
>;

const REQUEST_TIMEOUT_MS = 15_000;

/** A non-2xx answer from Veo Media, with its own error code. */
export class VeoMediaError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "VeoMediaError";
    this.status = status;
    this.code = code;
  }
}

export type VeoMediaVideoStatus =
  | "waiting_upload"
  | "queued"
  | "processing"
  | "partially_ready"
  | "ready"
  | "errored"
  | "deleted";

export interface VeoMediaVideo {
  id: string;
  external_id?: string | null;
  status: VeoMediaVideoStatus;
  duration?: number | null;
  revision?: number | null;
  folder?: string;
  outputs?: { hls: string; dash: string; final: boolean } | null;
  error?: { code: string; message: string | null } | null;
}

/** Where a video (webhook or GET /videos/:id) plays from; null when not yet known. */
export function veoMediaPlaybackOf(
  video: Pick<VeoMediaVideo, "revision" | "folder" | "outputs">,
): VeoMediaPlayback | null {
  const { revision, folder, outputs } = video;
  return typeof revision === "number" && folder && outputs
    ? {
        folder,
        revision,
        hls: outputs.hls,
        dash: outputs.dash,
        final: outputs.final,
      }
    : null;
}

export type VeoMediaUpload =
  | { method: "PUT"; url: string; headers: Record<string, string> }
  | { method: "parts"; part_size: number; part_count: number };

/**
 * Veo Media's API, when VEO_MEDIA_API_URL and VEO_MEDIA_API_KEY are set
 * (null otherwise). Lesson videos are uploaded to, encoded by and played
 * from Veo Media through it.
 */
export function createVeoMediaClient(
  config: VeoMediaApiConfig | undefined,
  fetchImpl: typeof fetch = fetch,
) {
  const url = config?.VEO_MEDIA_API_URL?.trim();
  const key = config?.VEO_MEDIA_API_KEY?.trim();
  if (!url || !key) return null;
  const base = `${url.replace(/\/+$/u, "")}/v1`;

  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ) {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const json = (await response.json().catch(() => null)) as
      (T & { error?: { code?: string; message?: string } }) | null;
    if (!response.ok) {
      throw new VeoMediaError(
        response.status,
        json?.error?.code ?? "veo_media_error",
        json?.error?.message ?? `Veo Media answered ${response.status}.`,
      );
    }
    return json as T;
  }
  const video = (id: string) => `/videos/${encodeURIComponent(id)}`;

  return {
    createVideo: (body: {
      size: number;
      title?: string;
      external_id?: string;
      content_type?: string;
      upload_mode?: "single" | "parts";
      settings?: { webhook_url?: string; watermark?: boolean };
    }) =>
      call<{ video: VeoMediaVideo; upload: VeoMediaUpload }>(
        "POST",
        "/videos",
        body,
      ),
    signParts: (id: string, partNumbers: number[]) =>
      call<{ parts: Array<{ part_number: number; url: string }> }>(
        "POST",
        `${video(id)}/upload-parts`,
        { part_numbers: partNumbers },
      ),
    completeUpload: (id: string) =>
      call<{ video: VeoMediaVideo }>("POST", `${video(id)}/upload-complete`),
    getVideo: (id: string, signal?: AbortSignal) =>
      call<{ video: VeoMediaVideo }>("GET", video(id), undefined, signal),
    getProgress: (id: string) =>
      call<{ percent: number }>("GET", `${video(id)}/progress`),
    playback: (
      id: string,
      body: { ttl_seconds?: number; viewer_id?: string },
    ) =>
      call<{
        hls: string;
        dash: string;
        /** A signed link to a JPEG; null when the video has none. */
        poster?: string | null;
        expires_at: string;
        final?: boolean;
      }>("POST", `${video(id)}/playback`, body),
    deleteVideo: (id: string) => call<unknown>("DELETE", video(id)),
  };
}

export type VeoMediaClient = NonNullable<
  ReturnType<typeof createVeoMediaClient>
>;

/**
 * Checks a Veo Media webhook's `veolms-signature` header
 * (`t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`), as Veo
 * Media's own verifyWebhook does: signed with `secret`, at most 5 minutes
 * from now either way.
 */
export function verifyVeoMediaWebhook(
  secret: string,
  rawBody: string,
  header: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const parts = new Map(
    header.split(",").map((part) => {
      const at = part.indexOf("=");
      return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
    }),
  );
  const t = Number(parts.get("t"));
  const v1 = parts.get("v1") ?? "";
  if (!Number.isInteger(t) || Math.abs(nowSeconds - t) > 300) return false;
  const expected = createHmac("sha256", secret)
    .update(`${t}.${rawBody}`)
    .digest();
  const given = Buffer.from(v1, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Where a video's current revision is, to sign its playback links here:
 * the video folder (`o/<org>/v/<video>/`), the revision number, and its HLS
 * and DASH manifests relative to the revision. `final`: every size is in
 * (video.ready), not only the first ones (video.partially_ready).
 */
export interface VeoMediaPlayback {
  folder: string;
  revision: number;
  hls: string;
  dash: string;
  final: boolean;
}

/** Veo Media's video folder (media-core layout.ts videoFolder). */
export function veoMediaVideoFolder(orgId: string, videoId: string): string {
  return `o/${orgId}/v/${videoId}/`;
}

/**
 * A playback token for `folder`, as Veo Media's own signPlaybackToken
 * (media-core playback.ts) makes it; keep the two byte for byte:
 * `<kid>.<exp>.<b64url(folder)>[.<b64url(viewer)>].<hex HMAC-SHA256>`.
 */
export function signVeoMediaPlaybackToken(
  kid: string,
  secret: string,
  folder: string,
  expiresAt: number,
  viewerId?: string,
): string {
  const folder64 = Buffer.from(folder).toString("base64url");
  if (viewerId === undefined) {
    const sig = createHmac("sha256", secret)
      .update(`${kid}.${expiresAt}.${folder}`)
      .digest("hex");
    return `${kid}.${expiresAt}.${folder64}.${sig}`;
  }
  const bytes = Buffer.byteLength(viewerId);
  if (bytes < 1 || bytes > 128) {
    throw new Error("Viewer id must be 1 to 128 bytes.");
  }
  const sig = createHmac("sha256", secret)
    .update(`${kid}.${expiresAt}.${folder}.${viewerId}`)
    .digest("hex");
  return `${kid}.${expiresAt}.${folder64}.${Buffer.from(viewerId).toString("base64url")}.${sig}`;
}

const PLAYBACK_URL = /\/t\/([^/]+)\/r(\d+)\/([^?#]+)/u;

/**
 * The token and the playback place in a `POST /videos/:id/playback`
 * answer (`<delivery>/t/<token>/r<n>/<manifest>`); null for another shape.
 */
export function parseVeoMediaPlayback(answer: {
  hls: string;
  dash: string;
  final?: boolean;
}): { token: string; playback: VeoMediaPlayback } | null {
  const hls = PLAYBACK_URL.exec(answer.hls);
  const dash = PLAYBACK_URL.exec(answer.dash);
  const token = hls?.[1];
  const folder64 = token?.split(".")[2];
  if (!hls || !dash || !token || !folder64) return null;
  return {
    token,
    playback: {
      folder: Buffer.from(folder64, "base64url").toString(),
      revision: Number(hls[2]),
      hls: hls[3]!,
      dash: dash[3]!,
      final: answer.final ?? false,
    },
  };
}
