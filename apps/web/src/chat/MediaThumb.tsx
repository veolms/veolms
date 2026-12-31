import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { useEffect, useRef, useState, type RefObject } from "react";

import { cn } from "../lib/utils";
import { queuedFileId } from "../services/chat";
import { ChatImage } from "./ChatImage";
import { fileTone, type ViewableMedia } from "./MessageAttachments";
import { VideoThumb } from "./VideoThumb";

/** A file's key on screen: a photo's is the same before and after sending. */
export const mediaKey = (media: ViewableMedia) =>
  media.kind === "image" ? queuedFileId(media.attachment.id) : media.url;

/**
 * One file's picture in the viewer's row of files, made only once it scrolls near the view
 * (a long chat has many videos; each would fetch its start).
 */
export function MediaThumb({
  media,
  root,
  playMark = true,
}: {
  media: ViewableMedia;
  root: RefObject<HTMLDivElement | null>;
  /** The small play sign on a video (off where its length says it). */
  playMark?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box || media.kind === "file") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNear(true);
          observer.disconnect();
        }
      },
      { root: root.current, rootMargin: "0px 400px" },
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [media.kind, root]);

  if (media.kind === "file") {
    const extension = media.name.split(".").pop()?.toUpperCase() ?? "FILE";
    return (
      <span
        className={cn(
          "flex size-full flex-col items-center justify-center gap-0.5 text-[0.62rem] font-bold tracking-wide text-white",
          fileTone(extension),
        )}
      >
        <FileText size={20} weight="fill" className="opacity-80" />
        {extension.slice(0, 4)}
      </span>
    );
  }
  return (
    <span ref={ref} className="block size-full">
      {!near ? null : media.kind === "image" ? (
        <ChatImage
          src={media.url}
          alt=""
          draggable={false}
          className="size-full object-cover"
        />
      ) : (
        <>
          <VideoThumb src={media.url} className="size-full object-cover" />
          {playMark ? (
            <span className="absolute inset-0 grid place-items-center text-white">
              <Play size={16} weight="fill" />
            </span>
          ) : null}
        </>
      )}
    </span>
  );
}
