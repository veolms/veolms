import { createContext } from "react";

/** The coding question the posts around an editor are about, if they are. */
export const CodingQuestionContext = createContext<string | undefined>(
  undefined,
);
