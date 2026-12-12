import type { TranscodingPreviewRequest } from "@veolms/contracts";

export const mediaProcessingKeys = {
  all: ["media-processing"] as const,
  settings: () => [...mediaProcessingKeys.all, "settings"] as const,
  profiles: () => [...mediaProcessingKeys.all, "profiles"] as const,
  /** Keyed on the profile's save time, so an edit asks again. */
  preview: (request: TranscodingPreviewRequest, profileUpdatedAt: string) =>
    [
      ...mediaProcessingKeys.all,
      "preview",
      request.profileId,
      request.sourceWidth,
      request.sourceHeight,
      request.sourceFps,
      request.hasAudio,
      profileUpdatedAt,
    ] as const,
  workers: () => [...mediaProcessingKeys.all, "workers"] as const,
};
