import type { ReactNode } from "react";

import { AccentGlow } from "../components/AccentGlow";
import { elevatedCardClasses } from "../components/ElevatedCard";

/** The card the editor pages (connect, signed out) stand on, alone on the page. */
export function EditorCard({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children?: ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4 text-(--text) sm:p-8">
      <div
        className={`${elevatedCardClasses} relative isolate flex w-full max-w-lg flex-col items-center gap-4 overflow-hidden px-6 py-10 text-center`}
      >
        <AccentGlow />
        <div className="grid gap-1.5">
          <h1 className="m-0 text-2xl font-normal">{title}</h1>
          <p className="m-0 max-w-md text-sm text-(--muted)">{note}</p>
        </div>
        {children}
      </div>
    </main>
  );
}
