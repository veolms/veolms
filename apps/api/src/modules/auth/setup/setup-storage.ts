import crypto from "node:crypto";
import type { SetupStorageRequest } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import { S3StorageService } from "@veolms/storage";
import type { Kysely } from "kysely";

import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";

function deriveKey(): Buffer {
  const secret = config.MFA_ENCRYPTION_KEY || config.SESSION_SECRET;
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

export function encryptStorageSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function decryptStorageSecret(encoded: string): string {
  const parts = encoded.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted storage secret format.");
  }
  const [ivB64, tagB64, dataB64] = parts as [string, string, string];
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    deriveKey(),
    Buffer.from(ivB64, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function resolveStorageConnection(input: SetupStorageRequest): {
  endpoint: string | undefined;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  mediaconvertEndpoint: string | undefined;
} {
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
    forcePathStyle: false,
    mediaconvertEndpoint:
      input.provider === "veolms_media"
        ? input.mediaconvertEndpoint?.trim() ||
          "https://api.media.veolms.org/2017-08-29"
        : undefined,
  };
}

export async function testAndSaveSetupStorage(
  database: Kysely<Database>,
  storageService: S3StorageService | undefined,
  input: SetupStorageRequest,
): Promise<void> {
  const resolved = resolveStorageConnection(input);

  const probe = new S3StorageService({
    bucket: resolved.bucket,
    endpoint: resolved.endpoint,
    region: resolved.region,
    accessKeyId: resolved.accessKeyId,
    secretAccessKey: resolved.secretAccessKey,
    forcePathStyle: resolved.forcePathStyle,
  });

  const probeKey = `public/_veolms_setup_test_${crypto.randomUUID()}.txt`;
  try {
    await probe.verifyWritable(probeKey);
  } catch (error) {
    const message =
      error instanceof Error && error.message
        ? error.message
        : "Could not connect to the storage bucket.";
    throw new AppError(
      400,
      "STORAGE_CONNECTION_FAILED",
      `Could not write to that bucket: ${message}`,
    );
  }

  const encryptedSecret = encryptStorageSecret(resolved.secretAccessKey);
  await database
    .insertInto("self_host_storage_settings")
    .values({
      id: true,
      provider: input.provider,
      endpoint: resolved.endpoint ?? null,
      region: resolved.region,
      bucket: resolved.bucket,
      access_key_id: resolved.accessKeyId,
      secret_access_key_encrypted: encryptedSecret,
      force_path_style: resolved.forcePathStyle,
      mediaconvert_endpoint: resolved.mediaconvertEndpoint ?? null,
      updated_at: new Date(),
    })
    .onConflict((oc) =>
      oc.column("id").doUpdateSet({
        provider: input.provider,
        endpoint: resolved.endpoint ?? null,
        region: resolved.region,
        bucket: resolved.bucket,
        access_key_id: resolved.accessKeyId,
        secret_access_key_encrypted: encryptedSecret,
        force_path_style: resolved.forcePathStyle,
        mediaconvert_endpoint: resolved.mediaconvertEndpoint ?? null,
        updated_at: new Date(),
      }),
    )
    .execute();

  storageService?.reconfigure({
    bucket: resolved.bucket,
    endpoint: resolved.endpoint,
    region: resolved.region,
    accessKeyId: resolved.accessKeyId,
    secretAccessKey: resolved.secretAccessKey,
    forcePathStyle: resolved.forcePathStyle,
  });
}

export async function loadSavedSetupStorage(
  database: Kysely<Database>,
  storageService: S3StorageService,
): Promise<void> {
  if (config.STORAGE_ACCESS_KEY_ID && config.STORAGE_SECRET_ACCESS_KEY) {
    return;
  }
  const saved = await database
    .selectFrom("self_host_storage_settings")
    .selectAll()
    .where("id", "=", true)
    .executeTakeFirst()
    .catch(() => undefined);

  if (!saved) return;

  const secretAccessKey = decryptStorageSecret(
    saved.secret_access_key_encrypted,
  );
  storageService.reconfigure({
    bucket: saved.bucket,
    endpoint: saved.endpoint ?? undefined,
    region: saved.region,
    accessKeyId: saved.access_key_id,
    secretAccessKey,
    forcePathStyle: saved.force_path_style,
  });
}
