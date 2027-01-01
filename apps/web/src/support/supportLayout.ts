import { useNarrowColumn } from "../components/lesson-editor/useNarrowColumn";
import { useSidePanelVariant } from "../components/useSidePanelVariant";

/**
 * The learner's support pages: the shell's own width and gutters, so their
 * edges line up with Settings, Discussions and the other pages.
 */
export const supportPageClasses =
  "flex w-full min-w-0 flex-col gap-6 font-sans";

/** The team's Support page uses the full width, like Orders. */
export const supportInboxPageClasses =
  "group/support @container/support mx-auto flex w-full min-w-0 max-w-[1800px] flex-col gap-4";

/**
 * The team's two pages take the phone layout, whole, when the list itself is
 * under 700px wide (a report open beside it) or the screen is a phone. Spread
 * the props on the page; parts inside use `group-data-narrow/support:`.
 */
export function useNarrowSupportList() {
  const { ref, narrow: narrowList } = useNarrowColumn(700);
  const phone = useSidePanelVariant() === "phone";
  const narrow = narrowList || phone;
  return { narrow, pageProps: { ref, "data-narrow": narrow ? "" : undefined } };
}

export const supportFieldLabelClasses =
  "mb-2.5 block text-sm font-semibold text-(--text)";
