import { useRef, useState } from "react";
import type { ChallengePatternsResponse } from "@veolms/contracts";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { useLocation, useParams } from "react-router";
import { ElevatedCard } from "../../components/ElevatedCard";
import { PageHeading } from "../../components/PageHeading";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import { productName } from "../../routing/routeDescriptors";
import { useChallengePatterns } from "../../services/coding-challenge";
import { useExtensionPageBack } from "../../shell/extensionPageOutlet";
import { ChallengeState } from "../shared/ChallengeState";
import { FOUND_TONES } from "../shared/tones";
import { PatternPanel } from "./PatternPanel";
import { PatternTile } from "./PatternTile";
import type { MapPattern } from "./patternState";

/** /challenge/<slug>/patterns: the patterns, and the ones found so far. */
export function PatternMapPage() {
  const { slug = "" } = useParams();
  const map = useChallengePatterns(slug);
  const back = useExtensionPageBack();
  useDocumentTitle(
    map.data ? `Patterns · ${map.data.title} · ${productName}` : undefined,
  );

  return (
    <main
      className={`flex w-full min-w-0 flex-col gap-6 ${FOUND_TONES}`}
      aria-labelledby="challenge-patterns-title"
    >
      <PageHeading
        id="challenge-patterns-title"
        title="Patterns"
        description="A tile fills when you solve a problem without being told which pattern it uses."
        onNavigateBack={back}
      />
      {map.data ? (
        <PatternMap data={map.data} />
      ) : (
        <ChallengeState error={map.error} onRetry={() => void map.refetch()} />
      )}
    </main>
  );
}

function PatternMap({ data }: { data: ChallengePatternsResponse }) {
  const location = useLocation();
  const panel = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const patterns: MapPattern[] = data.patterns.map((pattern, index) => ({
    ...pattern,
    number: index + 1,
  }));
  // Opens on the one being worked on, else the first still to find.
  const selected =
    patterns.find((pattern) => pattern.key === picked) ??
    patterns.find((pattern) => !pattern.found && pattern.finds > 0) ??
    patterns.find((pattern) => !pattern.found && !pattern.phaseLocked) ??
    patterns[0];
  if (!selected) {
    return (
      <ElevatedCard padded className="text-base text-(--text-secondary)">
        This challenge has no patterns yet.
      </ElevatedCard>
    );
  }
  const bands = new Map<string, MapPattern[]>();
  for (const pattern of patterns) {
    const band = `${pattern.phaseKey}/${pattern.group}`;
    bands.set(band, [...(bands.get(band) ?? []), pattern]);
  }

  const pick = (key: string) => {
    setPicked(key);
    // Under the grid on narrower screens: bring its start into view.
    if (window.matchMedia("(max-width: 1399px)").matches) {
      panel.current?.scrollIntoView({
        block: "nearest",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
      });
    }
  };

  return (
    <div className="grid items-start gap-6 min-[1400px]:grid-cols-[minmax(0,1fr)_clamp(23.75rem,29.5vw,27rem)]">
      <section aria-label="Pattern map" className="grid min-w-0 gap-4.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-[1.0625rem] font-bold text-(--text)">
            {data.found} of {data.total} found
          </h2>
          <p className="text-sm text-(--text-secondary)">
            Pick a tile to see what the pattern means.
          </p>
        </div>
        {/* Phones: one grid of three, without the group names. A locked
            group keeps its name, which says when it opens. */}
        <div className="grid grid-cols-3 gap-1.5 min-[621px]:grid-cols-1 min-[621px]:gap-6">
          {[...bands].map(([band, members]) => {
            const locked = members[0]!.phaseLocked;
            return (
              <div
                key={band}
                role="group"
                aria-label={members[0]!.group}
                className={
                  locked
                    ? "col-span-full grid gap-2.5 pt-3 min-[621px]:pt-0"
                    : "contents min-[621px]:grid min-[621px]:gap-2.5"
                }
              >
                <div
                  className={`items-center justify-between gap-3 text-sm font-bold text-(--muted) ${locked ? "flex" : "hidden min-[621px]:flex"}`}
                >
                  <h3>{members[0]!.group}</h3>
                  {locked ? (
                    <p className="flex items-center gap-1.5">
                      <Lock size={14} weight="fill" aria-hidden="true" />
                      Opens at Day {members[0]!.opensAtDay}
                    </p>
                  ) : null}
                </div>
                <div
                  className={`gap-1.5 min-[621px]:grid min-[621px]:grid-cols-5 min-[621px]:gap-2.5 ${locked ? "grid grid-cols-3" : "contents"}`}
                >
                  {members.map((pattern) => (
                    <PatternTile
                      key={pattern.key}
                      pattern={pattern}
                      solvesToFind={data.solvesToFind}
                      selected={pattern.key === selected.key}
                      onSelect={() => pick(pattern.key)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
      <PatternPanel
        ref={panel}
        pattern={selected}
        solvesToFind={data.solvesToFind}
        courseSlug={data.courseSlug}
        returnPath={location.pathname}
      />
    </div>
  );
}
