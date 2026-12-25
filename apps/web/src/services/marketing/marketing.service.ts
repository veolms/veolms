import type {
  MarketingAnalytics,
  AddMarketingListPeopleRequest,
  CheckMarketingPeopleRequest,
  CheckMarketingPeopleResponse,
  CreateMarketingEmailRequest,
  CreateMarketingEmailTemplateRequest,
  CreateMarketingListRequest,
  MarketingAudienceOptionsResponse,
  MarketingAudiencePreviewRequest,
  MarketingAudiencePreviewResponse,
  MarketingAutomationKey,
  MarketingAutomationListResponse,
  MarketingCardFill,
  MarketingEmail,
  MarketingEmailContent,
  MarketingEmailListQuery,
  MarketingEmailListResponse,
  MarketingEmailTemplate,
  MarketingEmailTemplatesResponse,
  MarketingImageContentType,
  MarketingImagePresignResponse,
  MarketingLeadsResponse,
  MarketingList,
  MarketingListPeopleResponse,
  MarketingListsResponse,
  MarketingOverview,
  MarketingPreviewRequest,
  MarketingPreviewResponse,
  MarketingRecipientFilter,
  MarketingRecipientsResponse,
  MarketingReport,
  MarketingSources,
  MarketingTemplateKey,
  MarketingTemplateSort,
  UpdateMarketingEmailRequest,
  UpdateMarketingEmailTemplateRequest,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";
import { mediaService } from "../media/media.service";

const emailPath = (id: string) => `/marketing/emails/${encodeURIComponent(id)}`;
const TEMPLATES_PATH = "/marketing/email-templates";
const templatePath = (id: string) =>
  `${TEMPLATES_PATH}/${encodeURIComponent(id)}`;
const LISTS_PATH = "/marketing/lists";
const listPath = (id: string) => `${LISTS_PATH}/${encodeURIComponent(id)}`;

export type MarketingEmailFilters = Pick<
  MarketingEmailListQuery,
  "search" | "status"
>;

/** Only what is set: an empty search is no search. */
const setOnly = (params: Record<string, string | number | null | undefined>) =>
  Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string | number] =>
        entry[1] !== undefined && entry[1] !== null && entry[1] !== "",
    ),
  );

export type MarketingChannelKey = "email" | "whatsapp";
const channelRoot: Record<MarketingChannelKey, string> = {
  email: "/marketing",
  whatsapp: "/marketing/whatsapp",
};

