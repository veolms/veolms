/** What a variable's name says about what goes in it. */

/** `{{first_name}}` and its kind: filled in for each person. */
export const isNameVariable = (name: string) =>
  name === "first_name" || name === "name" || name === "full_name";
