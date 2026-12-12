import { useQuery } from "@tanstack/react-query";
import type {
  MediaProcessingSettingsResponse,
  MediaWorkerListResponse,
  TranscodingPreviewRequest,
  TranscodingPreviewResponse,
  TranscodingProfileListResponse,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { mediaProcessingKeys } from "./media-processing.keys";
import { mediaProcessingService } from "./media-processing.service";

/** Platform → Video processing: the site profile, audio and image settings. */
export function useMediaProcessingSettings() {
  return useQuery<MediaProcessingSettingsResponse, ApiError>({
    queryKey: mediaProcessingKeys.settings(),
    queryFn: () => mediaProcessingService.getSettings(),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

/** Every transcoding profile, built-in and Advanced, and the site's one. */
export function useTranscodingProfiles() {
  return useQuery<TranscodingProfileListResponse, ApiError>({
    queryKey: mediaProcessingKeys.profiles(),
    queryFn: () => mediaProcessingService.listProfiles(),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
}

/**
 * The renditions and FFmpeg arguments a saved profile makes from a source
 * size. Asked again when the profile is saved (its `updatedAt` changes).
 */
export function useTranscodingPreview(
  request: TranscodingPreviewRequest,
  profileUpdatedAt: string,
) {
  return useQuery<TranscodingPreviewResponse, ApiError>({
    queryKey: mediaProcessingKeys.preview(request, profileUpdatedAt),
    queryFn: () => mediaProcessingService.previewProfile(request),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
}

/** How often the workers list is asked again while it is open. */
const WORKERS_REFRESH_MS = 15 * 1000;

/**
 * The media workers' heartbeats, the queue, and which processing method the
 * API uses. With `live`, asked again every few seconds while the page is
 * open, so a worker going offline shows; other readers (the processing
 * method notice, the hardware picker) read it once.
 */
export function useMediaWorkers({ live = false }: { live?: boolean } = {}) {
  return useQuery<MediaWorkerListResponse, ApiError>({
    queryKey: mediaProcessingKeys.workers(),
    queryFn: () => mediaProcessingService.listWorkers(),
    staleTime: WORKERS_REFRESH_MS,
    refetchInterval: live ? WORKERS_REFRESH_MS : false,
    refetchIntervalInBackground: false,
  });
}
