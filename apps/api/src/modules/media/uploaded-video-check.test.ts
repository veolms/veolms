import { after, before, test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createMediaService } from "./media.service.ts";

/**
 * A video is read when its upload is confirmed. One that could never play is
 * refused with its reason; one that could not be read because of this server
 * or the connection goes on, as before.
 */
const MEDIA_ID = "7dd43825-4d70-48e4-af71-56b1cd2fc6db";
const OWNER_ID = "cde2df45-e73d-5746-85a0-7b2a58e84986";

/** What ffprobe 6 printed for real files of each kind. */
const video = {
  codec_type: "video",
  codec_name: "h264",
  width: 320,
  height: 180,
};
const ANSWERS: Record<string, { out?: unknown; err?: string }> = {
  good: {
    out: {
      streams: [
        { ...video, duration: "2.0", disposition: { attached_pic: 0 } },
        { codec_type: "audio", codec_name: "aac", duration: "2.0" },
      ],
      format: { duration: "2.0", size: "1000" },
    },
  },
  silent: {
    out: {
      streams: [{ ...video, duration: "2.0" }],
      format: { duration: "2.0", size: "1000" },
    },
  },
  "browser-recording": {
    out: {
      streams: [{ ...video }, { codec_type: "audio" }],
      format: { size: "1000" },
    },
  },
  "very-short": {
    out: {
      streams: [{ ...video, duration: "0.32" }, { codec_type: "audio" }],
      format: { duration: "0.32", size: "1000" },
    },
  },
  "no-length": {
    out: {
      streams: [{ ...video, duration: "0.000000" }],
      format: {
        format_name: "mov,mp4,m4a,3gp,3g2,mj2",
        duration: "0.000000",
        size: "1000",
      },
    },
  },
  // A live recording whose end could not be fetched: ffprobe says nothing.
  "live-flv": {
    out: {
      streams: [{ ...video }, { codec_type: "audio" }],
      format: { format_name: "flv", duration: "0.000000", size: "1000" },
    },
  },
  "sound-with-cover": {
    out: {
      streams: [
        { codec_type: "audio", duration: "2.0" },
        {
          codec_type: "video",
          width: 100,
          height: 100,
          disposition: { attached_pic: 1 },
        },
      ],
      format: {
        format_name: "mov,mp4,m4a,3gp,3g2,mj2",
        duration: "2.0",
        size: "1000",
      },
    },
  },
  // Its picture starts after what ffprobe reads to find the streams.
  "late-picture-flv": {
    out: {
      streams: [{ codec_type: "audio" }],
      format: { format_name: "flv", duration: "900", size: "1000" },
    },
  },
  // The index counts the pictures, only its lengths were left at 0.
  "length-not-filled-in": {
    out: {
      streams: [{ ...video, nb_frames: "72", duration: "0.000000" }],
      format: {
        format_name: "mov,mp4,m4a,3gp,3g2,mj2",
        duration: "0.000000",
        size: "1000",
      },
    },
  },
  damaged: {
    err: "[mov,mp4 @ 0x1] moov atom not found\nx: Invalid data found when processing input",
  },
  "line-cut": {
    err: "[https @ 0x1] Stream ends prematurely at 20000, should be 90000\n[mov,mp4 @ 0x1] moov atom not found\nx: Invalid data found when processing input",
  },
  "storage-refused": { err: "x: Server returned 403 Forbidden" },
  "other-container": {
    err: "[asf @ 0x1] Format not on whitelist 'mov,mp4'\nx: Invalid argument",
  },
};

// The stand-in for ffprobe below is a script, which Windows does not start as
// a program. There these tests are left to GitHub, which runs them on Linux.
const test = process.platform === "win32" ? nodeTest.skip : nodeTest;

let folder = "";
const ffprobeBefore = process.env["FFPROBE_PATH"];

before(async () => {
  folder = await mkdtemp(join(tmpdir(), "uploaded-video-check-"));
  const path = join(folder, "ffprobe");
  await writeFile(
    path,
    `#!${process.execPath}
const answers = ${JSON.stringify(ANSWERS)};
const answer = answers[process.argv.at(-1)];
if (answer.out) process.stdout.write(JSON.stringify(answer.out));
else { process.stderr.write(answer.err); process.exitCode = 1; }
`,
    { mode: 0o755 },
  );
  process.env["FFPROBE_PATH"] = path;
});

after(async () => {
  if (ffprobeBefore === undefined) delete process.env["FFPROBE_PATH"];
  else process.env["FFPROBE_PATH"] = ffprobeBefore;
  await rm(folder, { recursive: true, force: true });
});

const box = (type: string, body: Buffer = Buffer.alloc(0)) => {
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length + 8);
  return Buffer.concat([size, Buffer.from(type, "latin1"), body]);
};
const START = Buffer.concat([
  box("ftyp", Buffer.from("isom0000")),
  box("mdat", Buffer.alloc(400)),
]);
/** A whole file, its index at the end as cameras write it. */
const WHOLE = Buffer.concat([START, box("moov", Buffer.alloc(100))]);

