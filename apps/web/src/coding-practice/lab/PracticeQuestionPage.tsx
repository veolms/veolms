import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import {
  CHALLENGE_ERROR_CODES,
  challengePickRequiredDetailsSchema,
  type ChallengePickRequiredDetails,
} from "@veolms/contracts";
import { LoadError } from "../../components/LoadError";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import {
  getApiError,
  UNREACHABLE_API_ERROR_MESSAGE,
} from "../../lib/api-error";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import {
  getChallengeError,
  useAssignmentChallenge,
  useChallengeBasics,
} from "../../services/coding-challenge";
import {
  CHALLENGE_PARAM,
  challengePath,
} from "../../coding-challenge/shared/challenge";
import type { SolveQuestion } from "../../coding-challenge/solve/useSolve";
import { useCurrentUser } from "../../services/auth";
import {
  useCodingPractice,
  useCoursePractice,
} from "../../services/coding-practice";
import { canStepBack, practicePath, returnPathOf } from "./practicePaths";
import { QuestionDrawer } from "./QuestionDrawer";
import { FullScreenLayer } from "../../components/layers/FullScreenLayer";
import { useLockPageScroll } from "../../components/layers/pageScrollLock";

// The editor and runner are the heavy part: their own chunk, fetched ahead
// by the lecture and list pages while they are idle.
const CodingWorkspace = lazy(() =>
  import("../learner/CodingWorkspace").then((module) => ({
    default: module.CodingWorkspace,
  })),
);

const SolveScreen = lazy(() =>
  import("../../coding-challenge/solve/SolveScreen").then((module) => ({
    default: module.SolveScreen,
  })),
);
const PickScreen = lazy(() =>
  import("../../coding-challenge/solve/PickScreen").then((module) => ({
    default: module.PickScreen,
  })),
);

const LinkedPostPage = lazy(() =>
  import("./LinkedPostPage").then((module) => ({
    default: module.LinkedPostPage,
  })),
);

const CHALLENGE_DOORS: string[] = Object.values(CHALLENGE_ERROR_CODES);

function Waiting({ label }: { label: string }) {
  return (
    <div
      className="flex flex-1 items-center justify-center text-(--muted)"
      role="status"
      aria-label={label}
    >
      <LoadingSpinnerIcon size={26} />
    </div>
  );
}

/**
 * /practice/<course>/<question>: one question, full screen (coding needs
 * the room, on a phone too). Its own address: a reload or a shared link
 * opens the same question. Back returns to the page the learner came from
 * (a lecture, the list), or to the course's list.
 */
