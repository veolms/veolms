/** The whole title says it: nothing in this lecture to test. */
const NOTHING_TO_TEST = [
  /^welcome( (to (the|this|our|my)|aboard|back)\b.*)?$/u,
  /^((course|section) )?(introduction|intro|overview)( (to|of) (the|this) (course|section))?$/u,
  /^what (you|we)( will|'ll|’ll) (learn|build|cover|make)\b.*$/u,
  /^installation$/u,
  // Only what is a tool for certain: "Installing middleware" is a lesson.
  /^install(ing)? (node(\.?js)?|npm|nvm|yarn|pnpm|bun|git|docker|vs ?code|visual studio code|postman|mongodb|redis|mysql|postgres(ql)?|python|java)( (on|for|and|in) .*)?$/u,
  /^thank(s| you)( (for|so|everyone|all|and)\b.*)?$/u,
  /^good ?bye( .*)?$/u,
  /^announcements?(\s*[:–-].*)?$/u,
];
/** It may teach something all the same: worth a first look. */
const UNSURE =
  /\b(welcome|introduction|intro|overview|set ?up|install(ing|ation)?|getting started|thanks?|goodbye|announcements?|conclusion|wrap(ping)? up|what (you|we))\b/u;

/**
 * Whether a whole-course run writes for a lecture, from its title alone:
 * welcome, overview, setup, thank-you and announcement lectures get nothing.
 */
export function worthWriting(title: string): "yes" | "no" | "unsure" {
  const plain = title
    .toLowerCase()
    .replace(/^[\s\d.:)#-]+/u, "")
    .replace(/[\s.!?]+$/u, "");
  if (NOTHING_TO_TEST.some((pattern) => pattern.test(plain))) return "no";
  return UNSURE.test(plain) ? "unsure" : "yes";
}
