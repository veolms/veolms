/*
 * What the open sheets share: their order, the listeners for what happens
 * outside them, and which page parts a screen reader is not to reach behind a
 * modal one. Plain DOM.
 */

export type PageSheet = {
  /** A key is going down: note whether this sheet is on top right now. */
  noteKey(): void;
  /** A key pressed with the focus outside every open sheet. */
  outsideKey(event: KeyboardEvent, target: Element): void;
  /** The focus has gone to `target`, outside every open sheet. */
  outsideFocus(target: Element): void;
};

const open: PageSheet[] = [];

const onKeyCapture = () => {
  for (const sheet of open) sheet.noteKey();
};
const isInSheet = (target: Element) =>
  Boolean(target.closest("[data-slot=drawer-popup][data-open]"));
const onDocumentKey = (event: KeyboardEvent) => {
  const { target } = event;
  if (target instanceof Element && !isInSheet(target))
    open[open.length - 1]?.outsideKey(event, target);
};
const onDocumentFocus = ({ target }: FocusEvent) => {
  if (target instanceof Element && !isInSheet(target))
    open[open.length - 1]?.outsideFocus(target);
};

export function joinPage(sheet: PageSheet) {
  leavePage(sheet);
  if (!open.length) {
    window.addEventListener("keydown", onKeyCapture, true);
    document.addEventListener("keydown", onDocumentKey);
    document.addEventListener("focusin", onDocumentFocus);
  }
  open.push(sheet);
}

export function leavePage(sheet: PageSheet) {
  const at = open.indexOf(sheet);
  if (at < 0) return;
  open.splice(at, 1);
  if (open.length) return;
  window.removeEventListener("keydown", onKeyCapture, true);
  document.removeEventListener("keydown", onDocumentKey);
  document.removeEventListener("focusin", onDocumentFocus);
}

export const isTopSheet = (sheet: PageSheet) => open[open.length - 1] === sheet;

/** How many sheets have each element hidden, so two do not undo each other. */
const hidden = new Map<Element, number>();

const LIVE = "[role=status], [role=alert], [aria-live]";
/** What may be drawn over a sheet, wherever it is in the page. */
const OVER =
  "[role=menu], [role=listbox], [role=dialog], [role=alertdialog], dialog, [data-base-ui-portal], [popover]";

/**
 * Whether `target` is in the page behind a modal sheet, and not in a message,
 * menu or dialog over it.
 */
export function isBehind(target: Element): boolean {
  for (let node: Element | null = target; node; node = node.parentElement)
    if (hidden.has(node)) return true;
  return !target.closest(`${OVER}, ${LIVE}`);
}

/**
 * `aria-hidden` on everything beside `layer`: the other children of `body`,
 * or, where one holds a live region (a message must still be read out), what
 * is beside that region inside it. A menu opened from the sheet as it slid in
 * is over it: `page` is what was in `body` before. Returns how to undo it:
 * only what was set here is restored.
 */
export function hidePage(
  layer: HTMLElement,
  page: ReadonlySet<Element>,
): () => void {
  const marked: Element[] = [];
  const hide = (parent: Element) => {
    for (const node of parent.children) {
      if (
        node === layer ||
        node.matches(`script, style, link, template, ${LIVE}`)
      )
        continue;
      if (
        parent === document.body &&
        !page.has(node) &&
        (node.matches(OVER) || node.querySelector(OVER))
      )
        continue;
      // A closed sheet is unknown to a screen reader as it is.
      if (
        node instanceof HTMLElement &&
        node.inert &&
        node.dataset.slot === "drawer-portal"
      )
        continue;
      if (node.querySelector(LIVE)) {
        hide(node);
        continue;
      }
      const count = hidden.get(node) ?? 0;
      if (!count) {
        if (node.getAttribute("aria-hidden") === "true") continue;
        node.setAttribute("aria-hidden", "true");
      }
      hidden.set(node, count + 1);
      marked.push(node);
    }
  };
  hide(document.body);
  return () => {
    for (const node of marked) {
      const count = hidden.get(node) ?? 0;
      if (count > 1) hidden.set(node, count - 1);
      else {
        hidden.delete(node);
        node.removeAttribute("aria-hidden");
      }
    }
    marked.length = 0;
  };
}
