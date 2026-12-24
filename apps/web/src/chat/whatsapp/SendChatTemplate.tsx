import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import {
  whatsAppVariables,
  type WhatsAppChat,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { useRef, useState } from "react";

import { getApiError, type ApiError } from "../../lib/api-error";
import { previewDraftOf } from "../../marketing/whatsapp/editor/templateDraft";
import { TemplateChoices } from "../../marketing/whatsapp/messages/TemplateChoices";
import { isNameVariable } from "../../marketing/whatsapp/messages/variableNames";
import { SendTemplateDialog } from "../../marketing/whatsapp/templates/SendTemplateDialog";
import { useWhatsAppTemplate } from "../../services/whatsapp-marketing";
import { useSendWhatsAppChatTemplate } from "../../services/whatsapp-chats";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";

/** Over the chat, which covers a phone's screen (z-200). */
const OVER_CHAT = "z-250";

/** The person's name in the name variables; the rest is typed by staff. */
function startValues(draft: WhatsAppTemplateDraft, chat: WhatsAppChat) {
  const name = (chat.student?.name ?? chat.profileName ?? "").trim();
  return Object.fromEntries(
    whatsAppVariables(draft)
      .filter((variable) => isNameVariable(variable.name))
      .map((variable) => [
        variable.key,
        (variable.name === "full_name" ? name : name.split(/\s+/u)[0]) ||
          "there",
      ]),
  );
}

function TemplateForm({
  chat,
  templateId,
  onSent,
  onClose,
}: {
  chat: WhatsAppChat;
  templateId: string;
  onSent: () => void;
  onClose: () => void;
}) {
  const detail = useWhatsAppTemplate(templateId);
  const send = useSendWhatsAppChatTemplate(chat.id);
  // The same words sent again keep their id, so they go out once.
  const attempt = useRef({ words: "", clientId: "" });
  const draft = detail.data ? previewDraftOf(detail.data) : undefined;
  return (
    <SendTemplateDialog
      title="Send template"
      overlayClassName={OVER_CHAT}
      to={chat.phoneNo}
      draft={draft}
      initialValues={draft ? startValues(draft, chat) : {}}
      loadError={detail.error ? getApiError(detail.error).message : undefined}
      onSend={async ({ values }) => {
        const words = JSON.stringify(values);
        if (attempt.current.words !== words)
          attempt.current = { words, clientId: crypto.randomUUID() };
        const message = await send.mutateAsync({
          clientId: attempt.current.clientId,
          templateId,
          values,
        });
        if (message.status !== "failed") return;
        // A failed one is tried again as a new message.
        attempt.current.words = "";
        throw {
          status: 400,
          code: "WHATSAPP_SEND_FAILED",
          message: message.error ?? "It didn’t send.",
        } satisfies ApiError;
      }}
      onSent={onSent}
      onClose={onClose}
    />
  );
}

/** Pick an approved template, fill its words, send it to this chat. */
export function SendChatTemplate({
  chat,
  onSent,
  onClose,
}: {
  chat: WhatsAppChat;
  onSent: () => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  // "Next" closes the picker first (its Back entry goes), then moves on.
  const next = useRef(false);

  if (chosen)
    return (
      <TemplateForm
        chat={chat}
        templateId={chosen}
        onSent={onSent}
        onClose={onClose}
      />
    );
  return (
    <ConfirmActionModal
      id="whatsapp-chat-template"
      overlayClassName={OVER_CHAT}
      isOpen
      onClose={() => {
        if (!next.current) onClose();
      }}
      closeOnConfirm
      onConfirmStart={() => {
        next.current = true;
      }}
      onConfirm={() => setChosen(choice)}
      confirmDisabled={!choice}
      icon={Send}
      title="Send template"
      description={
        chat.stoppedOffers
          ? "They stopped offers: a marketing template won’t be sent."
          : "Pick an approved template."
      }
      cancelLabel="Cancel"
      confirmLabel="Next"
      pendingLabel="Next"
    >
      <TemplateChoices value={choice} onChange={setChoice} hideCreate />
    </ConfirmActionModal>
  );
}
