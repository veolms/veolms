import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { WebhooksLogoIcon as WebhooksLogo } from "@phosphor-icons/react/WebhooksLogo";
import { WEBHOOK_ENDPOINT_LIMIT } from "@veolms/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";

import { fullId } from "../../components/addressIds";
import { Button } from "../../components/Button";
import {
  ElevatedCard,
  elevatedCardClasses,
} from "../../components/ElevatedCard";
import { LoadError } from "../../components/LoadError";
import { InPanelSlot } from "../../components/PanelSlot";
import { SidePanel, SidePanelHeader } from "../../components/SidePanel";
import { usePanelItem } from "../../components/usePanelItem";
import { RowsSkeleton } from "../../marketing/MarketingSkeletons";
import { beneathBackEntry } from "../../navigation/useBackDismiss";
import { useDeleteWebhook, useWebhooks } from "../../services/webhooks";
import { useWebhookSwitch } from "./TurnOnWebhookModal";
import { WebhookDetailsPanel } from "./WebhookDetailsPanel";
import { WebhookForm } from "./WebhookForm";
import { WebhooksList } from "./WebhooksList";
import { WEBHOOKS_GUIDE_URL } from "./webhookWords";

/** The address says which webhook is open (`?webhook=<id>`, or `new`). */
const PARAM = "webhook";
const NEW = "new";
/** And which of its messages (`&message=<id>`). */
const MESSAGE = "message";

/**
 * Platform > Webhooks: tell Zapier, Pabbly Connect, Make, n8n or an own
 * server what happens here (docs/webhooks.md). A webhook's details and the
 * form open in the side panel, as links do. For `webhook.manage`.
 */
export function PlatformWebhooksTab({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const query = useWebhooks();
  const webhooks = query.data?.webhooks ?? [];
  const panel = usePanelItem(PARAM, webhooks, (webhook) => webhook.id);
  const [searchParams] = useSearchParams();
  const named = searchParams.get(PARAM);
  const opened = named && fullId(named);
  const isNew = opened === NEW;
  const message = searchParams.get(MESSAGE);
  /** What is open now, for what finishes after it was asked for. */
  const openedRef = useRef(opened);
  useLayoutEffect(() => {
    openedRef.current = opened;
  }, [opened]);
  const [newSecret, setNewSecret] = useState<{
    webhookId: string;
    secret: string;
  } | null>(null);
  const remove = useDeleteWebhook();
  const power = useWebhookSwitch((message) => setNotice?.(message));

  // Over the page the panel has a Back entry: the address changes beneath it.
  const putAway = () => panel.open(null, { [MESSAGE]: null });
  const close = () => beneathBackEntry(putAway);
  const addButton = (
    <Button
      className="h-10 shrink-0 gap-1.5 rounded-[10px] px-4 text-sm font-semibold"
      disabled={webhooks.length >= WEBHOOK_ENDPOINT_LIMIT}
      onClick={() => panel.open(NEW)}
    >
      <Plus size={16} weight="bold" aria-hidden />
      Add webhook
    </Button>
  );
  const guide = (
    <a
      href={WEBHOOKS_GUIDE_URL}
      target="_blank"
      rel="noreferrer"
      className="font-semibold text-(--accent-ink,var(--accent))"
    >
      How to connect each tool
    </a>
  );

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>Webhooks</h2>
          <p>
            Tell Zapier, Pabbly Connect, Make or n8n when something happens
            here, such as a new student or a payment, and let it do the rest.{" "}
            {guide}
          </p>
        </div>
        {webhooks.length > 0 && addButton}
      </header>

      {query.data && !query.data.enabled && (
        <ElevatedCard as="p" className="p-4 text-sm text-(--text-secondary)">
          Sending is switched off on this server, so nothing goes out. Whoever
          runs the server can switch it on.
        </ElevatedCard>
      )}

      {query.data ? (
        webhooks.length > 0 ? (
          <WebhooksList
            webhooks={webhooks}
            openId={panel.item?.id ?? null}
            busyId={power.pendingId}
            onOpen={(webhook) => panel.open(webhook.id, { [MESSAGE]: null })}
            onSwitch={power.set}
          />
        ) : (
          <ElevatedCard
            as="div"
            className="flex flex-col items-center gap-3 px-6 py-10 text-center"
          >
            <WebhooksLogo
              size={32}
              weight="duotone"
              className="text-(--accent-ink,var(--accent))"
              aria-hidden
            />
            <p className="m-0 max-w-md text-sm leading-6 text-(--muted)">
              No webhooks yet. Add one to send each new student to a sheet, a
              WhatsApp message or your email list, without doing it by hand.
            </p>
            {addButton}
          </ElevatedCard>
        )
      ) : query.isError ? (
        <LoadError
          subject="your webhooks"
          message="They still work. Check your connection and try again."
          error={query.error}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <div className={elevatedCardClasses}>
          <RowsSkeleton label="Loading webhooks" />
        </div>
      )}

      {power.question}

      <InPanelSlot>
        <SidePanel
          {...panel.props}
          onClose={putAway}
          itemId={isNew ? NEW : panel.props.itemId}
          step={isNew ? undefined : panel.props.step}
          noun="webhook"
          storageKey="veolms-webhook-panel-width"
        >
          {isNew ? (
            <>
              <SidePanelHeader title="New webhook" />
              <WebhookForm
                onCancel={close}
                onSaved={(saved) => {
                  if ("secret" in saved) {
                    setNewSecret({
                      webhookId: saved.id,
                      secret: saved.secret,
                    });
                  }
                  // Another one may have been opened meanwhile.
                  if (openedRef.current !== NEW) return;
                  beneathBackEntry(() => panel.open(saved.id));
                }}
              />
            </>
          ) : panel.item ? (
            <WebhookDetailsPanel
              key={panel.item.id}
              webhook={panel.item}
              newSecret={
                newSecret?.webhookId === panel.item.id ? newSecret.secret : null
              }
              onNewSecret={(secret) =>
                setNewSecret(
                  secret && panel.item
                    ? { webhookId: panel.item.id, secret }
                    : null,
                )
              }
              power={power}
              remove={remove}
              messageId={message && fullId(message)}
              onOpenMessage={(id) => {
                const { id: webhookId } = panel.item!;
                beneathBackEntry(() =>
                  panel.open(webhookId, { [MESSAGE]: id }),
                );
              }}
              setNotice={setNotice}
              onDeleted={(id) => {
                if (openedRef.current === id) close();
              }}
            />
          ) : null}
        </SidePanel>
      </InPanelSlot>
    </div>
  );
}
