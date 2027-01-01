/**
 * The web app's files whose limits LIMITS.md lists. Never called: these
 * imports tell `pnpm test:changed` to run limits.test.ts when one changes.
 */
export const webFiles = () => [
  import("../../../../apps/web/src/bootstrap/bootWatchdog"),
  import("../../../../apps/web/src/learning/videoPlaybackBootstrap"),
  import("../../../../apps/web/src/learning/player/learningHlsConstants"),
  import("../../../../apps/web/src/learning/player/LessonVideoPlayer"),
  import("../../../../apps/web/src/learning/player/playbackTelemetry"),
  import("../../../../apps/web/src/learning/player/segmentCache"),
  import("../../../../apps/web/src/learning/player/segmentCacheStart"),
];
