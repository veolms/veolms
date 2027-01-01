import type { CodingDifficulty } from "@veolms/contracts";
import { DifficultyLabel } from "../../coding-practice/shared/ui";

/** The coding pages' difficulty label, at these pages' 14px. */
export function DifficultyChip({
  difficulty,
}: {
  difficulty: CodingDifficulty;
}) {
  return (
    <span className="inline-flex *:h-7! *:px-3! *:text-sm!">
      <DifficultyLabel difficulty={difficulty} />
    </span>
  );
}
