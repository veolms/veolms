import type { ComponentType } from "react";

let page: ComponentType | null = null;

/** The WhatsApp page's code, fetched once. */
export async function loadWhatsAppChatPage(): Promise<{
  default: ComponentType;
}> {
  page = (await import("./WhatsAppChatPage")).WhatsAppChatPage;
  return { default: page };
}

/** The page, once its code is here: drawn at once, with nothing before it. */
export const loadedWhatsAppChatPage = () => page;
