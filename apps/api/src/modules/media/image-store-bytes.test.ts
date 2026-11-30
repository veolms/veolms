import { test } from "node:test";
import assert from "node:assert/strict";
import { createMediaService } from "./media.service.ts";

const OWNER_ID = "cde2df45-e73d-5746-85a0-7b2a58e84986";

/**
 * A picture the server already holds (a lesson note's picture fetched from
 * Notion) is stored as an uploaded lesson image is: privately, under the
 * image key, and ready at once. The object is written before its row, so
 * no row ever points at a file that is not there.
 */
void test("a picture from the server is stored privately and is ready at once", async () => {
  const steps: string[] = [];
  const rows: Record<string, unknown>[] = [];
  const puts: { key: string; contentType: string; length?: number }[] = [];
  const db = {
    insertInto(table: string) {
      let values: Record<string, unknown> = {};
      const query = {
        values(value: Record<string, unknown>) {
          values = value;
          return query;
        },
        async execute() {
          steps.push(`insert ${table}`);
          rows.push(values);
        },
      };
      return query;
    },
  };
  const services = {
    config: {},
    storage: {
      async putObject(
        key: string,
        _body: Buffer,
        contentType: string,
        length?: number,
      ) {
        steps.push("put");
        puts.push({ key, contentType, length });
      },
    },
  };
  const service = createMediaService({
    database: db as never,
    services: services as never,
  });

  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const { mediaId } = await service.storeImageBytes(OWNER_ID, {
    bytes,
    contentType: "image/png",
    filename: "notion-1c2d3e4f.png",
  });

  assert.match(mediaId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(steps, ["put", "insert media_assets"]);
  assert.deepEqual(puts, [
    {
      key: `protected/thumbnails/${mediaId}/original.png`,
      contentType: "image/png",
      length: bytes.length,
    },
  ]);
  assert.deepEqual(rows[0], {
    id: mediaId,
    owner_id: OWNER_ID,
    type: "image",
    storage_provider: "s3",
    storage_key: `protected/thumbnails/${mediaId}/original.png`,
    original_filename: "notion-1c2d3e4f.png",
    mime_type: "image/png",
    size_bytes: bytes.length,
    status: "ready",
  });
});
