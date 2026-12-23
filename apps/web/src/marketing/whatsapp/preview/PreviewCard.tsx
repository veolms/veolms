import type { ReactNode } from "react";

import { cn } from "../../../lib/utils";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import { WhatsAppPreview, type WhatsAppPreviewProps } from "./WhatsAppPreview";

/** The preview as Meta frames it; `children` are the notes under it. */
export function PreviewCard({
  children,
  className,
  ...preview
}: WhatsAppPreviewProps & { children?: ReactNode }) {
  return (
    <section
      aria-label="Template preview"
      className={cn(surfaceClass, "min-w-0", className)}
    >
      <h2 className="m-0 px-4 py-3.5 text-base font-bold text-(--text)">
        Template preview
      </h2>
      {children ? (
        <div className="grid gap-5 px-4 pb-5">
          <WhatsAppPreview {...preview} className="min-h-80 max-w-none" />
          {children}
        </div>
      ) : (
        <WhatsAppPreview {...preview} className="max-w-none rounded-none" />
      )}
    </section>
  );
}
