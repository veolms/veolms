/**
 * Said when an emptied name goes back to its saved one: no empty name is
 * ever shown for long or sent (Amendment 2).
 */
export const EMPTY_NAME_MESSAGE = "A name can't be empty.";

/** The name to show and send: an empty one stands for the saved name. */
export function nameOrSaved(name: string, saved: string): string {
  return name.trim() ? name : saved;
}
