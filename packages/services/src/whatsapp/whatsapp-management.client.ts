import type { FastifyBaseLogger } from "fastify";

import { mapWhatsAppError } from "./whatsapp.client.ts";

/**
 * Meta's template and number management (Graph API), beside the sending
 * client and in its style: settings passed in, our own error names, and the
 * token only ever in a header, never in a log.
 */
export interface WhatsAppManagementSettings {
  accessToken?: string | undefined;
  /** The messaging account (WABA) the templates belong to. */
  businessAccountId?: string | undefined;
  phoneNumberId?: string | undefined;
  /** The Meta app; read from the token when not set. */
  appId?: string | undefined;
  graphVersion: string;
  graphBaseUrl?: string | undefined;
}

export type WhatsAppManagementErrorCode =
  | "NOT_CONFIGURED"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  /** Meta refused what we sent; its message says why. */
  | "REJECTED"
  | "UNAVAILABLE";

export class WhatsAppManagementError extends Error {
  readonly code: WhatsAppManagementErrorCode;
  readonly metaCode: number | undefined;

  constructor(
    code: WhatsAppManagementErrorCode,
    message: string,
    metaCode?: number,
  ) {
    super(message);
    this.name = "WhatsAppManagementError";
    this.code = code;
    this.metaCode = metaCode;
  }
}

/** A template as Meta lists it. */
export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  components: Record<string, unknown>[];
  parameter_format?: string | undefined;
  quality_score?: { score?: string } | undefined;
  rejected_reason?: string | undefined;
  message_send_ttl_seconds?: number | undefined;
}

export interface MetaNumberInfo {
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  /** Meta's tier, e.g. "TIER_2K". */
  messagingLimit: string | null;
}

export interface MetaTemplateResult {
  id: string;
  status?: string | undefined;
  category?: string | undefined;
}

export interface WhatsAppManagementClient {
  readonly configured: boolean;
  listTemplates(): Promise<MetaTemplate[]>;
  createTemplate(body: object): Promise<MetaTemplateResult>;
  /** Replaces all of the template's components. */
  editTemplate(templateId: string, body: object): Promise<void>;
  /** With `templateId` one language goes; without, every language. */
  deleteTemplate(name: string, templateId?: string): Promise<void>;
  getNumberInfo(): Promise<MetaNumberInfo>;
  /** Uploads an example header file; answers the handle for `header_handle`. */
  uploadSample(file: {
    bytes: Uint8Array<ArrayBuffer>;
    fileName: string;
    contentType: string;
  }): Promise<string>;
}

const DEFAULT_GRAPH_BASE_URL = "https://graph.facebook.com";
const REQUEST_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 120_000;
/** A stop for a paging loop that never ends. */
const MAX_PAGES = 50;
const LIST_FIELDS =
  "id,name,language,status,category,quality_score,rejected_reason,components,parameter_format,message_send_ttl_seconds";

type GraphBody = Record<string, unknown> & {
  error?: {
    code?: number;
    message?: string;
    error_user_msg?: string;
    error_data?: { details?: string };
  };
};

