import type { WhatsAppTemplateDetail } from "@veolms/contracts";
import { useState } from "react";
import { useLocation } from "react-router";

import { Button } from "../../../components/Button";
import { CenteredLoadingSpinner } from "../../../components/LoadingSpinner";
import { useWhatsAppTemplate } from "../../../services/whatsapp-marketing";
import { WhatsAppTemplateEditor } from "../editor/WhatsAppTemplateEditor";
import { canEditTemplate } from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import { LoadFailed } from "../../marketingUi";
import { templatesListPath } from "./listAddress";
import { WhatsAppTemplateDetails } from "./WhatsAppTemplateDetails";

/** A draft, or "Edit", opens the editor; anything else its own page. */
function Loaded({
  template,
  edit,
  ...props
}: WhatsAppScreenProps & {
  template: WhatsAppTemplateDetail;
  edit: boolean;
}) {
  // Decided once, so submitting a draft doesn't swap the page under it.
  const [editing] = useState(
    () => canEditTemplate(template) && (edit || template.status === "draft"),
  );
  return editing ? (
    <WhatsAppTemplateEditor template={template} {...props} />
  ) : (
    <WhatsAppTemplateDetails template={template} {...props} />
  );
}

export function WhatsAppTemplateScreen({
  id,
  ...props
}: WhatsAppScreenProps & { id: string }) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const edit = params.has("edit");
  const query = useWhatsAppTemplate(id, params.has("deleted"));
  // Writing starts from the current copy, not one kept from an earlier visit.
  const current = query.isFetchedAfterMount;
  const opensEditor =
    query.data &&
    canEditTemplate(query.data) &&
    (edit || query.data.status === "draft");
  if (query.data && (current || !opensEditor)) {
    return (
      <Loaded
        key={`${id}${search}`}
        template={query.data}
        edit={edit}
        {...props}
      />
    );
  }
  if (query.isPending || query.data) {
    return (
      <CenteredLoadingSpinner
        label="Loading template"
        className="min-h-52 py-24"
      />
    );
  }
  return (
    <main className="grid justify-items-center gap-2 py-10">
      {query.error.status === 404 ? (
        <p className="m-0 text-sm text-(--muted)">
          This template was not found. It may have been deleted.
        </p>
      ) : (
        <LoadFailed
          text="The template couldn’t load."
          onRetry={() => void query.refetch()}
        />
      )}
      <Button
        variant="quiet"
        onClick={() => props.onNavigatePage?.(templatesListPath())}
      >
        Back to templates
      </Button>
    </main>
  );
}
