import { useBrand } from "../store/academyBrand";
import { AtIcon as At } from "@phosphor-icons/react/At";
import { ChatCircleTextIcon as ChatCircleText } from "@phosphor-icons/react/ChatCircleText";
import { ProhibitIcon as Prohibit } from "@phosphor-icons/react/Prohibit";
import { UserCircleIcon as UserCircle } from "@phosphor-icons/react/UserCircle";
import type { ChatPersonCardResponse } from "@veolms/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";

import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import { screenBox } from "../shell/readAppInsets";
import { useAppInsetsKey } from "../shell/useScreenEdgePadding";
import { useModalLayer } from "../components/layers/useModalLayer";
import { getPublicProfilePath } from "../profiles/ProfileLink";
import { useAssistantInfo } from "../services/assistant";
import { useBlockUser, useChatPersonCard } from "../services/chat";
import { askFirst } from "../shell/askFirst";
import { blockQuestion } from "./chatQuestions";
import { ChatAvatar } from "./ChatAvatar";
import { ChatIconTheme } from "./ChatControls";
import { teamBadge } from "../team/teamBadge";
import { roomAvatarUrl } from "./chatIcon";
import { CHAT_THEME } from "./chatTheme";
import { PersonTitleEditor } from "./PersonTitleEditor";
import { useSwipeDownToClose } from "./useSwipeDownToClose";
import {
  DIRECT_BLOCKED_REASON,
  type DraftChatPerson,
} from "./useStartDirectChat";

export interface CardPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** Known up front for message senders, so Profile is live at once. */
  username?: string | null;
  role?: string;
  /** A team member's own badge ("Lead Engineer"). */
  title?: string | null;
}

const CARD_WIDTH = 304;

/**
 * WhatsApp's contact pop-up, with Telegram's extras: tapping a name, a
 * picture or an @mention shows who it is, with Message, Mention and View
 * profile, and the groups you share. Beside the name on a wide screen, a
 * sheet from the bottom on a phone. Esc, Back or a tap outside closes it.
 */
