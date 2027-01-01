import type { ChallengeMeResponse } from "@veolms/contracts";
import { useLocation } from "react-router";
import { viewPath } from "../shared/challenge";
import {
  challengeIcon,
  Glyph,
  HUE_CLASS,
  patternHue,
} from "../shared/ChallengeIcon";
import { Medal } from "../shared/Medal";
import type { ChallengeModel } from "./challengeModel";
import { ItemList, ItemRow } from "./ItemRow";
import { firstDayOf } from "./PatternGrid";
import { BELOW } from "./ProblemView";
import { Watch, WATCH_TITLE } from "./Watch";

/** One pattern: how far the learner is with it, and its problems. */
export function PatternView({
  me,
  model,
  index,
  previous,
  next,
  onClose,
  onList,
}: {
  me: ChallengeMeResponse;
  model: ChallengeModel;
  index: number;
  previous: string | null;
  next: string | null;
  onClose: () => void;
  onList: () => void;
}) {
  const { state } = useLocation();
  const { tiles, solvesToFind } = me.patterns;
  const tile = tiles[index]!;
  const left = solvesToFind - tile.finds;
  const day = firstDayOf(me, tile.key);
  const times = (count: number, word: string) =>
    count === 1
      ? `one ${word}`
      : count === 2
        ? `two ${word}s`
        : `${count} ${word}s`;
  // The server names a hidden problem's pattern only once it is solved.
  const uses = me.dayPlan.flatMap((one) =>
    one.items.filter(
      (item) => item.pattern?.key === tile.key && !item.partOneAssignmentId,
    ),
  );
  const states = new Map(
    model.stages.flatMap((stage) =>
      stage.sections.flatMap((section) =>
        section.groups.flatMap((group) =>
          group.rows.map((row) => [row.id, row.state] as const),
        ),
      ),
    ),
  );

  return (
    <>
      <Watch
        top={`Pattern ${index + 1} of ${tiles.length}`}
        previous={previous}
        next={next}
        onClose={onClose}
        onList={onList}
      >
        <Medal
          icon={tile.icon}
          metal={tile.found ? "gold" : tile.finds > 0 ? "silver" : null}
          className="h-37.5"
        />
        <h1 id="challenge-home-title" className={WATCH_TITLE}>
          {tile.name}
        </h1>
        <p className="text-base text-(--text-secondary)">
          {tile.found
            ? `You found it. You picked it right on ${times(solvesToFind, "problem")} that hid its name, and solved them.`
            : tile.finds > 0
              ? left === 1
                ? "One more to go: pick it right on a problem that hides its name, and solve it."
                : `${left} more to go: pick it right on problems that hide its name, and solve them.`
              : uses.some((item) => item.state === "passed")
                ? `You have practised it. To find it, pick it right on ${times(solvesToFind, "problem")} that hide${solvesToFind === 1 ? "s" : ""} its name, and solve them.`
                : day
                  ? `You meet it on Day ${day}.`
                  : "You meet it later in the challenge."}
        </p>
      </Watch>
      {uses.length > 0 ? (
        <div className={BELOW}>
          <ItemList title="Problems that use it">
            {uses.map((item) => (
              <ItemRow
                key={item.assignmentId}
                lead={
                  <Glyph
                    icon={challengeIcon(tile.icon)}
                    className={HUE_CLASS[patternHue(index)]}
                  />
                }
                title={item.title}
                note={`Day ${item.day}`}
                level={item.difficulty}
                minutes={item.estimatedMinutes}
                state={states.get(item.assignmentId) ?? "locked"}
                link={{
                  to: viewPath(me.slug, "problem", item.assignmentId),
                  replace: true,
                  state,
                }}
              />
            ))}
          </ItemList>
        </div>
      ) : null}
    </>
  );
}
