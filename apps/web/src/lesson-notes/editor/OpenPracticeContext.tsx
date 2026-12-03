import { createContext, useContext } from "react";

/**
 * Opens the lesson studio's Practice tab. Only the lesson studio gives it;
 * without it the lab card has nothing to open. Kept apart from the rest of
 * the editor so the studio can import it without loading Tiptap.
 */
const OpenPracticeContext = createContext<(() => void) | null>(null);
export const OpenPracticeProvider = OpenPracticeContext.Provider;
export function useOpenPractice(): (() => void) | null {
  return useContext(OpenPracticeContext);
}
