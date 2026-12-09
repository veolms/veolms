import { createContext, useContext } from "react";

/**
 * Opens the Edit lesson page's Practice. Only that page gives it (it
 * switches to its Practice part); without it the lab card has nothing to
 * open. Kept apart from the rest of the editor so the page can import it
 * without loading Tiptap.
 */
const OpenPracticeContext = createContext<(() => void) | null>(null);
export const OpenPracticeProvider = OpenPracticeContext.Provider;
export function useOpenPractice(): (() => void) | null {
  return useContext(OpenPracticeContext);
}
