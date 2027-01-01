import type { HeroVideoPlayback } from "@veolms/contracts";
import type { VideoSource } from "@veolms/video-player";
import { createLearningLessonVideoSource } from "../../learning/player/lessonVideoSource";
import { resolveVideoPlaybackCdnUrl } from "../../learning/videoPlaybackBootstrap";
import { homeService } from "../../services/home";

/**
 * The speed assumed before the first segment is measured. Well above the
 * 1080p variant's (about 2.6 Mbit/s), so the video starts in full HD; a
 * slower connection is measured and stepped down from there.
 */
const HERO_START_BANDWIDTH = 10_000_000;

/** The hero's video as the player plays it. */
export function createHeroVideoSource(
  playback: HeroVideoPlayback,
): VideoSource {
  const source = createLearningLessonVideoSource({
    media: {
      fileName: playback.title ?? "",
      duration: playback.duration ?? 0,
      src: resolveVideoPlaybackCdnUrl(playback.manifestUrl),
    },
    mediaKey: playback.mediaKey,
    startTime: 0,
    protectedPlayback: true,
    segmentToken: playback.segmentToken,
    segmentTokenExpiresAt: playback.segmentTokenExpiresAt,
    refreshSegmentToken: () => homeService.getHeroVideoPlaybackToken(),
  });
  return {
    ...source,
    streaming: {
      ...source.streaming,
      abrDefaultBandwidthEstimate: HERO_START_BANDWIDTH,
    },
  };
}
