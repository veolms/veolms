# Limits of the player

Every wait, retry and threshold that decides when the player helps itself, asks
again or tells the learner. Times in `_MS` are milliseconds.

`src/__tests__/limits.test.ts` compares each value here with the code. Change a
value and its row together, and say in the row why it is that number.

## Opening a page and a lesson

| Limit                                                                                      | Value           | Why                                                                                                          | Last change |
| ------------------------------------------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------ | ----------- |
| [`limitMs`](../../apps/web/src/bootstrap/bootWatchdog.ts)                                  | `6000`          | No start file has arrived for this long and one is still missing: the page helps itself.                     | 2 Dec 2026  |
| [`retryWindowMs`](../../apps/web/src/bootstrap/bootWatchdog.ts)                            | `2 * 60 * 1000` | The page reloads itself at most once in this time.                                                           | 2 Dec 2026  |
| [`PLAYBACK_BOOTSTRAP_ASK_AGAIN_MS`](../../apps/web/src/learning/videoPlaybackBootstrap.ts) | `2_000`         | A start answer takes well under a second. Silent for this long, it is asked for once more.                   | 30 Dec 2026 |
| [`PLAYBACK_BOOTSTRAP_LIMIT_MS`](../../apps/web/src/learning/videoPlaybackBootstrap.ts)     | `10_000`        | After that second request, this long until the player is told.                                               | 30 Dec 2026 |
| [`PLAYBACK_BOOTSTRAP_BACKSTOP_MS`](../../apps/web/src/learning/videoPlaybackBootstrap.ts)  | `30_000`        | Whatever holds the start up, the player is told by then.                                                     | 30 Dec 2026 |
| [`LOAD_TIMEOUT_MS`](src/engines/base/MediaElementEngineBase.ts)                            | `45_000`        | A load that never ends left the loader standing for good.                                                    | 4 Nov 2026  |
| [`TIMED_OUT_LOAD_RETRY_LIMIT`](src/engines/shaka/ShakaVideoEngine.ts)                      | `1`             | A load that ran out of time is started over this often.                                                      | 9 Nov 2026  |
| [`LOAD_RETRY_LIMIT`](src/engines/shaka/ShakaVideoEngine.ts)                                | `3`             | A load that failed on the network is tried again this often before the message.                              | 9 Nov 2026  |
| [`LOAD_RETRY_FIRST_DELAY_MS`](src/engines/shaka/ShakaVideoEngine.ts)                       | `1_000`         | Wait before the first of those tries; doubled each time.                                                     | 9 Nov 2026  |
| [`LOAD_RETRY_OFFLINE_WAIT_MS`](src/engines/shaka/ShakaVideoEngine.ts)                      | `20_000`        | Offline, such a try waits this long for the line.                                                            | 9 Nov 2026  |
| [`SILENT_PLAYLIST_MS`](src/engines/shaka/silent-playlist.ts)                               | `2000`          | A playlist takes well under a second; a longer silence is rare.                                              | 31 Dec 2026 |
| [`PICTURE_WAIT_MOVING_MS`](src/engines/base/MediaElementEngineBase.ts)                     | `6_000`         | The playhead moves but no frame is reported: the loader goes by then. Shorter showed black on slow decoders. | 31 Dec 2026 |
| [`STILL_LIMIT_MS`](src/engines/shaka/reload-still.ts)                                      | `10_000`        | The kept picture of a reload goes by then, whatever the load does.                                           | 31 Dec 2026 |
| [`STANDBY_READY_WAIT_MS`](src/engines/shaka/ShakaVideoEngine.ts)                           | `6_000`         | A prepared lesson is ahead of any fresh load, so an opening waits this long for it.                          | 17 Dec 2026 |
| [`STANDBY_FIRST_FRAME_TIMEOUT_MS`](src/engines/shaka/ShakaVideoEngine.ts)                  | `8_000`         | A prepared lesson without a first frame by then is given up.                                                 | 17 Oct 2026 |
| [`SECOND_ELEMENT_WAIT_MS`](src/engines/shaka/ShakaVideoEngine.ts)                          | `1_000`         | Wait for the second video element before loading the old way.                                                | 31 Dec 2026 |
| [`STUCK_ATTACH_WAIT_MS`](src/engines/shaka/ShakaVideoEngine.ts)                            | `1_000`         | The browser opens a media source in milliseconds, or never.                                                  | 31 Dec 2026 |
| [`MAX_WARM_START_BANDWIDTH`](src/engines/shaka/shaka-internal.ts)                          | `2_500_000`     | A remembered fast line does not make the first piece too big.                                                | 17 Oct 2026 |

