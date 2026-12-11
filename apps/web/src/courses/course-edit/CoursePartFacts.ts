import type { CourseValidationResponse } from "@veolms/contracts";
import type { CourseEditorStepId } from "../courseEditorRouting";

/** What the page knows that a part's one-line fact is made from. */
export interface CoursePartFactData {
  title: string;
  hasThumbnail: boolean;
  hasDescription: boolean;
  sections: number;
  lessons: number;
  /** null while no length is chosen (access rules not set). */
  access: { lifetime: true } | { lifetime: false; days: number } | null;
  price: {
    linkedOnly: boolean;
    /** The selling price as typed ("4999"); "" when none. */
    sellingPrice: string;
    currency: string;
  };
  certificate: boolean;
  isPublished: boolean;
  /** The server's check; undefined until it is fetched. */
  validation: CourseValidationResponse | undefined;
}

const VALIDATION_AREA: Partial<
  Record<CourseEditorStepId, keyof CourseValidationResponse["sections"]>
> = {
  basics: "basics",
  curriculum: "curriculum",
  "access-rules": "accessRules",
  pricing: "pricing",
  extras: "extras",
};

function count(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function thingsToFix(n: number) {
  return `${count(n, "thing", "things")} to fix`;
}

function formatPrice(sellingPrice: string, currency: string): string | null {
  const amount = Number(sellingPrice.replace(/,/g, "").trim());
  if (!sellingPrice.trim() || !Number.isFinite(amount)) return null;
  if (amount === 0) return "Free";
  const code = currency || "INR";
  try {
    return new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount);
  } catch {
    return `${code} ${amount}`;
  }
}

/**
 * The one line under a part's name in the list of parts (spec §7.3), and
 * whether it warns: amber when the server's check found something to fix
 * in that part.
 */
export function partFact(
  part: CourseEditorStepId,
  data: CoursePartFactData,
): { fact: string; warn: boolean } {
  const area = VALIDATION_AREA[part];
  const errors = area ? (data.validation?.sections[area].errors ?? []) : [];
  const warn = area ? data.validation?.sections[area].valid === false : false;

  switch (part) {
    case "basics": {
      const missing = !data.title.trim()
        ? "Title missing"
        : !data.hasThumbnail
          ? "Thumbnail missing"
          : !data.hasDescription
            ? "Description missing"
            : null;
      if (missing) return { fact: missing, warn };
      return {
        fact: warn ? thingsToFix(errors.length) : "Name, pictures, description",
        warn,
      };
    }
    case "curriculum":
      if (warn) return { fact: thingsToFix(errors.length), warn };
      return {
        fact: `${count(data.sections, "section", "sections")}, ${count(
          data.lessons,
          "lesson",
          "lessons",
        )}`,
        warn,
      };
    case "access-rules":
      if (!data.access) return { fact: "Not set yet", warn };
      if (warn) return { fact: thingsToFix(errors.length), warn };
      return {
        fact: data.access.lifetime
          ? "Everyone, lifetime"
          : `Everyone, ${count(data.access.days, "day", "days")}`,
        warn,
      };
    case "pricing": {
      if (data.price.linkedOnly) return { fact: "Linked course only", warn };
      if (warn) return { fact: thingsToFix(errors.length), warn };
      return {
        fact:
          formatPrice(data.price.sellingPrice, data.price.currency) ??
          "No price yet",
        warn,
      };
    }
    case "extras":
      if (warn) return { fact: thingsToFix(errors.length), warn };
      return {
        fact: data.certificate ? "Certificate on" : "Certificate off",
        warn,
      };
    case "publish": {
      if (data.isPublished) return { fact: "Live for learners", warn: false };
      // One per failing part, as the Publish part's own reason counts them.
      const toFix = data.validation
        ? Object.values(data.validation.sections).filter(
            (section) => !section.valid,
          ).length
        : 0;
      if (data.validation && !data.validation.canPublish && toFix > 0) {
        return { fact: thingsToFix(toFix), warn: true };
      }
      return { fact: "Draft", warn: false };
    }
  }
}
