import type {
  CreateTranscodingProfileRequest,
  MediaProcessingSettingsResponse,
  MediaWorkerListResponse,
  TranscodingPreviewRequest,
  TranscodingPreviewResponse,
  TranscodingProfile,
  TranscodingProfileListResponse,
  UpdateMediaProcessingSettingsRequest,
  UpdateTranscodingProfileRequest,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

/**
 * The built-in media worker's staff endpoints: site processing settings,
 * transcoding profiles and the workers' heartbeats. Reads are for staff;
 * the API keeps the settings, and a profile's extra FFmpeg arguments, to
 * administrators.
 */
export const mediaProcessingService = {
  getSettings(): Promise<MediaProcessingSettingsResponse> {
    return api.get<MediaProcessingSettingsResponse>(
      "/admin/media-processing/settings",
    );
  },
  updateSettings(
    changes: UpdateMediaProcessingSettingsRequest,
  ): Promise<MediaProcessingSettingsResponse> {
    return api.put<MediaProcessingSettingsResponse>(
      "/admin/media-processing/settings",
      changes,
    );
  },
  listProfiles(): Promise<TranscodingProfileListResponse> {
    return api.get<TranscodingProfileListResponse>(
      "/admin/transcoding-profiles",
    );
  },
  /** Makes an Advanced profile from any profile. */
  createProfile(
    request: CreateTranscodingProfileRequest,
  ): Promise<TranscodingProfile> {
    return api.post<TranscodingProfile>("/admin/transcoding-profiles", request);
  },
  updateProfile(
    id: string,
    changes: UpdateTranscodingProfileRequest,
  ): Promise<TranscodingProfile> {
    return api.patch<TranscodingProfile>(
      `/admin/transcoding-profiles/${encodeURIComponent(id)}`,
      changes,
    );
  },
  deleteProfile(id: string): Promise<void> {
    return api.delete<void>(
      `/admin/transcoding-profiles/${encodeURIComponent(id)}`,
    );
  },
  /** What a saved profile makes from a source of the given size. */
  previewProfile(
    request: TranscodingPreviewRequest,
  ): Promise<TranscodingPreviewResponse> {
    return api.post<TranscodingPreviewResponse>(
      "/admin/transcoding-profiles/preview",
      request,
    );
  },
  listWorkers(): Promise<MediaWorkerListResponse> {
    return api.get<MediaWorkerListResponse>("/admin/media-workers");
  },
};
