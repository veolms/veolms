/**
 * Object storage for the flow tests, in memory. The API signs upload links
 * as it does in production (signing needs no network), and a test "uploads"
 * by handing the link back here, as a browser would send the file to it.
 * Asking whether a file is there answers from what was uploaded; nothing
 * reaches a real bucket.
 */
import { createHash } from "node:crypto";
import { Readable } from "node:stream";

import type { S3StorageService } from "@veolms/storage";

interface StoredObject {
  etag?: string;
  contentType: string;
  contentLength?: number;
}

export class FakeObjectStorage {
  /** Upload links the API signed, with the file each one is for. */
  readonly #signed = new Map<string, { key: string } & StoredObject>();
  readonly #objects = new Map<string, StoredObject>();
  /** The bytes of files a test put in place, for the API to read back. */
  readonly #files = new Map<string, Buffer>();

  /** Replaces, on the API's storage, the calls that would reach a bucket. */
  install(storage: S3StorageService): void {
    const signPut = storage.getPresignedPutUrl.bind(storage);
    Object.assign(storage, {
      getPresignedPutUrl: async (
        key: string,
        contentType: string,
        contentLength?: number,
        expiresIn?: number,
        options?: { bindContentType?: boolean },
      ) => {
        const url = await signPut(
          key,
          contentType,
          contentLength,
          expiresIn,
          options,
        );
        this.#signed.set(url, { key, contentType, contentLength });
        return url;
      },
      headObject: async (key: string) => this.#objects.get(key) ?? null,
      // Files the API stores itself (the assistant's screenshots).
      putObject: async (
        key: string,
        body: Buffer | Readable,
        contentType: string,
      ) => {
        const chunks: Buffer[] = [];
        if (Buffer.isBuffer(body)) chunks.push(body);
        else for await (const chunk of body) chunks.push(Buffer.from(chunk));
        this.put(key, Buffer.concat(chunks), contentType);
      },
      // Files streamed in by the API (a picture a learner brings from Notion).
      putObjectStream: async (
        key: string,
        body: Readable,
        contentType: string,
      ) => {
        const chunks: Buffer[] = [];
        for await (const chunk of body) chunks.push(Buffer.from(chunk));
        const bytes = Buffer.concat(chunks);
        this.put(key, bytes, contentType);
        return { bytes: bytes.length };
      },
      getObject: async (key: string) => {
        const bytes = this.#files.get(key);
        if (!bytes) return null;
        return {
          body: Readable.from([bytes]),
          contentType: this.#objects.get(key)?.contentType,
          contentLength: bytes.length,
        };
      },
      deleteObject: async (key: string) => {
        this.#files.delete(key);
        this.#objects.delete(key);
      },
      deletePrefix: async (prefix: string) => {
        for (const key of this.#objects.keys()) {
          if (!key.startsWith(prefix)) continue;
          this.#files.delete(key);
          this.#objects.delete(key);
        }
      },
      // The chat's clean-up deletes files in batches.
      deleteObjects: async (keys: string[]) => {
        for (const key of keys) {
          this.#files.delete(key);
          this.#objects.delete(key);
        }
      },
      ensureBucketCors: async () => {},
    });
  }

  /** Whether a file is in the bucket now. */
  has(key: string): boolean {
    return this.#objects.has(key);
  }

  /** Puts a file in the bucket as it would be after its upload. */
  put(key: string, bytes: Buffer, contentType: string): void {
    this.#files.set(key, bytes);
    this.#objects.set(key, {
      contentType,
      contentLength: bytes.length,
      etag: createHash("md5").update(bytes).digest("hex"),
    });
  }

  /**
   * Sends the file to an upload link the API gave out. With `bytes` (a
   * browser's real upload) the file is kept as sent, its size the bytes'
   * own, so the API's check compares what actually arrived.
   */
  upload(uploadUrl: string, bytes?: Buffer): void {
    const signed = this.#signed.get(uploadUrl);
    if (!signed) throw new Error(`The API never signed ${uploadUrl}`);
    if (bytes) {
      this.put(signed.key, bytes, signed.contentType);
      return;
    }
    this.#objects.set(signed.key, {
      contentType: signed.contentType,
      contentLength: signed.contentLength,
      etag: "as-signed",
    });
  }

  /** A file's bytes, when a test or a browser put them in place. */
  bytesOf(key: string): { bytes: Buffer; contentType: string } | null {
    const bytes = this.#files.get(key);
    if (!bytes) return null;
    return {
      bytes,
      contentType: this.#objects.get(key)?.contentType ?? "",
    };
  }
}
