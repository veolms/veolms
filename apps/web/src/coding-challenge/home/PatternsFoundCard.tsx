import type { ChallengeMeResponse } from "@veolms/contracts";
import { Link } from "react-router";
import { ElevatedCard } from "../../components/ElevatedCard";
import { FOCUS_RING } from "../../coding-practice/shared/ui";
import { Pips } from "../patterns/Pips";
import { challengePath } from "../shared/challenge";
import { PatternPicture } from "../shared/PatternPicture";

const LINK = `justify-self-start rounded-sm text-sm font-bold text-(--text) underline ${FOCUS_RING}`;

export function PatternsFoundCard({ me }: { me: ChallengeMeResponse }) {
  const { found, total, tiles, closestNext, solvesToFind } = me.patterns;
  if (total === 0) return null;
  return (
    <ElevatedCard
      padded
      aria-labelledby="challenge-found"
      className="grid gap-3.5"
    >
      <h2 id="challenge-found" className="text-base font-bold text-(--text)">
        Patterns found
      </h2>
      <p className="text-sm text-(--text-secondary)">
        <b className="text-2xl font-bold text-(--text)">{found}</b> of {total}
      </p>
      <ol className="m-0 grid list-none grid-cols-5 gap-1.5 p-0">
        {tiles.map((tile, index) => {
          const started = !tile.found && tile.finds > 0;
          const state = tile.found
            ? "found"
            : started
              ? `${tile.finds} of ${solvesToFind} solves`
              : "not started";
          return (
            <li
              key={tile.key}
              title={`${tile.name}: ${state}`}
              className={`grid h-11 place-content-center justify-items-center gap-0.5 rounded-lg ${
                tile.found
                  ? "bg-(--found) text-(--on-found)"
                  : `bg-[color-mix(in_srgb,var(--text)_6%,transparent)] ${started ? "text-(--text)" : "text-(--muted)"}`
              }`}
            >
              <PatternPicture
                picture={tile.picture}
                number={index + 1}
                className={started ? "h-4 w-7" : "h-5 w-8.5"}
              />
              {started ? (
                <Pips
                  done={tile.finds}
                  of={solvesToFind}
                  className="text-(--code-warn)"
                />
              ) : null}
              <span className="sr-only">
                {tile.name}, {state}
              </span>
            </li>
          );
        })}
      </ol>
      {found > 0 ? (
        <p className="text-sm leading-relaxed text-(--text-secondary)">
          <b className="text-(--text)">Found:</b>{" "}
          {tiles
            .filter((tile) => tile.found)
            .map((tile) => tile.name)
            .join(", ")}
          .
        </p>
      ) : null}
      {closestNext ? (
        <p className="text-sm leading-relaxed text-(--text-secondary)">
          <b className="text-(--text)">Closest next:</b> {closestNext.name},{" "}
          {closestNext.finds} of {solvesToFind} solves.
        </p>
      ) : null}
      <Link to={challengePath(me.slug, "about")} className={LINK}>
        Why these {total} patterns
      </Link>
      <Link to={challengePath(me.slug, "patterns")} className={LINK}>
        Open the pattern map
      </Link>
    </ElevatedCard>
  );
}
