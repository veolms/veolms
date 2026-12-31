import type { SupportTicketCategory } from "@veolms/contracts/support";
import { useCallback, useEffect, useState } from "react";

import { readKept, writeKept } from "../learning/keptWriting";
import {
  FEEDBACK_CATEGORY_ORDER,
  PROBLEM_CATEGORY_ORDER,
} from "./supportCatalog";

/** What a learner chose in the form, besides the words and the files. */
export interface SupportFormChoices {
  problemCategory: SupportTicketCategory | null;
  feedbackCategory: SupportTicketCategory;
  rating: number | null;
  courseId: string | null;
  /** The page whose link the learner took off the report. */
  removedPage: string | null;
  includeTechnical: boolean;
  contactAllowed: boolean;
}

/** `about`: the page the form was opened from when these were chosen. */
type KeptForm = Partial<SupportFormChoices> & { about?: string | null };

const isKeptForm = (value: unknown): value is KeptForm =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The form's choices, kept in the tab under `key` until the form is sent.
 * `opened` is what the address asks for: it wins over a choice made when the
 * form was opened from another page.
 */
export function useKeptSupportForm(
  key: string,
  opened: {
    about: string | null;
    category: SupportTicketCategory | null;
    courseId: string | null;
  },
) {
  const { about } = opened;
  const [choices, setChoices] = useState<SupportFormChoices>(() => {
    const kept = readKept(key, isKeptForm) ?? {};
    const samePage = about === null || kept.about === about;
    const problem = PROBLEM_CATEGORY_ORDER.find(
      (category) => category === kept.problemCategory,
    );
    return {
      problemCategory:
        (samePage ? problem : undefined) ?? opened.category ?? problem ?? null,
      feedbackCategory:
        FEEDBACK_CATEGORY_ORDER.find(
          (category) => category === kept.feedbackCategory,
        ) ?? "idea",
      rating: typeof kept.rating === "number" ? kept.rating : null,
      courseId:
        (samePage ? kept.courseId : undefined) ??
        opened.courseId ??
        kept.courseId ??
        null,
      removedPage: kept.removedPage ?? null,
      includeTechnical: kept.includeTechnical !== false,
      contactAllowed: kept.contactAllowed !== false,
    };
  });
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    if (!changed) return;
    writeKept(key, {
      ...choices,
      about: about ?? readKept(key, isKeptForm)?.about ?? null,
    });
  }, [about, changed, choices, key]);

  const choose = useCallback((next: Partial<SupportFormChoices>) => {
    setChanged(true);
    setChoices((current) => ({ ...current, ...next }));
  }, []);
  /**
   * To be called when the form is sent; what it answers forgets these choices
   * once the server has it, unless others were made meanwhile.
   */
  const forgetLater = useCallback(() => {
    const sent = readKept(key, isKeptForm);
    return () => {
      if (readKept(key, isKeptForm) !== sent) return;
      writeKept(key, null);
      setChanged(false);
    };
  }, [key]);
  return { choices, choose, forgetLater };
}
