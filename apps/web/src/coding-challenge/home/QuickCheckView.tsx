import type {
  ChallengeBasicsResponse,
  ChallengeMeResponse,
  ChallengeQuickCheckResponse,
} from "@veolms/contracts";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { Button } from "../../components/Button";
import { clockTime } from "../../editing/drafts/keptTime";
import { getApiError } from "../../lib/api-error";
import { deviceToday, formatDay } from "../../progress/progressDates";
import {
  useFinishQuickCheck,
  useQuickCheck,
  useStartQuickCheck,
} from "../../services/coding-challenge";
import { Facts } from "../shared/bits";
import { ChallengeState } from "../shared/ChallengeState";
import {
  challengeIcon,
  Glyph,
  HUE_CLASS,
  sectionHue,
} from "../shared/ChallengeIcon";
import { plural, problemLink, tries, viewPath } from "../shared/challenge";
import { KeyButton, KeyLink } from "../shared/KeyLink";
import { basicsLessons, type Stage } from "./challengeModel";
import { ItemList, ItemRow } from "./ItemRow";
import { BELOW } from "./ProblemView";
import { Watch, WATCH_META, WATCH_TITLE } from "./Watch";

/** When a new try opens: the day, and the time unless it is midnight. */
export function nextTryText(at: string) {
  const opens = new Date(at);
  const day = deviceToday(opens);
  const time = clockTime(opens);
  if (day <= deviceToday()) return `today at ${time}`;
  const midnight = opens.getHours() === 0 && opens.getMinutes() === 0;
  return `on ${formatDay(day)}${midnight ? "" : ` at ${time}`}`;
}

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven"];
export const countWord = (count: number) => COUNT[count] ?? String(count);

/** "Days 4 to 7", "Days 4 and 5", "Day 9" */
function dayWords(days: number[]) {
  const [first, last] = [days[0], days.at(-1)];
  return first === last ? `Day ${first}` : `Days ${first} to ${last}`;
}

/** Seven questions that open Day 1 to someone who knows the basics. */
export function QuickCheckView({
  me,
  basics,
  opens,
  onClose,
  onList,
  onEnter,
}: {
  me: ChallengeMeResponse;
  basics: ChallengeBasicsResponse;
  /** The stage it opens. */
  opens: Stage;
  onClose: () => void;
  onList: () => void;
  onEnter: () => void;
}) {
  const courseSlug = basics.course?.slug;
  const check = useQuickCheck(me.slug);
  const start = useStartQuickCheck(me.slug);
  const finish = useFinishQuickCheck(me.slug);
  if (!check.data)
    return (
      <Watch top="Quick check" onClose={onClose} onList={onList}>
        <ChallengeState
          error={check.error}
          onRetry={() => void check.refetch()}
        />
      </Watch>
    );
  const { status, topics, running, missed, nextTryAt } = check.data;
  const error = start.error ?? finish.error;
  const words = pageWords(check.data, opens.tab);
  const nextQuestion = running?.questions.find(
    (question) => question.state === "not_yet",
  );

  let action: ReactNode = null;
  if (status === "ready")
    action = (
      <KeyButton disabled={start.isPending} onClick={() => start.mutate()}>
        Start the check
      </KeyButton>
    );
  else if (status === "running")
    action = (
      <div className="flex flex-wrap items-center justify-center gap-3">
        {nextQuestion && courseSlug ? (
          <QuestionLink
            slug={me.slug}
            courseSlug={courseSlug}
            assignmentId={nextQuestion.assignmentId}
          >
            {running!.questions.some((one) => one.state !== "not_yet")
              ? "Next question"
              : "Open the first question"}
          </QuestionLink>
        ) : null}
        <Button
          variant="helper"
          className="h-11.5! font-bold!"
          disabled={
            finish.isPending ||
            running!.questions.some((one) => one.state === "pending_check")
          }
          onClick={() => finish.mutate()}
        >
          Finish the check
        </Button>
      </div>
    );
  else if (status === "passed" || status === "not_needed")
    action = (
      <Button className="h-11.5! px-5! text-base! font-bold!" onClick={onEnter}>
        Go to {opens.tab}
      </Button>
    );

  return (
    <>
      <Watch top="Quick check" onClose={onClose} onList={onList}>
        <h1 id="challenge-home-title" className={WATCH_TITLE}>
          {words.title}
        </h1>
        <p className="text-base text-(--text-secondary)">{words.text}</p>
        {status === "ready" ? (
          <Facts
            className={WATCH_META}
            facts={[
              plural(topics.length, "question"),
              `about ${check.data.minutes} min`,
              "no hints",
            ]}
          />
        ) : status === "tomorrow" && nextTryAt ? (
          <p className={WATCH_META}>
            New questions are ready {nextTryText(nextTryAt)}
          </p>
        ) : null}
        <div className="mt-2">{action}</div>
        {error ? (
          <p role="alert" className="text-sm text-rose-400">
            {getApiError(error).message}
          </p>
        ) : null}
      </Watch>
      <div className={BELOW}>
        {missed?.length ? (
          <TopicList
            title="Watch these first"
            check={check.data}
            only={missed.map((one) => one.groupKey)}
            note={(key) =>
              dayWords(missed.find((one) => one.groupKey === key)!.days)
            }
            link={(key) => {
              const first = basicsLessons({
                ...basics,
                groups: basics.groups.filter((group) => group.key === key),
              })[0];
              return first && viewPath(me.slug, "video", first.lessonId);
            }}
          />
        ) : null}
        {running && courseSlug ? (
          <RunningList
            slug={me.slug}
            check={check.data}
            courseSlug={courseSlug}
          />
        ) : status === "ready" || status === "tomorrow" ? (
          <TopicList
            title="What it covers"
            check={check.data}
            note={() => "1 question"}
          />
        ) : null}
      </div>
    </>
  );
}

