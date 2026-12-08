import type { WorkshopJoinableSession } from "@veolms/contracts";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { Link } from "react-router";

import { workshopJoinUrl } from "./workshopHelpers";

/**
 * The Join button for a session whose window is open. It is a plain link to
 * the API's join redirect, opened in a new tab, so the meeting link itself
 * never reaches the page and the click counts as attendance.
 *
 * A session held in our own live room (`liveHref`) opens the class page
 * in the app instead.
 */
export function WorkshopJoinButton({
  workshopId,
  joinable,
  size = "md",
  label = "Join",
  liveHref,
}: {
  workshopId: string;
  joinable: Pick<WorkshopJoinableSession, "sessionId" | "passcode">;
  size?: "sm" | "md";
  label?: string;
  liveHref?: string;
}) {
  const sizing = size === "sm" ? "h-9 px-3.5 text-[13px]" : "h-11 px-4 text-sm";
  const look = `inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 font-semibold text-white shadow-sm transition hover:bg-emerald-700 ${sizing}`;
  if (liveHref) {
    return (
      <Link to={liveHref} className={`${look} self-start`}>
        <VideoCamera size={16} weight="fill" />
        {label}
      </Link>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a
        href={workshopJoinUrl(workshopId, joinable.sessionId)}
        target="_blank"
        rel="noreferrer"
        className={look}
      >
        <VideoCamera size={16} weight="fill" />
        {label}
      </a>
      {joinable.passcode ? (
        <span className="text-[12px] text-(--muted)">
          Passcode{" "}
          <code className="rounded-md bg-(--canvas) px-1.5 py-0.5 font-mono text-[12px] font-semibold text-(--text)">
            {joinable.passcode}
          </code>
        </span>
      ) : null}
    </div>
  );
}
