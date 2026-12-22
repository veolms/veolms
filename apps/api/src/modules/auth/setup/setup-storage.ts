import crypto from "node:crypto";

import type { SetupStorageRequest } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import { S3StorageService, StorageDeleteRefusedError } from "@veolms/storage";
import type { Kysely } from "kysely";

import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";
import { decryptSecret, encryptSecret } from "../../../lib/secret-crypto.ts";
import * as setupRepository from "./setup.repository.ts";

// Read before anything saved is written into `config`: the server's own keys
// always win, and then nothing is loaded, saved or polled.
export const storageSetOnServer = Boolean(
  config.STORAGE_ACCESS_KEY_ID && config.STORAGE_SECRET_ACCESS_KEY,
);
const serverMediaconvertEndpoint = config.MEDIACONVERT_ENDPOINT;
const FOLLOW_INTERVAL_MS = 30_000;

/** `updated_at` of the saved row this process last tried to apply. */
let appliedAt: number | undefined;

type StorageLogger = { error(details: object, message: string): void };

/** For scripts and workers, which have no app logger yet. */
export const stderrLogger: StorageLogger = {
  error(details, message) {
    const { err } = details as { err?: unknown };
    process.stderr.write(
      `${JSON.stringify({ error: message, detail: err instanceof Error ? err.message : undefined })}\n`,
    );
  },
};

type SavedStorage = NonNullable<
  Awaited<ReturnType<typeof setupRepository.findStorageSettings>>
>;

/**
 * Writes the saved connection into the shared `config`, which everything
 * that uses storage reads, and into a storage service already built from it.
 */
function applySaved(saved: SavedStorage, storage?: S3StorageService): void {
  appliedAt = saved.updated_at.getTime();
  const connection = {
    bucket: saved.bucket,
    endpoint: saved.endpoint ?? undefined,
    region: saved.region,
    accessKeyId: saved.access_key_id,
    secretAccessKey: decryptSecret(saved.secret_access_key_encrypted),
    forcePathStyle: saved.force_path_style,
  };
  Object.assign(config, {
    STORAGE_BUCKET: connection.bucket,
    STORAGE_ENDPOINT: connection.endpoint,
    STORAGE_REGION: connection.region,
    STORAGE_ACCESS_KEY_ID: connection.accessKeyId,
    STORAGE_SECRET_ACCESS_KEY: connection.secretAccessKey,
    STORAGE_FORCE_PATH_STYLE: connection.forcePathStyle,
    MEDIACONVERT_ENDPOINT:
      saved.mediaconvert_endpoint ?? serverMediaconvertEndpoint,
  });
  storage?.reconfigure(connection);
}

/** At start-up. A failure is logged and never stops the process. */
export async function loadSavedStorage(
  database: Kysely<Database>,
  logger: StorageLogger,
): Promise<void> {
  if (storageSetOnServer) return;
  try {
    const saved = await setupRepository.findStorageSettings(database);
    if (saved) applySaved(saved);
  } catch (err) {
    logger.error(
      { err },
      "Could not load the saved storage settings, so storage is not connected. If MFA_ENCRYPTION_KEY changed, put the old key back, or run `./veolms settings storage`.",
    );
  }
}

/**
 * Picks up storage connected through another API process. Returns a stop
 * function.
 */
