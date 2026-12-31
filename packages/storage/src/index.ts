import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  PutBucketCorsCommand,
  S3Client,
  type S3ClientConfig,
  S3ServiceException,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHmac } from "node:crypto";
import { createReadStream, createWriteStream, statSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Upload } from "@aws-sdk/lib-storage";

function createHmacSignature(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value, "utf8").digest("base64url");
}

function createFastHmacSignatureHex(secret: string, value: string): string {
  return createHmac("sha256", secret)
    .update(value, "utf8")
    .digest("hex")
    .slice(0, 32);
}

function normalizeCdnTokenTtlSeconds(
  value: number | undefined,
  fallback = 900,
): number {
  return Math.max(60, Math.min(86_400, Math.floor(value ?? fallback)));
}

/** See `CDN_HLS_TOKEN_TTL_SECONDS` in the config: short, as it is not revocable. */
const DEFAULT_CDN_HLS_TOKEN_TTL_SECONDS = 300;

export interface StorageOptions extends Partial<S3ClientConfig> {
  bucket: string;
  endpoint?: string;
  /**
   * Optional secondary bucket storing objects whose normalized keys start
   * with any prefix in `secondaryBucketPrefixes`.
   */
  secondaryBucket?: string;
  /** Key prefixes routed to `secondaryBucket` (leading slashes ignored). */
  secondaryBucketPrefixes?: readonly string[];
  /** Reject object-storage writes whose key is not visibility-prefixed. */
  requireVisibilityPrefix?: boolean;
  /** Public CDN origin mapped to the storage bucket root, if configured. */
  publicBaseUrl?: string;
  /** Secret shared with the CDN Worker for short-lived HMAC access tokens. */
  cdnSigningSecret?: string;
  /** Lifetime for normal protected-media HMAC tokens issued by this facade. */
  cdnTokenTtlSeconds?: number;
  /** Lifetime for protected HLS segment HMAC tokens issued by this facade. */
  cdnHlsTokenTtlSeconds?: number;
  /** Prefixes served without a token by the CDN Worker. */
  cdnPublicFolders?: readonly string[];
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  client?: S3Client;
  [key: string]: unknown;
}

export interface DownloadObjectOptions {
  signal?: AbortSignal;
}

export interface GetObjectOptions {
  /** Optional inclusive HTTP byte range, for example `bytes=0-31`. */
  range?: string;
  /** Gives up the request, and closes its connection, when aborted. */
  signal?: AbortSignal;
}

export interface StorageUploadItem {
  localFilePath: string;
  key: string;
  filename?: string;
  contentType?: string;
}

export interface UploadFilesOptions {
  /** Stops starting new uploads (and retries) once aborted. */
  signal?: AbortSignal;
  /** Called after each file is uploaded, with the running count and the file. */
  onUploaded?: (uploadedCount: number, item: StorageUploadItem) => void;
}

export type StorageVisibility = "public" | "protected";

/**
 * Returns a normalized key when it starts with the visibility namespace used
 * by the media bucket. Keeping this check in the storage adapter prevents a
 * newly added API upload path from accidentally bypassing CDN access rules.
 */
export function assertVisibilityPrefixedKey(key: string): string {
  const normalized = key.replace(/^\/+/, "");
  if (
    !normalized.startsWith("public/") &&
    !normalized.startsWith("protected/")
  ) {
    throw new Error(
      "Storage object keys must start with public/ or protected/.",
    );
  }
  return normalized;
}

/** `verifyWritable` wrote its test file but could not delete it. */
export class StorageDeleteRefusedError extends Error {
  constructor(cause: unknown) {
    super("The test file could not be deleted.", { cause });
    this.name = "StorageDeleteRefusedError";
  }
}

/** How long a failed bucket CORS call is left alone before it is retried. */
const BUCKET_CORS_RETRY_MS = 5 * 60 * 1000;

export class S3StorageService {
  private client: S3Client;
  private bucket: string;
  private secondaryBucket: string | null;
  private secondaryBucketPrefixes: readonly string[];
  private publicBaseUrl: string | null;
  private cdnSigningSecret: string | null;
  private cdnTokenTtlSeconds: number;
  private cdnHlsTokenTtlSeconds: number;
  private cdnPublicFolders: readonly string[];
  private requireVisibilityPrefix: boolean;
  private bucketCorsEnsuredByBucket = new Map<string, Promise<void>>();
  /** Earliest time the bucket CORS call may be made again per bucket after failing. */
  private bucketCorsRetryAtByBucket = new Map<string, number>();

