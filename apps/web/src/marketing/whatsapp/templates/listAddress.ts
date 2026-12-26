import { WHATSAPP_TEMPLATES_PATH } from "../whatsappHelpers";

let lastSearch = "";

/** Remembers the list's filters for the "Back to templates" buttons. */
export function rememberTemplateFilters(search: string) {
  lastSearch = search;
}

export const templatesListPath = () =>
  `${WHATSAPP_TEMPLATES_PATH}${lastSearch}`;
