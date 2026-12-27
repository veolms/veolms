import { api } from "../../lib/api-client";
import type {
  CancelWorkshopRequest,
  AddWorkshopRegistrantRequest,
  ImportWorkshopRegistrantsRequest,
  ImportWorkshopRegistrantsResponse,
  WorkshopCourseSectionsResponse,
  CreateWorkshopRequest,
  HeroVideoPlayback,
  SetWorkshopRecordingRequest,
  VideoPlaybackToken,
  UpdateWorkshopRequest,
  WorkshopAdmin,
  WorkshopAdminListQuery,
  WorkshopAdminListResponse,
  WorkshopTimelineQuery,
  WorkshopTimelineResponse,
  WorkshopPublishCheck,
  EmailWorkshopLearnersRequest,
  EmailWorkshopLearnersResponse,
  WorkshopPublic,
  WorkshopPublicListResponse,
  WorkshopRegistrationResponse,
  WorkshopRegistrantsResponse,
  WorkshopHomeList,
  WorkshopStandingsResponse,
  WorkshopViewer,
} from "@veolms/contracts";

const ADMIN_BASE = "/workshops/admin";

export const workshopsService = {
  listAdmin: (
    query: Partial<WorkshopAdminListQuery>,
  ): Promise<WorkshopAdminListResponse> =>
    api.get<WorkshopAdminListResponse>(ADMIN_BASE, { params: query }),

  timeline: (query: WorkshopTimelineQuery): Promise<WorkshopTimelineResponse> =>
    api.get<WorkshopTimelineResponse>(`${ADMIN_BASE}/timeline`, {
      params: query,
    }),

  getAdmin: (workshopId: string): Promise<WorkshopAdmin> =>
    api.get<WorkshopAdmin>(`${ADMIN_BASE}/${workshopId}`),

  create: (payload: CreateWorkshopRequest): Promise<WorkshopAdmin> =>
    api.post<WorkshopAdmin>(ADMIN_BASE, payload),

  update: (
    workshopId: string,
    payload: UpdateWorkshopRequest,
  ): Promise<WorkshopAdmin> =>
    api.patch<WorkshopAdmin>(`${ADMIN_BASE}/${workshopId}`, payload),

  publishCheck: (workshopId: string): Promise<WorkshopPublishCheck> =>
    api.get<WorkshopPublishCheck>(`${ADMIN_BASE}/${workshopId}/publish-check`),

  publish: (workshopId: string, announce = false): Promise<WorkshopAdmin> =>
    api.post<WorkshopAdmin>(`${ADMIN_BASE}/${workshopId}/publish`, {
      announce,
    }),

  /** Email the workshop's details now (at most once in 10 minutes). */
  emailLearners: (
    workshopId: string,
    audience: EmailWorkshopLearnersRequest["audience"],
  ): Promise<EmailWorkshopLearnersResponse> =>
    api.post<EmailWorkshopLearnersResponse>(
      `${ADMIN_BASE}/${workshopId}/email-learners`,
      { audience },
    ),

  unpublish: (workshopId: string): Promise<WorkshopAdmin> =>
    api.post<WorkshopAdmin>(`${ADMIN_BASE}/${workshopId}/unpublish`),

  cancel: (
    workshopId: string,
    payload: CancelWorkshopRequest,
  ): Promise<WorkshopAdmin> =>
    api.post<WorkshopAdmin>(`${ADMIN_BASE}/${workshopId}/cancel`, payload),

  remove: (workshopId: string): Promise<{ deleted: true }> =>
    api.delete<{ deleted: true }>(`${ADMIN_BASE}/${workshopId}`),

  setRecording: (
    workshopId: string,
    sessionId: string,
    payload: SetWorkshopRecordingRequest,
  ): Promise<WorkshopAdmin> =>
    api.put<WorkshopAdmin>(
      `${ADMIN_BASE}/${workshopId}/sessions/${sessionId}/recording`,
      payload,
    ),

  courseSections: (
    workshopId: string,
  ): Promise<WorkshopCourseSectionsResponse> =>
    api.get<WorkshopCourseSectionsResponse>(
      `${ADMIN_BASE}/${workshopId}/course-sections`,
    ),

  importRegistrants: (
    workshopId: string,
    payload: ImportWorkshopRegistrantsRequest,
  ): Promise<ImportWorkshopRegistrantsResponse> =>
    api.post<ImportWorkshopRegistrantsResponse>(
      `${ADMIN_BASE}/${workshopId}/registrants/import`,
      payload,
    ),

  listRegistrants: (
    workshopId: string,
    query: {
      page?: number;
      search?: string;
      /** How they came in; with `exclude`, everybody but those. */
      sources?: readonly string[];
      exclude?: boolean;
    } = {},
  ): Promise<WorkshopRegistrantsResponse> => {
    const params = new URLSearchParams();
    if (query.page && query.page > 1) params.set("page", String(query.page));
    if (query.search) params.set("search", query.search);
    if (query.sources?.length) {
      params.set("source", query.sources.join(","));
      if (query.exclude) params.set("sourceMode", "exclude");
    }
    const suffix = params.size > 0 ? `?${params.toString()}` : "";
    return api.get<WorkshopRegistrantsResponse>(
      `${ADMIN_BASE}/${workshopId}/registrants${suffix}`,
    );
  },

  addRegistrant: (
    workshopId: string,
    payload: AddWorkshopRegistrantRequest,
  ): Promise<WorkshopRegistrantsResponse> =>
    api.post<WorkshopRegistrantsResponse>(
      ADMIN_BASE + "/" + workshopId + "/registrants",
      payload,
    ),

  removeRegistrant: (
    workshopId: string,
    userId: string,
  ): Promise<WorkshopRegistrantsResponse> =>
    api.delete<WorkshopRegistrantsResponse>(
      ADMIN_BASE + "/" + workshopId + "/registrants/" + userId,
    ),
};

