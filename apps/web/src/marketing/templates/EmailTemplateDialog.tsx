import type { MarketingEmailContent } from "@veolms/contracts";
import { LayoutIcon as Layout } from "@phosphor-icons/react/Layout";
import { useState } from "react";

import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { MarketingPreview } from "../MarketingPreview";
import {
  BLANK_TEMPLATE,
  EmailTemplateChoices,
  useEmailTemplateContent,
  type EmailTemplateChoice,
} from "./EmailTemplateChoices";

/** Pick an email template: search on one side, how it looks on the other. */
export function EmailTemplateDialog({
  title,
  description,
  confirmLabel,
  isPending = false,
  onClose,
  onManage,
  onPick,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  isPending?: boolean;
  onClose: () => void;
  /** Opens the academy's own templates. */
  onManage?: () => void;
  onPick: (choice: EmailTemplateChoice, content: MarketingEmailContent) => void;
}) {
  const [choice, setChoice] = useState<EmailTemplateChoice>(BLANK_TEMPLATE);
  const content = useEmailTemplateContent(choice).data;
  return (
    <ConfirmActionModal
      id="email-template-picker"
      size="wide"
      isOpen
      isPending={isPending}
      confirmDisabled={!content}
      onClose={onClose}
      onConfirm={() => {
        if (content) onPick(choice, content);
      }}
      icon={Layout}
      title={title}
      description={description}
      cancelLabel="Cancel"
      confirmLabel={confirmLabel}
      pendingLabel="Just a moment…"
    >
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
        <EmailTemplateChoices
          value={choice}
          onChange={setChoice}
          onManage={onManage}
          className="max-h-[38dvh] overflow-y-auto overscroll-contain p-0.5 lg:max-h-[52dvh]"
        />
        {content ? (
          <div className="hidden min-w-0 lg:block">
            <MarketingPreview {...content} compact />
          </div>
        ) : null}
      </div>
    </ConfirmActionModal>
  );
}