/** Email marketing (creator-features/34): broadcasts, automations, reports. */
export const marketingService = {
  overview(
    channel: MarketingChannelKey,
    days: number,
  ): Promise<MarketingOverview> {
    return api.get<MarketingOverview>(`${channelRoot[channel]}/overview`, {
      params: { days },
    });
  },
  analytics(days: number, timeZone: string): Promise<MarketingAnalytics> {
    return api.get<MarketingAnalytics>("/marketing/analytics", {
      params: { days, timeZone },
    });
  },
  sources(days: number): Promise<MarketingSources> {
    return api.get<MarketingSources>("/marketing/sources", {
      params: { days },
    });
  },
  leads(
    channel: MarketingChannelKey,
    days: number,
    search: string,
    cursor: string | null,
  ): Promise<MarketingLeadsResponse> {
    return api.get<MarketingLeadsResponse>(`${channelRoot[channel]}/leads`, {
      params: setOnly({ days, search, cursor }),
    });
  },
  list(
    filters: MarketingEmailFilters,
    cursor: string | null,
  ): Promise<MarketingEmailListResponse> {
    return api.get<MarketingEmailListResponse>("/marketing/emails", {
      params: setOnly({ ...filters, cursor }),
    });
  },
  create(body: CreateMarketingEmailRequest): Promise<MarketingEmail> {
    return api.post<MarketingEmail>("/marketing/emails", body);
  },
  get(id: string): Promise<MarketingEmail> {
    return api.get<MarketingEmail>(emailPath(id));
  },
  update(
    id: string,
    body: UpdateMarketingEmailRequest,
  ): Promise<MarketingEmail> {
    return api.patch<MarketingEmail>(emailPath(id), body);
  },
  duplicate(id: string): Promise<MarketingEmail> {
    return api.post<MarketingEmail>(`${emailPath(id)}/duplicate`, {});
  },
  remove(id: string): Promise<{ deleted: true }> {
    return api.delete<{ deleted: true }>(emailPath(id));
  },
  schedule(id: string, sendAt: string | null): Promise<MarketingEmail> {
    return api.post<MarketingEmail>(`${emailPath(id)}/schedule`, { sendAt });
  },
  cancel(id: string): Promise<MarketingEmail> {
    return api.post<MarketingEmail>(`${emailPath(id)}/cancel`, {});
  },
  /** `pause` holds a send part-way; `resume` goes on where it stopped. */
  setPaused(id: string, paused: boolean): Promise<MarketingEmail> {
    return api.post<MarketingEmail>(
      `${emailPath(id)}/${paused ? "pause" : "resume"}`,
      {},
    );
  },
  resend(id: string, subject: string): Promise<MarketingEmail> {
    return api.post<MarketingEmail>(`${emailPath(id)}/resend`, { subject });
  },
  sendTest(id: string): Promise<{ sentTo: string }> {
    return api.post<{ sentTo: string }>(`${emailPath(id)}/test`, {});
  },
  /**
   * Uploads an image for an email straight to storage, then checks it;
   * answers its public address. The type must already be an image's.
   */
  async uploadImage(
    file: File,
    signal?: AbortSignal,
  ): Promise<{ url: string }> {
    const contentType = file.type as MarketingImageContentType;
    const { uploadId, uploadUrl } =
      await api.post<MarketingImagePresignResponse>(
        "/marketing/images/presign",
        { contentType, fileSize: file.size },
      );
    await mediaService.uploadFileToPresignedUrl(
      uploadUrl,
      file,
      undefined,
      signal,
    );
    return await api.post<{ url: string }>("/marketing/images/complete", {
      uploadId,
      contentType,
    });
  },
  /** A course's or workshop's words, to fill an email card with. */
  cardFill(
    source: "course" | "workshop",
    id: string,
  ): Promise<MarketingCardFill> {
    return api.get<MarketingCardFill>(
      `/marketing/cards/${source}/${encodeURIComponent(id)}`,
    );
  },
  preview(body: MarketingPreviewRequest): Promise<MarketingPreviewResponse> {
    return api.post<MarketingPreviewResponse>("/marketing/preview", body);
  },
  /** Who an audience is: each person, and why some don't get it. */
  previewAudience(
    channel: MarketingChannelKey,
    body: MarketingAudiencePreviewRequest,
  ): Promise<MarketingAudiencePreviewResponse> {
    return api.post<MarketingAudiencePreviewResponse>(
      `${channelRoot[channel]}/audience/preview`,
      body,
    );
  },
  audienceOptions(): Promise<MarketingAudienceOptionsResponse> {
    return api.get<MarketingAudienceOptionsResponse>(
      "/marketing/audience/options",
    );
  },
  report(id: string): Promise<MarketingReport> {
    return api.get<MarketingReport>(`${emailPath(id)}/report`);
  },
  recipients(
    id: string,
    filter: MarketingRecipientFilter,
    search: string,
    page: number,
  ): Promise<MarketingRecipientsResponse> {
    return api.get<MarketingRecipientsResponse>(`${emailPath(id)}/recipients`, {
      params: setOnly({ filter, search, page }),
    });
  },

  templates(
    search: string,
    sort: MarketingTemplateSort,
    offset: number,
  ): Promise<MarketingEmailTemplatesResponse> {
    return api.get<MarketingEmailTemplatesResponse>(TEMPLATES_PATH, {
      params: setOnly({ search, sort, offset }),
    });
  },
  template(id: string): Promise<MarketingEmailTemplate> {
    return api.get<MarketingEmailTemplate>(templatePath(id));
  },
  readyTemplate(key: MarketingTemplateKey): Promise<MarketingEmailContent> {
    return api.get<MarketingEmailContent>(`${TEMPLATES_PATH}/ready/${key}`);
  },
  createTemplate(
    body: CreateMarketingEmailTemplateRequest,
  ): Promise<MarketingEmailTemplate> {
    return api.post<MarketingEmailTemplate>(TEMPLATES_PATH, body);
  },
  updateTemplate(
    id: string,
    body: UpdateMarketingEmailTemplateRequest,
  ): Promise<MarketingEmailTemplate> {
    return api.patch<MarketingEmailTemplate>(templatePath(id), body);
  },
  removeTemplate(id: string): Promise<{ deleted: true }> {
    return api.delete<{ deleted: true }>(templatePath(id));
  },

  lists(
    search: string,
    cursor: string | null,
  ): Promise<MarketingListsResponse> {
    return api.get<MarketingListsResponse>(LISTS_PATH, {
      params: setOnly({ search, cursor }),
    });
  },
  /** What is wrong with the rows of an import, before anything is saved. */
  checkPeople(
    body: CheckMarketingPeopleRequest,
  ): Promise<CheckMarketingPeopleResponse> {
    return api.post<CheckMarketingPeopleResponse>(`${LISTS_PATH}/check`, body);
  },
  createList(body: CreateMarketingListRequest): Promise<MarketingList> {
    return api.post<MarketingList>(LISTS_PATH, body);
  },
  renameList(id: string, name: string): Promise<MarketingList> {
    return api.patch<MarketingList>(listPath(id), { name });
  },
  removeList(id: string): Promise<{ deleted: true }> {
    return api.delete<{ deleted: true }>(listPath(id));
  },
  listPeople(
    id: string,
    search: string,
    cursor: string | null,
  ): Promise<MarketingListPeopleResponse> {
    return api.get<MarketingListPeopleResponse>(`${listPath(id)}/people`, {
      params: setOnly({ search, cursor }),
    });
  },
  addListPeople(
    id: string,
    body: AddMarketingListPeopleRequest,
  ): Promise<MarketingList> {
    return api.post<MarketingList>(`${listPath(id)}/people`, body);
  },
  removeListPerson(id: string, personId: string): Promise<{ deleted: true }> {
    return api.delete<{ deleted: true }>(
      `${listPath(id)}/people/${encodeURIComponent(personId)}`,
    );
  },
  automations(): Promise<MarketingAutomationListResponse> {
    return api.get<MarketingAutomationListResponse>("/marketing/automations");
  },
  openAutomation(
    key: MarketingAutomationKey,
    step: 1 | 2 = 1,
  ): Promise<MarketingEmail> {
    return api.post<MarketingEmail>(`/marketing/automations/${key}/email`, {
      step,
    });
  },
  setAutomationActive(
    key: MarketingAutomationKey,
    active: boolean,
  ): Promise<MarketingEmail> {
    return api.post<MarketingEmail>(`/marketing/automations/${key}/active`, {
      active,
    });
  },
};
