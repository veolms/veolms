import type { ChallengeOverviewResponse } from "@veolms/contracts";
import { useEffect, useRef } from "react";
import { Link, useLocation, useParams } from "react-router";
import { ElevatedCard } from "../../components/ElevatedCard";
import { PageBackButton } from "../../components/PageBackButton";
import { PageHeading } from "../../components/PageHeading";
import { PracticeMarkdown } from "../../coding-practice/shared/PracticeMarkdown";
import { productName } from "../../routing/routeDescriptors";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import { useChallengeOverview } from "../../services/coding-challenge";
import { useExtensionPageBack } from "../../shell/extensionPageOutlet";
import { bringIntoView } from "../shared/bringIntoView";
import { ChallengeState } from "../shared/ChallengeState";
import { HowADay } from "./HowADay";
import { OVERVIEW_PROSE, OverviewRow } from "./OverviewRow";
import { PatternList } from "./PatternList";
import { StartChallenge } from "./StartChallenge";

const INSET = "px-5.5 min-[700px]:px-10";

/** /challenge/<slug>/about: what the challenge is. Open to everyone. */
export function ChallengeOverviewPage() {
  const { slug = "" } = useParams();
  const overview = useChallengeOverview(slug);
  const back = useExtensionPageBack();
  useDocumentTitle(
    overview.data ? `${overview.data.title} · ${productName}` : undefined,
  );

  return (
    <main
      className="mx-auto flex w-full max-w-220 min-w-0 flex-col gap-7"
      aria-labelledby="challenge-about-title"
    >
      <header className="flex items-start gap-3.5">
        {back ? (
          // Level with the title, not with the whole header.
          <div className="flex h-9 shrink-0">
            <PageBackButton onClick={back} />
          </div>
        ) : null}
        <div className="min-w-0">
          <PageHeading
            id="challenge-about-title"
            title={overview.data?.title ?? "Coding challenge"}
          />
          {overview.data ? (
            <div className={`mt-2 ${OVERVIEW_PROSE}`}>
              <PracticeMarkdown text={overview.data.intro} label="About" />
            </div>
          ) : null}
        </div>
      </header>
      {overview.data ? (
        <Overview overview={overview.data} />
      ) : (
        <ChallengeState
          error={overview.error}
          onRetry={() => void overview.refetch()}
        />
      )}
    </main>
  );
}

function Overview({ overview }: { overview: ChallengeOverviewResponse }) {
  const { phases, prerequisite, parts } = overview;
  // "Why these patterns" on the home leads here. The browser cannot find the
  // part itself: it comes with the data.
  const { hash } = useLocation();
  const why = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hash !== "#why-patterns") return undefined;
    const frame = requestAnimationFrame(() => {
      if (why.current) bringIntoView(why.current, "center");
    });
    return () => cancelAnimationFrame(frame);
  }, [hash]);
  // Numbered in the order they are taught, across the phases.
  const patterns = overview.patterns.map((pattern, index) => ({
    ...pattern,
    number: index + 1,
  }));
  const [first, ...later] = phases;
  const of = (phaseKey: string) =>
    patterns.filter((pattern) => pattern.phaseKey === phaseKey);
  const main = first ? of(first.key) : patterns;

  return (
    <>
      <ElevatedCard
        aria-labelledby="challenge-patterns-title"
        className="overflow-hidden"
      >
        <div className={`grid gap-2 pt-7 pb-6 min-[700px]:pt-10 ${INSET}`}>
          <h2
            id="challenge-patterns-title"
            className="text-[clamp(1.75rem,1.1rem+2.1vw,2.5rem)] leading-tight font-bold tracking-[-0.03em] text-(--text)"
          >
            The {main.length} patterns
          </h2>
          <p className="max-w-[50ch] text-base text-(--text-secondary)">
            A pattern is a way of solving a whole family of problems. Each one
            is listed with a place it shows up in real work.
          </p>
        </div>
        <PatternList patterns={main} inset={INSET} />
      </ElevatedCard>

      <div className="min-[700px]:px-3">
        <OverviewRow ref={why} title={`Why these ${main.length}`}>
          <div className={OVERVIEW_PROSE}>
            <PracticeMarkdown text={overview.whyPatterns} label="Why" />
          </div>
        </OverviewRow>
        <HowADay steps={overview.howADay} />
        {prerequisite ? (
          <OverviewRow title="Before Day 1">
            <p>
              Solve{" "}
              {prerequisite.minPassedPercent === 100
                ? "all"
                : `${prerequisite.minPassedPercent}%`}{" "}
              of the practice problems in{" "}
              <Link
                to={`/courses/${encodeURIComponent(prerequisite.courseSlug)}/overview`}
                className="font-bold text-(--text) underline"
              >
                {prerequisite.courseTitle}
              </Link>
              .
            </p>
          </OverviewRow>
        ) : null}
        {later.map((phase) => {
          const earlier = phases.slice(0, phases.indexOf(phase));
          const earlierPatterns = earlier.flatMap((item) =>
            of(item.key),
          ).length;
          const project = phase.project;
          return (
            <OverviewRow
              key={phase.key}
              title="Go further"
              caption={`Days ${phase.fromDay} to ${phase.toDay}`}
            >
              <h3 className="text-[1.0625rem] font-bold text-(--text)">
                {phase.title}
              </h3>
              {phase.intro ? (
                <div className={OVERVIEW_PROSE}>
                  <PracticeMarkdown text={phase.intro} label={phase.title} />
                </div>
              ) : null}
              <div className="grid gap-1">
                <p className="font-bold text-(--text)">
                  You build {project.name}
                </p>
                <div className={OVERVIEW_PROSE}>
                  <PracticeMarkdown
                    text={project.description}
                    label={project.name}
                  />
                </div>
                {parts.some((part) => part.phaseKey === phase.key) ? (
                  <p>
                    Its parts:{" "}
                    {parts
                      .filter((part) => part.phaseKey === phase.key)
                      .map((part) => part.name)
                      .join(", ")}
                    .
                  </p>
                ) : null}
              </div>
              <p>
                Finish Day {phase.fromDay - 1}
                {phase.minPatternsFound
                  ? ` and find ${phase.minPatternsFound} of the ${earlierPatterns} patterns`
                  : ""}
                .
              </p>
              <PatternList patterns={of(phase.key)} stacked />
            </OverviewRow>
          );
        })}
      </div>

      <StartChallenge overview={overview} />
    </>
  );
}
