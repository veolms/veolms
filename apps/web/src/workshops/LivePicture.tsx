import type { WorkshopKind } from "@veolms/contracts";
import { useState } from "react";

export interface LivePictureProps {
  kind: WorkshopKind;
  coverUrl: string | null;
  /** Its size and corners; it is always 16:9. */
  className?: string;
}

const DEFAULTS: Record<WorkshopKind, string> = {
  meeting: "/static/live-meeting.webp",
  workshop: "/static/live-workshop.webp",
};

/** The picture of a meeting or workshop: its own, or the one of its kind. */
export function LivePicture({
  kind,
  coverUrl,
  className = "w-32 rounded-[10px]",
}: LivePictureProps) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <img
      src={coverUrl && failed !== coverUrl ? coverUrl : DEFAULTS[kind]}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(coverUrl)}
      className={`block aspect-video shrink-0 bg-(--surface-strong) object-cover ${className}`}
    />
  );
}
