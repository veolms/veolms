/*
 * Draws LaTeX as the browser's own MathML. `NoteFormula` imports this only
 * when a note on screen holds a formula, so temml is in no first bundle.
 *
 * Learners' own notes hold formulas too, so the source is not trusted:
 * temml builds DOM nodes (no HTML string is parsed), `trust: false` refuses
 * the commands that add classes, ids, styles or pictures, and ids and link
 * addresses (`\label`, `\ref`) are taken off what was drawn. `maxExpand` and
 * `maxSize` stop runaway macros and giant boxes, and macros written in the
 * formula itself are not drawn at all.
 */
import temml from "temml";
import "./note-formula.css";

// Chrome puts a line break in copied text for each MathML box, even one that
// cannot be selected: the boxes step out while the browser copies, so a
// sentence with a formula copies as one line, with the formula's source.
document.addEventListener("copy", () => {
  const boxes = document.querySelectorAll<HTMLElement>(".note-formula");
  for (const box of boxes) box.style.display = "none";
  setTimeout(() => {
    for (const box of boxes) box.style.display = "";
  });
});

// A macro of one's own can repeat a long body hundreds of times within
// `maxExpand` (seconds of a frozen tab), so such a formula stays as source.
const DEFINES_MACRO =
  /\\(?:[gex]?def|(?:re)?newcommand|providecommand)(?![a-zA-Z])/;

/** Throws on a formula temml cannot draw, leaving `box` to be thrown away. */
export function drawNoteFormula(
  latex: string,
  box: HTMLElement,
  display: boolean,
) {
  if (DEFINES_MACRO.test(latex)) throw new Error("Own macros are not drawn.");
  temml.render(latex, box, {
    displayMode: display,
    throwOnError: true,
    trust: false,
    maxExpand: 500,
    maxSize: [25, 250],
  });
  for (const element of box.querySelectorAll("[id], [href]")) {
    element.removeAttribute("id");
    element.removeAttribute("href");
  }
  // Browsers swap a single letter for a mathematical one, which shows as
  // nothing on a device whose fonts lack it (Greek ones often).
  for (const letter of box.querySelectorAll("mi:not([mathvariant])")) {
    if (/^[a-zA-Z\u0370-\u03ff∂]$/u.test(letter.textContent))
      letter.classList.add("note-formula-letter");
  }
}
