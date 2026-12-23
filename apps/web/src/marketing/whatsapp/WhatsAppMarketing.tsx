import { useLocation } from "react-router";

import { WhatsAppMessageScreen } from "./messages/WhatsAppMessageScreen";
import { WhatsAppMessagesList } from "./messages/WhatsAppMessagesList";
import { WhatsAppTemplateEditor } from "./editor/WhatsAppTemplateEditor";
import { WhatsAppTemplatesList } from "./templates/WhatsAppTemplatesList";
import { WhatsAppTemplateScreen } from "./templates/WhatsAppTemplateScreen";
import { whatsAppViewOf } from "./whatsappHelpers";
import type { WhatsAppScreenProps } from "./whatsappTypes";

/*
 * The Marketing page draws its heading and tabs around the two lists
 * ("messages" and "templates") and draws the leads itself; the other views
 * are whole pages. It has already checked the `marketing.manage` permission.
 */
export function WhatsAppMarketing(props: WhatsAppScreenProps) {
  const { pathname, search } = useLocation();
  const view = whatsAppViewOf(pathname);
  switch (view.kind) {
    case "messages":
      return <WhatsAppMessagesList {...props} />;
    case "leads":
      return null;
    case "templates":
      return <WhatsAppTemplatesList {...props} />;
    case "new-template":
      // "Create another" changes the address, which starts an empty one.
      return <WhatsAppTemplateEditor key={search} template={null} {...props} />;
    case "template":
      return <WhatsAppTemplateScreen id={view.id} {...props} />;
    case "message":
      return <WhatsAppMessageScreen id={view.id} {...props} />;
  }
}
