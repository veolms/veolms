import type { ChallengePickRequiredDetails } from "@veolms/contracts";
import { useRef, useState } from "react";
import { MinutesLeft } from "../shared/MinutesLeft";
import { PatternPick } from "./PatternPick";
import { ProblemSide } from "./ProblemSide";
import { SolveFrame } from "./SolveFrame";
import { SolveList } from "./SolveList";
import { useSolve, type SolveQuestion } from "./useSolve";

const VIEWS = [
  { id: "problem" as const, label: "Problem" },
  { id: "pattern" as const, label: "Pattern" },
];

/** The solving screen of a problem whose pattern is still to be named. */
export function PickScreen({
  question,
  details,
  opening,
  openError,
  onOpen,
}: {
  question: SolveQuestion;
  details: ChallengePickRequiredDetails;
  opening: boolean;
  openError: string | null;
  onOpen: () => void;
}) {
  const solve = useSolve(question, null, false);
  const panel = useRef<HTMLElement>(null);
  const [view, setView] = useState<"problem" | "pattern">("problem");
  const { item, mockEndsAt } = question.challenge ?? {};
  return (
    <SolveFrame
      label={details.title}
      panelRef={panel}
      plan={solve.plan}
      onBack={solve.leave}
      timer={
        mockEndsAt ? (
          <MinutesLeft endsAt={mockEndsAt} className="px-3 text-sm" />
        ) : null
      }
      onList={solve.me ? () => solve.setList(true) : undefined}
      view={view}
      views={VIEWS}
      onView={setView}
      left={
        <ProblemSide
          {...solve.side}
          title={details.title}
          statement={details.statement}
          difficulty={item?.difficulty ?? null}
          minutes={item?.estimatedMinutes ?? null}
          lesson={null}
          // Hidden, whatever the look-up around it said.
          secret
          patternWords="Name the pattern first"
          onLoadCode={() => {}}
        />
      }
      right={
        <PatternPick
          details={details}
          tiles={solve.me?.patterns.tiles}
          assignmentId={question.assignmentId}
          opening={opening}
          openError={openError}
          onOpen={onOpen}
        />
      }
    >
      {solve.list && solve.me ? (
        <SolveList
          me={solve.me}
          basics={solve.basics}
          activeId={solve.plan?.rowId ?? null}
          onClose={() => solve.setList(false)}
        />
      ) : null}
    </SolveFrame>
  );
}