export function PracticeQuestionPage() {
  const { courseSlug = "", questionId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const returnPath = returnPathOf(location.state);
  // ?preview=1: staff try the newest version (from the question editor).
  const [search] = useSearchParams();
  const preview = search.get("preview") === "1";
  // This device keeps the learner's code under their account, so nothing
  // opens, and no code is asked for, before the account is known.
  const account = useCurrentUser();
  const practice = useCodingPractice(account.data ? questionId : null, {
    preview,
  });
  const around = useAssignmentChallenge(questionId, { enabled: !preview });
  const challenge = around.data?.challenge ?? null;
  // A question of the course before Day 1, opened from its challenge.
  const basicsSlug =
    practice.data?.quickCheck?.slug ?? search.get(CHALLENGE_PARAM);
  const basics = useChallengeBasics(basicsSlug, { enabled: !preview });
  const inBasics = basics.data?.groups.some((group) =>
    group.lessons.some((lesson) =>
      lesson.questions.some((one) => one.assignmentId === questionId),
    ),
  );
  const visit = `${account.data?.id ?? ""}:${questionId}`;
  // The screen that opened stays: an answer that comes later (the lookup
  // failed at first, and is asked again after a submit) must not take the
  // result, the console or a running check away with it.
  const opened = useRef<{ visit: string; slug: string | null } | null>(null);
  const settled = opened.current?.visit === visit ? opened.current : null;
  // Which screen it is waits for these, but no longer than one failed ask.
  const choosing =
    account.isPending ||
    (!preview &&
      !settled &&
      [around, ...(basicsSlug ? [basics] : [])].some(
        (query) => query.isLoading && query.failureCount === 0,
      ));

  // A challenge lab that will not open yet says why, and where to go.
  const refusal = practice.error ? getChallengeError(practice.error) : null;
  const door =
    refusal && CHALLENGE_DOORS.includes(refusal.code)
      ? (refusal.details as { slug?: string } | undefined)
      : undefined;
  const pickDetails =
    refusal?.code === CHALLENGE_ERROR_CODES.pickRequired
      ? challengePickRequiredDetailsSchema.safeParse(refusal.details).data
      : undefined;
  // Asking again clears the error while it runs: the pick screen, and what
  // is typed on it, stay until the lab itself is here.
  const heldPick = useRef<{
    visit: string;
    details: ChallengePickRequiredDetails;
  } | null>(null);
  if (pickDetails) heldPick.current = { visit, details: pickDetails };
  else if (practice.data) heldPick.current = null;
  const pick =
    heldPick.current?.visit === visit ? heldPick.current.details : null;
  const pickedHere = useRef<string | null>(null);
  if (pick) pickedHere.current = visit;
  const homeSlug = challenge?.slug ?? door?.slug;
  const home = homeSlug ? challengePath(homeSlug) : null;

  const courseId = practice.data?.assignment.courseId ?? null;
  const list = useCoursePractice(courseId);
  const [listOpen, setListOpen] = useState(false);
  useDocumentTitle(
    practice.data || pick
      ? `${practice.data?.exercise.title ?? pick?.title} · Coding practice`
      : "Coding practice",
  );

  // The page under the question must not scroll with it.
  // Counted with the pop-ups over it: a lock on the body as well as theirs
  // on the root broke sticky headers.
  useLockPageScroll();
  // Nor can the keyboard reach what this page covers: the menu and the page
  // it was opened from. A small video lies over it and stays usable.
  useEffect(() => {
    const covered = [
      ...(document.querySelector(".courses-app")?.parentElement?.children ??
        []),
    ].filter(
      (element) =>
        !element.matches(
          "[inert], [data-learning-persistent-player], [data-learning-mini-player]",
        ),
    );
    for (const element of covered) element.setAttribute("inert", "");
    return () => {
      for (const element of covered) element.removeAttribute("inert");
    };
  }, []);

  // Back steps back only onto the page the question was opened from; a
  // shared link, a new tab or an older lecture link opens that page (or the
  // course's list) instead, so Back never leaves the site or loops.
  const close = useCallback(() => {
    if (canStepBack(location.state)) navigate(-1);
    else
      navigate(returnPath ?? home ?? practicePath(courseSlug), {
        replace: true,
      });
  }, [courseSlug, home, location.state, navigate, returnPath]);

  const items = useMemo(() => list.data ?? [], [list.data]);
  const index = items.findIndex((item) => item.assignmentId === questionId);
  const go = useCallback(
    (assignmentId: string) =>
      navigate(practicePath(courseSlug, assignmentId), {
        // The way back stays where the learner came from.
        replace: true,
        state: location.state,
      }),
    [courseSlug, location.state, navigate],
  );
  const previous = index > 0 ? items[index - 1] : undefined;
  const next =
    index >= 0 && index < items.length - 1 ? items[index + 1] : undefined;

  const slug = settled
    ? settled.slug
    : (challenge?.slug ?? (inBasics ? basicsSlug : null) ?? door?.slug ?? null);
  const thread = search.get("thread");
  const solving: SolveQuestion | null =
    slug && !preview
      ? {
          slug,
          assignmentId: questionId,
          challenge,
          onClose: close,
          focus: thread
            ? { threadId: thread, replyId: search.get("reply") }
            : null,
          discussion: search.get("panel") === "discussion",
        }
      : null;

  if (!settled && !choosing && practice.data) opened.current = { visit, slug };

  let body;
  if (choosing || (thread && practice.isLoading))
    body = <Waiting label="Opening the question" />;
  else if (account.data && thread && !(solving && practice.data))
    // Only the calm screen shows posts beside the problem.
    body = (
      <Suspense fallback={<Waiting label="Opening the discussion" />}>
        <LinkedPostPage
          assignmentId={questionId}
          title={practice.data?.exercise.title ?? pick?.title}
          threadId={thread}
          replyId={search.get("reply")}
          problemPath={
            practice.data || pick ? practicePath(courseSlug, questionId) : null
          }
          onClose={close}
        />
      </Suspense>
    );
  else if (account.data && pick && solving)
    body = (
      <Suspense fallback={<Waiting label="Opening the question" />}>
        <PickScreen
          key={visit}
          question={solving}
          details={pick}
          opening={practice.isFetching}
          openError={
            // Offline, the ask waits instead of failing.
            practice.fetchStatus === "paused"
              ? UNREACHABLE_API_ERROR_MESSAGE
              : practice.error
                ? getApiError(practice.error).message
                : null
          }
          onOpen={() => void practice.refetch()}
        />
      </Suspense>
    );
  else if (practice.isLoading) body = <Waiting label="Opening the question" />;
  // A failed re-read keeps the question that is open.
  else if (!account.data || !practice.data) {
    const failed = account.data ? practice : account;
    const error = getApiError(failed.error);
    const signedOut = account.data === null || error.status === 401;
    body =
      home && door ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-(--text)">
          <Lock
            size={40}
            weight="fill"
            aria-hidden="true"
            className="mb-1 text-(--muted)"
          />
          <h1 className="text-xl font-bold tracking-[-0.015em]">
            This problem is still closed
          </h1>
          <p className="max-w-md text-base text-(--text-secondary)">
            {error.message}
          </p>
          <Button
            className="mt-3 h-11! px-5! text-base! font-bold!"
            onClick={() =>
              returnPath === home && canStepBack(location.state)
                ? navigate(-1)
                : navigate(home, { replace: true })
            }
          >
            Go to the challenge
          </Button>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
          {signedOut || (error.status >= 400 && error.status < 500) ? (
            <p className="max-w-md text-sm text-(--text-secondary)">
              {signedOut
                ? "Sign in to practise."
                : error.status === 404
                  ? "This question is not available any more."
                  : error.message}
            </p>
          ) : (
            <div>
              <LoadError
                subject="this question"
                message="Your saved work is safe. Check your connection and try again."
                onRetry={() => void failed.refetch()}
              />
            </div>
          )}
          <Button variant="quiet" elevation="flat" onClick={close}>
            <ArrowLeft size={16} weight="bold" aria-hidden="true" />
            Back
          </Button>
        </div>
      );
  } else if (solving) {
    body = (
      <Suspense fallback={<Waiting label="Opening the editor" />}>
        <SolveScreen
          key={`${visit}:${practice.data.exercise.versionId}`}
          question={solving}
          lesson={practice.data}
          picked={pickedHere.current === visit}
          onReload={() => void practice.refetch()}
        />
      </Suspense>
    );
  } else {
    body = (
      <Suspense fallback={<Waiting label="Opening the editor" />}>
        <CodingWorkspace
          // A new version (after "Reload"), question or account starts fresh.
          key={`${visit}:${practice.data.exercise.versionId}`}
          lesson={practice.data}
          context={`Practice · ${practice.data.assignment.lessonTitle ?? "Course"}`}
          onPassed={() => {}}
          onContinue={next ? () => go(next.assignmentId) : undefined}
          onReload={() => void practice.refetch()}
          fill
          onClose={close}
          nav={
            items.length
              ? {
                  position: index >= 0 ? `${index + 1} / ${items.length}` : "",
                  onPrevious: previous
                    ? () => go(previous.assignmentId)
                    : undefined,
                  onNext: next ? () => go(next.assignmentId) : undefined,
                  onOpenList: () => setListOpen(true),
                }
              : undefined
          }
        />
      </Suspense>
    );
  }

  return createPortal(
    <FullScreenLayer
      role="dialog"
      aria-modal="true"
      data-coding-page
      aria-label={`Practice: ${practice.data?.exercise.title ?? pick?.title ?? "question"}`}
      className="z-[1200] bg-(--canvas)"
    >
      {body}
      {listOpen ? (
        <QuestionDrawer
          items={items}
          currentId={questionId}
          onPick={(assignmentId) => {
            setListOpen(false);
            if (assignmentId !== questionId) go(assignmentId);
          }}
          onClose={() => setListOpen(false)}
        />
      ) : null}
    </FullScreenLayer>,
    document.body,
  );
}