/** Confirms the upload of `file`; ffprobe answers as for this kind. */
async function confirm(
  kind: string,
  file: Buffer = WHOLE,
  storageFails = false,
) {
  const asset: Record<string, unknown> = {
    id: MEDIA_ID,
    owner_id: OWNER_ID,
    type: "video",
    status: "uploading",
    storage_key: "protected/videos/x.mp4",
    mime_type: "video/mp4",
    size_bytes: file.length,
    metadata: {},
  };
  const deleted: string[] = [];
  const jobs: unknown[] = [];
  const db = {
    selectFrom(table: string) {
      const query = {
        select: () => query,
        selectAll: () => query,
        leftJoin: () => query,
        innerJoin: () => query,
        where: () => query,
        orderBy: () => query,
        limit: () => query,
        async executeTakeFirst() {
          return table === "media_assets" ? { ...asset } : undefined;
        },
        async execute() {
          return [];
        },
      };
      return query;
    },
    updateTable(table: string) {
      let values: Record<string, unknown> = {};
      const query = {
        set(value: Record<string, unknown>) {
          values = value;
          return query;
        },
        where: () => query,
        async execute() {
          if (table === "media_assets") Object.assign(asset, values);
        },
      };
      return query;
    },
    insertInto() {
      const query = {
        values(value: unknown) {
          jobs.push(value);
          return query;
        },
        onConflict: () => query,
        async execute() {},
      };
      return query;
    },
  };
  const service = createMediaService({
    database: db as never,
    services: {
      config: {},
      storage: {
        headObject: async () => ({
          contentType: "video/mp4",
          contentLength: file.length,
        }),
        getPresignedGetUrl: async () => kind,
        getObject: async (_key: string, { range }: { range: string }) => {
          if (storageFails) throw new Error("503");
          const [from, to] = range.slice(6).split("-").map(Number);
          return { body: Readable.from([file.subarray(from, to! + 1)]) };
        },
        deleteObject: async (key: string) => deleted.push(key),
      },
      videoDispatch: { dispatch: async () => undefined },
    } as never,
  });
  const log = { info() {}, warn() {}, error() {} };
  const refused = await service
    .confirmUpload(MEDIA_ID, OWNER_ID, log as never, ["admin"])
    .then(
      () => null,
      (error: { code: string }) => error.code,
    );
  return { refused, asset, deleted, jobs };
}

for (const [what, file] of [
  ["cut off before its index", START],
  ["cut off inside its index", WHOLE.subarray(0, WHOLE.length - 20)],
  ["no video at all", Buffer.from("Dear reader, this is a plain letter.")],
] as const) {
  void test(`an uploaded video is refused: ${what}`, async () => {
    const { refused, deleted, jobs } = await confirm("damaged", file);
    assert.equal(refused, "VIDEO_UNREADABLE");
    assert.deepEqual(deleted, ["protected/videos/x.mp4"]);
    assert.deepEqual(jobs, []);
  });
}

// What ffprobe says of a good file when the connection breaks while it looks
// for the index at its end: the same words as for a damaged one.
for (const [what, file, storageFails] of [
  ["a whole file ffprobe calls damaged", WHOLE, false],
  ["a file the storage does not give", START, true],
  [
    "a WebM",
    Buffer.from("\x1a\x45\xdf\xa3 and the rest of it", "latin1"),
    false,
  ],
] as const) {
  void test(`an uploaded video goes on: ${what}`, async () => {
    const { refused, deleted, jobs } = await confirm(
      "damaged",
      file,
      storageFails,
    );
    assert.equal(refused, null);
    assert.deepEqual(deleted, []);
    assert.equal(jobs.length, 1);
  });
}

for (const [kind, code] of [
  ["no-length", "VIDEO_WITHOUT_LENGTH"],
  ["sound-with-cover", "VIDEO_WITHOUT_PICTURE"],
] as const) {
  void test(`an uploaded video is refused: ${kind}`, async () => {
    const { refused, asset, deleted, jobs } = await confirm(kind);
    assert.equal(refused, code);
    assert.equal(asset["status"], "uploading");
    assert.deepEqual(deleted, ["protected/videos/x.mp4"]);
    assert.deepEqual(jobs, []);
  });
}

for (const kind of [
  "good",
  "browser-recording",
  "very-short",
  "live-flv",
  "late-picture-flv",
  "length-not-filled-in",
  "line-cut",
  "storage-refused",
  "other-container",
]) {
  void test(`an uploaded video goes on: ${kind}`, async () => {
    const { refused, deleted, jobs } = await confirm(kind);
    assert.equal(refused, null);
    assert.deepEqual(deleted, []);
    assert.equal(jobs.length, 1);
  });
}

void test("a recording written in parts goes on, whatever length ffprobe gives", async () => {
  // A gap before its first part: ffprobe says 0 seconds when the connection
  // breaks there, without a complaint.
  const inParts = Buffer.concat([
    box("ftyp", Buffer.from("isom0000")),
    box("moov", Buffer.alloc(100)),
    box("free", Buffer.alloc(400)),
    box("moof", Buffer.alloc(40)),
    box("mdat", Buffer.alloc(40)),
  ]);
  const { refused, deleted } = await confirm("no-length", inParts);
  assert.equal(refused, null);
  assert.deepEqual(deleted, []);
});

void test("a video without sound goes on, and that is written down", async () => {
  const { refused, asset, jobs } = await confirm("silent");
  assert.equal(refused, null);
  assert.equal(jobs.length, 1);
  const { probed } = asset["metadata"] as { probed: { hasAudio: boolean } };
  assert.equal(probed.hasAudio, false);
});
