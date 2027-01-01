import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Where a tab's side panel is drawn: beside the tabs, not in them, because
 * the swiping tabs clip what reaches past their own edges.
 */
export const PanelSlotContext = createContext<HTMLElement | null>(null);

export function InPanelSlot({ children }: { children: ReactNode }) {
  const slot = useContext(PanelSlotContext);
  return slot ? createPortal(children, slot) : null;
}