function pageWords(
  { status, topics, running, missed }: ChallengeQuickCheckResponse,
  tab: string,
) {
  // A running check can ask fewer: a topic left without questions drops out.
  const count = running?.questions.length ?? topics.length;
  const all = count === 1 ? "it" : `all ${countWord(count).toLowerCase()}`;
  switch (status) {
    case "ready":
      return {
        title: missed?.length
          ? "Ready for another try?"
          : "Already know the basics?",
        text: `Solve one question from each topic. Get ${all} right and ${tab} open now. Miss one and we show you which videos to watch.`,
      };
    case "running": {
      const passed = running!.questions.filter(
        (one) => one.state === "passed",
      ).length;
      return {
        title: `${passed} of ${running!.questions.length} solved`,
        text: `Solve ${all} and ${tab} open. You can stop and come back. Finish when you are stuck, and we show you which videos to watch.`,
      };
    }
    case "tomorrow":
      return {
        title: "Not all of them yet",
        text: "Watch the videos below, then try again with other questions.",
      };
    case "passed":
      return {
        title: `You passed. ${tab} are open`,
        text: "The videos and questions of the basics stay open too, for when you want to practise.",
      };
    case "not_needed":
      return {
        title: `${tab} are open already`,
        text: "You do not need the check.",
      };
    default:
      return {
        title: "There is no quick check right now",
        text: "You can go on with the videos and their questions.",
      };
  }
}

function QuestionLink({
  slug,
  courseSlug,
  assignmentId,
  children,
}: {
  slug: string;
  courseSlug: string;
  assignmentId: string;
  children: string;
}) {
  const { pathname } = useLocation();
  return (
    <KeyLink {...problemLink(courseSlug, assignmentId, pathname, slug)}>
      {children}
    </KeyLink>
  );
}

function TopicIcon({
  topics,
  topicKey,
}: {
  topics: ChallengeQuickCheckResponse["topics"];
  topicKey: string;
}) {
  const index = topics.findIndex((topic) => topic.key === topicKey);
  return (
    <Glyph
      icon={challengeIcon(topics[index]?.icon)}
      className={HUE_CLASS[sectionHue(Math.max(0, index))]}
    />
  );
}

function RunningList({
  slug,
  check,
  courseSlug,
}: {
  slug: string;
  check: ChallengeQuickCheckResponse;
  courseSlug: string;
}) {
  const { pathname } = useLocation();
  return (
    <ItemList title="Your questions">
      {check.running!.questions.map((question) => (
        <ItemRow
          key={question.assignmentId}
          lead={
            <TopicIcon topics={check.topics} topicKey={question.groupKey} />
          }
          title={question.title}
          note={[
            check.topics.find((topic) => topic.key === question.groupKey)?.name,
            question.tries > 0 ? tries(question.tries) : null,
          ]
            .filter(Boolean)
            .join(", ")}
          level={question.difficulty}
          minutes={question.estimatedMinutes}
          state={
            question.state === "passed"
              ? "done"
              : question.state === "pending_check"
                ? "checking"
                : "open"
          }
          link={problemLink(courseSlug, question.assignmentId, pathname, slug)}
        />
      ))}
    </ItemList>
  );
}

function TopicList({
  title,
  check,
  only,
  note,
  link,
}: {
  title: string;
  check: ChallengeQuickCheckResponse;
  only?: string[];
  note: (key: string) => string;
  /** Where a row leads; without it a row is only read. */
  link?: (key: string) => string | undefined;
}) {
  const { state } = useLocation();
  const look =
    "grid min-h-14 grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-3 px-5 text-(--text) no-underline @max-[37.5rem]:px-4";
  return (
    <ItemList title={title}>
      {check.topics
        .filter((topic) => !only || only.includes(topic.key))
        .map((topic) => {
          const to = link?.(topic.key);
          const row = (
            <>
              <span className="[&>svg]:size-5.5">
                <TopicIcon topics={check.topics} topicKey={topic.key} />
              </span>
              <b className="text-[0.9375rem] font-semibold">{topic.name}</b>
              <span className="flex items-center gap-1.5 text-sm text-(--soft)">
                {note(topic.key)}
                {to ? (
                  <CaretRight size={16} weight="bold" aria-hidden="true" />
                ) : null}
              </span>
            </>
          );
          return (
            <li
              key={topic.key}
              className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] first:border-0"
            >
              {to ? (
                <Link
                  to={to}
                  replace
                  state={state}
                  className={`${look} hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)`}
                >
                  {row}
                </Link>
              ) : (
                <div className={look}>{row}</div>
              )}
            </li>
          );
        })}
    </ItemList>
  );
}