  constructor(options: StorageOptions) {
    if (!options.bucket) {
      throw new Error("Storage bucket name is required.");
    }
    this.bucket = options.bucket;
    this.secondaryBucket = options.secondaryBucket?.trim() || null;
    this.secondaryBucketPrefixes = (options.secondaryBucketPrefixes ?? [])
      .map((prefix) => prefix.trim().replace(/^\/+/u, ""))
      .filter(Boolean);
    this.publicBaseUrl =
      options.publicBaseUrl?.trim().replace(/\/+$/, "") || null;
    this.cdnSigningSecret = options.cdnSigningSecret?.trim() || null;
    this.cdnTokenTtlSeconds = normalizeCdnTokenTtlSeconds(
      options.cdnTokenTtlSeconds,
    );
    this.cdnHlsTokenTtlSeconds = normalizeCdnTokenTtlSeconds(
      options.cdnHlsTokenTtlSeconds,
      DEFAULT_CDN_HLS_TOKEN_TTL_SECONDS,
    );
    this.requireVisibilityPrefix = options.requireVisibilityPrefix ?? false;
    this.cdnPublicFolders = (
      options.cdnPublicFolders ?? [
        "public",
        "thumbnails",
        "course-hls",
        "course-videos",
      ]
    )
      .map((folder) => folder.trim().replace(/^\/+|\/+$/g, ""))
      .filter(Boolean);

    if (options.client) {
      this.client = options.client;
      if (
        typeof this.client.config === "object" &&
        this.client.config !== null
      ) {
        const cfg = this.client.config as {
          requestChecksumCalculation?: () => Promise<string>;
          responseChecksumValidation?: () => Promise<string>;
        };
        if (
          !options.requestChecksumCalculation &&
          typeof cfg.requestChecksumCalculation === "function"
        ) {
          cfg.requestChecksumCalculation = () =>
            Promise.resolve("WHEN_REQUIRED");
        }
        if (
          !options.responseChecksumValidation &&
          typeof cfg.responseChecksumValidation === "function"
        ) {
          cfg.responseChecksumValidation = () =>
            Promise.resolve("WHEN_REQUIRED");
        }
      }
    } else {
      const {
        bucket: _bucket,
        secondaryBucket: _secondaryBucket,
        secondaryBucketPrefixes: _secondaryBucketPrefixes,
        client: _client,
        requireVisibilityPrefix: _requireVisibilityPrefix,
        publicBaseUrl: _publicBaseUrl,
        cdnSigningSecret: _cdnSigningSecret,
        cdnTokenTtlSeconds: _cdnTokenTtlSeconds,
        cdnHlsTokenTtlSeconds: _cdnHlsTokenTtlSeconds,
        cdnPublicFolders: _cdnPublicFolders,
        accessKeyId,
        secretAccessKey,
        region = "us-east-1",
        endpoint,
        forcePathStyle,
        credentials: explicitCredentials,
        requestChecksumCalculation = "WHEN_REQUIRED",
        responseChecksumValidation = "WHEN_REQUIRED",
        ...restClientOptions
      } = options;

      const credentials =
        explicitCredentials ??
        (accessKeyId && secretAccessKey
          ? {
              accessKeyId,
              secretAccessKey,
            }
          : undefined);

      this.client = new S3Client({
        region,
        endpoint,
        forcePathStyle,
        credentials,
        requestChecksumCalculation,
        responseChecksumValidation,
        ...restClientOptions,
      });
    }
  }

  getClient(): S3Client {
    return this.client;
  }

