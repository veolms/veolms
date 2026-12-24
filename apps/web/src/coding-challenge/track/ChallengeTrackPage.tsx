import { useState } from "react";
import type { ChallengeMeResponse } from "@veolms/contracts";
import { Link, useParams } from "react-router";
import { Button } from "../../components/Button";
import { PageHeading } from "../../components/PageHeading";
import { PracticeMarkdown } from "../../coding-practice/shared/PracticeMarkdown";
import { CODE_TONES, FOCUS_RING } from "../../coding-practice/shared/ui";
import { productName } from "../../routing/routeDescriptors";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import { useChallengeMe } from "../../services/coding-challenge";
import { useExtensionPageBack } from "../../shell/extensionPageOutlet";
import { ChallengeState } from "../shared/ChallengeState";
import { challengePath, plural, shownPhases } from "../shared/challenge";
import { FOUND_TONES } from "../shared/tones";
import { DaysCard } from "./DaysCard";
import { dayKey, OtherDays } from "./OtherDays";
import { PartRow } from "./PartRow";
import { TODAY_ID } from "./ProblemRow";

/** /challenge/<slug>/track: the project part by part, and the days. */
export function ChallengeTrackPage() {
  const { slug = "" } = useParams();
  const me = useChallengeMe(slug);
  const back = useExtensionPageBack();
  useDocumentTitle(
    me.data ? `Track · ${me.data.title} · ${productName}` : undefined,
  );

  return (
    <main
      className={`@container flex w-full min-w-0 flex-col gap-6 ${FOUND_TONES} ${CODE_TONES}`}
      aria-labelledby="challenge-track-title"
    >
      <PageHeading
        id="challenge-track-title"
        title={me.data?.title ?? "Coding challenge"}
        description={
          me.data
            ? `${plural(me.data.days, "day")}. ${plural(me.data.patterns.total, "pattern")}. You build ${shownPhases(
                me.data,
              )
                .map((phase) => phase.project.name)
                .join(" and ")}.`
            : undefined
        }
        onNavigateBack={back}
      />
      {me.data ? (
        <Track me={me.data} />
      ) : (
        <ChallengeState error={me.error} onRetry={() => void me.refetch()} />
      )}
    </main>
  );
}

/** Where the next problem sits: its part, else its day. */
function todayKey({ upNext, parts }: ChallengeMeResponse) {
  if (!upNext) return null;
  const part = parts.find((p) =>
    p.stages.some((stage) =>
      stage.items.some(
        (item) => item.assignmentId === upNext.item.assignmentId,
      ),
    ),
  );
  if (part) return `part:${part.key}`;
  return upNext.item.day === null ? null : dayKey(upNext.item.day);
}

function Track({ me }: { me: ChallengeMeResponse }) {
  const today = todayKey(me);
  const inProgress = me.parts.find((part) => part.state === "in_progress");
  // Until the learner picks, the next problem's place is the open one.
  const [picked, setPicked] = useState<string | null>();
  const openKey =
    picked === undefined
      ? (today ?? (inProgress ? `part:${inProgress.key}` : null))
      : picked;
  const toggle = (key: string) => setPicked(openKey === key ? null : key);
  const phases = shownPhases(me);
  const later = me.phases.filter(
    (phase, i) => i > 0 && !phases.includes(phase),
  );

  const jump = () => {
    setPicked(today);
    // After the place has opened.
    requestAnimationFrame(() => {
      const target = document.getElementById(TODAY_ID);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Link
          to={challengePath(me.slug)}
          className={`rounded-sm text-sm font-semibold text-(--text-secondary) underline ${FOCUS_RING}`}
        >
          Challenge home
        </Link>
        {today ? (
          <Button variant="helper" onClick={jump}>
            Jump to today
          </Button>
        ) : null}
      </div>
      <div className="grid items-start gap-5 @min-[52rem]:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="@container grid min-w-0 gap-10">
          {phases.map((phase) => {
            const parts = me.parts.filter(
              (part) => part.phaseKey === phase.key,
            );
            return (
              <section
                key={phase.key}
                aria-label={phase.title}
                className="grid min-w-0 gap-5"
              >
                <div className="grid gap-2">
                  <h2 className="text-2xl font-bold tracking-[-0.02em] text-(--text)">
                    {phases.length > 1 ? phase.title : "What you're building"}
                  </h2>
                  {phases.length > 1 ? (
                    <p className="text-sm text-(--muted)">
                      Days {phase.fromDay} to {phase.toDay}
                    </p>
                  ) : null}
                  <div className="max-w-[60ch] [&>div]:text-base! [&>div]:leading-relaxed!">
                    <PracticeMarkdown
                      text={phase.project.description}
                      label={phase.project.name}
                    />
                  </div>
                </div>
                {parts.length > 0 ? (
                  <ol className="m-0 grid list-none gap-3 p-0">
                    {parts.map((part, index) => (
                      <PartRow
                        key={part.key}
                        me={me}
                        part={part}
                        previous={parts[index - 1]}
                        last={index === parts.length - 1}
                        open={openKey === `part:${part.key}`}
                        onToggle={() => toggle(`part:${part.key}`)}
                      />
                    ))}
                  </ol>
                ) : null}
                <OtherDays
                  me={me}
                  days={me.dayPlan.filter(
                    (day) =>
                      day.phaseKey === phase.key && day.otherItems.length > 0,
                  )}
                  parts={parts.length}
                  openKey={openKey}
                  onToggle={toggle}
                />
              </section>
            );
          })}
          {later.map((phase) => (
            <p key={phase.key} className="text-base text-(--text-secondary)">
              Days {phase.fromDay} to {phase.toDay} open after Day{" "}
              {phase.fromDay - 1}
            </p>
          ))}
        </div>
        <DaysCard me={me} />
      </div>
    </>
  );
}
