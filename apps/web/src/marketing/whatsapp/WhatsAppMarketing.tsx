import { useState } from "react";
import { useLocation, useSearchParams } from "react-router";

import { WhatsAppMessageScreen } from "./messages/WhatsAppMessageScreen";
import { WhatsAppMessagesList } from "./messages/WhatsAppMessagesList";
import { WhatsAppTemplateEditor } from "./editor/WhatsAppTemplateEditor";
import { WhatsAppTemplatesList } from "./templates/WhatsAppTemplatesList";
import { WhatsAppTemplateScreen } from "./templates/WhatsAppTemplateScreen";
import { whatsAppViewOf } from "./whatsappHelpers";
import type { WhatsAppScreenProps } from "./whatsappTypes";

/**
 * "Create template". Once it is saved the address names the draft
 * (`?draft=`), and opening that address again opens the draft. The editor
 * that saved it stays as it is.
 */
function NewTemplate(props: WhatsAppScreenProps) {
  const [params] = useSearchParams();
  const [opened] = useState(() => params.get("draft"));
  return opened ? (
    <WhatsAppTemplateScreen id={opened} {...props} />
  ) : (
    <WhatsAppTemplateEditor template={null} {...props} />
  );
}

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
      return (
        <NewTemplate
          key={new URLSearchParams(search).get("again") ?? ""}
          {...props}
        />
      );
    case "template":
      return <WhatsAppTemplateScreen id={view.id} {...props} />;
    case "message":
      return <WhatsAppMessageScreen id={view.id} {...props} />;
  }
}
