import type { PlayerController } from "@veolms/video-player";
import { useEffect, useRef, useState, type CSSProperties } from "react";

import { FileVideoPlayer } from "../components/video";
import { cn } from "../lib/utils";
import { keepVideo, makePoster } from "./chatMediaSource";
import { UnplayableVideoNotice } from "./UnplayableVideoNotice";
import { useChatVideoSource } from "./useChatMediaSource";
import { checkVideoFormat, type VideoFormatCheck } from "./videoFormat";

/**
 * A video watched this long (or to its end) is downloaded once more behind
 * the playback and kept on this device; one skipped past is not.
 */
const KEEP_AFTER_SECONDS = 3;

/**
 * A chat video at its own shape, as large as the space allows: a phone's
 * upright video fills the height (WhatsApp), a wide one the width.
 *
 * The space is measured with container units, so the frame never breaks
 * its shape when the room left (header, thumbnails, caption box) is less
 * than the screen. The shape comes from the size saved with the message
 * and is corrected from the file itself once it loads: older messages
 * and some phone videos were saved without one, or with a made-up 16:9.
 *
 * A video played before plays from this device (chat/chatMediaSource.ts):
 * nothing is downloaded, and it plays with no connection.
 *
 * A video whose picture this device can't decode (an iPhone's HEVC on most
 * PCs) gave sound over black, or an error blaming the video. When the
 * player fails, or loads with no picture, the file's format is looked up
 * (videoFormat.ts) and, if this device can't show it, a notice saying so
 * replaces the player, with Download where `downloadUrl` is given.
 */
export function ChatVideoFrame({
  src,
  mimeType,
  title,
  width,
  height,
  autoPlay = false,
  keyboardEnabled = true,
  className,
  downloadUrl,
  showSettings = true,
  fillScreen = false,
  onController,
}: {
  src: string;
  mimeType?: string;
  title: string;
  width?: number | null;
  height?: number | null;
  autoPlay?: boolean;
  keyboardEnabled?: boolean;
  className?: string;
  /** Where the "can't play here" notice's Download saves the file from. */
  downloadUrl?: string;
  /** False: no settings button (quality, speed), as in a chat. */
  showSettings?: boolean;
  /**
   * The whole room, black beside the picture, with no controls: the viewer
   * on a phone held sideways draws its own. The player stays the same one.
   */
  fillScreen?: boolean;
  onController?: (controller: PlayerController | null) => void;
}) {
  const [unplayable, setUnplayable] = useState<VideoFormatCheck | null>(null);
  const checked = useRef<string | null>(null);
  /** Whether this device can show the picture at all (asked once). */
  const checkFormat = (address: string) => {
    if (!address || checked.current === address) return;
    checked.current = address;
    void checkVideoFormat(address).then((result) => {
      if (!result.playable && checked.current === address) {
        setUnplayable(result);
      }
    });
  };
  const [measured, setMeasured] = useState<number | null>(null);
  const saved = width && height ? width / height : null;
  const ratio = measured ?? saved ?? 16 / 9;
  const media = useChatVideoSource(src);
  const keepAsked = useRef<string | null>(null);
  const keep = (video: HTMLVideoElement, ended = false) => {
    if (media.local || !media.uploadId || keepAsked.current === src) return;
    if (!ended && video.currentTime < KEEP_AFTER_SECONDS) return;
    keepAsked.current = src;
    keepVideo(media.uploadId, mimeType ?? "video/mp4");
  };
  // Kept before stills were: the bubble's still picture is made now.
  useEffect(() => {
    if (media.local && media.uploadId) void makePoster(media.uploadId);
  }, [media.local, media.uploadId]);

  return (
    <div className="flex size-full items-center justify-center [container-type:size]">
      <div
        className={cn(
          fillScreen
            ? "size-full"
            : "w-[min(100cqw,calc(100cqh*var(--chat-video-ratio)))]",
          className,
        )}
        style={
          {
            "--chat-video-ratio": ratio,
            aspectRatio: fillScreen ? undefined : String(ratio),
          } as CSSProperties
        }
        onClick={(event) => event.stopPropagation()}
        // Media events don't bubble, but they pass this box on the way
        // down: the video's real shape, whatever the message says.
        onLoadedMetadataCapture={(event) => {
          const video = event.target as HTMLVideoElement;
          if (video.videoWidth > 0 && video.videoHeight > 0) {
            setMeasured(video.videoWidth / video.videoHeight);
          } else if (media.src) {
            // Sound but no picture: Chrome plays a video it can't decode
            // as sound over black, without an error.
            checkFormat(media.src);
          }
        }}
        onTimeUpdateCapture={(event) => keep(event.target as HTMLVideoElement)}
        onEndedCapture={(event) => keep(event.target as HTMLVideoElement, true)}
      >
        {unplayable ? (
          <UnplayableVideoNotice
            format={unplayable.format}
            downloadUrl={downloadUrl}
            name={title}
          />
        ) : media.src ? (
          <FileVideoPlayer
            src={media.src}
            mimeType={mimeType}
            title={title}
            autoPlay={autoPlay}
            keyboardEnabled={keyboardEnabled}
            fillFrame
            showSettings={showSettings}
            pageControls={fillScreen}
            onController={onController}
            onError={() => {
              // This device's copy did not play: the network's is used.
              if (media.local) media.fallBack();
              // A phone stops at the start of a picture it can't decode.
              else checkFormat(media.src!);
            }}
          />
        ) : (
          // The device is asked first (milliseconds), so the player never
          // starts on the network only to switch.
          <div
            className="size-full bg-black"
            aria-busy="true"
            aria-label={`Loading video: ${title}`}
          />
        )}
      </div>
    </div>
  );
}
