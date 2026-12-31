/**
 * What a gate says about a draft before it is saved.
 *
 * Errors are the floor: checks that need no AI call and that no setting can
 * switch off. A draft with an error is not saved as it is. Warnings are
 * things worth a look; the teacher decides.
 */
export interface GateIssue {
  /** The question's place from 0; null for the whole draft. */
  index: number | null;
  message: string;
}

export interface GateResult {
  ok: boolean;
  errors: GateIssue[];
  warnings: GateIssue[];
}