## The key and the address of a protected lesson

| Limit                                                                                          | Value    | Why                                                                  | Last change |
| ---------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------- | ----------- |
| [`SHAKA_LICENSE_RETRY_DEFAULTS.connectionTimeout`](src/engines/shaka/shaka-internal.ts)        | `24_000` | A busy server takes 12 to 20 s for a key. Cut at 8 s, it never came. | 31 Dec 2026 |
| [`SHAKA_LICENSE_RETRY_DEFAULTS.maxAttempts`](src/engines/shaka/shaka-internal.ts)              | `3`      | Tries for a key, then the message.                                   | 9 Nov 2026  |
| [`SHAKA_LICENSE_LATER_TRY_TIMEOUT`](src/engines/shaka/shaka-internal.ts)                       | `8_000`  | A later try: a first one without an answer was lost, not slow.       | 31 Dec 2026 |
| [`KEY_WAIT_NOTICE_MS`](src/engines/shaka/ShakaVideoEngine.ts)                                  | `3_000`  | Waiting for a key this long is told to the page.                     | 31 Dec 2026 |
| [`WATCHDOG_WAITING_FOR_KEY_MS`](src/engines/shaka/ShakaVideoEngine.ts)                         | `8_000`  | Waiting for a key this long counts as a freeze.                      | 9 Nov 2026  |
| [`TOKEN_RENEW_AHEAD_SECONDS`](../../apps/web/src/learning/player/learningHlsConstants.ts)      | `120`    | An address lives 11 to 15 minutes; it is renewed this long before.   | 9 Nov 2026  |
| [`PATH_TOKEN_RENEW_AHEAD_SECONDS`](../../apps/web/src/learning/player/learningHlsConstants.ts) | `600`    | The same for an address that lives 2 hours and has no grace.         | 22 Dec 2026 |
| [`TOKEN_GRACE_SECONDS`](../../apps/web/src/learning/player/learningHlsConstants.ts)            | `25`     | The video server still takes an address this long after its end.     | 9 Nov 2026  |
| [`TOKEN_REFRESH_TIMEOUT_MS`](../../apps/web/src/learning/player/learningHlsConstants.ts)       | `10_000` | A renewal that hangs held up every piece behind it.                  | 9 Nov 2026  |
| [`PLAYBACK_TOKEN_REQUEST_LIMIT_MS`](../../apps/web/src/learning/videoPlaybackBootstrap.ts)     | `12_000` | One request is shared by all who wait, so it must end.               | 9 Nov 2026  |
| [`REFUSED_NEW_TOKEN_WAIT_MS`](../../apps/web/src/learning/player/learningHlsConstants.ts)      | `10_000` | A new address refused this soon is not renewed again.                | 30 Dec 2026 |

## While a lesson plays

