import { createContext } from "react";

/**
 * The lesson's picture (its own, else the video's frame), shown in a chapter
 * tile that has no still of its own. Provided by the lesson player; null
 * where there is none, and the tile then shows the number alone.
 */
export const ChapterPictureContext = createContext<string | null>(null);
