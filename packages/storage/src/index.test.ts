import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3ServiceException,
  type S3Client,
} from "@aws-sdk/client-s3";

import { S3StorageService } from "./index.ts";

function notFoundError(): S3ServiceException {
  return new S3ServiceException({
    name: "NoSuchKey",
    $fault: "client",
    $metadata: { httpStatusCode: 404 },
  });
}

function createMemoryClient() {
  const buckets = new Map<string, Map<string, Buffer>>();
  const ensureBucket = (name: string) => {
    let bucket = buckets.get(name);
    if (!bucket) {
      bucket = new Map();
      buckets.set(name, bucket);
    }
    return bucket;
  };

  const calls: Array<{ op: string; bucket: string; key?: string }> = [];

  const client = {
    config: {},
    async send(command: unknown) {
      if (command instanceof PutObjectCommand) {
        const bucket = command.input.Bucket!;
        const key = command.input.Key!;
        calls.push({ op: "put", bucket, key });
        const raw = command.input.Body;
        const buffer = Buffer.isBuffer(raw)
          ? raw
          : Buffer.from(raw as Uint8Array);
        ensureBucket(bucket).set(key, buffer);
        return {};
      }
      if (command instanceof HeadObjectCommand) {
        const bucket = command.input.Bucket!;
        const key = command.input.Key!;
        calls.push({ op: "head", bucket, key });
        const value = ensureBucket(bucket).get(key);
        if (!value) throw notFoundError();
        return { ContentLength: value.length, ContentType: "application/json" };
      }
      if (command instanceof GetObjectCommand) {
        const bucket = command.input.Bucket!;
        const key = command.input.Key!;
        calls.push({ op: "get", bucket, key });
        const value = ensureBucket(bucket).get(key);
        if (!value) throw notFoundError();
        return {
          Body: Readable.from([value]),
          ContentLength: value.length,
          ContentType: "application/json",
        };
      }
      if (command instanceof DeleteObjectCommand) {
        const bucket = command.input.Bucket!;
        const key = command.input.Key!;
        calls.push({ op: "delete", bucket, key });
        ensureBucket(bucket).delete(key);
        return {};
      }
      if (command instanceof DeleteObjectsCommand) {
        const bucket = command.input.Bucket!;
        const keys = (command.input.Delete?.Objects ?? [])
          .map((item) => item.Key)
          .filter((key): key is string => Boolean(key));
        calls.push({ op: "deleteBatch", bucket, key: keys.join(",") });
        for (const key of keys) ensureBucket(bucket).delete(key);
        return {};
      }
      if (command instanceof ListObjectsV2Command) {
        const bucket = command.input.Bucket!;
        const prefix = command.input.Prefix ?? "";
        calls.push({ op: "list", bucket, key: prefix });
        const Contents = [...ensureBucket(bucket).entries()]
          .filter(([key]) => key.startsWith(prefix))
          .map(([Key, buf]) => ({ Key, Size: buf.length }));
        return { Contents, IsTruncated: false };
      }
      throw new Error(`Unexpected S3 command: ${String(command)}`);
    },
  };

  return {
    client: client as unknown as S3Client,
    buckets,
    ensureBucket,
    calls,
  };
}

