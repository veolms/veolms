import { useState, type ReactNode } from "react";

/**
 * The buttons in the corner of a note or a reply: shown on hover or focus,
 * and while their menu is open; always on a touch screen, which has no hover.
 *
 * That its menu is open is state here, not a CSS "has an open menu inside"
 * rule. With one such rule anywhere in the app's stylesheet, Chrome restyles
 * the whole page whenever any menu opens or closes: about 40 ms in a chat of
 * 400 messages (see also `settings-quick-menu--open` in courses.css).
 */
export function CardActionBar({
  children,
}: {
  children: (onMenuOpenChange: (open: boolean) => void) => ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div
      className={`absolute top-2.5 right-2.5 flex items-center gap-0.5 rounded-lg bg-(--surface) p-0.5 shadow-sm ring-1 ring-[color-mix(in_srgb,var(--text)_10%,transparent)] transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100 max-sm:opacity-100 ${menuOpen ? "opacity-100" : "opacity-0"}`}
    >
      {children(setMenuOpen)}
    </div>
  );
}
