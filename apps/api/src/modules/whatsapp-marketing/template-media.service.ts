/**
 * The files templates show in their header: uploaded straight to storage,
 * checked, and kept under a public address so Meta can fetch them on a send.
 */
import {
  WHATSAPP_MEDIA_TYPES,
  type WhatsAppHeader,
  type WhatsAppMediaPresignRequest,
  type WhatsAppMediaPresignResponse,
  type WhatsAppMediaResponse,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";

import { config } from "../../config.ts";
import { AppError } from "../../lib/errors.ts";
import * as repository from "./templates.repository.ts";
import type { WhatsAppMarketingContext } from "./whatsapp-marketing.context.ts";

const PREFIX = "public/marketing/whatsapp/";
const UPLOAD_LINK_SECONDS = 60 * 60;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "video/mp4": "mp4",
  "application/pdf": "pdf",
};

/** What the first bytes say the file is. */
export function detectMediaType(bytes: Buffer): string | null {
  const starts = (...values: number[]) =>
    values.every((value, index) => bytes[index] === value);
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (bytes.subarray(4, 8).toString("latin1") === "ftyp") return "video/mp4";
  if (bytes.subarray(0, 4).toString("latin1") === "%PDF") {
    return "application/pdf";
  }
  return null;
}

const invalid = (message: string) =>
  new AppError(400, "WHATSAPP_INVALID_MEDIA", message);

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

export function createTemplateMediaService(context: WhatsAppMarketingContext) {
  const { database, services } = context;

  async function presign(
    input: WhatsAppMediaPresignRequest,
    userId: string,
  ): Promise<WhatsAppMediaPresignResponse> {
    const rules = WHATSAPP_MEDIA_TYPES[input.kind];
    if (!rules.contentTypes.includes(input.contentType)) {
      throw invalid("Use a JPEG or PNG image, an MP4 video or a PDF.");
    }
    if (input.size > rules.maxBytes) {
      throw invalid(
        `The file must be ${megabytes(rules.maxBytes)} or smaller.`,
      );
    }
    const id = crypto.randomUUID();
    const key = `${PREFIX}${id}.${EXTENSIONS[input.contentType]}`;
    await repository.insertUpload(database, {
      id,
      kind: input.kind,
      content_type: input.contentType,
      size: input.size,
      file_name: input.fileName,
      storage_key: key,
      created_by: userId,
    });
    const uploadUrl = await services.storage.getPresignedPutUrl(
      key,
      input.contentType,
      input.size,
      UPLOAD_LINK_SECONDS,
      { bindContentType: true },
    );
    return { mediaId: id, uploadUrl };
  }

  async function readStart(key: string): Promise<Buffer> {
    const object = await services.storage.getObject(key, {
      range: "bytes=0-15",
    });
    if (!object) return Buffer.alloc(0);
    for await (const chunk of object.body) {
      object.body.destroy();
      return Buffer.from(chunk as Buffer);
    }
    return Buffer.alloc(0);
  }

  /** Checks the uploaded file is what it claims; a wrong one is deleted. */
  async function complete(mediaId: string): Promise<WhatsAppMediaResponse> {
    const upload = await repository.findUpload(database, mediaId);
    if (!upload) {
      throw new AppError(404, "NOT_FOUND", "That upload was not found.");
    }
    const key = upload.storage_key;
    const reject = async (message: string): Promise<never> => {
      await services.storage.deleteObject(key).catch(() => undefined);
      throw invalid(message);
    };
    const head = await services.storage.headObject(key);
    if (!head) throw invalid("The file was not uploaded. Try again.");
    const size = head.contentLength ?? 0;
    const { maxBytes } = WHATSAPP_MEDIA_TYPES[upload.kind];
    if (size > maxBytes) {
      return await reject(
        `The file must be ${megabytes(maxBytes)} or smaller.`,
      );
    }
    if (detectMediaType(await readStart(key)) !== upload.content_type) {
      return await reject("The file is not the type it says it is.");
    }
    const path = services.storage.getPublicObjectUrl(key);
    if (!path) return await reject("Files can't be stored: no public address.");
    const url = path.startsWith("/")
      ? new URL(path, config.WEB_URL).toString()
      : path;
    await repository.completeUpload(database, mediaId, { url, size });
    return {
      mediaId,
      url,
      contentType: upload.content_type,
      fileName: upload.file_name,
      size,
    };
  }

  /**
   * The draft with each header file's details taken from our own record of
   * the upload, never from the request.
   */
  async function resolveDraft(
    draft: WhatsAppTemplateDraft,
  ): Promise<WhatsAppTemplateDraft> {
    const headers = [draft.header, ...draft.cards.map((card) => card.header)];
    const ids = headers.flatMap((header) =>
      "mediaId" in header && header.mediaId ? [header.mediaId] : [],
    );
    if (!ids.every((id) => /^[0-9a-f-]{36}$/iu.test(id))) {
      throw invalid("Upload the header file again.");
    }
    const found = await repository.findMedia(database, ids);
    const byId = new Map(found.map((upload) => [upload.id, upload]));
    const resolve = (header: WhatsAppHeader): WhatsAppHeader => {
      if (!("mediaId" in header) || !header.mediaId) return header;
      const upload = byId.get(header.mediaId);
      if (!upload || upload.kind !== header.type || !upload.url) {
        throw invalid("Upload the header file again.");
      }
      return {
        type: upload.kind,
        mediaId: upload.id,
        url: upload.url,
        contentType: upload.content_type,
        fileName: upload.file_name,
      };
    };
    return {
      ...draft,
      header: resolve(draft.header),
      cards: draft.cards.map((card) => ({
        ...card,
        header: resolve(card.header),
      })),
    };
  }

  /** Meta's handle for the example file of a header we uploaded. */
  async function sampleHandle(
    header: WhatsAppHeader,
  ): Promise<string | undefined> {
    if (!("mediaId" in header) || !header.mediaId) return undefined;
    const upload = await repository.findUpload(database, header.mediaId);
    const object = upload
      ? await services.storage.getObject(upload.storage_key)
      : null;
    if (!upload || !object) throw invalid("Upload the header file again.");
    const chunks: Buffer[] = [];
    for await (const chunk of object.body) chunks.push(chunk as Buffer);
    return await context.meta.uploadSample({
      bytes: new Uint8Array(Buffer.concat(chunks)),
      fileName: upload.file_name,
      contentType: upload.content_type,
    });
  }

  return { presign, complete, resolveDraft, sampleHandle };
}

export type TemplateMediaService = ReturnType<
  typeof createTemplateMediaService
>;
