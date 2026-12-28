import type { CodingLesson } from "@veolms/contracts";
import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { GraduationCapIcon as GraduationCap } from "@phosphor-icons/react/GraduationCap";
import { KeyIcon as Key } from "@phosphor-icons/react/Key";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { MonitorPlayIcon as MonitorPlay } from "@phosphor-icons/react/MonitorPlay";
import { SignpostIcon as Signpost } from "@phosphor-icons/react/Signpost";
import type { Icon } from "@phosphor-icons/react";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import {
  readOpenedHints,
  writeOpenedHints,
} from "../../coding-practice/learner/deviceStore";
import { useDeviceKey } from "../../coding-practice/learner/useDeviceKey";
import { hintIsOpen } from "../../coding-practice/learner/hints";
import { HintText } from "../../coding-practice/learner/HintText";
import { FileViewer } from "../../coding-practice/learner/ProblemPane";
import { PracticeMarkdown } from "../../coding-practice/shared/PracticeMarkdown";
import { getApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import { useCodingSolution } from "../../services/coding-practice";
import { clock } from "../home/challengeModel";
import { triesLeft } from "../shared/challenge";

const LessonText = lazy(() => import("./LessonText"));

/** What teaches the question's idea. */
export type Idea =
  | {
      kind: "lesson";
      courseId: string;
      courseSlug: string;
      lessonId: string;
      words: string;
    }
  | {
      kind: "clip";
      courseSlug: string;
      lessonId: string;
      /** "Day 6" */
      day: string;
      title: string;
      from: number;
      to: number;
    };
export type OpenHelp = "idea" | "answer" | null;

const BOX =
  "mt-3 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] p-4 text-[0.9375rem]";
const OVER = "It opens when your quick check is over.";

function Closed({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex min-h-9 items-center gap-2 text-sm font-semibold text-(--soft)">
      <Lock
        size={16}
        weight="fill"
        aria-hidden="true"
        className="shrink-0 text-(--muted)"
      />
      {children}
    </span>
  );
}

function Step({
  icon: Mark,
  tone,
  title,
  text,
  action,
  children,
}: {
  icon: Icon;
  /** Null: closed, so without its colour. */
  tone: string | null;
  title: string;
  text: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[1.875rem_minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] py-4.5 first:border-0 first:pt-0 @max-[47.5rem]:gap-x-3">
      <Mark
        size={26}
        weight="fill"
        aria-hidden="true"
        className={tone ?? "text-(--muted)"}
      />
      <div className="min-w-0">
        <h3 className="text-[1.0625rem] font-bold">{title}</h3>
        <p className="text-[0.9375rem] text-(--soft)">{text}</p>
      </div>
      <div className="justify-self-end">{action}</div>
      {children ? (
        <div className="col-span-2 col-start-2 min-w-0">{children}</div>
      ) : null}
    </li>
  );
}

/** Help in the order it is best taken: the idea, a hint, others, the answer. */
export function HelpTab({
  lesson,
  secret,
  ranked,
  idea,
  answerAt,
  open,
  onOpen,
  onDiscuss,
}: {
  /** Null before the pattern is picked: the editor and hints wait. */
  lesson: CodingLesson | null;
  /** The pattern is not to be named yet. */
  secret: boolean;
  /** Its first solve earns points in the ranking. */
  ranked: boolean;
  idea: Idea | null;
  /** When the day's video solves it. */
  answerAt: number | null;
  open: OpenHelp;
  onOpen: (help: OpenHelp) => void;
  onDiscuss: () => void;
}) {
  const inCheck = Boolean(lesson?.quickCheck);
  return (
    <ol className="m-0 grid list-none p-0">
      {inCheck ? (
        <Step
          icon={GraduationCap}
          tone={null}
          title="Learn the idea"
          text={OVER}
          action={<Closed>Closed</Closed>}
        />
      ) : secret ? (
        <Step
          icon={GraduationCap}
          tone={null}
          title="Learn the idea"
          text="This would name the pattern."
          action={<Closed>Once solved</Closed>}
        />
      ) : idea ? (
        <IdeaStep
          idea={idea}
          open={open === "idea"}
          onToggle={() => onOpen(open === "idea" ? null : "idea")}
        />
      ) : null}
      {inCheck ? (
        <Step
          icon={Signpost}
          tone={null}
          title="Take a hint"
          text={OVER}
          action={<Closed>Closed</Closed>}
        />
      ) : lesson ? (
        lesson.exercise.hints.length > 0 ? (
          <HintStep lesson={lesson} />
        ) : null
      ) : (
        <Step
          icon={Signpost}
          tone={null}
          title="Take a hint"
          text="Free. Each one says a little more."
        >
          <Closed>After you lock your pick</Closed>
        </Step>
      )}
      {inCheck || secret ? (
        <Step
          icon={ChatCircleDots}
          tone={null}
          title="Ask others"
          text={inCheck ? OVER : "Posts could name the pattern."}
          action={<Closed>{inCheck ? "Closed" : "Once solved"}</Closed>}
        />
      ) : (
        <Step
          icon={ChatCircleDots}
          tone="text-(--hue-pink)"
          title="Ask others"
          text={
            lesson?.state.passed
              ? "See how others solved it, or help someone."
              : "Say where you are stuck. Code in posts stays covered until you solve it."
          }
          action={
            <Button
              variant="helper"
              className="h-11! font-bold!"
              onClick={onDiscuss}
            >
              Open
            </Button>
          }
        />
      )}
      {!lesson ? (
        <Step
          icon={Key}
          tone={null}
          title="See the answer"
          text="Try it yourself first."
          action={<Closed>After you lock your pick</Closed>}
        />
      ) : inCheck ? (
        <Step
          icon={Key}
          tone={null}
          title="See the answer"
          text={OVER}
          action={<Closed>Closed</Closed>}
        />
      ) : (
        <AnswerStep
          lesson={lesson}
          ranked={ranked}
          answerAt={answerAt}
          open={open === "answer"}
          onToggle={() => onOpen(open === "answer" ? null : "answer")}
        />
      )}
    </ol>
  );
}

function IdeaStep({
  idea,
  open,
  onToggle,
}: {
  idea: Idea;
  open: boolean;
  onToggle: () => void;
}) {
  const clip = idea.kind === "clip";
  return (
    <Step
      icon={clip ? MonitorPlay : GraduationCap}
      tone="text-(--hue-blue)"
      title={clip ? "Watch the idea" : "Learn the idea"}
      text={
        clip
          ? `${clock(idea.from)} to ${clock(idea.to)} in the ${idea.day} video. It explains the idea, not the answer.`
          : idea.words
      }
      action={
        <Button
          variant="helper"
          className="h-11! font-bold!"
          // The clip opens over the whole screen: see IdeaClip.
          aria-haspopup={clip ? "dialog" : undefined}
          aria-expanded={clip ? undefined : open}
          onClick={onToggle}
        >
          {clip ? "Watch" : open ? "Close" : "Read"}
        </Button>
      }
    >
      {!open || clip ? null : (
        <div className={BOX}>
          <Suspense fallback={<LoadingSpinnerIcon size={20} />}>
            <LessonText
              courseId={idea.courseId}
              courseSlug={idea.courseSlug}
              lessonId={idea.lessonId}
            />
          </Suspense>
        </div>
      )}
    </Step>
  );
}

function HintStep({ lesson }: { lesson: CodingLesson }) {
  const { hints } = lesson.exercise;
  const id = lesson.assignment.id;
  const key = useDeviceKey(id);
  const [opened, setOpened] = useState<string[]>(() => readOpenedHints(key));
  const taken = hints.findIndex(
    (hint) => !opened.includes(hint.id) || !hintIsOpen(hint, lesson.state),
  );
  // They are taken in order: this many are on show.
  const shown = taken < 0 ? hints.length : taken;
  const show = (hintId: string) => {
    const next = [...opened, hintId];
    setOpened(next);
    writeOpenedHints(key, next);
  };
  return (
    <Step
      icon={Signpost}
      tone="text-(--hue-cyan)"
      title="Take a hint"
      text="Free. Each one says a little more."
    >
      <ol className="m-0 mt-2.5 grid list-none gap-2 p-0">
        {hints.map((hint, index) => {
          return (
            <li key={hint.id}>
              {index < shown ? (
                <div className="rounded-xl bg-(--surface) px-3.75 py-3 text-[0.9375rem]">
                  <b className="block text-sm">Hint {index + 1}</b>
                  <HintText
                    lesson={lesson}
                    hint={hint}
                    label={`Hint ${index + 1}`}
                  />
                </div>
              ) : !hintIsOpen(hint, lesson.state) ? (
                <Closed>
                  Hint {index + 1}, after{" "}
                  {triesLeft(
                    hint.unlockAfterFailedSubmits,
                    lesson.state.failedAttempts,
                  )}
                </Closed>
              ) : index === shown ? (
                <Button
                  variant="helper"
                  className="h-11! font-bold!"
                  onClick={() => show(hint.id)}
                >
                  Show hint {index + 1}
                </Button>
              ) : (
                <Closed>
                  Hint {index + 1}, after hint {index}
                </Closed>
              )}
            </li>
          );
        })}
      </ol>
    </Step>
  );
}

function AnswerStep({
  lesson,
  ranked,
  answerAt,
  open,
  onToggle,
}: {
  lesson: CodingLesson;
  ranked: boolean;
  answerAt: number | null;
  open: boolean;
  onToggle: () => void;
}) {
  const solution = useCodingSolution(lesson);
  const { passed, solutionAvailable, failedAttempts } = lesson.state;
  const { solutionPolicy, solutionAfterFailedSubmits } = lesson.assignment;
  if (!lesson.exercise.hasEditorial || solutionPolicy === "never") return null;
  const can = passed || solutionAvailable || Boolean(solution.data);
  return (
    <Step
      icon={Key}
      tone={can ? "text-(--hue-orange)" : null}
      title={passed ? "Our answer" : "See the answer"}
      text={
        passed || solutionPolicy === "after_pass"
          ? "Why it works, and the code."
          : ranked
            ? "You can still finish the day, but this problem then gives no ranking points."
            : `${
                can || failedAttempts > 0
                  ? "Why it works, and the code."
                  : "Try it yourself first."
              }${
                answerAt === null
                  ? ""
                  : ` The video also solves it at ${clock(answerAt)}.`
              }`
      }
      action={
        can ? (
          <Button
            variant="helper"
            className="h-11! font-bold!"
            aria-expanded={open}
            onClick={onToggle}
          >
            {open ? "Close" : "Open"}
          </Button>
        ) : (
          <Closed>
            {solutionPolicy === "after_pass"
              ? "Once solved"
              : `After ${triesLeft(solutionAfterFailedSubmits, failedAttempts)}`}
          </Closed>
        )
      }
    >
      {can && open ? <Answer solution={solution} /> : null}
    </Step>
  );
}

/** Asks for the answer when it is opened: the server notes who has seen it. */
function Answer({
  solution,
}: {
  solution: ReturnType<typeof useCodingSolution>;
}) {
  const { data, error, isPending, mutate } = solution;
  const asked = useRef(false);
  useEffect(() => {
    if (data || asked.current) return;
    asked.current = true;
    mutate();
  }, [data, mutate]);
  if (error)
    return (
      <p role="alert" className="mt-3 text-sm text-(--code-fail)">
        {getApiError(error).message}{" "}
        <button
          type="button"
          onClick={() => mutate()}
          className="cursor-pointer border-0 bg-transparent p-0 text-sm! font-semibold! text-(--text) underline"
        >
          Try again
        </button>
      </p>
    );
  if (!data || isPending)
    return (
      <p className="mt-3" role="status" aria-label="Opening the answer">
        <LoadingSpinnerIcon size={20} />
      </p>
    );
  return (
    <div className={cn(BOX, "grid gap-4")}>
      {data.editorial.trim() ? (
        <PracticeMarkdown text={data.editorial} label="Why it works" calm />
      ) : null}
      {data.files.length ? (
        <FileViewer files={data.files} label="Our answer" />
      ) : null}
    </div>
  );
}
