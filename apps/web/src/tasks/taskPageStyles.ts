import { fieldFill } from "../components/formStyles";
import { taskFieldShape } from "./taskStyles";

/**
 * `taskStyles` for the staff's list pages, with the lighter text boxes. The
 * task windows inside a chat keep the darker ones.
 */
export * from "./taskStyles";

export const taskFieldClasses = `${taskFieldShape} ${fieldFill}`;
