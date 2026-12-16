/**
 * A toast on the course editor: its words and how it is drawn. Every call
 * says which: "success" for something done, "error" for something that
 * failed or cannot go on, "info" for a plugin's notice (its kind is not
 * known here).
 */
export interface CourseToast {
  message: string;
  type: "success" | "error" | "info";
}