export function followSavedStorage({
  database,
  storage,
  logger,
}: {
  database: Kysely<Database>;
  storage: S3StorageService;
  logger: StorageLogger;
}): () => void {
  if (storageSetOnServer || config.NODE_ENV === "test") return () => {};
  const timer = setInterval(() => {
    void (async () => {
      const saved = await setupRepository.findStorageSettings(database);
      if (saved && saved.updated_at.getTime() !== appliedAt) {
        applySaved(saved, storage);
      }
    })().catch((err: unknown) => {
      logger.error({ err }, "Could not apply the saved storage settings");
    });
  }, FOLLOW_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}

function resolveStorageConnection(input: SetupStorageRequest) {
  const region = input.region.trim();
  let endpoint = input.endpoint?.trim() || undefined;
  if (input.provider === "veolms_media") {
    endpoint ??= "https://storage.media.veolms.org";
  } else if (input.provider === "gcs") {
    endpoint ??= "https://storage.googleapis.com";
  } else if (input.provider === "spaces") {
    endpoint ??= `https://${region}.digitaloceanspaces.com`;
  }

  return {
    endpoint,
    region,
    bucket: input.bucket.trim(),
    accessKeyId: input.accessKeyId.trim(),
    secretAccessKey: input.secretAccessKey.trim(),
    forcePathStyle: input.provider === "other",
  };
}

/** A plain sentence for a failed test write; provider text stays in the log. */
function describeProbeError(error: unknown): string {
  if (error instanceof StorageDeleteRefusedError) {
    return "These keys can write to the bucket but not delete from it. Give them delete access too.";
  }
  const { name, $metadata } = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const status = $metadata?.httpStatusCode;
  if (name === "InvalidAccessKeyId" || status === 401) {
    return "The storage service does not know that Access Key ID.";
  }
  if (name === "SignatureDoesNotMatch") {
    return "The Secret Access Key does not match that Access Key ID.";
  }
  if (name === "NoSuchBucket") {
    return "That bucket was not found. Check the bucket name.";
  }
  if (
    name === "PermanentRedirect" ||
    name === "AuthorizationHeaderMalformed" ||
    status === 301
  ) {
    return "That bucket is in another region. Check the region.";
  }
  if (name === "AccessDenied" || status === 403) {
    return "These keys are not allowed to write to that bucket.";
  }
  if (status === undefined) {
    return "Could not reach the storage address. Check the endpoint and region.";
  }
  return "The storage service refused the test file. Check the details and try again.";
}

export async function testAndSaveSetupStorage(
  database: Kysely<Database>,
  storageService: S3StorageService | undefined,
  input: SetupStorageRequest,
  logger: StorageLogger,
): Promise<void> {
  const resolved = resolveStorageConnection(input);

  // Short limits: someone is waiting on the setup page.
  const probe = new S3StorageService({
    ...resolved,
    maxAttempts: 1,
    requestHandler: {
      connectionTimeout: 5_000,
      requestTimeout: 10_000,
      throwOnRequestTimeout: true,
    },
  });

  try {
    await probe.verifyWritable(
      `public/_veolms_setup_test_${crypto.randomUUID()}.txt`,
    );
  } catch (error) {
    const cause = (
      error instanceof StorageDeleteRefusedError ? error.cause : error
    ) as Error & { $metadata?: { httpStatusCode?: number } };
    // Named fields only: the SDK's error object can carry the key id.
    logger.error(
      {
        name: cause.name,
        status: cause.$metadata?.httpStatusCode,
        reason: cause.message
          .replaceAll(resolved.accessKeyId, "***")
          .replaceAll(resolved.secretAccessKey, "***"),
      },
      "Storage test write failed",
    );
    throw new AppError(
      400,
      "STORAGE_CONNECTION_FAILED",
      describeProbeError(error),
    );
  }

  const updatedAt = new Date();
  const row = {
    provider: input.provider,
    endpoint: resolved.endpoint ?? null,
    region: resolved.region,
    bucket: resolved.bucket,
    access_key_id: resolved.accessKeyId,
    secret_access_key_encrypted: encryptSecret(resolved.secretAccessKey),
    force_path_style: resolved.forcePathStyle,
    mediaconvert_endpoint:
      input.provider === "veolms_media"
        ? "https://api.media.veolms.org/2017-08-29"
        : null,
    updated_at: updatedAt,
  };
  await setupRepository.saveStorageSettings(database, row);
  applySaved({ id: true, ...row }, storageService);
}
