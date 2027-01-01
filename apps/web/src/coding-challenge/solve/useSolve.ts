import type { CodingLesson } from "@veolms/contracts";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  canStepBack,
  returnPathOf,
} from "../../coding-practice/lab/practicePaths";
import { basicsLessons, lessonDay } from "../home/challengeModel";
import { firstDayOf } from "../home/PatternGrid";
import type { Idea, OpenHelp } from "./HelpTab";
import type { SideTab } from "./ProblemSide";
import type { LabChallenge } from "./SolvedBox";
import { useSolvePlan } from "./useSolvePlan";

/** A question that is solved as part of a challenge. */
export interface SolveQuestion {
  slug: string;
  assignmentId: string;
  /** Null for a question of the course before Day 1. */
  challenge: LabChallenge | null;
  /** The way out where the challenge has nothing to say. */
  onClose: () => void;
  /** A post a link led to. */
  focus: { threadId: string; replyId: string | null } | null;
  /** The address asked for the posts. */
  discussion: boolean;
}

/** "Two pointers" within a sentence; "BFS" stays as it is. */
const lower = (name: string) =>
  /^[A-Z][a-z ]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name;

/** What the two forms of the solving screen share: before a pick and after. */
export function useSolve(
  { slug, assignmentId, challenge, onClose, focus, discussion }: SolveQuestion,
  lesson: CodingLesson | null,
  solved: boolean,
) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { me, basics, found, plan } = useSolvePlan({
    slug,
    assignmentId,
    item: challenge?.item ?? null,
    inCheck: Boolean(lesson?.quickCheck),
    solved,
  });
  const [tab, setTab] = useState<SideTab>(
    discussion || focus ? "discussion" : "problem",
  );
  const [help, setHelp] = useState<OpenHelp>(null);
  const [list, setList] = useState(false);

  const item = challenge?.item;
  const pattern = item?.pattern ?? challenge?.revealedPattern ?? null;
  const secret = Boolean(item?.hidden && !pattern);

  let idea: Idea | null = null;
  if (challenge?.ideaLesson && pattern && me) {
    const day = firstDayOf(me, pattern.key);
    if (lesson)
      idea = {
        kind: "lesson",
        courseId: lesson.assignment.courseId,
        courseSlug: me.courseSlug,
        lessonId: challenge.ideaLesson.lessonId,
        words: `The ${lower(pattern.name)} lesson${day ? ` from Day ${day}` : ""}.`,
      };
  } else if (found?.question.idea && basics?.course)
    idea = {
      kind: "clip",
      courseSlug: basics.course.slug,
      lessonId: found.lesson.lessonId,
      day: lessonDay(found.lesson, basicsLessons(basics)),
      title: found.lesson.title,
      ...found.question.idea,
    };

  /** To the home, the day's page or the check, by the shortest way. */
  const goBack = () => {
    if (!plan) return onClose();
    if (returnPathOf(state) === plan.back.to && canStepBack(state))
      navigate(-1);
    else void navigate(plan.back.to, { replace: true });
  };
  /** The arrow: out to wherever the learner came from. */
  const leave = () => {
    const from = returnPathOf(state);
    if (from && !from.startsWith("/challenge/")) onClose();
    else goBack();
  };

  return {
    me,
    basics,
    plan,
    state: state as unknown,
    list,
    setList,
    leave,
    goBack,
    side: {
      assignmentId,
      patternWords: secret
        ? challenge?.pick
          ? `Your pick: ${challenge.pick.name}`
          : "Name the pattern first"
        : (pattern?.name ?? null),
      tab,
      onTab: setTab,
      focus,
      help,
      onHelp: setHelp,
      secret,
      ranked: Boolean(challenge),
      idea,
      answerAt: found?.question.answerAt ?? null,
    },
  };
}
