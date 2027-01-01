import { SpeakerHighIcon as SpeakerHigh } from "@phosphor-icons/react/SpeakerHigh";
import { SpeakerSlashIcon as SpeakerSlash } from "@phosphor-icons/react/SpeakerSlash";
import { clipRange, type VideoEdits } from "@veolms/image-editor";
import { useEffect, useRef, useState } from "react";

import type { OutgoingFile } from "../../services/chat";
import { ChatVideoFrame } from "../ChatVideoFrame";
import { ToolButton } from "./controls";
import { videoAbilities, type VideoAbilities } from "./videoEdits";
import { VideoTrimBar } from "./VideoTrimBar";

/** A picked video: the player, its trim and whether its sound is sent. */
export function VideoStage({
  file,
  edits,
  onCommit,
  onSeal,
}: {
  file: OutgoingFile;
  edits: VideoEdits;
  onCommit: (
    next: (edits: VideoEdits) => VideoEdits,
    mergeKey?: string | null,
  ) => void;
  onSeal: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const videoOf = () =>
    rootRef.current?.querySelector<HTMLVideoElement>("video") ?? null;
  const [measured, setMeasured] = useState(0);
  const duration = measured || (file.durationMs ?? 0) / 1000;
  const range = clipRange(edits, duration);
  const rangeRef = useRef(range);
  rangeRef.current = range;

  // What this browser can do to this video.
  const [able, setAble] = useState<VideoAbilities | null>(null);
  useEffect(() => {
    let live = true;
    void videoAbilities(file.file).then((answer) => {
      if (live) setAble(answer);
    });
    return () => {
      live = false;
    };
  }, [file.file]);

  // The preview is silent when the sound isn't sent.
  useEffect(() => {
    const video = videoOf();
    if (video) video.muted = edits.muted;
  }, [edits.muted]);

  return (
    <div className="flex size-full min-h-0 flex-col items-center gap-3">
      <div
        ref={rootRef}
        className="min-h-0 w-full flex-1"
        onLoadedMetadataCapture={(event) => {
          const video = event.target as HTMLVideoElement;
          if (Number.isFinite(video.duration)) setMeasured(video.duration);
          if (edits.muted) video.muted = true;
        }}
        onTimeUpdateCapture={(event) => {
          // Only what will be sent is played.
          const video = event.target as HTMLVideoElement;
          const { start, end } = rangeRef.current;
          if (video.currentTime < start - 0.15) video.currentTime = start;
          else if (end > start && video.currentTime > end + 0.02) {
            video.pause();
            video.currentTime = start;
          }
        }}
      >
        <ChatVideoFrame
          key={file.localId}
          src={file.previewUrl ?? ""}
          mimeType={file.mimeType}
          title={file.name}
          width={file.width}
          height={file.height}
          // Its keys stay with the caption box below.
          keyboardEnabled={false}
          showSettings={false}
          className="overflow-hidden rounded-lg shadow-[0_8px_30px_rgb(0_0_0/0.25)]"
        />
      </div>
      {duration > 0 ? (
        <div className="flex w-full max-w-2xl shrink-0 items-start justify-center gap-2">
          <ToolButton
            label={edits.muted ? "Send with sound" : "Send without sound"}
            pressed={edits.muted}
            disabled={!able?.mute}
            onClick={() => onCommit((now) => ({ ...now, muted: !now.muted }))}
          >
            {edits.muted ? (
              <SpeakerSlash size={20} />
            ) : (
              <SpeakerHigh size={20} />
            )}
          </ToolButton>
          <VideoTrimBar
            src={file.previewUrl ?? ""}
            duration={duration}
            edits={edits}
            disabledReason={
              able === null
                ? ""
                : able.trim
                  ? null
                  : "This video can’t be trimmed in this browser. All of it is sent."
            }
            onCommit={onCommit}
            onSeal={onSeal}
            onSeek={(seconds) => {
              const video = videoOf();
              if (!video) return;
              video.pause();
              video.currentTime = seconds;
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
