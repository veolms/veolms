import type { CodingExerciseKind } from "@veolms/contracts";

/** Node and function labs: the server re-runs a claimed pass before it counts. */
export const serverChecksLab = (kind: CodingExerciseKind) =>
  kind === "function" || kind === "node";