| Limit                                                                           | Value    | Why                                                                                    | Last change |
| ------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------- | ----------- |
| [`WATCHDOG_INTERVAL_MS`](src/engines/shaka/ShakaVideoEngine.ts)                 | `1_000`  | How often a playing video is looked at.                                                | 9 Nov 2026  |
| [`PLAYBACK_FREEZE_MS`](src/core/playbackStall.ts)                               | `500`    | A playhead standing this long while it should move is a freeze.                        | 31 Dec 2026 |
| [`BUFFERED_PLAYBACK_GRACE_SECONDS`](src/core/playbackStall.ts)                  | `0.25`   | This much ahead of the playhead counts as playable.                                    | 25 Oct 2026 |
| [`WATCHDOG_BUFFERED_AHEAD_SECONDS`](src/engines/shaka/ShakaVideoEngine.ts)      | `2`      | With this much ahead, standing still is not the line's fault.                          | 9 Nov 2026  |
| [`WATCHDOG_FROZEN_PLAYHEAD_MS`](src/engines/shaka/ShakaVideoEngine.ts)          | `8_000`  | Standing still this long with video ahead: the lesson loads again in place.            | 9 Nov 2026  |
| [`WATCHDOG_NO_FRAMES_MS`](src/engines/shaka/ShakaVideoEngine.ts)                | `6_000`  | Sound without a new picture for this long: the same.                                   | 9 Nov 2026  |
| [`WATCHDOG_STARVED_MS`](src/engines/shaka/ShakaVideoEngine.ts)                  | `10_000` | Nothing ahead, and no piece asked for or received for this long: a push.               | 15 Nov 2026 |
| [`WATCHDOG_STARVED_RELOAD_MS`](src/engines/shaka/ShakaVideoEngine.ts)           | `8_000`  | Still nothing this long after the push: a reload in place.                             | 15 Nov 2026 |
| [`WATCHDOG_STARVED_AGAIN_MS`](src/engines/shaka/ShakaVideoEngine.ts)            | `4_000`  | Stuck at the same place again: known, so sooner.                                       | 20 Nov 2026 |
| [`WATCHDOG_REQUEST_ALIVE_MS`](src/engines/shaka/ShakaVideoEngine.ts)            | `30_000` | A request under way counts as activity for this long.                                  | 15 Nov 2026 |
| [`WATCHDOG_TRACKS_APART_AHEAD_SECONDS`](src/engines/shaka/ShakaVideoEngine.ts)  | `10`     | Picture or sound is this far ahead while the other has nothing here.                   | 20 Nov 2026 |
| [`WATCHDOG_TRACKS_APART_MS`](src/engines/shaka/ShakaVideoEngine.ts)             | `8_000`  | That, for this long, is taken as stuck.                                                | 20 Nov 2026 |
| [`STARVED_NUDGE_INITIAL_DELAY_MS`](src/engines/shaka/playbackRecovery.ts)       | `10_000` | Wait before the first push of a starved lesson.                                        | 13 Dec 2026 |
| [`STARVED_NUDGE_MAX_ATTEMPTS`](src/engines/shaka/playbackRecovery.ts)           | `3`      | Pushes before it stops trying.                                                         | 13 Dec 2026 |
| [`STREAMING_RETRY_FIRST_DELAY_SECONDS`](src/engines/shaka/ShakaVideoEngine.ts)  | `1`      | A piece that failed is asked for again after this; doubled each time.                  | 29 Oct 2026 |
| [`STREAMING_RETRY_MAX_DELAY_SECONDS`](src/engines/shaka/ShakaVideoEngine.ts)    | `8`      | The longest wait between two such tries.                                               | 29 Oct 2026 |
| [`STREAMING_MISSING_RETRY_LIMIT`](src/engines/shaka/ShakaVideoEngine.ts)        | `6`      | Tries for a piece the server says does not exist.                                      | 9 Nov 2026  |
| [`SEGMENT_LOOKUP_LIMIT_MS`](../../apps/web/src/learning/player/segmentCache.ts) | `1_500`  | A browser whose storage is stuck never answers; the piece then comes from the network. | 9 Nov 2026  |
| [`LOOKUP_LIMIT_MS`](../../apps/web/src/learning/player/segmentCacheStart.ts)    | `250`    | The same at the start of a lesson.                                                     | 30 Oct 2026 |

## Repairs after a decoder or sound failure

