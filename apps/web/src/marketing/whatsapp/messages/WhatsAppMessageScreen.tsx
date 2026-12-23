import { Button } from "../../../components/Button";
import { CenteredLoadingSpinner } from "../../../components/LoadingSpinner";
import { useWhatsAppCampaign } from "../../../services/whatsapp-marketing";
import { WHATSAPP_PATH } from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import { LoadFailed } from "../whatsappUi";
import { WhatsAppMessageEditor } from "./WhatsAppMessageEditor";
import { WhatsAppReport } from "./WhatsAppReport";

export function WhatsAppMessageScreen({
  id,
  ...props
}: WhatsAppScreenProps & { id: string }) {
  const query = useWhatsAppCampaign(id);
  const message = query.data;
  if (message) {
    return message.status === "draft" || message.status === "scheduled" ? (
      <WhatsAppMessageEditor key={message.id} message={message} {...props} />
    ) : (
      <WhatsAppReport key={message.id} message={message} {...props} />
    );
  }
  if (query.isPending) {
    return (
      <CenteredLoadingSpinner
        label="Loading message"
        className="min-h-52 py-24"
      />
    );
  }
  return (
    <main className="grid justify-items-center gap-2 py-10">
      {query.error.status === 404 ? (
        <p className="m-0 text-sm text-(--muted)">
          This message was not found. It may have been deleted.
        </p>
      ) : (
        <LoadFailed
          text="The message couldn’t load."
          onRetry={() => void query.refetch()}
        />
      )}
      <Button
        variant="quiet"
        onClick={() => props.onNavigatePage?.(WHATSAPP_PATH)}
      >
        Back to messages
      </Button>
    </main>
  );
}
