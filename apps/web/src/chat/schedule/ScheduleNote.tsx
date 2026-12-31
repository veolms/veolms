import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { ClockCountdownIcon as ClockCountdown } from "@phosphor-icons/react/ClockCountdown";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { cn } from "../../lib/utils";
import { useScheduledUploads } from "../../services/chat";
import { hideScheduleNote, useScheduleNote } from "./scheduleNote.store";
import { RAISED, TIME_BLUE } from "./scheduleStyles";
import { uploadText } from "./scheduledUpload";

const ICONS = {
  clock: ClockCountdown,
  check: Check,
  trash: Trash,
  file: FileText,
} as const;
const WITH_ACTION_MS = 7_000;
const PLAIN_MS = 2_600;
/** A quick upload says only the time, not a percentage that flashes by. */
const QUIET_MS = 400;

/**
 * The small message about messages for later, with Undo: over the message
 * box, or in the list while that is open.
 */
export function ScheduleNote({
  place,
  onSeeAll,
  className,
}: {
  place: "list" | "chat";
  onSeeAll?: () => void;
  className?: string;
}) {
  const navigate = useNavigate();
  const { roomId: openRoom } = useParams<{ roomId?: string }>();
  const note = useScheduleNote(place);
  const uploads = useScheduledUploads();
  const upload = note?.upload
    ? uploads.find((one) => one.clientId === note.upload?.clientId)
    : undefined;
  const [quiet, setQuiet] = useState(true);
  const id = note?.id;
  const failed = upload?.status === "failed";
  const busy = Boolean(upload) && !failed;
  useEffect(() => {
    if (id === undefined) return undefined;
    setQuiet(true);
    const timer = window.setTimeout(() => setQuiet(false), QUIET_MS);
    return () => window.clearTimeout(timer);
  }, [id]);
  const lasts = note?.action || failed ? WITH_ACTION_MS : PLAIN_MS;
  useEffect(() => {
    if (id === undefined || busy) return undefined;
    const timer = window.setTimeout(() => hideScheduleNote(id), lasts);
    return () => window.clearTimeout(timer);
  }, [id, busy, lasts]);

  if (!note || (busy && quiet)) return null;
  const Icon = ICONS[note.icon];
  const text = failed
    ? (upload.error ?? "Not scheduled.")
    : upload
      ? uploadText(upload, true)
      : note.text;
  const action = failed
    ? onSeeAll && { label: "See it", run: onSeeAll }
    : note.action;
  return (
    <div
      role="status"
      data-schedule-note=""
      className={cn(
        RAISED,
        "absolute left-1/2 z-230 flex h-11.5 max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2.5 rounded-xl pr-1.5 pl-4 text-[0.88rem] font-medium whitespace-nowrap shadow-[0_12px_32px_rgb(0_0_0/0.3)] max-[350px]:gap-2 max-[350px]:pl-3 max-[350px]:text-[0.81rem]",
        className,
      )}
    >
      <Icon
        size={18}
        weight="regular"
        className={cn("shrink-0", note.icon === "clock" && TIME_BLUE)}
        aria-hidden="true"
      />
      <span
        className="truncate pr-2.5 tabular-nums max-[350px]:pr-0"
        title={text}
      >
        {text}
      </span>
      {action ? (
        <button
          type="button"
          onClick={() => {
            hideScheduleNote(note.id);
            action.run((roomId) => {
              if (roomId !== openRoom) void navigate(`/chat/${roomId}`);
            });
          }}
          className="h-9 shrink-0 cursor-pointer rounded-[9px] border-0 bg-transparent px-3 font-bold! text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-(--accent) max-[350px]:px-2.25"
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
