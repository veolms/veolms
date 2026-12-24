import type {
  CreateWhatsAppCampaignRequest,
  DuplicateWhatsAppTemplateRequest,
  ScheduleWhatsAppCampaignRequest,
  UpdateWhatsAppCampaignRequest,
  WhatsAppCampaign,
  WhatsAppCampaignListQuery,
  WhatsAppCampaignListResponse,
  WhatsAppCampaignReportResponse,
  WhatsAppCampaignTestResponse,
  WhatsAppDeletedResponse,
  WhatsAppMarketingStatusResponse,
  WhatsAppMediaKind,
  WhatsAppMediaPresignResponse,
  WhatsAppMediaResponse,
  WhatsAppOffers,
  WhatsAppRecipientListQuery,
  WhatsAppRecipientListResponse,
  WhatsAppTemplateDetail,
  WhatsAppTemplateDraft,
  WhatsAppTemplateListQuery,
  SendWhatsAppTemplateRequest,
  SendWhatsAppTestRequest,
  WhatsAppTemplateListResponse,
  WhatsAppTemplateSyncResponse,
} from "@veolms/contracts";

import { api } from "../../lib/api-client";
import {
  mediaService,
  type UploadProgressHandler,
} from "../media/media.service";

const ROOT = "/marketing/whatsapp";
const templatePath = (id: string) =>
  `${ROOT}/templates/${encodeURIComponent(id)}`;
const campaignPath = (id: string) =>
  `${ROOT}/campaigns/${encodeURIComponent(id)}`;
const OFFERS_PATH = "/notifications/whatsapp-offers";

export type WhatsAppTemplateFilters = Omit<
  WhatsAppTemplateListQuery,
  "cursor" | "limit"
>;
export type WhatsAppCampaignFilters = Omit<
  WhatsAppCampaignListQuery,
  "cursor" | "limit"
>;
export type WhatsAppRecipientFilters = Omit<
  WhatsAppRecipientListQuery,
  "cursor" | "limit"
>;
export type WhatsAppCampaignAction =
  "send" | "pause" | "resume" | "cancel" | "unschedule";

function listParams(filters: object, cursor: string | null) {
  return Object.fromEntries(
    Object.entries({ ...filters, cursor, limit: 25 }).filter(
      ([, value]) => value !== undefined && value !== null && value !== "",
    ),
  );
}