| Limit                                                                    | Value                   | Why                                                              | Last change |
| ------------------------------------------------------------------------ | ----------------------- | ---------------------------------------------------------------- | ----------- |
| [`MEDIA_RECOVERY_LIMIT`](src/engines/shaka/ShakaVideoEngine.ts)          | `3`                     | Reloads in place before the message.                             | 9 Nov 2026  |
| [`MEDIA_RECOVERY_WINDOW_MS`](src/engines/shaka/ShakaVideoEngine.ts)      | `10 * 60_000`           | Counted within this time.                                        | 9 Nov 2026  |
| [`MEDIA_RECOVERY_MAX_HEIGHT`](src/engines/shaka/ShakaVideoEngine.ts)     | `720`                   | After two failures Auto stays at or under this height.           | 9 Nov 2026  |
| [`DECODE_ERRORS_BEFORE_STOP`](src/engines/shaka/decodeLadder.ts)         | `3`                     | Failures at one place before it is skipped or the message comes. | 23 Nov 2026 |
| [`DECODE_ERROR_WINDOW_MS`](src/engines/shaka/decodeLadder.ts)            | `60_000`                | Counted within this time.                                        | 23 Nov 2026 |
| [`STAY_LOWER_KEEP_MS`](src/engines/shaka/decodeLadder.ts)                | `7 * 24 * 60 * 60_000`  | How long a lesson stays at the quality that worked.              | 23 Nov 2026 |
| [`INTERRUPTION_RELOAD_LIMIT`](src/engines/shaka/ShakaVideoEngine.ts)     | `3`                     | Reloads after the system took the video away.                    | 11 Nov 2026 |
| [`INTERRUPTION_RELOAD_WINDOW_MS`](src/engines/shaka/ShakaVideoEngine.ts) | `60_000`                | Counted within this time.                                        | 11 Nov 2026 |
| [`SOUND_RELOAD_LIMIT`](src/engines/shaka/ShakaVideoEngine.ts)            | `3`                     | Reloads of one lesson for a failed sound output.                 | 31 Dec 2026 |
| [`DECISION_MAX_AGE_MS`](src/engines/shaka/codec-choice.ts)               | `7 * 24 * 3600 * 1000`  | How long the choice of AV1 or H.264 is kept before a new check.  | 2 Dec 2026  |
| [`FAILURE_MAX_AGE_MS`](src/engines/shaka/codec-choice.ts)                | `30 * 24 * 3600 * 1000` | How long a failure of AV1 is remembered.                         | 2 Dec 2026  |
| [`FAILED_LESSONS_BEFORE_OFF`](src/engines/shaka/codec-choice.ts)         | `2`                     | Lessons failing in AV1 before the device gets H.264 only.        | 2 Dec 2026  |

## Quality

