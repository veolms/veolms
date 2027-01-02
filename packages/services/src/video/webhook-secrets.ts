import { createHmac } from "node:crypto";

// A job's metadata is stored, shown and echoed by the provider, so it carries a
// secret that can speak for that one job only, never the shared one.
function derive(secret: string, label: string): string {
  return createHmac("sha256", secret).update(label).digest("hex");
}

export function transcodeWebhookSecret(secret: string, jobId: string): string {
  return derive(secret, `veolms-transcode-webhook:v1:${jobId.toLowerCase()}`);
}

export function chapterThumbnailWebhookSecret(
  secret: string,
  videoId: string,
): string {
  return derive(
    secret,
    `veolms-chapter-thumbnails-webhook:v1:${videoId.toLowerCase()}`,
  );
}
