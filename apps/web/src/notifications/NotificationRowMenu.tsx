import { Menu } from "@base-ui/react/menu";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../components/ui/dropdown-menu";
import type { NotificationItem } from "./notificationsData";

/** Ties each row's dots to the list's one menu. */
export const createNotificationRowMenu = () => Menu.createHandle();
export type NotificationRowMenuHandle = ReturnType<
  typeof createNotificationRowMenu
>;

/**
 * The options of whichever row's dots were pressed. One menu for the whole
 * list: with a menu of its own in every row, 100 rows took about half as
 * long again to open.
 */
export function NotificationRowMenu({
  handle,
  onOpenRow,
  onMarkRead,
  onMarkUnread,
  onDelete,
}: {
  handle: NotificationRowMenuHandle;
  /** The row whose menu is open, or null: the row stays highlighted. */
  onOpenRow: (id: string | null) => void;
  onMarkRead: (id: string) => void;
  onMarkUnread: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <DropdownMenu
      handle={handle}
      onOpenChange={(open, { trigger }) =>
        onOpenRow(open ? (trigger?.closest("article")?.id ?? null) : null)
      }
    >
      {({ payload }) => {
        // Set by the dots that opened the menu.
        const notification = payload as NotificationItem | undefined;
        if (!notification) return null;
        return (
          <DropdownMenuContent align="end" className="w-48 min-w-0">
            <DropdownMenuItem
              onClick={() =>
                notification.isRead
                  ? onMarkUnread(notification.id)
                  : onMarkRead(notification.id)
              }
            >
              {notification.isRead ? (
                <EnvelopeSimple size={18} />
              ) : (
                <Check size={18} />
              )}
              {notification.isRead ? "Mark as unread" : "Mark as read"}
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-(--danger)"
              onClick={() => onDelete(notification.id)}
            >
              <Trash size={18} />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        );
      }}
    </DropdownMenu>
  );
}
