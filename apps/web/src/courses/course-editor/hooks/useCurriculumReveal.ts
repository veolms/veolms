import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { CourseWizardStepId } from "../wizardSteps";
import type { CurriculumSectionItem } from "../curriculumItems";

export interface CurriculumRevealTarget {
  sectionId?: string;
  lessonId?: string;
}

const SCROLL_TRIES = 40;
const SCROLL_EVERY_MS = 50;
// An ask the author walked away from (they cancelled the move to the
// Curriculum, say) must not fire when they arrive there later by hand.
const ASK_LIVES_MS = 15000;

/**
 * Takes the author to one section or lesson of the Curriculum: moves to the
 * part if it is not open, opens the section (and the lesson), keeps that
 * lesson drawn in a long list, and scrolls to it. Each call is a new ask, so
 * asking again after the author closed the lesson opens it again.
 */
export function useCurriculumReveal({
  activeStep,
  sections,
  setSections,
  rememberLessonEditor,
  scrollLessonIntoView,
  scrollSectionHeaderIntoView,
  goToCurriculum,
}: {
  activeStep: CourseWizardStepId;
  sections: CurriculumSectionItem[];
  setSections: Dispatch<SetStateAction<CurriculumSectionItem[]>>;
  rememberLessonEditor: (lessonId: string) => void;
  scrollLessonIntoView: (lessonId: string) => boolean;
  scrollSectionHeaderIntoView: (sectionId: string) => boolean;
  goToCurriculum: () => void;
}): (target: CurriculumRevealTarget) => void {
  const [ask, setAsk] = useState<
    (CurriculumRevealTarget & { n: number; at: number }) | null
  >(null);
  const askCount = useRef(0);
  const doneFor = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (!ask || activeStep !== "curriculum" || doneFor.current === ask.n) {
      return;
    }
    if (Date.now() - ask.at > ASK_LIVES_MS) {
      doneFor.current = ask.n;
      return;
    }
    // The lesson's own section first: after a lesson was moved, the issue
    // may still name the section it left.
    const section =
      (ask.lessonId
        ? sections.find((each) =>
            each.lessons.some((l) => l.id === ask.lessonId),
          )
        : undefined) ?? sections.find((each) => each.id === ask.sectionId);
    if (!section) {
      // The list is drawn but the place is gone (deleted): nothing to show.
      if (sections.length > 0) doneFor.current = ask.n;
      // Otherwise the list is not drawn yet: this runs again when it is.
      return;
    }
    doneFor.current = ask.n;

    const lessonId =
      ask.lessonId && section.lessons.some((l) => l.id === ask.lessonId)
        ? ask.lessonId
        : undefined;
    setSections((previous) =>
      previous.map((each) =>
        each.id !== section.id
          ? each
          : {
              ...each,
              isExpanded: true,
              lessons: lessonId
                ? each.lessons.map((l) =>
                    l.id === lessonId ? { ...l, isExpanded: true } : l,
                  )
                : each.lessons,
            },
      ),
    );
    if (lessonId) rememberLessonEditor(lessonId);

    if (timer.current) clearTimeout(timer.current);
    let tries = 0;
    const scroll = () => {
      const arrived = lessonId
        ? scrollLessonIntoView(lessonId)
        : scrollSectionHeaderIntoView(section.id);
      if (arrived || tries++ >= SCROLL_TRIES) {
        timer.current = null;
        return;
      }
      timer.current = setTimeout(scroll, SCROLL_EVERY_MS);
    };
    timer.current = setTimeout(scroll, SCROLL_EVERY_MS);
  }, [
    ask,
    activeStep,
    sections,
    setSections,
    rememberLessonEditor,
    scrollLessonIntoView,
    scrollSectionHeaderIntoView,
  ]);

  return useCallback(
    (target: CurriculumRevealTarget) => {
      askCount.current += 1;
      setAsk({ ...target, n: askCount.current, at: Date.now() });
      if (activeStep !== "curriculum") goToCurriculum();
    },
    [activeStep, goToCurriculum],
  );
}
