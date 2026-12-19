import { getApiError } from "../../lib/api-error";
import { useOpenVeoAgent, useVeoAgentInfo } from "../../services/veo-agent";
import { ChatAvatar } from "../ChatAvatar";

/**
 * A row at the top of Chats for the VeoLMS Agent until its chat is open and
 * has messages. Anyone signed in may use it; one tap opens the chat.
 */
export function VeoAgentStartRow({
  listedRoomIds,
  onOpen,
  onError,
}: {
  /** Chats in the list: a chat with no messages yet is not among them. */
  listedRoomIds: ReadonlySet<string>;
  onOpen: (roomId: string) => void;
  onError: (message: string) => void;
}) {
  const info = useVeoAgentInfo();
  const open = useOpenVeoAgent();
  if (!info.data?.available) return null;
  const roomId = info.data.roomId;
  if (roomId && listedRoomIds.has(roomId)) return null;
  return (
    <button
      type="button"
      disabled={open.isPending}
      onClick={() =>
        roomId
          ? onOpen(roomId)
          : open.mutate(undefined, {
              onSuccess: (result) => onOpen(result.roomId),
              onError: (error) => onError(getApiError(error).message),
            })
      }
      className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-2.5 text-left text-(--text) hover:bg-(--chat-hover) disabled:cursor-default"
    >
      <ChatAvatar name="VeoLMS Agent" assistant />
      <span className="min-w-0">
        <span className="block truncate text-[0.98rem]">VeoLMS Agent</span>
        <span className="block truncate text-[0.8rem] text-(--muted)">
          {info.data.canMakeTasks
            ? "Make tasks and support tickets · tap to start"
            : "Report a problem or share feedback · tap to start"}
        </span>
      </span>
    </button>
  );
}