  /** Updates bucket and credentials at runtime (used after web setup saves storage). */
  reconfigure(options: {
    bucket: string;
    endpoint?: string;
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    forcePathStyle?: boolean;
  }): void {
    this.bucket = options.bucket;
    this.bucketCorsEnsuredByBucket.clear();
    this.bucketCorsRetryAtByBucket.clear();
    const credentials =
      options.accessKeyId && options.secretAccessKey
        ? {
            accessKeyId: options.accessKeyId,
            secretAccessKey: options.secretAccessKey,
          }
        : undefined;
    this.client = new S3Client({
      region: options.region ?? "us-east-1",
      endpoint: options.endpoint,
      forcePathStyle: options.forcePathStyle,
      credentials,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  /** Writes and immediately deletes a tiny probe object to verify credentials. */
  async verifyWritable(
    key = `public/_veolms_setup_test_${Date.now()}.txt`,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: "veolms-setup-probe",
        ContentType: "text/plain",
      }),
    );
    await this.client
      .send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      )
      .catch((error: unknown) => {
        throw new StorageDeleteRefusedError(error);
      });
  }

  private bucketForKey(key: string): string {
    if (!this.secondaryBucket || this.secondaryBucketPrefixes.length === 0) {
      return this.bucket;
    }
    const normalized = key.replace(/^\/+/u, "");
    return this.secondaryBucketPrefixes.some((prefix) =>
      normalized.startsWith(prefix),
    )
      ? this.secondaryBucket
      : this.bucket;
  }

  getBucket(key?: string): string {
    return key ? this.bucketForKey(key) : this.bucket;
  }

  private keyForWrite(key: string): string {
    return this.requireVisibilityPrefix
      ? assertVisibilityPrefixedKey(key)
      : key;
  }

  /**
   * Resolves a storage key against the configured public CDN origin. This is
   * intentionally opt-in; callers must never infer a public URL from the
   * private S3 endpoint.
   */
  getPublicObjectUrl(key: string): string | null {
    if (!this.publicBaseUrl) return null;

    const encodedKey = key
      .replace(/^\/+/, "")
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    return `${this.publicBaseUrl}/${encodedKey}`;
  }

  /** Resolves a storage key against the configured CDN URL. */
  getCdnObjectUrl(key: string, token?: string): string | null {
    const url = this.getPublicObjectUrl(key);
    if (!url) return null;
    if (!token) return url;

    const hashIndex = url.indexOf("#");
    const hash = hashIndex === -1 ? "" : url.slice(hashIndex);
    const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex);
    const separator = withoutHash.includes("?") ? "&" : "?";
    const paramName = token.length === 40 ? "t" : "veo_token";
    return `${withoutHash}${separator}${paramName}=${encodeURIComponent(token)}${hash}`;
  }

  /** Returns whether the object is in a configured public prefix. */
  isCdnPublicKey(key: string): boolean {
    const normalized = key.replace(/^\/+/, "");
    return this.cdnPublicFolders.some(
      (folder) => normalized === folder || normalized.startsWith(`${folder}/`),
    );
  }

  /**
   * Creates a Worker-compatible compact 40-character HMAC token scoped to a
   * key or key prefix. With `viewer` (the forensic watermark's viewer id) the
   * signature also covers it and the token becomes
   * `<40 hex>.<base64url(viewer)>`, so the viewer cannot be swapped.
   */
  createCdnAccessToken(
    key: string,
    expiresAt?: number,
    viewer?: string,
  ): string | null {
    if (!this.cdnSigningSecret) return null;
    const normalizedKey = key.replace(/^\/+|\/+$/g, "");
    if (!normalizedKey) return null;
    const expiry =
      expiresAt ?? Math.floor(Date.now() / 1000) + this.cdnTokenTtlSeconds;
    const expiryHex = Math.floor(expiry).toString(16).padStart(8, "0");
    const signatureHex = createFastHmacSignatureHex(
      this.cdnSigningSecret,
      viewer
        ? `${normalizedKey}:${expiryHex}:${viewer}`
        : `${normalizedKey}:${expiryHex}`,
    );
    return viewer
      ? `${expiryHex}${signatureHex}.${Buffer.from(viewer, "utf8").toString("base64url")}`
      : `${expiryHex}${signatureHex}`;
  }

  /** Creates a legacy JSON-based veo_token for backwards compatibility. */
  createLegacyCdnAccessToken(key: string, expiresAt?: number): string | null {
    if (!this.cdnSigningSecret) return null;
    const normalizedKey = key.replace(/^\/+|\/+$/g, "");
    if (!normalizedKey) return null;
    const expiry =
      expiresAt ?? Math.floor(Date.now() / 1000) + this.cdnTokenTtlSeconds;
    const payload = Buffer.from(
      JSON.stringify({ v: 1, k: normalizedKey, e: Math.floor(expiry) }),
      "utf8",
    ).toString("base64url");
    const signature = createHmacSignature(this.cdnSigningSecret, payload);
    return `${payload}.${signature}`;
  }

  getCdnTokenTtlSeconds(): number {
    return this.cdnTokenTtlSeconds;
  }

  getCdnHlsTokenTtlSeconds(): number {
    return this.cdnHlsTokenTtlSeconds;
  }

  /**
   * Verifies if an object exists in storage using Metadata/HEAD operation,
   * returning object metadata or null if not found.
   */
  async headObject(key: string): Promise<{
    contentLength?: number;
    contentType?: string;
    /** Changes with the bytes: tells one stored file from another. */
    etag?: string;
  } | null> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucketForKey(key),
          Key: key,
        }),
      );
      return {
        contentLength: response.ContentLength,
        contentType: response.ContentType,
        etag: response.ETag,
      };
    } catch (error: unknown) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Downloads an object from S3 and writes it to a local file.
   */
  async downloadObject(
    key: string,
    localFilePath: string,
    options?: DownloadObjectOptions,
  ): Promise<void> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucketForKey(key),
        Key: key,
      }),
      { abortSignal: options?.signal },
    );

    const body = response.Body as Readable;
    if (!body) {
      throw new Error(
        `Failed to download object: response body is empty for key ${key}`,
      );
    }

    const writeStream = createWriteStream(localFilePath);
    await pipeline(body, writeStream);
  }

  /**
   * Uploads a local file to S3/R2 with automatic retries on network drop.
   */
  async uploadFile(
    key: string,
    localFilePath: string,
    contentType: string,
  ): Promise<void> {
    const storageKey = this.keyForWrite(key);
    const fileBuffer = await readFile(localFilePath);

    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketForKey(storageKey),
        Key: storageKey,
        Body: fileBuffer,
        ContentType: contentType,
        ContentLength: fileBuffer.byteLength,
      }),
    );
  }

  /**
   * Uploads a batch of files concurrently with retry and exponential backoff.
   */
  async uploadFiles(
    files: readonly StorageUploadItem[],
    concurrency = 6,
    options: UploadFilesOptions = {},
  ): Promise<number> {
    if (files.length === 0) {
      return 0;
    }

    let uploadedCount = 0;
    let cursor = 0;

    const uploadWorker = async (): Promise<void> => {
      while (cursor < files.length) {
        options.signal?.throwIfAborted();
        const itemIndex = cursor++;
        const item = files[itemIndex];
        if (!item) {
          break;
        }

        const filename = item.filename ?? item.localFilePath;
        const contentType = item.contentType ?? getMimeType(filename);

        let attempts = 0;
        const maxRetries = 5;
        while (true) {
          try {
            await this.uploadFile(item.key, item.localFilePath, contentType);
            uploadedCount++;
            options.onUploaded?.(uploadedCount, item);
            break;
          } catch (err) {
            attempts++;
            if (attempts >= maxRetries || options.signal?.aborted) {
              throw err;
            }
            await new Promise((resolve) =>
              setTimeout(resolve, 500 * Math.pow(2, attempts)),
            );
          }
        }
      }
    };

    const workerCount = Math.min(
      Math.max(1, Math.floor(concurrency)),
      files.length,
    );
    const workers = Array.from({ length: workerCount }, () => uploadWorker());
    await Promise.all(workers);

    return uploadedCount;
  }

  /**
   * Uploads an entire local directory to S3 under the specified prefix.
   */
  async uploadDirectory(
    localDirectory: string,
    s3Prefix: string,
    concurrency = 6,
  ): Promise<number> {
    const cleanPrefix = this.requireVisibilityPrefix
      ? `${this.keyForWrite(s3Prefix).replace(/\/+$/, "")}/`
      : s3Prefix.endsWith("/")
        ? s3Prefix
        : `${s3Prefix}/`;
    const fileList: StorageUploadItem[] = [];

    const collectFiles = async (
      currentDir: string,
      relativePath: string,
    ): Promise<void> => {
      const entries = await readdir(currentDir);

      for (const entry of entries) {
        const fullPath = join(currentDir, entry);
        const entryRelPath = relativePath ? `${relativePath}/${entry}` : entry;
        const fileStat = await stat(fullPath);

        if (fileStat.isDirectory()) {
          await collectFiles(fullPath, entryRelPath);
        } else if (fileStat.isFile()) {
          fileList.push({
            localFilePath: fullPath,
            key: `${cleanPrefix}${entryRelPath}`,
            filename: entry,
          });
        }
      }
    };

    await collectFiles(localDirectory, "");
    return this.uploadFiles(fileList, concurrency);
  }

  /**
   * Configures S3 bucket CORS to allow direct browser uploads (PUT, GET, HEAD, POST, DELETE).
   *
   * The bucket-wide setting never changes per-upload, so the actual S3 call is
   * made at most once per process — repeat callers (e.g. every presigned
   * upload request) await the same cached result instead of re-issuing it.
   */
  async ensureBucketCors(bucket = this.bucket): Promise<void> {
    // After a failure it is not tried again straight away. A bucket that
    // refuses the setting (no permission, say) otherwise cost every upload
    // request a failed call of its own.
    const retryAt = this.bucketCorsRetryAtByBucket.get(bucket) ?? 0;
    let ensured = this.bucketCorsEnsuredByBucket.get(bucket);
    if (!ensured && Date.now() >= retryAt) {
      ensured = this.client
        .send(
          new PutBucketCorsCommand({
            Bucket: bucket,
            CORSConfiguration: {
              CORSRules: [
                {
                  AllowedHeaders: ["*"],
                  AllowedMethods: ["GET", "HEAD", "PUT", "POST", "DELETE"],
                  AllowedOrigins: ["*"],
                  ExposeHeaders: [
                    "ETag",
                    "Content-Length",
                    "Content-Type",
                    "x-amz-request-id",
                    "x-amz-id-2",
                    "Content-Range",
                    "Range",
                    "Accept-Ranges",
                    "x-amz-checksum-crc32",
                    "x-amz-sdk-checksum-algorithm",
                  ],
                  MaxAgeSeconds: 3600,
                },
              ],
            },
          }),
        )
        .then(
          () => undefined,
          (error) => {
            this.bucketCorsEnsuredByBucket.delete(bucket);
            this.bucketCorsRetryAtByBucket.set(
              bucket,
              Date.now() + BUCKET_CORS_RETRY_MS,
            );
            console.warn(
              `[storage] Failed to set S3 bucket CORS for ${bucket}:`,
              error instanceof Error ? error.message : error,
            );
            return undefined;
          },
        );
      this.bucketCorsEnsuredByBucket.set(bucket, ensured);
    }
    await ensured;
  }

  /**
   * Generates a presigned PUT URL for direct browser-to-S3 uploads.
   *
   * The URL is single-use and expires after `expiresIn` seconds (default 300).
   * Callers must set Content-Type on the PUT request to match `contentType`.
   *
   * By default nothing enforces that: the presigner leaves Content-Type out
   * of the signature, so the holder of the URL can store the object under
   * any type. `bindContentType` signs it, and storage then refuses a PUT
   * whose Content-Type differs. Use it wherever the stored type decides how
   * the object is served to other people (anything under a public prefix).
   */
  async getPresignedPutUrl(
    key: string,
    contentType: string,
    contentLength?: number,
    expiresIn = 300,
    options?: { bindContentType?: boolean },
  ): Promise<string> {
    const storageKey = this.keyForWrite(key);
    const bucket = this.bucketForKey(storageKey);
    await this.ensureBucketCors(bucket).catch(() => {});
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: storageKey,
      ContentType: contentType,
      ContentLength: contentLength,
    });
    return getSignedUrl(this.client, command, {
      expiresIn,
      unhoistableHeaders: new Set(["content-length"]),
      ...(options?.bindContentType
        ? { signableHeaders: new Set(["content-type"]) }
        : {}),
    });
  }

  /**
   * Starts an S3/R2 multipart upload. The upload id is the durable handle a
   * client (or the API on its behalf) uses to resume after an interruption.
   */
  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const storageKey = this.keyForWrite(key);
    const response = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucketForKey(storageKey),
        Key: storageKey,
        ContentType: contentType,
      }),
    );
    if (!response.UploadId) {
      throw new Error("Storage did not return a multipart upload id.");
    }
    return response.UploadId;
  }

  /** Presigns one `UploadPart` request for a resumable upload. */
  async getPresignedUploadPartUrl(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresIn = 3_600,
  ): Promise<string> {
    const storageKey = this.keyForWrite(key);
    const command = new UploadPartCommand({
      Bucket: this.bucketForKey(storageKey),
      Key: storageKey,
      UploadId: uploadId,
      PartNumber: partNumber,
    });
    return getSignedUrl(this.client, command, { expiresIn });
  }

  /**
   * Lists the parts storage has already accepted. This is the source of truth
   * when a client reconnects: it can skip those parts instead of restarting.
   */
  async listMultipartUploadParts(
    key: string,
    uploadId: string,
  ): Promise<Array<{ partNumber: number; etag: string; size: number }>> {
    const storageKey = this.keyForWrite(key);
    const bucket = this.bucketForKey(storageKey);
    const parts: Array<{ partNumber: number; etag: string; size: number }> = [];
    let marker: string | undefined;

    do {
      const response = await this.client.send(
        new ListPartsCommand({
          Bucket: bucket,
          Key: storageKey,
          UploadId: uploadId,
          PartNumberMarker: marker,
        }),
      );
      for (const part of response.Parts ?? []) {
        if (part.PartNumber === undefined || !part.ETag) continue;
        parts.push({
          partNumber: part.PartNumber,
          etag: part.ETag,
          size: part.Size ?? 0,
        });
      }
      marker = response.IsTruncated ? response.NextPartNumberMarker : undefined;
    } while (marker);

    return parts;
  }

  /** Finalizes a multipart upload from the parts storage has accepted. */
  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: ReadonlyArray<{ partNumber: number; etag: string }>,
  ): Promise<void> {
    const storageKey = this.keyForWrite(key);
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucketForKey(storageKey),
        Key: storageKey,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: parts
            .map((part) => ({
              PartNumber: part.partNumber,
              ETag: part.etag,
            }))
            .sort((left, right) => left.PartNumber! - right.PartNumber!),
        },
      }),
    );
  }

  /** Discards an in-flight multipart upload and its uploaded parts. */
  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    const storageKey = this.keyForWrite(key);
    await this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucketForKey(storageKey),
        Key: storageKey,
        UploadId: uploadId,
      }),
    );
  }

  /**
   * Generates a pre-signed GET URL for reading/streaming an object (e.g. for probing metadata).
   * With `responseContentDisposition`, storage answers with that header, so a
   * browser saves the file under the given name instead of displaying it.
   * With `responseContentType`, it answers with that type whatever type the
   * object was stored with.
   */
  async getPresignedGetUrl(
    key: string,
    expiresIn = 900,
    options?: {
      responseContentDisposition?: string;
      responseContentType?: string;
    },
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucketForKey(key),
      Key: key,
      ResponseContentDisposition: options?.responseContentDisposition,
      ResponseContentType: options?.responseContentType,
    });
    return getSignedUrl(this.client, command, { expiresIn });
  }

  /**
   * Uploads an in-memory object. Used by API-proxied uploads that already
   * have the bytes (discussion attachments) rather than a local file path.
   */
  async putObject(
    key: string,
    body: Buffer | Readable,
    contentType: string,
    contentLength?: number,
  ): Promise<void> {
    const storageKey = this.keyForWrite(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketForKey(storageKey),
        Key: storageKey,
        Body: body,
        ContentType: contentType,
        ContentLength: contentLength,
      }),
    );
  }

  /**
   * Uploads a stream of UNKNOWN length (an incoming multipart file) via the
   * SDK's managed multipart upload, so request bodies are no longer buffered
   * fully in memory first — a 50MB attachment used to cost 50MB of heap per
   * concurrent upload. Memory is bounded by partSize x queueSize (~16MB).
   * If the source stream errors (e.g. a size-limit transform destroys it),
   * the upload rejects and the SDK aborts the multipart upload server-side.
   * Returns the byte count actually uploaded.
   */
  async putObjectStream(
    key: string,
    body: Readable,
    contentType: string,
  ): Promise<{ bytes: number }> {
    const storageKey = this.keyForWrite(key);
    let bytes = 0;
    const counter = new PassThrough();
    counter.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
    });
    // Propagate source errors into the upload body so Upload aborts.
    body.on("error", (error) => counter.destroy(error as Error));
    body.pipe(counter);

    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucketForKey(storageKey),
        Key: storageKey,
        Body: counter,
        ContentType: contentType,
      },
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
      leavePartsOnError: false,
    });
    await upload.done();
    return { bytes };
  }

  /**
   * Streams an object for authenticated API serving. Returns null on 404.
   */
  async getObject(
    key: string,
    options?: GetObjectOptions,
  ): Promise<{
    body: Readable;
    contentType?: string;
    contentLength?: number;
  } | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucketForKey(key),
          Key: key,
          Range: options?.range,
        }),
        { abortSignal: options?.signal },
      );
      const body = response.Body as Readable | undefined;
      if (!body) return null;
      return {
        body,
        contentType: response.ContentType,
        contentLength: response.ContentLength,
      };
    } catch (error: unknown) {
      if (
        error instanceof S3ServiceException &&
        error.$metadata.httpStatusCode === 404
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Deletes an object from S3.
   */
  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucketForKey(key),
        Key: key,
      }),
    );
  }

  /**
   * Deletes multiple objects in the provider's maximum batch size. Object
   * deletion is idempotent, which makes this safe for retention retries.
   */
  async deleteObjects(keys: string[]): Promise<void> {
    const keysByBucket = new Map<string, string[]>();
    for (const key of new Set(
      keys.filter((candidate) => candidate.length > 0),
    )) {
      const bucket = this.bucketForKey(key);
      const list = keysByBucket.get(bucket);
      if (list) list.push(key);
      else keysByBucket.set(bucket, [key]);
    }
    for (const [bucket, uniqueKeys] of keysByBucket) {
      for (let offset = 0; offset < uniqueKeys.length; offset += 1_000) {
        const batch = uniqueKeys.slice(offset, offset + 1_000);
        const response = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: batch.map((Key) => ({ Key })),
              Quiet: true,
            },
          }),
        );

        if (response.Errors && response.Errors.length > 0) {
          throw new Error(
            `Failed to delete ${response.Errors.length} storage object(s).`,
          );
        }
      }
    }
  }

  /**
   * Lists every object key under `prefix` along with its byte size (`Size`).
   * Used to sum segment sizes in a single paginated `ListObjectsV2` scan.
   */
  async listObjectSizes(prefix: string): Promise<Map<string, number>> {
    const sizes = new Map<string, number>();
    if (!prefix) {
      return sizes;
    }

    const bucket = this.bucketForKey(prefix);
    let continuationToken: string | undefined;
    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      for (const object of response.Contents ?? []) {
        if (object.Key && typeof object.Size === "number") {
          sizes.set(object.Key, object.Size);
        }
      }
      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return sizes;
  }

  /**
   * Deletes every object below a prefix, paging through object storage and
   * batching deletes so large HLS outputs do not require one API call each.
   */
  async deletePrefix(prefix: string): Promise<void> {
    if (!prefix) {
      return;
    }

    const bucket = this.bucketForKey(prefix);
    let continuationToken: string | undefined;
    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      const keys = (response.Contents ?? [])
        .map((object) => object.Key)
        .filter((key): key is string => Boolean(key));
      await this.deleteObjects(keys);
      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);
  }
}

export function getMimeType(filename: string): string {
  if (filename.endsWith(".m3u8")) {
    return "application/vnd.apple.mpegurl";
  }
  if (filename.endsWith(".ts")) {
    return "video/mp2t";
  }
  if (filename.endsWith(".mpd")) {
    return "application/dash+xml";
  }
  if (filename.endsWith(".m4s")) {
    return "video/iso.segment";
  }
  if (filename.endsWith(".vtt")) {
    return "text/vtt";
  }
  if (filename.endsWith(".mp4")) {
    return "video/mp4";
  }
  if (filename.endsWith(".m4s")) {
    return "video/iso.segment";
  }
  if (filename.endsWith(".jpg") || filename.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (filename.endsWith(".png")) {
    return "image/png";
  }
  if (filename.endsWith(".json")) {
    return "application/json";
  }
  return "application/octet-stream";
}

export type { Readable, S3Client, S3ClientConfig };
