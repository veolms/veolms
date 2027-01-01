import crypto from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";

/**
 * Endpoints for the encode agent on the USA server (VIDEO_DISPATCH_STRATEGY=usa).
 * The video_jobs table is the queue: an upload leaves its job "queued", the agent claims
 * the oldest one, encodes it and reports through the existing /webhooks/mediaconvert
 * (READY = 720p + 360p playable, COMPLETE = everything). Same HMAC as that webhook.
 */
const CLAIM_LEASE_HOURS = 6;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;

const claimBody = z.object({
  workerId: z.string().min(1).max(64),
  ts: z.number(),
});
const progressBody = z.object({
  jobId: z.string().uuid(),
  percent: z.number().min(0).max(100),
  ts: z.number(),
});
const doneBody = z.object({ jobId: z.string().uuid(), ts: z.number() });

const usaEncodeRoutes: RoutePlugin = async (app, options) => {
  const { database, services } = options;

  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (req, body: Buffer, done) => {
      req.rawBody = body;
      try {
        done(
          null,
          body.length === 0 ? null : JSON.parse(body.toString("utf-8")),
        );
      } catch {
        done(
          Object.assign(new Error("Invalid JSON"), { statusCode: 400 }),
          undefined,
        );
      }
    },
  );

  function verify(req: { headers: Record<string, unknown>; rawBody?: Buffer }) {
    const secret = services.config?.MEDIACONVERT_WEBHOOK_SECRET;
    const given = String(req.headers["x-fleet-signature"] ?? "");
    const expected = `sha256=${crypto
      .createHmac("sha256", secret ?? "")
      .update(req.rawBody ?? "")
      .digest("hex")}`;
    if (
      !secret ||
      services.config?.VIDEO_DISPATCH_STRATEGY !== "usa" ||
      given.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))
    )
      throw new AppError(401, "UNAUTHORIZED", "Unauthorized.");
  }
  const fresh = (ts: number) => {
    if (Math.abs(Date.now() - ts) > MAX_CLOCK_SKEW_MS)
      throw new AppError(401, "UNAUTHORIZED", "Unauthorized.");
  };

  app.post("/internal/usa-encode/claim", async (req) => {
    verify(req);
    const body = claimBody.parse(req.body);
    fresh(body.ts);
    // Oldest queued job first; a job whose agent died (no update for the lease) is taken again.
    const claimed = await sql<{
      id: string;
      video_id: string;
      video_key: string;
      output_prefix: string;
      video_size: string;
    }>`
      update video_jobs set status = 'processing', worker_id = ${body.workerId},
        attempts = attempts + 1, started_at = coalesce(started_at, now()), updated_at = now()
      where id = (
        select id from video_jobs
        where (status = 'queued'
          or (status = 'processing' and worker_id is not null
              and updated_at < now() - ${`${CLAIM_LEASE_HOURS} hours`}::interval))
          and attempts < max_attempts
        order by created_at limit 1 for update skip locked)
      returning id, video_id, video_key, output_prefix, video_size`.execute(
      database,
    );
    const job = claimed.rows[0];
    if (!job) return { job: null };
    const sourceUrl = await services.storage.getPresignedGetUrl(
      job.video_key,
      CLAIM_LEASE_HOURS * 3600,
    );
    return {
      job: {
        id: job.id,
        videoId: job.video_id,
        sourceUrl,
        outputPrefix: job.output_prefix,
        videoSize: Number(job.video_size),
      },
    };
  });

  app.post("/internal/usa-encode/progress", async (req) => {
    verify(req);
    const body = progressBody.parse(req.body);
    fresh(body.ts);
    await sql`update video_jobs set progress_percent = ${Math.floor(body.percent)}, updated_at = now()
      where id = ${body.jobId} and status = 'processing'`.execute(database);
    return { ok: true };
  });

  // Presigned PUT links for files under the job's own output folder: USA never holds bucket keys.
  const TYPES: Record<string, string> = {
    ".mpd": "application/dash+xml",
    ".m3u8": "application/vnd.apple.mpegurl",
    ".json": "application/json; charset=utf-8",
    ".m4s": "video/mp4",
    ".mp4": "video/mp4",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".vtt": "text/vtt",
  };
  app.post("/internal/usa-encode/upload-urls", async (req) => {
    verify(req);
    const body = z
      .object({
        jobId: z.string().uuid(),
        paths: z.array(z.string().min(1).max(300)).min(1).max(500),
        ts: z.number(),
      })
      .parse(req.body);
    fresh(body.ts);
    const row = await sql<{ status: string; output_prefix: string }>`
      select status, output_prefix from video_jobs where id = ${body.jobId}`.execute(
      database,
    );
    const job = row.rows[0];
    if (!job || !["processing", "ready"].includes(job.status))
      throw new AppError(
        409,
        "JOB_NOT_PROCESSING",
        "The job is not processing.",
      );
    const prefix = job.output_prefix.replace(/\/+$/u, "");
    const urls = await Promise.all(
      body.paths.map(async (path) => {
        if (path.startsWith("/") || path.split("/").includes(".."))
          throw new AppError(400, "BAD_REQUEST", "Invalid path.");
        const ext = path.slice(path.lastIndexOf("."));
        const type = TYPES[ext] ?? "application/octet-stream";
        return {
          path,
          contentType: type,
          url: await services.storage.getPresignedPutUrl(
            `${prefix}/${path}`,
            type,
            undefined,
            3600,
          ),
        };
      }),
    );
    return { urls };
  });

  // The agent calls this after the COMPLETE webhook: the uploaded original is no longer needed.
  app.post("/internal/usa-encode/done", async (req) => {
    verify(req);
    const body = doneBody.parse(req.body);
    fresh(body.ts);
    const row = await sql<{ status: string; video_key: string }>`
      select status, video_key from video_jobs where id = ${body.jobId}`.execute(
      database,
    );
    const job = row.rows[0];
    if (!job || job.status !== "completed")
      throw new AppError(409, "JOB_NOT_COMPLETED", "The job is not completed.");
    await services.storage.deleteObject(job.video_key);
    return { ok: true };
  });
};

export default usaEncodeRoutes;
