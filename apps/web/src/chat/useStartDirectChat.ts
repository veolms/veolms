import type {
  ChatPersonCardResponse,
  PublicProfileResponse,
} from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { getApiError } from "../lib/api-error";
import type { NavigateTo } from "../routing/navigation";
import { useCurrentUser } from "../services/auth/auth.queries";
import { authKeys } from "../services/auth/auth.keys";
import { authService } from "../services/auth/auth.service";
import { useStartDirect } from "../services/chat/chat.mutations";
import { useChatPersonCard } from "../services/chat/chat.queries";

/** Human-readable explanation when a direct chat cannot be opened. */
export const DIRECT_BLOCKED_REASON: Record<
  NonNullable<ChatPersonCardResponse["messageBlocked"]>,
  string
> = {
  self: "",
  deleted: "This account was deleted.",
  blocked:
    "You can’t message each other while one of you has blocked the other.",
  staffFirst: "Instructors and admins write first; you can reply once they do.",
  notAllowed: "Private chats with this person aren’t allowed here.",
};

interface UseStartDirectChatOptions {
  /** Navigate using academy shell router (preserves origin history) when available. */
  onNavigatePage?: NavigateTo | null;
  /** Inside the chat workspace, select an opened room directly. */
  onOpenChat?: (roomId: string) => void;
  /** Report a blocked reason or API failure. */
  onError?: (message: string) => void;
}

/**
 * Starts or opens a direct message conversation by user ID or public username
 * and redirects to `/chat/:roomId`.
 */
export function useStartDirectChat({
  onNavigatePage,
  onOpenChat,
  onError,
}: UseStartDirectChatOptions = {}) {
  const queryClient = useQueryClient();
  const routerNavigate = useNavigate();
  const startDirect = useStartDirect();
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  const goToRoom = useCallback(
    (roomId: string, leave?: (then: () => void) => void) => {
      const navigateToRoom = () => {
        if (onOpenChat) {
          onOpenChat(roomId);
          return;
        }
        const target = `/chat/${roomId}`;
        if (onNavigatePage) {
          onNavigatePage(target);
          return;
        }
        routerNavigate(target);
      };
      if (leave) {
        leave(navigateToRoom);
        return;
      }
      navigateToRoom();
    },
    [onNavigatePage, onOpenChat, routerNavigate],
  );

  const openDirectByUserId = useCallback(
    async (
      userId: string,
      options?: {
        directRoomId?: string | null;
        leave?: (then: () => void) => void;
      },
    ) => {
      if (options?.directRoomId) {
        goToRoom(options.directRoomId, options.leave);
        return;
      }
      setResolvingKey(userId);
      try {
        const { room } = await startDirect.mutateAsync(userId);
        goToRoom(room.id, options?.leave);
      } catch (error) {
        onError?.(getApiError(error).message);
      } finally {
        setResolvingKey((current) => (current === userId ? null : current));
      }
    },
    [goToRoom, onError, startDirect],
  );

  const openDirectByUsername = useCallback(
    async (
      username: string,
      options?: {
        leave?: (then: () => void) => void;
      },
    ) => {
      const normalized = username.trim().replace(/^@+/, "").toLowerCase();
      if (!normalized) return;
      setResolvingKey(normalized);
      try {
        const profile = await queryClient.ensureQueryData({
          queryKey: authKeys.publicProfile(normalized),
          queryFn: () => authService.getPublicProfile(normalized),
          staleTime: 60_000,
        });
        if (!profile.id) {
          onError?.("Could not resolve this user's ID to start a chat.");
          return;
        }
        const { room } = await startDirect.mutateAsync(profile.id);
        goToRoom(room.id, options?.leave);
      } catch (error) {
        onError?.(getApiError(error).message);
      } finally {
        setResolvingKey((current) => (current === normalized ? null : current));
      }
    },
    [goToRoom, onError, queryClient, startDirect],
  );

  return {
    openDirectByUserId,
    openDirectByUsername,
    isPending: startDirect.isPending || resolvingKey !== null,
    pendingKey: resolvingKey,
  };
}

/**
 * Resolves direct-message eligibility and action state for a public profile
 * card (shared by the discussion profile preview and the full profile page).
 */
export function useProfileDirectMessage({
  profileId,
  onNavigatePage,
}: {
  profileId?: string | null;
  onNavigatePage?: NavigateTo | null;
}) {
  const { data: currentUser } = useCurrentUser();
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    setHint(null);
  }, [profileId]);

  const canMessage = Boolean(
    currentUser && profileId && currentUser.id !== profileId,
  );
  const personCard = useChatPersonCard(canMessage ? profileId! : null);
  const { openDirectByUserId, isPending } = useStartDirectChat({
    onNavigatePage,
    onError: setHint,
  });

  const blockedMessage =
    personCard.data?.messageBlocked && !personCard.data?.directRoomId
      ? DIRECT_BLOCKED_REASON[personCard.data.messageBlocked]
      : null;

  const startChat = useCallback(
    (leave?: (then: () => void) => void) => {
      if (!profileId || !canMessage) return;
      if (blockedMessage) {
        setHint(blockedMessage);
        return;
      }
      setHint(null);
      void openDirectByUserId(profileId, {
        directRoomId: personCard.data?.directRoomId ?? null,
        leave,
      });
    },
    [
      blockedMessage,
      canMessage,
      openDirectByUserId,
      personCard.data?.directRoomId,
      profileId,
    ],
  );

  return {
    canMessage,
    blockedMessage,
    hint,
    isPending,
    startChat,
  };
}
