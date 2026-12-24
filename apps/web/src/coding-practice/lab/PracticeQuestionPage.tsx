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
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import {
  CHALLENGE_ERROR_CODES,
  challengePickRequiredDetailsSchema,
  type ChallengePickRequiredDetails,
} from "@veolms/contracts";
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
} from "../../services/coding-challenge";
import { challengePath } from "../../coding-challenge/shared/challenge";
import { challengeSlots } from "../../coding-challenge/workspace/challengeSlots";
import {
  useCodingPractice,
  useCoursePractice,
} from "../../services/coding-practice";
import { canStepBack, practicePath, returnPathOf } from "./practicePaths";
import { QuestionDrawer } from "./QuestionDrawer";
import { FullScreenLayer } from "../../components/layers/FullScreenLayer";

// The editor and runner are the heavy part: their own chunk, fetched ahead
// by the lecture and list pages while they are idle.
const CodingWorkspace = lazy(() =>
  import("../learner/CodingWorkspace").then((module) => ({
    default: module.CodingWorkspace,
  })),
);

const PatternPickScreen = lazy(() =>
  import("../../coding-challenge/workspace/PatternPickScreen").then(
    (module) => ({ default: module.PatternPickScreen }),
  ),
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
  const practice = useCodingPractice(questionId, { preview });
  // Beside the lab, never before it: a lab opens whatever this answers.
  const challenge =
    useAssignmentChallenge(questionId, { enabled: !preview }).data?.challenge ??
    null;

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
    id: string;
    details: ChallengePickRequiredDetails;
  } | null>(null);
  if (pickDetails) heldPick.current = { id: questionId, details: pickDetails };
  else if (practice.data) heldPick.current = null;
  const pick =
    heldPick.current?.id === questionId ? heldPick.current.details : null;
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
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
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

  let body;
  if (pick)
    body = (
      <Suspense fallback={<Waiting label="Opening the question" />}>
        <PatternPickScreen
          key={questionId}
          details={pick}
          dayKind={challenge?.dayKind ?? null}
          assignmentId={questionId}
          opening={practice.isFetching}
          openError={
            // Offline, the ask waits instead of failing.
            practice.fetchStatus === "paused"
              ? UNREACHABLE_API_ERROR_MESSAGE
              : practice.error
                ? getApiError(practice.error).message
                : null
          }
          onBack={close}
          onOpen={() => void practice.refetch()}
        />
      </Suspense>
    );
  else if (practice.isLoading) body = <Waiting label="Opening the question" />;
  else if (practice.error || !practice.data) {
    const error = getApiError(practice.error);
    body = (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="max-w-md text-sm text-(--text-secondary)">
          {error.status === 401
            ? "Sign in to practise."
            : error.status === 404
              ? "This question is not available any more."
              : error.status === 403
                ? error.message
                : error.message}
        </p>
        {door && home ? (
          <Link
            to={home}
            className="text-sm font-semibold text-(--text) underline"
          >
            Go to the challenge
          </Link>
        ) : null}
        <Button variant="quiet" elevation="flat" onClick={close}>
          <ArrowLeft size={16} weight="bold" aria-hidden="true" />
          Back
        </Button>
      </div>
    );
  } else {
    body = (
      <Suspense fallback={<Waiting label="Opening the editor" />}>
        <CodingWorkspace
          // A new version (after "Reload") or another question starts fresh.
          key={`${practice.data.assignment.id}:${practice.data.exercise.versionId}`}
          lesson={practice.data}
          context={`Practice · ${practice.data.assignment.lessonTitle ?? "Course"}`}
          onPassed={() => {}}
          onContinue={next ? () => go(next.assignmentId) : undefined}
          onReload={() => void practice.refetch()}
          slots={
            challenge && !preview
              ? challengeSlots({
                  challenge,
                  courseSlug,
                  lesson: practice.data.state,
                  linkState: location.state,
                })
              : undefined
          }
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