export const whatsAppMarketingService = {
  status(): Promise<WhatsAppMarketingStatusResponse> {
    return api.get<WhatsAppMarketingStatusResponse>(`${ROOT}/status`);
  },

  templates(
    filters: WhatsAppTemplateFilters,
    cursor: string | null,
  ): Promise<WhatsAppTemplateListResponse> {
    return api.get<WhatsAppTemplateListResponse>(`${ROOT}/templates`, {
      params: listParams(filters, cursor),
    });
  },
  /** `deleted` also finds the record kept of a deleted one. */
  template(id: string, deleted = false): Promise<WhatsAppTemplateDetail> {
    return api.get<WhatsAppTemplateDetail>(templatePath(id), {
      params: deleted ? { deleted: "true" } : {},
    });
  },
  createTemplate(
    draft: WhatsAppTemplateDraft,
  ): Promise<WhatsAppTemplateDetail> {
    return api.post<WhatsAppTemplateDetail>(`${ROOT}/templates`, draft);
  },
  updateTemplate(
    id: string,
    draft: WhatsAppTemplateDraft,
  ): Promise<WhatsAppTemplateDetail> {
    return api.patch<WhatsAppTemplateDetail>(templatePath(id), draft);
  },
  submitTemplate(
    id: string,
    draft: WhatsAppTemplateDraft,
  ): Promise<WhatsAppTemplateDetail> {
    return api.post<WhatsAppTemplateDetail>(
      `${templatePath(id)}/submit`,
      draft,
    );
  },
  sendTemplate(
    id: string,
    body: SendWhatsAppTemplateRequest,
  ): Promise<WhatsAppCampaignTestResponse> {
    return api.post<WhatsAppCampaignTestResponse>(
      `${templatePath(id)}/send`,
      body,
    );
  },
  duplicateTemplate(
    id: string,
    body: DuplicateWhatsAppTemplateRequest,
  ): Promise<WhatsAppTemplateDetail> {
    return api.post<WhatsAppTemplateDetail>(
      `${templatePath(id)}/duplicate`,
      body,
    );
  },
  deleteTemplate(
    id: string,
    allLanguages: boolean,
  ): Promise<WhatsAppDeletedResponse> {
    return api.delete<WhatsAppDeletedResponse>(templatePath(id), {
      params: allLanguages ? { allLanguages: "true" } : {},
    });
  },
  syncTemplates(): Promise<WhatsAppTemplateSyncResponse> {
    return api.post<WhatsAppTemplateSyncResponse>(`${ROOT}/templates/sync`, {});
  },

  /** Uploads a header file straight to storage, then has it checked. */
  async uploadMedia(
    kind: WhatsAppMediaKind,
    file: File,
    onProgress?: UploadProgressHandler,
    signal?: AbortSignal,
  ): Promise<WhatsAppMediaResponse> {
    const { mediaId, uploadUrl } = await api.post<WhatsAppMediaPresignResponse>(
      `${ROOT}/media/presign`,
      { kind, contentType: file.type, size: file.size, fileName: file.name },
    );
    await mediaService.uploadFileToPresignedUrl(
      uploadUrl,
      file,
      onProgress,
      signal,
    );
    return await api.post<WhatsAppMediaResponse>(
      `${ROOT}/media/${encodeURIComponent(mediaId)}/complete`,
      {},
    );
  },

  campaigns(
    filters: WhatsAppCampaignFilters,
    cursor: string | null,
  ): Promise<WhatsAppCampaignListResponse> {
    return api.get<WhatsAppCampaignListResponse>(`${ROOT}/campaigns`, {
      params: listParams(filters, cursor),
    });
  },
  campaign(id: string): Promise<WhatsAppCampaign> {
    return api.get<WhatsAppCampaign>(campaignPath(id));
  },
  createCampaign(
    body: CreateWhatsAppCampaignRequest,
  ): Promise<WhatsAppCampaign> {
    return api.post<WhatsAppCampaign>(`${ROOT}/campaigns`, body);
  },
  updateCampaign(
    id: string,
    body: UpdateWhatsAppCampaignRequest,
  ): Promise<WhatsAppCampaign> {
    return api.patch<WhatsAppCampaign>(campaignPath(id), body);
  },
  deleteCampaign(id: string): Promise<WhatsAppDeletedResponse> {
    return api.delete<WhatsAppDeletedResponse>(campaignPath(id));
  },
  duplicateCampaign(id: string): Promise<WhatsAppCampaign> {
    return api.post<WhatsAppCampaign>(`${campaignPath(id)}/duplicate`, {});
  },
  testCampaign(
    id: string,
    body: SendWhatsAppTestRequest,
  ): Promise<WhatsAppCampaignTestResponse> {
    return api.post<WhatsAppCampaignTestResponse>(
      `${campaignPath(id)}/test`,
      body,
    );
  },
  scheduleCampaign(
    id: string,
    body: ScheduleWhatsAppCampaignRequest,
  ): Promise<WhatsAppCampaign> {
    return api.post<WhatsAppCampaign>(`${campaignPath(id)}/schedule`, body);
  },
  campaignAction(
    id: string,
    action: WhatsAppCampaignAction,
  ): Promise<WhatsAppCampaign> {
    return api.post<WhatsAppCampaign>(`${campaignPath(id)}/${action}`, {});
  },
  report(id: string): Promise<WhatsAppCampaignReportResponse> {
    return api.get<WhatsAppCampaignReportResponse>(
      `${campaignPath(id)}/report`,
    );
  },
  recipients(
    id: string,
    filters: WhatsAppRecipientFilters,
    cursor: string | null,
  ): Promise<WhatsAppRecipientListResponse> {
    return api.get<WhatsAppRecipientListResponse>(
      `${campaignPath(id)}/recipients`,
      { params: listParams(filters, cursor) },
    );
  },

  offers(): Promise<WhatsAppOffers> {
    return api.get<WhatsAppOffers>(OFFERS_PATH);
  },
  setOffers(body: WhatsAppOffers): Promise<WhatsAppOffers> {
    return api.put<WhatsAppOffers>(OFFERS_PATH, body);
  },
};