describe("S3StorageService secondary bucket routing", () => {
  it("routes keys matching secondaryBucketPrefixes to secondaryBucket and leaves others on primary", async () => {
    const memory = createMemoryClient();
    const v1Key = "transcoded/old-video/storyboard/index.json";
    const v2Key = "transcoded/jsv2e-123/storyboard/index.json";
    const v2SlashPrefixKey = "transcoded/jsv2u-exact/storyboard/g1/index.json";

    memory
      .ensureBucket("procodrr-media")
      .set(v1Key, Buffer.from('{"bucket":"v1"}'));
    memory
      .ensureBucket("procodrr-media-v2")
      .set(v2Key, Buffer.from('{"bucket":"v2"}'));
    memory
      .ensureBucket("procodrr-media-v2")
      .set(v2SlashPrefixKey, Buffer.from('{"bucket":"v2-exact"}'));

    const storage = new S3StorageService({
      bucket: "procodrr-media",
      secondaryBucket: "procodrr-media-v2",
      secondaryBucketPrefixes: [
        " /transcoded/jsv2e- ",
        "transcoded/jsv2u-exact/",
      ],
      client: memory.client,
    });

    assert.equal(storage.getBucket(), "procodrr-media");
    assert.equal(storage.getBucket(v1Key), "procodrr-media");
    assert.equal(storage.getBucket(v2Key), "procodrr-media-v2");
    assert.equal(storage.getBucket(`/${v2Key}`), "procodrr-media-v2");
    assert.equal(storage.getBucket(v2SlashPrefixKey), "procodrr-media-v2");
    assert.equal(
      storage.getBucket("transcoded/jsv2u-exact-other/file.mpd"),
      "procodrr-media",
    );

    const headV1 = await storage.headObject(v1Key);
    const headV2 = await storage.headObject(v2Key);
    assert.ok(headV1 && headV1.contentLength! > 0);
    assert.ok(headV2 && headV2.contentLength! > 0);

    const getV2 = await storage.getObject(v2Key);
    assert.ok(getV2);
    const chunks: Buffer[] = [];
    for await (const chunk of getV2.body) chunks.push(Buffer.from(chunk));
    assert.equal(Buffer.concat(chunks).toString("utf8"), '{"bucket":"v2"}');

    const sizesV2 = await storage.listObjectSizes("transcoded/jsv2e-123/");
    assert.equal(sizesV2.get(v2Key), '{"bucket":"v2"}'.length);

    await storage.deleteObjects([v1Key, v2Key]);
    assert.equal(memory.ensureBucket("procodrr-media").has(v1Key), false);
    assert.equal(memory.ensureBucket("procodrr-media-v2").has(v2Key), false);

    assert.deepEqual(
      memory.calls.filter((call) => call.op === "deleteBatch"),
      [
        { op: "deleteBatch", bucket: "procodrr-media", key: v1Key },
        { op: "deleteBatch", bucket: "procodrr-media-v2", key: v2Key },
      ],
    );
  });

  describe("deleting", () => {
    const inSecond = "private/new-1/a.m4s";
    const inFirst = "private/old-1/a.m4s";
    /** Both files in both buckets, unless told otherwise. */
    const setUp = (held = [inSecond, inFirst], heldInSecond = held) => {
      const memory = createMemoryClient();
      for (const key of held) {
        memory.ensureBucket("one").set(key, Buffer.from("x"));
      }
      for (const key of heldInSecond) {
        memory.ensureBucket("two").set(key, Buffer.from("x"));
      }
      const storage = new S3StorageService({
        bucket: "one",
        secondaryBucket: "two",
        secondaryBucketPrefixes: ["private/new-"],
        client: memory.client,
      });
      const left = () => ({
        one: [...memory.ensureBucket("one").keys()],
        two: [...memory.ensureBucket("two").keys()],
      });
      return { storage, left };
    };

    it("takes one file from the bucket its key belongs to", async () => {
      const { storage, left } = setUp();
      await storage.deleteObject(inSecond);
      assert.deepEqual(left(), { one: [inSecond, inFirst], two: [inFirst] });
      await storage.deleteObject(inFirst);
      assert.deepEqual(left(), { one: [inSecond], two: [inFirst] });
    });

    it("takes a folder from the bucket the folder belongs to", async () => {
      const { storage, left } = setUp([inFirst], [inSecond]);
      await storage.deletePrefix("private/new-1/");
      assert.deepEqual(left(), { one: [inFirst], two: [] });
      await storage.deletePrefix("private/old-1/");
      assert.deepEqual(left(), { one: [], two: [] });
    });

    it("lists a folder above the second bucket's prefix in the first bucket, but takes each file from the bucket its key belongs to", async () => {
      const { storage, left } = setUp();
      await storage.deletePrefix("private/");
      assert.deepEqual(left(), { one: [inSecond], two: [inFirst] });
    });

    it("leaves the second bucket alone for a folder above its prefix when the first has no file under that prefix", async () => {
      const { storage, left } = setUp([inFirst], [inSecond]);
      await storage.deletePrefix("private/");
      assert.deepEqual(left(), { one: [], two: [inSecond] });
    });
  });

  it("stays single-bucket when secondaryBucket or prefixes are absent", async () => {
    const memory = createMemoryClient();
    const v2Key = "transcoded/jsv2e-123/storyboard/index.json";
    memory
      .ensureBucket("procodrr-media-v2")
      .set(v2Key, Buffer.from('{"bucket":"v2"}'));

    const storage = new S3StorageService({
      bucket: "procodrr-media",
      client: memory.client,
    });

    assert.equal(storage.getBucket(v2Key), "procodrr-media");
    assert.equal(await storage.getObject(v2Key), null);
  });
});

describe("S3StorageService CDN tokens", () => {
  const storage = new S3StorageService({
    bucket: "media",
    cdnSigningSecret: "test-signing-secret",
  });
  const key = "protected/transcoded/vid-1";

  it("signs the compact token over key and expiry", () => {
    assert.equal(
      storage.createCdnAccessToken(key, 0x7fffffff),
      "7fffffff29b5df130f6dd1e7de7abe2d53bcb61b",
    );
  });

  // Same value as the cdn-worker's viewer token test: both sides must agree.
  it("binds a viewer into the signature and appends it", () => {
    assert.equal(
      storage.createCdnAccessToken(key, 0x7fffffff, "user-1"),
      "7fffffffb569617a493ce007463dd19135ad07a3.dXNlci0x",
    );
  });
});

describe("S3StorageService getObject signal", () => {
  it("gives up a request that is never answered and closes its connection", async () => {
    const server = createServer(() => undefined);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const storage = new S3StorageService({
        bucket: "media",
        endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        forcePathStyle: true,
        accessKeyId: "test",
        secretAccessKey: "test",
      });
      const controller = new AbortController();
      const connected = once(server, "connection") as Promise<[Socket]>;
      const requested = once(server, "request");
      const read = storage.getObject("a.mpd", { signal: controller.signal });
      const refused = assert.rejects(read, { name: "AbortError" });
      const [socket] = await connected;
      await requested;
      const closed = once(socket, "close");
      controller.abort();
      await refused;
      await closed;
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
