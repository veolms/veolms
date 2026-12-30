import { useEffect, useRef, useState } from "react";
import type { AccessRulesFormState } from "../course-editor/accessRulesState";
import type { PricingFormState } from "../course-editor/pricingState";

/** The money parts whose changes wait for a Save on a published course. */
export type StagedPart = "pricing" | "access";

/** One part's change that waits for its own Save. */
export interface Staged<T> {
  /** A change is waiting: the form differs from `saved` and was staged. */
  staged: boolean;
  /** What the server has. */
  saved: T;
  /** Sends the waiting change ("Save price" / "Save access"). */
  save(): Promise<void>;
  /** Puts the saved values back in the form. */
  undo(): void;
  saving: boolean;
  /** Why the last Save failed; the change is still waiting. */
  error: string | null;
}

/**
 * Asked by the edit handlers: whether this edit waits for a Save instead of
 * saving by itself, and whether a part holds a waiting change that no
 * automatic save may send.
 */
export interface StagingGate {
  /** True when the edit is staged: the course is published, or the part already waits. */
  stagesEdit(part: StagedPart): boolean;
  /** True while the part holds a staged change. */
  holds(part: StagedPart): boolean;
}

/** How the page sends or drops one part's form. */
export interface StagedPartActions {
  /** Sends the form as it is now; rejects when it cannot be saved. */
  send(): Promise<void>;
  /** Puts the saved values back in the form. */
  restore(): void;
  /** Cancels a save still waiting for typing to stop; true if one was. */
  cancelQueuedSave(): boolean;
}

interface PartState<T> {
  /** The form differs from what the server has. */
  dirty: boolean;
  saved: T;
}

export interface UseStagedCourseChangesArgs {
  isPublished: boolean;
  pricing: PartState<PricingFormState>;
  access: PartState<AccessRulesFormState>;
}

export interface StagedCourseChanges {
  pricing: Staged<PricingFormState>;
  access: Staged<AccessRulesFormState>;
  count: 0 | 1 | 2;
  gate: StagingGate;
  /** Gives the hook the page's send and restore for each part (every render). */
  connect(actions: Record<StagedPart, StagedPartActions>): void;
}

const NO_ACTIONS: StagedPartActions = {
  send: async () => {},
  restore: () => {},
  cancelQueuedSave: () => false,
};

/**
 * Money changes on a published course (the price section and the access
 * length) wait for their own Save. A part is staged by an edit made while
 * the course is published, and stays staged, through Unpublish too, until
 * its Save or Undo. Nothing else sends it: the step saves ask `gate.holds`.
 */
export function useStagedCourseChanges({
  isPublished,
  pricing,
  access,
}: UseStagedCourseChangesArgs): StagedCourseChanges {
  const [held, setHeld] = useState<Record<StagedPart, boolean>>({
    pricing: false,
    access: false,
  });
  const heldRef = useRef(held);
  const [saving, setSaving] = useState<Record<StagedPart, boolean>>({
    pricing: false,
    access: false,
  });
  const savingRef = useRef(saving);
  const [errors, setErrors] = useState<Record<StagedPart, string | null>>({
    pricing: null,
    access: null,
  });
  const isPublishedRef = useRef(isPublished);
  isPublishedRef.current = isPublished;
  const actionsRef = useRef<Record<StagedPart, StagedPartActions>>({
    pricing: NO_ACTIONS,
    access: NO_ACTIONS,
  });

  const setPartHeld = (part: StagedPart, value: boolean) => {
    if (heldRef.current[part] === value) return;
    heldRef.current = { ...heldRef.current, [part]: value };
    setHeld(heldRef.current);
  };
  const setPartSaving = (part: StagedPart, value: boolean) => {
    savingRef.current = { ...savingRef.current, [part]: value };
    setSaving(savingRef.current);
  };

  const gate = useRef<StagingGate>({
    stagesEdit(part) {
      if (!isPublishedRef.current && !heldRef.current[part]) return false;
      // A new object for every edit, even on a part already held: the effect
      // below tells by it whether its render has seen this edit.
      heldRef.current = { ...heldRef.current, [part]: true };
      setHeld(heldRef.current);
      setErrors((prev) => (prev[part] ? { ...prev, [part]: null } : prev));
      return true;
    },
    holds: (part) => heldRef.current[part],
  }).current;

  // A part typed back to its saved values has nothing waiting any more. An
  // edit can land after a render and before that render's effect: its `dirty`
  // is then out of date, and the edit's own render decides instead.
  const dirty: Record<StagedPart, boolean> = {
    pricing: pricing.dirty,
    access: access.dirty,
  };
  useEffect(() => {
    if (held !== heldRef.current) return;
    for (const part of ["pricing", "access"] as const) {
      if (heldRef.current[part] && !dirty[part] && !savingRef.current[part]) {
        setPartHeld(part, false);
      }
    }
  });

  // Publishing with a save still waiting for typing to stop: that change
  // now waits for its Save too.
  useEffect(() => {
    if (!isPublished) return;
    for (const part of ["pricing", "access"] as const) {
      if (actionsRef.current[part].cancelQueuedSave()) setPartHeld(part, true);
    }
  }, [isPublished]);

  const save = async (part: StagedPart) => {
    if (savingRef.current[part]) return;
    setPartSaving(part, true);
    setErrors((prev) => ({ ...prev, [part]: null }));
    try {
      await actionsRef.current[part].send();
      // The form now matches the server; the effect above lets the part go
      // once that render lands (a change typed during the save stays).
    } catch (error: unknown) {
      setErrors((prev) => ({
        ...prev,
        [part]:
          error instanceof Error && error.message
            ? error.message
            : "The change could not be saved.",
      }));
    } finally {
      setPartSaving(part, false);
    }
  };

  const undo = (part: StagedPart) => {
    actionsRef.current[part].restore();
    setPartHeld(part, false);
    setErrors((prev) => ({ ...prev, [part]: null }));
  };

  const pricingStaged = held.pricing && pricing.dirty;
  const accessStaged = held.access && access.dirty;
  return {
    pricing: {
      staged: pricingStaged,
      saved: pricing.saved,
      save: () => save("pricing"),
      undo: () => undo("pricing"),
      saving: saving.pricing,
      error: errors.pricing,
    },
    access: {
      staged: accessStaged,
      saved: access.saved,
      save: () => save("access"),
      undo: () => undo("access"),
      saving: saving.access,
      error: errors.access,
    },
    count: ((pricingStaged ? 1 : 0) + (accessStaged ? 1 : 0)) as 0 | 1 | 2,
    gate,
    connect(actions) {
      actionsRef.current = actions;
    },
  };
}
