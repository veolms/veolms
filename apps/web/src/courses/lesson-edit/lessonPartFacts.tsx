import { countWords } from "@veolms/lesson-notes";
import type { CourseLesson, LessonContentKind } from "@veolms/contracts";
import { StatusWord } from "../../components/lesson-editor/chips";
import { formatFileSize } from "../lesson-resources/lessonResourceItem";
import type { LessonEditPart } from "./lessonEditParts";

/** The content types' names, as the Content settings' choices read. */
const CONTENT_TYPE_LABELS = {
  video: "Video",
  audio: "Audio",
  image: "Image",
  document: "Doc",
} as const satisfies Record<LessonContentKind, string>;

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** A length as a player shows it: "10:00", "1:02:03". */
function clockOf(seconds: number): string {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

export interface LessonPartFactsProps {
  part: LessonEditPart;
  /** The part has changes not saved yet. */
  unsaved: boolean;
  /** The saved note draft's ideas, quizzes and labs. */
  noteCounts: { idea: number; quiz: number; lab: number };
  /** The kind chosen on screen, and its length in seconds (0 for none). */
  contentKind: LessonContentKind;
  contentSeconds: number;
  isPublished: boolean;
  /** The description as typed. */
  description: string;
  resources: CourseLesson["resources"];
  /** The lesson's labs, and how many of them are live. */
  labs: { total: number; live: number };
  /** The part's fact from its badge, for the parts without their own. */
  fact: string | null | undefined;
}

/** The facts a part's header shows next to its title. */
export function LessonPartFacts({
  part,
  unsaved,
  noteCounts,
  contentKind,
  contentSeconds,
  isPublished,
  description,
  resources,
  labs,
  fact,
}: LessonPartFactsProps) {
  const resourceBytes = (resources ?? []).reduce<number | null>(
    (total, resource) =>
      resource.mediaAsset
        ? (total ?? 0) + resource.mediaAsset.sizeBytes
        : total,
    null,
  );
  return (
    <>
      {part === "notes" ? (
        <>
          {noteCounts.idea ? (
            <span>{count(noteCounts.idea, "idea", "ideas")}</span>
          ) : null}
          {noteCounts.quiz ? (
            <span>{count(noteCounts.quiz, "quiz", "quizzes")}</span>
          ) : null}
          {noteCounts.lab ? (
            <span>{count(noteCounts.lab, "lab", "labs")}</span>
          ) : null}
        </>
      ) : part === "content" ? (
        <>
          <span>{CONTENT_TYPE_LABELS[contentKind]}</span>
          {contentSeconds ? <span>{clockOf(contentSeconds)}</span> : null}
          {isPublished ? (
            <StatusWord tone="live">Published</StatusWord>
          ) : (
            <StatusWord tone="draft">Draft</StatusWord>
          )}
        </>
      ) : part === "description" ? (
        <>
          <span>{count(countWords(description), "word", "words")}</span>
          {unsaved ? null : <span>Saved</span>}
        </>
      ) : part === "resources" ? (
        <>
          <span>{count(resources?.length ?? 0, "file", "files")}</span>
          {resourceBytes !== null ? (
            <span>{formatFileSize(resourceBytes)}</span>
          ) : null}
        </>
      ) : part === "practice" ? (
        labs.total ? (
          <>
            <span>{count(labs.total, "lab", "labs")}</span>
            <span>{labs.live} live</span>
            <span>{labs.total - labs.live} draft</span>
          </>
        ) : null
      ) : fact ? (
        <span>{fact}</span>
      ) : null}
      {unsaved ? <StatusWord tone="changes">Unsaved changes</StatusWord> : null}
    </>
  );
}