// --- Learners ---

export const workshopsPublicService = {
  list: (): Promise<WorkshopPublicListResponse> =>
    api.get<WorkshopPublicListResponse>("/workshops"),

  get: (slug: string): Promise<WorkshopPublic> =>
    api.get<WorkshopPublic>(`/workshops/${encodeURIComponent(slug)}`),

  viewer: (slug: string): Promise<WorkshopViewer> =>
    api.get<WorkshopViewer>(`/workshops/${encodeURIComponent(slug)}/me`),

  /** The meetings the signed-in person hosts or is invited to. */
  myMeetings: (): Promise<WorkshopPublicListResponse> =>
    api.get<WorkshopPublicListResponse>("/workshops/me/meetings"),

  standings: (): Promise<WorkshopStandingsResponse> =>
    api.get<WorkshopStandingsResponse>("/workshops/me/standings"),

  homeList: (): Promise<WorkshopHomeList> =>
    api.get<WorkshopHomeList>("/workshops/me/home"),

  register: (workshopId: string): Promise<WorkshopRegistrationResponse> =>
    api.post<WorkshopRegistrationResponse>(`/workshops/${workshopId}/register`),

  unregister: (workshopId: string): Promise<{ registered: false }> =>
    api.delete<{ registered: false }>(`/workshops/${workshopId}/register`),

  recordingPlayback: (
    workshopId: string,
    sessionId: string,
  ): Promise<HeroVideoPlayback> =>
    api.get<HeroVideoPlayback>(
      `/workshops/${workshopId}/sessions/${sessionId}/recording/playback`,
    ),

  recordingPlaybackToken: (
    workshopId: string,
    sessionId: string,
  ): Promise<VideoPlaybackToken> =>
    api.get<VideoPlaybackToken>(
      `/workshops/${workshopId}/sessions/${sessionId}/recording/playback-token`,
    ),
};