| Limit                                                                             | Value    | Why                                                                                 | Last change |
| --------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------- | ----------- |
| [`CHOSEN_QUALITY_WAIT_MS`](src/engines/shaka/ShakaVideoEngine.ts)                 | `8_000`  | A picked quality the line cannot carry: waiting this long at once hands it to Auto. | 15 Nov 2026 |
| [`CHOSEN_QUALITY_WAIT_SECONDS_PER_MINUTE`](src/engines/shaka/ShakaVideoEngine.ts) | `12`     | Or waiting this many seconds within a minute.                                       | 15 Nov 2026 |
| [`PRESSURE_WINDOW_SIZE`](src/engines/shaka/autoQualityAdaptation.ts)              | `6`      | Seconds looked at for a computer that cannot keep up.                               | 13 Dec 2026 |
| [`PRESSURE_TICKS_REQUIRED`](src/engines/shaka/autoQualityAdaptation.ts)           | `3`      | Bad seconds among them before Auto goes lower.                                      | 13 Dec 2026 |
| [`ADAPTATION_GRACE_MS`](src/engines/shaka/autoQualityAdaptation.ts)               | `2_000`  | Nothing is judged this long after a start, a jump or a new speed.                   | 13 Dec 2026 |
| [`ADAPTATION_COOLDOWN_MS`](src/engines/shaka/autoQualityAdaptation.ts)            | `5_000`  | Nor this long after a change of quality.                                            | 13 Dec 2026 |
| [`STEP_UP_CLEAN_TICKS`](src/engines/shaka/autoQualityAdaptation.ts)               | `120`    | Good seconds before Auto may go up again; doubled when it did not hold.             | 31 Dec 2026 |
| [`STRAIN_MIN_AHEAD_SECONDS`](src/core/playbackStrain.ts)                          | `10`     | With this much ahead a stop is the device's, not the line's.                        | 20 Nov 2026 |
| [`STRAIN_STOP_MS`](src/core/playbackStrain.ts)                                    | `500`    | Standing still this long is one stop.                                               | 20 Nov 2026 |
| [`STRAIN_STOPS`](src/core/playbackStrain.ts)                                      | `2`      | Stops before a lower speed is offered.                                              | 20 Nov 2026 |
| [`STRAIN_WINDOW_MS`](src/core/playbackStrain.ts)                                  | `30_000` | Counted within this time.                                                           | 20 Nov 2026 |

## What is kept in memory

| Limit                                                                                          | Value               | Why                                                                      | Last change |
| ---------------------------------------------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------ | ----------- |
| [`LEARNING_BUFFER_AHEAD_SECONDS`](../../apps/web/src/learning/player/learningHlsConstants.ts)  | `60`                | Loaded ahead.                                                            | 9 Nov 2026  |
| [`LEARNING_BUFFER_BEHIND_SECONDS`](../../apps/web/src/learning/player/learningHlsConstants.ts) | `180`               | Kept behind, so that going back needs no download.                       | 23 Oct 2026 |
| [`LEARNING_LEAN_BUFFER_SECONDS`](../../apps/web/src/learning/player/learningHlsConstants.ts)   | `30`                | Both, on a device with little memory.                                    | 9 Nov 2026  |
| [`LEARNING_LEAN_MAX_AUTO_HEIGHT`](../../apps/web/src/learning/player/learningHlsConstants.ts)  | `720`               | Highest Auto quality there; a pick may be higher.                        | 9 Nov 2026  |
| [`ADAPTIVE_BUFFER_MEMORY_BYTES`](src/engines/shaka/ShakaVideoEngine.ts)                        | `110 * 1024 * 1024` | Chrome keeps about 150 MB of video a page and then throws away.          | 14 Nov 2026 |
| [`SHAKA_SEGMENT_PREFETCH_LIMIT`](src/engines/shaka/shaka-internal.ts)                          | `0`                 | Off: with it, a jump could leave a piece that was never asked for again. | 17 Oct 2026 |
| [`PARALLEL_SEGMENT_FETCH_MAX`](src/engines/shaka/parallel-segment-fetch.ts)                    | `8`                 | Pieces fetched at once, for the picture and for the sound each.          | 20 Nov 2026 |

## What is reported

| Limit                                                                              | Value    | Why                                                         | Last change |
| ---------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------- | ----------- |
| [`STUCK_START_REPORT_MS`](../../apps/web/src/learning/player/playbackTelemetry.ts) | `10_000` | Play asked for this long ago and no picture: a stuck start. | 11 Nov 2026 |
| [`STUCK_START_MS`](../../apps/web/src/learning/player/playbackTelemetry.ts)        | `8_000`  | The same when the learner gives up: a failed start.         | 9 Nov 2026  |
| [`LONG_BUFFERING_MS`](../../apps/web/src/learning/player/playbackTelemetry.ts)     | `8_000`  | A wait this long is an incident.                            | 11 Nov 2026 |
| [`ONGOING_BUFFERING_MS`](../../apps/web/src/learning/player/playbackTelemetry.ts)  | `30_000` | One still going is reported then.                           | 11 Nov 2026 |
