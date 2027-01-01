import type { ChatAttachment } from "@veolms/contracts";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { MusicNotesIcon as MusicNotes } from "@phosphor-icons/react/MusicNotes";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";

import { fileTone } from "../../lib/fileTone";
import { cn } from "../../lib/utils";
import { chatService, type OutgoingMessage } from "../../services/chat";
import { ChatImage } from "../ChatImage";
import { formatBytes, formatDuration } from "../chatFormat";
import { VideoThumb } from "../VideoThumb";
import { ScheduledVoice } from "./ScheduledVoice";
import { uploadPercent, uploadText } from "./scheduledUpload";

/** At most this many pictures and other files are drawn in a row. */
const PICTURES = 4;
const OTHERS = 2;

/** Recorded here, not a sound file somebody picked. */
export const isVoice = (file: ChatAttachment) =>
  file.kind === "audio" && file.waveform !== null;
export const isPicture = (file: ChatAttachment) =>
  file.kind === "image" || file.kind === "video";

/** A photo, or a video's still with its length, filling its place. */
export function ScheduledPicture({ file }: { file: ChatAttachment }) {
  const src = chatService.fileUrl(file);
  const fill = "block size-full object-cover";
  if (file.kind === "image") {
    return <ChatImage src={src} alt="" className={fill} />;
  }
  return (
    <>
      <VideoThumb src={src} className={fill} />
      <em className="absolute bottom-1 left-1 flex items-center gap-0.75 rounded-[5px] bg-black/62 px-1.25 py-0.5 text-[0.656rem] leading-3.25 font-semibold text-white not-italic tabular-nums">
        <Play size={11} weight="fill" aria-hidden="true" />
        {formatDuration(file.durationMs ?? 0)}
      </em>
    </>
  );
}

/** A document's coloured sheet with its type. */
export function FileSheet({
  file,
  small = false,
}: {
  file: ChatAttachment;
  small?: boolean;
}) {
  const type = (file.name.includes(".") ? file.name.split(".").pop()! : "file")
    .toUpperCase()
    .slice(0, 4);
  const Icon = file.kind === "audio" ? MusicNotes : FileText;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex shrink-0 items-end justify-center rounded-md pb-1 font-bold tracking-wide text-white",
        small ? "h-9.25 w-7.5 text-[0.51rem]" : "h-11 w-9 text-[0.58rem]",
        fileTone(type),
      )}
    >
      <Icon
        size={small ? 14 : 16}
        weight="fill"
        className={cn("absolute opacity-60", small ? "top-1" : "top-1.5")}
      />
      {type}
    </span>
  );
}

const EDGE =
  "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_14%,transparent)] after:content-['']";

/** The files of a message in the list of what waits. */
export function ScheduledFiles({
  files,
  upload,
}: {
  files: ChatAttachment[];
  /** Its files still go up. */
  upload: OutgoingMessage | null;
}) {
  const pictures = files.filter(isPicture);
  const others = files.filter((file) => !isPicture(file));
  const hidden = pictures.length - PICTURES;
  const busy = upload && upload.status !== "failed" && upload.files.length > 0;
  return (
    <div className="mt-1.75 mb-0.5 flex min-w-0 flex-col gap-1.5">
      {pictures.length > 0 ? (
        <div
          className={cn(
            pictures.length > 1 &&
              "grid grid-cols-[repeat(4,minmax(0,66px))] gap-1.5",
          )}
        >
          {pictures.slice(0, PICTURES).map((file, index) => (
            <span
              key={file.id}
              className={cn(
                "relative block overflow-hidden rounded-lg bg-(--chat-input)",
                EDGE,
                pictures.length > 1 ? "aspect-square" : "h-21 w-34.5",
              )}
            >
              <ScheduledPicture file={file} />
              {index === PICTURES - 1 && hidden > 0 ? (
                <strong className="absolute inset-0 grid place-items-center bg-black/55 text-[1.06rem] text-white">
                  +{hidden}
                </strong>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
      {others.slice(0, OTHERS).map((file) =>
        isVoice(file) ? (
          <ScheduledVoice
            key={file.id}
            voice={file}
            className="relative -ml-2.25"
          />
        ) : (
          <div key={file.id} className="flex min-w-0 items-center gap-2.5">
            <FileSheet file={file} small />
            <span className="min-w-0">
              <span className="block truncate text-[0.875rem] leading-4.75 font-medium text-(--text)">
                {file.name}
              </span>
              <span className="block text-[0.81rem] text-(--muted)">
                {formatBytes(file.size)}
              </span>
            </span>
          </div>
        ),
      )}
      {others.length > OTHERS ? (
        <span className="text-[0.81rem] text-(--muted)">
          and {others.length - OTHERS} more
        </span>
      ) : null}
      {busy ? (
        <span className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5 text-[0.81rem] text-(--text-secondary) tabular-nums">
          <UploadSimple size={15} weight="regular" aria-hidden="true" />
          <span>{uploadText(upload)}</span>
          <span
            aria-hidden="true"
            className="col-span-2 h-0.75 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_14%,transparent)]"
          >
            <span
              className="block h-full rounded-full bg-(--text)"
              style={{ width: `${uploadPercent(upload)}%` }}
            />
          </span>
        </span>
      ) : null}
    </div>
  );
}
