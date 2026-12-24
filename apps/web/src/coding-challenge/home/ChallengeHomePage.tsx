import type { ChallengeMeResponse } from "@veolms/contracts";
import { Link, useParams } from "react-router";
import { buttonClassName } from "../../components/Button";
import { ElevatedCard } from "../../components/ElevatedCard";
import { PageHeading } from "../../components/PageHeading";
import { CODE_TONES, FOCUS_RING } from "../../coding-practice/shared/ui";
import { formatDay } from "../../progress/progressDates";
import { productName } from "../../routing/routeDescriptors";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import { useChallengeMe } from "../../services/coding-challenge";
import { useExtensionPageBack } from "../../shell/extensionPageOutlet";
import { ChallengeState } from "../shared/ChallengeState";
import { challengePath, shownPhases } from "../shared/challenge";
import { FOUND_TONES } from "../shared/tones";
import { PatternsFoundCard } from "./PatternsFoundCard";
import { ProjectPath } from "./ProjectPath";
import { ThisWeekCard } from "./ThisWeekCard";
import { UpNextCard } from "./UpNextCard";

/** /challenge/<slug>: what to do next, and how far the learner is. */
export function ChallengeHomePage() {
  const { slug = "" } = useParams();
  const me = useChallengeMe(slug);
  const back = useExtensionPageBack();
  useDocumentTitle(me.data ? `${me.data.title} · ${productName}` : undefined);
  const project = me.data && shownPhases(me.data).at(-1)?.project;

  return (
    <main
      className={`@container flex w-full min-w-0 flex-col gap-6 ${FOUND_TONES} ${CODE_TONES}`}
      aria-labelledby="challenge-home-title"
    >
      <PageHeading
        id="challenge-home-title"
        title={me.data?.title ?? "Coding challenge"}
        description={
          project
            ? `You're building ${project.name}. Each problem you solve adds a working part.`
            : undefined
        }
        onNavigateBack={back}
      />
      {me.data ? (
        <Home me={me.data} />
      ) : (
        <ChallengeState error={me.error} onRetry={() => void me.refetch()} />
      )}
    </main>
  );
}

function dayLine({ status, startsOn, dayNumber, days }: ChallengeMeResponse) {
  if (status === "planned" && startsOn) return `Starts ${formatDay(startsOn)}`;
  if (status === "not_started") {
    return `${days} days. Day 1 starts with your first problem.`;
  }
  return `Day ${dayNumber} of ${days}`;
}

function Home({ me }: { me: ChallengeMeResponse }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-[1.0625rem] font-bold text-(--text)">
          {dayLine(me)}
        </p>
        <nav aria-label="Challenge pages" className="flex items-center gap-4">
          <Link
            to={challengePath(me.slug, "about")}
            className={`rounded-sm text-sm font-semibold text-(--text-secondary) underline ${FOCUS_RING}`}
          >
            About
          </Link>
          <Link
            to={challengePath(me.slug, "track")}
            className={buttonClassName({ variant: "helper" })}
          >
            Your track
          </Link>
        </nav>
      </div>
      <div className="grid items-start gap-5 @min-[52rem]:grid-cols-[minmax(0,1fr)_20rem]">
        <ElevatedCard className="@container min-w-0 overflow-hidden">
          <UpNextCard me={me} />
          <ProjectPath me={me} />
        </ElevatedCard>
        <div className="grid min-w-0 items-start gap-3.5 @min-[38rem]:grid-cols-2 @min-[52rem]:grid-cols-1">
          <ThisWeekCard me={me} />
          <PatternsFoundCard me={me} />
        </div>
      </div>
    </>
  );
}
