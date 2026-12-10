import { useEffect, useMemo, useRef, useState } from "react";
import { sameValue, useKeptValue } from "../../../editing/drafts";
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
 * (blur, typing, Save price) sends it, so nothing goes before Keep.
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
  useKeptForm<KeptBasics>({
    path: "course.basics",
    label: "Course details",
    value: basicsValue,
    server: hydrated ? basicsServer : undefined,
    apply: applyBasics,
  });
  useKeptForm<PricingFormState>({
    path: "course.pricing",
    label: "Price",
    value: pricingDraft,
    server: hydrated ? serverPricing : undefined,
    apply: applyPricing,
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