export function createWhatsAppManagementClient({
  settings,
  logger,
  fetch: fetchImpl = fetch,
}: {
  settings: WhatsAppManagementSettings;
  logger: FastifyBaseLogger;
  fetch?: typeof fetch;
}): WhatsAppManagementClient {
  const log = logger.child({ service: "whatsapp-management" });
  const configured = Boolean(
    settings.accessToken &&
    settings.businessAccountId &&
    settings.phoneNumberId,
  );
  const baseUrl = `${(settings.graphBaseUrl ?? DEFAULT_GRAPH_BASE_URL).replace(/\/+$/u, "")}/${settings.graphVersion}`;
  let appId = settings.appId;

  async function request(
    path: string,
    init: {
      method: "GET" | "POST" | "DELETE";
      json?: object;
      bytes?: Uint8Array<ArrayBuffer>;
      headers?: Record<string, string>;
    },
  ): Promise<GraphBody> {
    if (!configured) {
      throw new WhatsAppManagementError(
        "NOT_CONFIGURED",
        "WhatsApp is not set up.",
      );
    }
    const what = `${init.method} ${path.split("?")[0]}`;
    let response: Response;
    let body: GraphBody;
    try {
      response = await fetchImpl(`${baseUrl}/${path}`, {
        method: init.method,
        headers: {
          authorization: `Bearer ${settings.accessToken}`,
          ...(init.json ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        ...(init.json ? { body: JSON.stringify(init.json) } : {}),
        ...(init.bytes ? { body: init.bytes } : {}),
        signal: AbortSignal.timeout(
          init.bytes ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS,
        ),
      });
      body = (await response.json().catch(() => ({}))) as GraphBody;
    } catch (error) {
      log.warn({ err: error, what }, "WhatsApp unreachable");
      throw new WhatsAppManagementError(
        "UNAVAILABLE",
        "WhatsApp could not be reached. Try again.",
      );
    }
    if (response.ok && !body.error) return body;
    const metaCode = body.error?.code;
    const mapped = mapWhatsAppError(metaCode, response.status);
    const message =
      body.error?.error_user_msg ??
      body.error?.error_data?.details ??
      body.error?.message ??
      `WhatsApp answered ${response.status}`;
    log.warn(
      { status: response.status, metaCode, message, what },
      "WhatsApp management request failed",
    );
    const code: WhatsAppManagementErrorCode =
      mapped === "AUTH_FAILED" || mapped === "RATE_LIMITED"
        ? mapped
        : response.status >= 500
          ? "UNAVAILABLE"
          : "REJECTED";
    throw new WhatsAppManagementError(code, message, metaCode);
  }

  async function readAppId(): Promise<string> {
    if (appId) return appId;
    const body = await request("app", { method: "GET" });
    if (typeof body.id !== "string") {
      throw new WhatsAppManagementError(
        "UNAVAILABLE",
        "WhatsApp did not name the app. Set WHATSAPP_APP_ID.",
      );
    }
    appId = body.id;
    return appId;
  }

  return {
    configured,

    async listTemplates() {
      const templates: MetaTemplate[] = [];
      let after: string | undefined;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const query = new URLSearchParams({
          fields: LIST_FIELDS,
          limit: "100",
          ...(after ? { after } : {}),
        });
        const body = await request(
          `${settings.businessAccountId}/message_templates?${query}`,
          { method: "GET" },
        );
        templates.push(...((body.data as MetaTemplate[] | undefined) ?? []));
        // Our own address with Meta's cursor: the token never follows a
        // link from an answer.
        const paging = body.paging as
          { cursors?: { after?: string }; next?: string } | undefined;
        after = paging?.next ? paging.cursors?.after : undefined;
        if (!after) return templates;
      }
      // A partial list would look like templates deleted in Meta.
      throw new WhatsAppManagementError(
        "UNAVAILABLE",
        "WhatsApp's template list did not end.",
      );
    },

    async createTemplate(template) {
      const body = await request(
        `${settings.businessAccountId}/message_templates`,
        { method: "POST", json: template },
      );
      if (typeof body.id !== "string") {
        throw new WhatsAppManagementError(
          "UNAVAILABLE",
          "WhatsApp did not answer with the new template.",
        );
      }
      return body as unknown as MetaTemplateResult;
    },

    async editTemplate(templateId, template) {
      await request(encodeURIComponent(templateId), {
        method: "POST",
        json: template,
      });
    },

    async deleteTemplate(name, templateId) {
      const query = new URLSearchParams({
        ...(templateId ? { hsm_id: templateId } : {}),
        name,
      });
      await request(
        `${settings.businessAccountId}/message_templates?${query}`,
        { method: "DELETE" },
      );
    },

    async getNumberInfo() {
      const body = await request(
        `${settings.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,whatsapp_business_manager_messaging_limit`,
        { method: "GET" },
      );
      const read = (value: unknown) =>
        typeof value === "string" ? value : null;
      return {
        displayPhoneNumber: read(body.display_phone_number),
        verifiedName: read(body.verified_name),
        qualityRating: read(body.quality_rating),
        messagingLimit: read(body.whatsapp_business_manager_messaging_limit),
      };
    },

    async uploadSample(file) {
      const query = new URLSearchParams({
        file_name: file.fileName,
        file_length: String(file.bytes.byteLength),
        file_type: file.contentType,
      });
      const session = await request(`${await readAppId()}/uploads?${query}`, {
        method: "POST",
      });
      // "upload:<id>?sig=...": Meta's own path, under our address.
      if (typeof session.id !== "string" || !/^upload:/u.test(session.id)) {
        throw new WhatsAppManagementError(
          "UNAVAILABLE",
          "WhatsApp did not start the upload.",
        );
      }
      const uploaded = await request(session.id, {
        method: "POST",
        bytes: file.bytes,
        headers: {
          authorization: `OAuth ${settings.accessToken}`,
          file_offset: "0",
        },
      });
      if (typeof uploaded.h !== "string") {
        throw new WhatsAppManagementError(
          "UNAVAILABLE",
          "WhatsApp did not accept the file.",
        );
      }
      return uploaded.h;
    },
  };
}
