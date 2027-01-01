import type { ChallengePatternsResponse } from "@veolms/contracts";

export type MapPattern = ChallengePatternsResponse["patterns"][number] & {
  number: number;
};

/** What a tile says besides its colour. */
export function patternStateText(pattern: MapPattern, solvesToFind: number) {
  if (pattern.found) return "Found";
  if (pattern.phaseLocked) return `Opens at Day ${pattern.opensAtDay}`;
  if (pattern.finds === 0) return "Not started";
  return `${pattern.finds} of ${solvesToFind} solved with the name hidden`;
}
