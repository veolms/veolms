// Textareas do not expose a Range for their text. Mirror their wrapping and
// measure the first rendered fragment starting at the shortcode.
const TEXT_LAYOUT_PROPERTIES = [
  "direction",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "font-stretch",
  "font-variant",
  "font-kerning",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-align",
  "text-indent",
  "text-transform",
  "tab-size",
  "white-space",
  "overflow-wrap",
  "word-break",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
];

export function measureEmojiAnchor(area: HTMLTextAreaElement, index: number) {
  const mirror = document.createElement("div");
  const style = getComputedStyle(area);
  for (const property of TEXT_LAYOUT_PROPERTIES) {
    mirror.style.setProperty(property, style.getPropertyValue(property));
  }

  const bounds = area.getBoundingClientRect();
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    boxSizing: "border-box",
    width: `${area.clientWidth}px`,
    left: `${bounds.left + area.clientLeft - area.scrollLeft}px`,
    top: `${bounds.top + area.clientTop - area.scrollTop}px`,
  });

  const tail = document.createElement("span");
  tail.textContent = area.value.slice(index);
  mirror.append(area.value.slice(0, index), tail);
  document.body.append(mirror);
  const fragment = tail.getClientRects()[0];
  mirror.remove();
  return (
    fragment && {
      x: Math.min(
        bounds.right,
        Math.max(
          bounds.left,
          style.direction === "rtl" ? fragment.right : fragment.left,
        ),
      ),
      top: Math.min(bounds.bottom, Math.max(bounds.top, fragment.top)),
      bottom: Math.min(bounds.bottom, Math.max(bounds.top, fragment.bottom)),
    }
  );
}
