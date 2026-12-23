import type { MarketingEmailContent } from "@veolms/contracts";
import { FloppyDiskIcon as Save } from "@phosphor-icons/react/FloppyDisk";
import { LayoutIcon as Layout } from "@phosphor-icons/react/Layout";
import { useState } from "react";

import { Button } from "../../components/Button";
import type { NavigateTo } from "../../routing/navigation";
import { EMAIL_TEMPLATES_PATH } from "../marketingHelpers";
import { EmailTemplateDialog } from "./EmailTemplateDialog";
import { SaveTemplateDialog } from "./SaveTemplateDialog";

/** In an email being written: start from a template, or keep it as one. */
export function EmailTemplateTools({
  emailId,
  emailName,
  onUse,
  beforeSave,
  onNavigatePage,
  setNotice,
}: {
  emailId: string;
  emailName: string;
  onUse: (content: MarketingEmailContent) => void;
  beforeSave: () => Promise<unknown>;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const [open, setOpen] = useState<"use" | "save" | null>(null);
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="helper" onClick={() => setOpen("use")}>
        <Layout size={16} />
        Use a template
      </Button>
      <Button variant="helper" onClick={() => setOpen("save")}>
        <Save size={16} />
        Save as template
      </Button>
      {open === "use" ? (
        <EmailTemplateDialog
          title="Use a template"
          description="It replaces what is written now."
          confirmLabel="Use template"
          onClose={() => setOpen(null)}
          onManage={() => {
            setOpen(null);
            // After the dialog's Back entry is gone.
            window.setTimeout(() => onNavigatePage?.(EMAIL_TEMPLATES_PATH), 50);
          }}
          onPick={(_choice, { subject, preheader, blocks, design }) => {
            onUse({ subject, preheader, blocks, design });
            setOpen(null);
          }}
        />
      ) : null}
      {open === "save" ? (
        <SaveTemplateDialog
          emailId={emailId}
          suggestedName={emailName}
          beforeSave={beforeSave}
          onClose={() => setOpen(null)}
          onSaved={(name) => {
            setOpen(null);
            setNotice?.(`Saved the template “${name}”.`);
          }}
        />
      ) : null}
    </div>
  );
}
