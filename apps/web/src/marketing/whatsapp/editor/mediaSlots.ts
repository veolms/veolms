import { createContext } from "react";

/**
 * Where the open template's files still uploading are kept (see
 * `lib/autosync/keptFiles.ts`): "header", and "card:<place>" for a
 * carousel's cards, which have no ids of their own.
 */
export const templateSlots = (templateId: string | null) =>
  `wa:${templateId ?? "new"}:`;

export const TemplateSlotsContext = createContext(templateSlots(null));
