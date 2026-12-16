import type { Editor } from "@tiptap/react";
import { createContext, useContext, type ReactNode } from "react";
import { NOTE_HAIRLINE_COLOR } from "../../blocks";
import type { SettingsTarget } from "./settingsTargets";

/** What every block's settings get: the editor and the block. */
export interface BlockSettingsProps {
  editor: Editor;
  target: SettingsTarget;
}

/**
 * Says something to the author in the note's notice line (for example a
 * picture that could not be placed); the session gives it.
 */
const SettingsNoticeContext = createContext<(text: string) => void>(() => {});
export const SettingsNoticeProvider = SettingsNoticeContext.Provider;
export const useSettingsNotice = () => useContext(SettingsNoticeContext);

/** One block's settings, as a group of its own in the panel. */
export function SettingsGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={`flex flex-col gap-3 rounded-xl border p-3 ${NOTE_HAIRLINE_COLOR}`}
    >
      <h3 className="text-sm font-semibold text-(--text)">{title}</h3>
      {children}
    </section>
  );
}

/** A line of help under a setting. */
export function SettingsHint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-(--muted)">{children}</p>;
}
