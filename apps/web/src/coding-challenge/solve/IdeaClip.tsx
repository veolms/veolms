import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { useRef } from "react";
import { Button } from "../../components/Button";
import { useModalLayer } from "../../components/layers/useModalLayer";
import { LessonVideo } from "../video/LessonVideo";
import type { Idea } from "./HelpTab";

/** "Watch the idea", large over the solving screen, which stays as it is. */
export function IdeaClip({
  idea,
  onClose,
}: {
  idea: Extract<Idea, { kind: "clip" }>;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModalLayer(panel, onClose);
  return (
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={`Watch the idea: ${idea.title}`}
      tabIndex={-1}
      className="absolute inset-0 z-50 flex flex-col bg-(--canvas) outline-none"
    >
      <div className="flex h-15 shrink-0 items-center gap-3 px-3">
        <Button
          variant="helper"
          className="h-11! shrink-0 font-bold!"
          onClick={onClose}
        >
          <ArrowLeft size={18} weight="bold" aria-hidden="true" />
          Back to the problem
        </Button>
        <p className="min-w-0 truncate text-sm font-semibold text-(--text-secondary)">
          {idea.day}. {idea.title}
        </p>
      </div>
      {/* As large as the rest of the screen lets 16:9 be. */}
      <div className="grid min-h-0 flex-1 place-items-center bg-black [container-type:size]">
        <div className="w-[min(100cqw,calc(100cqh*16/9))]">
          <LessonVideo
            courseSlug={idea.courseSlug}
            lessonId={idea.lessonId}
            title={idea.title}
            clip={{ from: idea.from, to: idea.to }}
            autoPlay
          />
        </div>
      </div>
    </div>
  );
}
