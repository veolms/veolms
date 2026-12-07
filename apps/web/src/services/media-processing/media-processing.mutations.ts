import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateTranscodingProfileRequest,
  MediaProcessingSettingsResponse,
  TranscodingProfile,
  TranscodingProfileListResponse,
  UpdateMediaProcessingSettingsRequest,
  UpdateTranscodingProfileRequest,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { mediaProcessingKeys } from "./media-processing.keys";
import { mediaProcessingService } from "./media-processing.service";

/** The list with one profile put in place of its old copy, or added. */
function withProfile(
  list: TranscodingProfileListResponse | undefined,
  profile: TranscodingProfile,
): TranscodingProfileListResponse | undefined {
  if (!list) return list;
  const exists = list.profiles.some((entry) => entry.id === profile.id);
  return {
    ...list,
    profiles: exists
      ? list.profiles.map((entry) =>
          entry.id === profile.id ? profile : entry,
        )
      : [...list.profiles, profile],
  };
}

/** Saves the site's processing settings (administrators only). */
export function useUpdateMediaProcessingSettings() {
  const queryClient = useQueryClient();
  return useMutation<
    MediaProcessingSettingsResponse,
    ApiError,
    UpdateMediaProcessingSettingsRequest
  >({
    mutationFn: (changes) => mediaProcessingService.updateSettings(changes),
    onSuccess: (saved) => {
      queryClient.setQueryData(mediaProcessingKeys.settings(), saved);
      // The profiles list names the site profile too.
      queryClient.setQueryData<TranscodingProfileListResponse>(
        mediaProcessingKeys.profiles(),
        (list) =>
          list && {
            ...list,
            siteProfileId: saved.settings.video.transcodingProfileId,
          },
      );
    },
  });
}

/** Duplicates a profile as a new Advanced profile. */
export function useCreateTranscodingProfile() {
  const queryClient = useQueryClient();
  return useMutation<
    TranscodingProfile,
    ApiError,
    CreateTranscodingProfileRequest
  >({
    mutationFn: (request) => mediaProcessingService.createProfile(request),
    onSuccess: (profile) => {
      queryClient.setQueryData<TranscodingProfileListResponse>(
        mediaProcessingKeys.profiles(),
        (list) => withProfile(list, profile),
      );
    },
  });
}

export function useUpdateTranscodingProfile() {
  const queryClient = useQueryClient();
  return useMutation<
    TranscodingProfile,
    ApiError,
    { id: string; changes: UpdateTranscodingProfileRequest }
  >({
    mutationFn: ({ id, changes }) =>
      mediaProcessingService.updateProfile(id, changes),
    onSuccess: (profile) => {
      queryClient.setQueryData<TranscodingProfileListResponse>(
        mediaProcessingKeys.profiles(),
        (list) => withProfile(list, profile),
      );
    },
  });
}

/** Deletes an Advanced profile that is not the site profile. */
export function useDeleteTranscodingProfile() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => mediaProcessingService.deleteProfile(id),
    onSuccess: (_result, id) => {
      queryClient.setQueryData<TranscodingProfileListResponse>(
        mediaProcessingKeys.profiles(),
        (list) =>
          list && {
            ...list,
            profiles: list.profiles.filter((entry) => entry.id !== id),
          },
      );
    },
  });
}
