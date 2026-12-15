import os from "node:os";
import { z } from "zod";
import { HWACCELS } from "@veolms/contracts/media-processing";

/**
 * The worker's own environment: only what it needs (database, storage,
 * MEDIA_WORKER_*), so a remote worker does not need the API's full `.env`.
 */

const booleanValue = z
  .union([z.boolean(), z.string()])
  .transform((value, context) => {
    if (typeof value === "boolean") return value;
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off", ""].includes(normalized)) return false;
    context.addIssue({ code: "custom", message: "Expected a boolean." });
    return z.NEVER;
  });

const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const tagList = z
  .string()
  .optional()
  .transform((value) => [
    ...new Set(
      (value ?? "")
        .split(",")
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean),
    ),
  ])
  .pipe(
    z.array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "Tags are a-z, 0-9, _ and -."),
    ),
  );

export const workerEnvSchema = z.object({
  DATABASE_URL: z
    .string()
    .trim()
    .min(1, "DATABASE_URL is required.")
    .refine((value) => /^postgres(ql)?:\/\//.test(value), {
      message: "DATABASE_URL must be a postgres:// URL.",
    }),

  STORAGE_ENDPOINT: optionalText,
  STORAGE_REGION: z.string().trim().default("us-east-1"),
  STORAGE_ACCESS_KEY_ID: optionalText,
  STORAGE_SECRET_ACCESS_KEY: optionalText,
  STORAGE_BUCKET: z.string().trim().min(1).default("veolms"),
  STORAGE_FORCE_PATH_STYLE: booleanValue.default(false),

  MEDIA_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),
  MEDIA_WORKER_THREADS: z.coerce.number().int().min(0).max(256).default(0),
  MEDIA_WORKER_NICE: z.coerce.number().int().min(0).max(19).default(10),
  MEDIA_WORKER_HWACCEL: z.enum(HWACCELS).default("none"),
  MEDIA_WORKER_TAGS: tagList,
  MEDIA_WORKER_TMP_DIR: optionalText,
  MEDIA_WORKER_NAME: optionalText,
  MEDIA_WORKER_POLL_SECONDS: z.coerce.number().int().min(1).max(300).default(5),
  MEDIA_WORKER_DRAIN_SECONDS: z.coerce
    .number()
    .int()
    .min(0)
    .max(3600)
    .default(60),
  MEDIA_WORKER_ALLOW_RAW_ARGS: booleanValue.default(false),
  /** A specific ffmpeg binary; else ~/.veolms/bin, PATH, then a download. */
  MEDIA_WORKER_FFMPEG_PATH: optionalText,
});

export interface WorkerConfig {
  databaseUrl: string;
  storage: {
    endpoint: string | undefined;
    region: string;
    accessKeyId: string | undefined;
    secretAccessKey: string | undefined;
    bucket: string;
    forcePathStyle: boolean;
  };
  concurrency: number;
  threads: number;
  nice: number;
  hwaccel: (typeof HWACCELS)[number];
  tags: string[];
  tmpDir: string;
  name: string;
  pollSeconds: number;
  drainSeconds: number;
  allowRawArgs: boolean;
  ffmpegPath: string | undefined;
}

/** Parses the environment; throws one readable error listing every problem. */
export function parseWorkerConfig(
  env: Record<string, string | undefined> = process.env,
): WorkerConfig {
  // `KEY=` in an env file means "not set", not an empty value.
  const present = Object.fromEntries(
    Object.entries(env).filter(
      ([, value]) => value !== undefined && value.trim() !== "",
    ),
  );
  const parsed = workerEnvSchema.safeParse(present);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid media worker configuration: ${problems}`);
  }
  const value = parsed.data;
  return {
    databaseUrl: value.DATABASE_URL,
    storage: {
      endpoint: value.STORAGE_ENDPOINT,
      region: value.STORAGE_REGION,
      accessKeyId: value.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: value.STORAGE_SECRET_ACCESS_KEY,
      bucket: value.STORAGE_BUCKET,
      forcePathStyle: value.STORAGE_FORCE_PATH_STYLE,
    },
    concurrency: value.MEDIA_WORKER_CONCURRENCY,
    threads: value.MEDIA_WORKER_THREADS,
    nice: value.MEDIA_WORKER_NICE,
    hwaccel: value.MEDIA_WORKER_HWACCEL,
    tags: value.MEDIA_WORKER_TAGS,
    tmpDir: value.MEDIA_WORKER_TMP_DIR ?? os.tmpdir(),
    name: (value.MEDIA_WORKER_NAME ?? os.hostname()).slice(0, 80),
    pollSeconds: value.MEDIA_WORKER_POLL_SECONDS,
    drainSeconds: value.MEDIA_WORKER_DRAIN_SECONDS,
    allowRawArgs: value.MEDIA_WORKER_ALLOW_RAW_ARGS,
    ffmpegPath: value.MEDIA_WORKER_FFMPEG_PATH,
  };
}