export function PersonCard({
  person,
  anchor,
  viewerId,
  onMention,
  onOpenChat,
  onMessagePerson,
  onClose,
  onToast,
}: {
  person: CardPerson;
  anchor: HTMLElement | null;
  viewerId: string | null;
  /** Put "@name" in the message being written (groups only). */
  onMention?: (person: CardPerson) => void;
  onOpenChat: (roomId: string) => void;
  /** Message without a known chat: a draft chat with them, at once. */
  onMessagePerson: (person: DraftChatPerson) => void;
  onClose: () => void;
  onToast: (message: string) => void;
}) {
  useBrand();
  const navigate = useNavigate();
  const card = useChatPersonCard(person.id);
  const assistant = useAssistantInfo(Boolean(person.id));
  const block = useBlockUser();
  const boxRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [sheet, setSheet] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 640,
  );
  const dismissThen = useModalLayer(boxRef, onClose);
  useSwipeDownToClose({
    sheetRef: boxRef,
    backdropRef,
    backdropAlpha: 0.45,
    enabled: sheet,
    onClose,
  });

  // Placed again when the insets change (the phone is turned) while open,
  // and once more after it turns from the bottom sheet into the card, so it
  // is measured at the card's own height.
  const insetsKey = useAppInsetsKey();
  // Beside the name: right of it when there is room, else left; kept on screen.
  useLayoutEffect(() => {
    const narrow = window.innerWidth < 640;
    setSheet(narrow);
    if (narrow || !anchor || !boxRef.current) return;
    const at = anchor.getBoundingClientRect();
    const height = boxRef.current.offsetHeight;
    // 8 px from the window's edges and clear of the safe areas.
    const box = screenBox(8);
    let left = at.right + 8;
    if (left + CARD_WIDTH > box.right) left = at.left - CARD_WIDTH - 8;
    if (left < box.left) left = Math.min(at.left, box.right - CARD_WIDTH);
    const top = Math.max(box.top, Math.min(at.top - 12, box.bottom - height));
    setPlace({ left: Math.max(box.left, left), top });
  }, [anchor, card.data, insetsKey, sheet]);

  const data = card.data;
  const shown = data?.person ?? person;
  const self = person.id === viewerId;
  const isAssistant =
    Boolean(assistant.data?.assistant?.userId) &&
    shown.id === assistant.data?.assistant?.userId;
  // A title saved from this card shows at once (the message stays as sent).
  const [title, setTitle] = useState(person.title ?? null);
  const role =
    teamBadge(person.role, title) ?? (isAssistant ? "Assistant" : undefined);
  // The card's answer wins once in, even "none" (a deleted account).
  const username = data ? data.person.username : person.username;
  const profilePath = getPublicProfilePath(username);
  const blockedReason = data?.messageBlocked ?? null;

  function message() {
    if (data?.directRoomId) {
      const roomId = data.directRoomId;
      dismissThen(() => onOpenChat(roomId));
      return;
    }
    const { id, name, avatarUrl } = shown;
    dismissThen(() => onMessagePerson({ id, name, avatarUrl }));
  }

  const action =
    "flex flex-1 cursor-pointer flex-col items-center gap-1 rounded-xl border border-solid border-(--chat-line) bg-transparent px-2 py-2.5 text-[0.78rem] font-medium text-(--accent-ink) hover:bg-(--chat-hover) disabled:cursor-not-allowed disabled:opacity-45";

  return createPortal(
    <ChatIconTheme>
      <div
        ref={backdropRef}
        className={cn(
          CHAT_THEME,
          "fixed inset-0 z-250",
          sheet && "flex items-end bg-black/45",
        )}
        onClick={onClose}
      >
        <div
          ref={boxRef}
          role="dialog"
          aria-modal="true"
          aria-label={shown.name}
          tabIndex={-1}
          onClick={(event) => event.stopPropagation()}
          style={
            sheet
              ? undefined
              : {
                  width: CARD_WIDTH,
                  left: place?.left ?? -9999,
                  top: place?.top ?? 0,
                }
          }
          className={cn(
            "overflow-hidden bg-(--chat-panel) text-(--text) outline-none shadow-[0_18px_50px_rgb(0_0_0/0.45)]",
            sheet
              ? "max-h-[85vh] w-full overflow-y-auto overscroll-contain rounded-t-2xl pb-(--app-inset-bottom)"
              : "fixed max-h-[80vh] overflow-y-auto rounded-2xl border border-solid border-(--chat-line)",
          )}
        >
          {sheet ? (
            <div
              className="mx-auto mt-2 h-1 w-10 rounded-full bg-(--chat-line-strong)"
              aria-hidden="true"
            />
          ) : null}
          <div className="flex flex-col items-center px-5 pt-5 pb-3 text-center">
            <ChatAvatar
              name={shown.name}
              url={shown.avatarUrl}
              assistant={isAssistant}
              size="xl"
              className="size-20 text-[1.6rem]"
            />
            <span className="mt-3 block max-w-full truncate text-[1.08rem] font-semibold">
              {self ? `${shown.name} (You)` : shown.name}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[0.8rem] text-(--muted)">
              {username ? <span>@{username}</span> : null}
              {role ? (
                <span className="rounded-full bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] px-2 py-px text-[0.7rem] font-semibold text-(--accent-ink)">
                  {role}
                </span>
              ) : null}
            </span>
            <PersonTitleEditor
              userId={person.id}
              role={person.role}
              title={title}
              onSaved={setTitle}
              onToast={onToast}
            />
          </div>

          <div className="flex gap-2 px-4 pb-3">
            {!self ? (
              <button
                type="button"
                className={action}
                onClick={message}
                disabled={blockedReason !== null && !data?.directRoomId}
                title={
                  blockedReason
                    ? DIRECT_BLOCKED_REASON[blockedReason]
                    : undefined
                }
              >
                <ChatCircleText size={22} aria-hidden="true" />
                Message
              </button>
            ) : null}
            {onMention && !self ? (
              <button
                type="button"
                className={action}
                onClick={() => {
                  onClose();
                  onMention(person);
                }}
              >
                <At size={22} aria-hidden="true" />
                Mention
              </button>
            ) : null}
            {/* Always drawn so the row never jumps; off until a username is known. */}
            <button
              type="button"
              className={action}
              disabled={!profilePath}
              onClick={() => {
                if (profilePath) dismissThen(() => navigate(profilePath));
              }}
            >
              <UserCircle size={22} aria-hidden="true" />
              Profile
            </button>
          </div>

          {blockedReason && blockedReason !== "self" && !data?.directRoomId ? (
            <p className="m-0 px-5 pb-3 text-center text-[0.76rem] leading-snug text-(--muted)">
              {DIRECT_BLOCKED_REASON[blockedReason]}
            </p>
          ) : null}

          {card.isLoading ? (
            <div className="space-y-2 px-5 pb-5" aria-hidden="true">
              <div className="h-3 w-32 animate-pulse rounded bg-(--chat-line)" />
              <div className="h-9 animate-pulse rounded-lg bg-(--chat-line)" />
            </div>
          ) : null}

          {data && data.commonGroups.length > 0 ? (
            <div className="border-t border-solid border-(--chat-line) pt-2 pb-2">
              <p className="m-0 px-5 pb-1 text-[0.76rem] font-medium text-(--muted)">
                {self
                  ? "Your groups"
                  : `${data.commonGroups.length} group${data.commonGroups.length === 1 ? "" : "s"} in common`}
              </p>
              <ul className="m-0 list-none p-0">
                {data.commonGroups.slice(0, 6).map((group) => (
                  <li key={group.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenChat(group.id);
                      }}
                      className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-5 py-1.5 text-left text-(--text) hover:bg-(--chat-hover)"
                    >
                      <ChatAvatar
                        name={group.title}
                        url={roomAvatarUrl({
                          kind: "course",
                          peer: null,
                          iconUrl: group.iconUrl,
                          iconDirectUrl: group.iconDirectUrl,
                        })}
                        group
                        size="sm"
                      />
                      <span className="min-w-0 flex-1 truncate text-[0.86rem]">
                        {group.title}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {data && !self && data.messageBlocked !== "deleted" ? (
            <div className="border-t border-solid border-(--chat-line)">
              <button
                type="button"
                disabled={block.isPending}
                onClick={() => {
                  const blocked = !data.blockedByMe;
                  // mutateAsync: it still answers after the card has closed.
                  const set = () =>
                    void block.mutateAsync({ userId: person.id, blocked }).then(
                      () =>
                        onToast(
                          `${shown.name} ${blocked ? "blocked" : "unblocked"}`,
                        ),
                      (error) => onToast(getApiError(error).message),
                    );
                  if (!blocked) set();
                  else
                    dismissThen(() => askFirst(blockQuestion(shown.name), set));
                }}
                className="flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-5 py-3 text-left text-[0.86rem] text-red-500 hover:bg-(--chat-hover)"
              >
                <Prohibit size={20} aria-hidden="true" />
                {data.blockedByMe ? "Unblock" : "Block"} {shown.name}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </ChatIconTheme>,
    document.body,
  );
}
