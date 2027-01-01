import { memo } from "react";
import type { LessonSearchMoment } from "@veolms/contracts";
import { LoadError } from "../components/LoadError";
import { findSearchMatches } from "../lib/fuzzySearch";
import {
  HighlightedText,
  SearchHighlightProvider,
} from "../lib/searchHighlight";
import { askLessonStart, getLessonMediaKey } from "./askedLessonStart";
import { formatMediaTime, type CourseSection } from "./courseContent";
import {
  LESSON_CARD_HOVER_SURFACE,
  LESSON_CARD_REST_SURFACE,
} from "./lessonCardSurfaces";
import { endsTextSelection, notePress } from "./textSelectionClick";

const SNIPPET_LENGTH = 130;

/** The part of a minute's words where most of what was typed is said. */
function snippetOf(text: string, query: string): string {
  const matches = findSearchMatches(query, text);
  let from = 0;
  let most = 0;
  for (const [start] of matches) {
    const count = matches.filter(
      ([other]) => other >= start && other < start + SNIPPET_LENGTH,
    ).length;
    if (count > most) {
      most = count;
      from = start;
    }
  }
  // A few words before the first one found, starting at a whole word.
  const lead = from > 30 ? text.indexOf(" ", from - 30) + 1 : 0;
  const end = lead + SNIPPET_LENGTH + 30;
  return `${lead > 0 ? "…" : ""}${text.slice(lead, end)}${end < text.length ? "…" : ""}`;
}

interface SpokenInLessonsProps {
  query: string;
  /** The course in its lessons' media keys. */
  persistenceKey: string;
  sections: readonly CourseSection[];
  /** Undefined until the first answer. */
  moments: readonly LessonSearchMoment[] | undefined;
  hasMore: boolean;
  /** The failed request's error, with nothing to show. */
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
  onSelectLesson: (lessonNumber: number) => void;
  onClose?: () => void;
}

/** Under the lessons a search finds by name: where its words are said. */
export const SpokenInLessons = memo(function SpokenInLessons({
  query,
  persistenceKey,
  sections,
  moments,
  hasMore,
  error,
  retrying,
  onRetry,
  onSelectLesson,
  onClose,
}: SpokenInLessonsProps) {
  // "useEffect" is also found said as "use effect": mark that too.
  const apart = query.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " ");
  const marked = apart === query ? query : `${query} ${apart}`;
  const byLesson = Map.groupBy(moments ?? [], (moment) => moment.lessonId);
  const lessons = sections.flatMap((section) =>
    section.lessons.flatMap((lesson) => {
      const said = lesson[6] ? byLesson.get(lesson[6]) : undefined;
      return said ? [{ section, lesson, said }] : [];
    }),
  );

  return (
    <section aria-label="Spoken in lessons" className="mt-4 first:mt-0">
      <h3 className="px-1 pb-2 text-[0.8125rem] leading-5 font-semibold text-(--muted)">
        Spoken in lessons
      </h3>
      {error ? (
        <LoadError
          compact
          subject="what is said in the lessons"
          error={error}
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : moments === undefined ? (
        <div
          role="status"
          aria-label="Searching what is said in the lessons"
          className="animate-pulse space-y-2 motion-reduce:animate-none"
        >
          {[1, 2].map((card) => (
            <div
              key={card}
              className={`h-24 rounded-xl ${LESSON_CARD_REST_SURFACE}`}
            />
          ))}
        </div>
      ) : (
        <SearchHighlightProvider value={marked}>
          <ul className="space-y-2">
            {lessons.map(({ section, lesson, said }) => (
              <li
                key={lesson[0]}
                data-learning-radius-surface=""
                className={`overflow-hidden rounded-xl ${LESSON_CARD_REST_SURFACE}`}
              >
                <p className="px-3 pt-2.5 pb-1 text-[0.875rem]/5 font-medium wrap-anywhere text-(--text)">
                  {lesson[1]}
                  <span className="block truncate text-xs/4 font-normal text-(--muted)">
                    {section.title}
                  </span>
                </p>
                <ul>
                  {said.map((moment) => (
                    <li key={`${moment.language}-${moment.startSeconds}`}>
                      <button
                        type="button"
                        className={`flex w-full cursor-pointer gap-2.5 px-3 py-2.5 text-left text-[0.8125rem]/5 select-text focus-visible:-outline-offset-2! ${LESSON_CARD_HOVER_SURFACE}`}
                        onPointerDownCapture={notePress}
                        onClick={(event) => {
                          if (endsTextSelection(event)) return;
                          askLessonStart(
                            getLessonMediaKey(persistenceKey, lesson[0]),
                            moment.startSeconds,
                          );
                          onSelectLesson(lesson[0]);
                          onClose?.();
                        }}
                      >
                        <span className="shrink-0 font-semibold text-(--accent-ink,var(--accent)) tabular-nums">
                          {formatMediaTime(moment.startSeconds)}
                        </span>
                        <span className="line-clamp-3 min-w-0 wrap-anywhere text-(--muted)">
                          <HighlightedText
                            text={snippetOf(moment.text, marked)}
                          />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          {hasMore ? (
            <p className="px-1 pt-3 text-[0.8125rem] leading-5 text-(--muted)">
              It is said in more places. Add a word to find the right one.
            </p>
          ) : null}
        </SearchHighlightProvider>
      )}
    </section>
  );
});
