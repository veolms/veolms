import type {
  ChallengeBasicsResponse,
  ChallengeMeResponse,
} from "@veolms/contracts";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useModalLayer } from "../../components/layers/useModalLayer";
import { basicsPicture, challengeModel, placeOf } from "../home/challengeModel";
import { ProblemList } from "../home/ProblemList";
import { viewPath } from "../shared/challenge";
import { useLessonFacts } from "../video/useLessonFacts";

/** The home's list of problems, over the solving screen. */
export function SolveList({
  me,
  basics,
  activeId,
  onClose,
}: {
  me: ChallengeMeResponse;
  basics: ChallengeBasicsResponse | undefined;
  activeId: string | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const panel = useRef<HTMLElement>(null);
  const closeThen = useModalLayer(panel, onClose);
  const facts = useLessonFacts(basics?.course?.slug);
  const model = useMemo(
    () => challengeModel(me, basics, facts),
    [me, basics, facts],
  );
  const [chosen, setChosen] = useState<number | null>(null);
  return (
    <>
      <div
        aria-hidden="true"
        className="absolute inset-0 z-30 bg-black/55 [animation:deleteModalFadeIn_0.18s_ease-out]"
        onClick={onClose}
      />
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="All problems"
        tabIndex={-1}
        className="absolute top-3 right-3 bottom-3 z-40 flex w-100 max-w-[calc(100%-1.5rem)] flex-col overflow-hidden rounded-[18px] bg-(--main-surface) shadow-[0_24px_60px_rgb(0_0_0/0.55)] ring-1 ring-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none @max-[47.5rem]:inset-x-0 @max-[47.5rem]:top-auto @max-[47.5rem]:bottom-0 @max-[47.5rem]:h-[82%] @max-[47.5rem]:w-full @max-[47.5rem]:max-w-none @max-[47.5rem]:rounded-b-none"
      >
        <ProblemList
          model={model}
          shown={chosen ?? placeOf(model, activeId)?.stage ?? model.current}
          onShow={setChosen}
          activeId={activeId}
          thumbnail={basicsPicture(basics, facts)}
          onClose={onClose}
          replace
          onPick={(event, link) => {
            event.preventDefault();
            closeThen(() => {
              onClose();
              void navigate(link.to, { replace: true });
            });
          }}
          rowLink={(row) => ({ to: viewPath(me.slug, row.kind, row.id) })}
        />
      </aside>
    </>
  );
}
