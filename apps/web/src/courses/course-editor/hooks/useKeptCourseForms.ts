import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  NO_LESSON,
  sameValue,
  useEditorDrafts,
  useKeptValue,
} from "../../../editing/drafts";
import { slotOf } from "../../../editing/drafts/EditorDraftsProvider";
import { LESSON_FIELD_KEPT } from "../../lesson-edit/useLessonEditDraft";
import type { AccessRulesFormState } from "../accessRulesState";
import type { BasicsFormState } from "../basicsState";
import type { PricingFormState } from "../pricingState";

/** The Basics text kept on this computer; the pickers save at once. */
type KeptBasics = Pick<
  BasicsFormState,
  "title" | "shortDescription" | "description" | "instructorAlias"
>;

const basicsText = (basics: BasicsFormState): KeptBasics => ({
  title: basics.title,
  shortDescription: basics.shortDescription,
  description: basics.description,
  instructorAlias: basics.instructorAlias,
});

/**
 * The price as the person set it. While the international price is
 * automatic, the server works it out from the rupee prices, so its dollar
 * figures are left out: otherwise the page's own save, which brings them
 * back changed, would look like someone else's change after a reload.
 */
const keptPricing = (pricing: PricingFormState): PricingFormState =>
  pricing.internationalAuto
    ? {
        ...pricing,
        internationalSellingPrice: "",
        internationalOriginalPrice: "",
      }
    : pricing;

/** The kept-work path of the Basics text. */
export const KEPT_BASICS_PATH = "course.basics";

/** The kept-work paths of a lesson card's fields. */
export const LESSON_FIELD_PATHS = Object.values(LESSON_FIELD_KEPT).map(
  (field) => field.path,
);

/**
 * Whether a value put back from kept work still waits for Keep or Discard
 * (the restore notice). A save nobody asked for (a blur, a flush) checks
 * first: a request that lands before the answer defeats Discard. Typing in
 * the value, or Keep, lets saves go as before. Read when the save starts,
 * so it is the notice's state then.
 */
export function useRestoreHold() {
  const drafts = useEditorDrafts();
  const latest = useRef(drafts);
  latest.current = drafts;
  return useCallback(
    (lessonId: string | null, paths: string | readonly string[]) => {
      const now = latest.current;
      if (now?.answer !== "open") return false;
      return [paths]
        .flat()
        .some((path) => now.restored.has(slotOf(lessonId ?? NO_LESSON, path)));
    },
    [],
  );
}

interface KeptFormOptions<T> {
  path: string;
  label: string;
  value: T;
  server: T | undefined;
  apply: (value: T) => void;
}

/**
 * One Edit course form kept on this computer until its save lands. A
 * value put back from a kept record is only drawn: the form's own save
 * (typing, Save price) sends it, and a blur or flush waits for Keep
 * (`useRestoreHold`).
 */
function useKeptForm<T>({
  path,
  label,
  value,
  server,
  apply,
}: KeptFormOptions<T>) {
  const { confirmSaved } = useKeptValue<T>({
    path,
    label,
    value,
    server,
    apply,
  });
  // A save the page made moves the starting point, so typing that went on
  // during it is not later taken for someone else's change.
  const lastServer = useRef(server);
  useEffect(() => {
    const before = lastServer.current;
    lastServer.current = server;
    if (before === undefined || server === undefined) return;
    if (sameValue(before, server)) return;
    confirmSaved(server, server);
  }, [confirmSaved, server]);
}

export interface UseKeptCourseFormsArgs {
  /** The saved course has filled the forms (always, for a new course). */
  hydrated: boolean;
  basicsDraft: BasicsFormState;
  serverBasics: BasicsFormState;
  applyBasics: (basics: KeptBasics) => void;
  pricingDraft: PricingFormState;
  serverPricing: PricingFormState;
  applyPricing: (pricing: PricingFormState) => void;
  accessRulesDraft: AccessRulesFormState;
  serverAccessRules: AccessRulesFormState;
  applyAccessRules: (accessRules: AccessRulesFormState) => void;
}

/** Basics text, price and access length, kept until saved. */
export function useKeptCourseForms({
  hydrated,
  basicsDraft,
  serverBasics,
  applyBasics,
  pricingDraft,
  serverPricing,
  applyPricing,
  accessRulesDraft,
  serverAccessRules,
  applyAccessRules,
}: UseKeptCourseFormsArgs) {
  const basicsValue = useMemo(() => basicsText(basicsDraft), [basicsDraft]);
  const basicsServer = useMemo(() => basicsText(serverBasics), [serverBasics]);
  const pricingValue = useMemo(() => keptPricing(pricingDraft), [pricingDraft]);
  const pricingServer = useMemo(
    () => keptPricing(serverPricing),
    [serverPricing],
  );
  // A kept automatic price comes back with the dollar figures the form
  // shows now (the server's), not the blanks it was kept with.
  const pricingDraftRef = useRef(pricingDraft);
  pricingDraftRef.current = pricingDraft;
  useKeptForm<KeptBasics>({
    path: KEPT_BASICS_PATH,
    label: "Course details",
    value: basicsValue,
    server: hydrated ? basicsServer : undefined,
    apply: applyBasics,
  });
  useKeptForm<PricingFormState>({
    path: "course.pricing",
    label: "Price",
    value: pricingValue,
    server: hydrated ? pricingServer : undefined,
    apply: (pricing) =>
      applyPricing(
        pricing.internationalAuto
          ? {
              ...pricing,
              internationalSellingPrice:
                pricingDraftRef.current.internationalSellingPrice,
              internationalOriginalPrice:
                pricingDraftRef.current.internationalOriginalPrice,
            }
          : pricing,
      ),
  });
  useKeptForm<AccessRulesFormState>({
    path: "course.access",
    label: "Access length",
    value: accessRulesDraft,
    server: hydrated ? serverAccessRules : undefined,
    apply: applyAccessRules,
  });
}

/**
 * Whether the saved course has reached the forms: one render after its
 * editor data arrives (the hydration effects fill them in that commit),
 * and only for the course now shown.
 */
export function useFormsHydrated(
  isEditing: boolean,
  editorData: { course?: { id: string } | null } | undefined,
  courseId: string | null,
): boolean {
  const [seenId, setSeenId] = useState<string | null>(null);
  const loadedId = editorData?.course?.id ?? null;
  useEffect(() => {
    if (loadedId) setSeenId(loadedId);
  }, [loadedId, editorData]);
  return !isEditing || (seenId !== null && seenId === courseId);
}
