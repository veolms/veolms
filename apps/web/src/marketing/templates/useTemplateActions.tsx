import type { MarketingEmailTemplateSummary } from "@veolms/contracts";
import { useState } from "react";

import { ConfirmDeleteModal } from "../../ConfirmDeleteModal";
import { getApiError } from "../../lib/api-error";
import type { NavigateTo } from "../../routing/navigation";
import {
  useCreateEmailTemplate,
  useDeleteEmailTemplate,
} from "../../services/marketing";
import { emailTemplatePath } from "../marketingHelpers";

type Named = Pick<MarketingEmailTemplateSummary, "id" | "name">;

/** Duplicate and delete, the same from the list and from a template's page. */
export function useTemplateActions({
  onNavigatePage,
  setNotice,
  onDeleted,
}: {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
  onDeleted?: () => void;
}) {
  const create = useCreateEmailTemplate();
  const remove = useDeleteEmailTemplate();
  const [deleting, setDeleting] = useState<Named | null>(null);
  const failed = (error: unknown) => setNotice?.(getApiError(error).message);
  return {
    isDuplicating: create.isPending,
    duplicate: (template: Named) =>
      create.mutate(
        { from: { type: "template", id: template.id } },
        {
          onSuccess: (copy) => onNavigatePage?.(emailTemplatePath(copy.id)),
          onError: failed,
        },
      ),
    askDelete: setDeleting,
    dialogs: (
      <ConfirmDeleteModal
        isOpen={deleting !== null}
        title="Delete this template?"
        message="Campaigns and automations that use it keep their own copy."
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (!target) return;
          remove.mutate(target.id, {
            onSuccess: () => {
              setNotice?.(`Deleted “${target.name}”.`);
              onDeleted?.();
            },
            onError: failed,
          });
        }}
      />
    ),
  };
}
