import { CameraIcon as Camera } from "@phosphor-icons/react/Camera";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { MusicNotesIcon as MusicNotes } from "@phosphor-icons/react/MusicNotes";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { useEffect, useState } from "react";

import type { OutgoingFile } from "../services/chat";
import { useMediaEdits } from "../store/chatMediaEdits.store";
import { DiscardFilesDialog } from "./ChatDialogs";
import { preloadMediaScreen } from "./MediaSendLoader";

const ICONS = {
  image: Camera,
  video: VideoCamera,
  audio: MusicNotes,
  file: FileText,
} as const;

/** The icon for picked files: of the first one's kind. */
export function WaitingFilesIcon({
  files,
  className,
}: {
  files: readonly OutgoingFile[];
  className?: string;
}) {
  const Icon = ICONS[files[0]?.kind ?? "file"];
  return <Icon size={15} className={className} aria-hidden="true" />;
}

/** "Photo", "3 videos", "4 files", or a single document's name. */
export function waitingFilesLabel(files: readonly OutgoingFile[]): string {
  const [first] = files;
  if (!first) return "";
  const many = files.length > 1;
  const same = files.every((file) => file.kind === first.kind);
  if (same && first.kind === "image")
    return many ? `${files.length} photos` : "Photo";
  if (same && first.kind === "video")
    return many ? `${files.length} videos` : "Video";
  return many ? `${files.length} files` : first.name;
}

function Thumb({ file }: { file: OutgoingFile }) {
  const { image, previewUrl, previewOf } = useMediaEdits(file.localId);
  // The photo as edited: its picture is not kept with the draft, so after a
  // reload it is made again. Until then nothing shows, never the original:
  // something may be blurred or cut away in it.
  const edits = image?.present ?? null;
  /** The edits asked for: with none left in them there is no new picture. */
  const [drawn, setDrawn] = useState<typeof edits>(null);
  const stale = edits !== null && edits !== previewOf && edits !== drawn;
  useEffect(() => {
    if (!stale) return;
    let live = true;
    void preloadMediaScreen()
      .then((screen) => screen.finishPreviews([file]))
      .then(() => {
        if (live) setDrawn(edits);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [file, stale, edits]);
  const box = "size-11 shrink-0 rounded-md bg-(--chat-input) object-cover";
  if (file.kind === "image" && file.previewUrl && (!stale || previewUrl)) {
    return <img src={previewUrl ?? file.previewUrl} alt="" className={box} />;
  }
  if (file.kind === "video" && file.previewUrl) {
    return (
      <video
        src={file.previewUrl}
        muted
        playsInline
        preload="metadata"
        className={box}
      />
    );
  }
  return (
    <span className={`${box} flex items-center justify-center`}>
      <WaitingFilesIcon files={[file]} />
    </span>
  );
}

/**
 * Files picked in this chat and left before they were sent: they wait over
 * the message box. A tap opens the send screen again.
 */
export function WaitingFiles({
  files,
  iconButton,
  onOpen,
  onDiscard,
}: {
  files: OutgoingFile[];
  iconButton: string;
  onOpen: () => void;
  onDiscard: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const label = waitingFilesLabel(files);
  return (
    <div
      role="group"
      aria-label="Files not sent yet"
      className="mb-2 flex items-center gap-1 rounded-lg bg-(--chat-hover) py-1.5 pr-1 pl-1.5"
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${label}, not sent yet`}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md border-0 bg-transparent p-0 text-left text-(--text)"
      >
        <Thumb key={files[0]!.localId} file={files[0]!} />
        <span className="min-w-0">
          <span className="block truncate text-[0.88rem] font-semibold">
            {label}
          </span>
          <span className="block truncate text-[0.76rem] text-(--muted)">
            Not sent yet. Tap to open.
          </span>
        </span>
      </button>
      <button
        type="button"
        className={iconButton}
        aria-label="Discard files"
        onClick={() => setAsking(true)}
      >
        <Trash size={20} />
      </button>
      {asking ? (
        <DiscardFilesDialog
          count={files.length}
          onDiscard={() => {
            setAsking(false);
            onDiscard();
          }}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </div>
  );
}
