import {
  CHALLENGE_ERROR_CODES,
  challengePrerequisiteDetailsSchema,
  type ChallengeOverviewResponse,
} from "@veolms/contracts";
import { Link, useLocation, useNavigate } from "react-router";
import { Button, buttonClassName } from "../../components/Button";
import { HAIRLINE } from "../../coding-practice/shared/ui";
import { buildLoginDialogPath } from "../../routing/routeAccess";
import { useCurrentUser } from "../../services/auth";
import {
  getChallengeError,
  useCourseChallenge,
  useStartChallenge,
} from "../../services/coding-challenge";
import { challengePath } from "../shared/challenge";

const LINK = "font-bold text-(--text) underline";
const WIDE = "h-12! px-7! text-base!";

/** Why the start was refused, with the course that settles it. */
function Refusal({
  error,
  course,
}: {
  error: unknown;
  course: ChallengeOverviewResponse["course"];
}) {
  const { status, code, message, details } = getChallengeError(error);
  const prerequisite =
    code === CHALLENGE_ERROR_CODES.prerequisite
      ? challengePrerequisiteDetailsSchema.safeParse(details).data
      : undefined;
  const target = prerequisite?.courseSlug
    ? { slug: prerequisite.courseSlug, title: prerequisite.courseTitle }
    : status === 403 || status === 404
      ? course
      : undefined;
  return (
    <p role="alert" className="max-w-[52ch] text-base text-(--text-secondary)">
      {prerequisite?.courseTitle
        ? `Before Day 1: solve ${prerequisite.needed} problems of ${prerequisite.courseTitle}. You have solved ${prerequisite.passed}.`
        : message}{" "}
      {target ? (
        <Link
          to={`/courses/${encodeURIComponent(target.slug)}/overview`}
          className={LINK}
        >
          Open {target.title}
        </Link>
      ) : null}
    </p>
  );
}

export function StartChallenge({
  overview,
}: {
  overview: ChallengeOverviewResponse;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useCurrentUser();
  const mine = useCourseChallenge(overview.course.id, {
    enabled: Boolean(user.data),
  });
  const start = useStartChallenge(overview.slug);
  const home = challengePath(overview.slug);
  const started = Boolean(user.data && mine.data?.challenge?.started);

  return (
    <section
      aria-labelledby="challenge-start-title"
      className={`grid justify-items-center gap-3.5 border-t pt-10 pb-3 text-center ${HAIRLINE}`}
    >
      <h2
        id="challenge-start-title"
        className="text-2xl font-bold tracking-[-0.02em] text-balance text-(--text)"
      >
        {started ? "Carry on where you are" : "Start with Day 1"}
      </h2>
      {started ? (
        <Link to={home} className={buttonClassName({ className: WIDE })}>
          Open the challenge
        </Link>
      ) : (
        <Button
          className={WIDE}
          disabled={start.isPending || user.isPending}
          onClick={() => {
            if (!user.data) {
              void navigate(buildLoginDialogPath(location.pathname));
              return;
            }
            start.mutate(undefined, {
              onSuccess: () => void navigate(home),
            });
          }}
        >
          Start the challenge
        </Button>
      )}
      {start.error ? (
        <Refusal error={start.error} course={overview.course} />
      ) : null}
    </section>
  );
}
