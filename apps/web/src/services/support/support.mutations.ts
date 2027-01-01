import {
  useMutation,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import type {
  CreateSupportMessageRequest,
  CreateSupportTicketRequest,
  CreateSupportTicketResponse,
  SupportAdminListResponse,
  SupportRoutesResponse,
  SupportTicketCategory,
  SupportTicketDetail,
  UpdateSupportRouteRequest,
  UpdateSupportTicketRequest,
  UpdateSupportTicketResponse,
} from "@veolms/contracts";
import { useCallback } from "react";

import type { ApiError } from "../../lib/api-error";
import { nowOrNever, refuseOffline } from "../../lib/nowOrNever";
import { useAuthStore } from "../../store/auth.store";
import { taskKeys } from "../tasks/tasks.keys";
import { supportKeys, type SupportAdminFilters } from "./support.keys";
import { supportService } from "./support.service";

export function useCreateSupportTicket() {
  const queryClient = useQueryClient();
  return useMutation<
    CreateSupportTicketResponse,
    ApiError,
    CreateSupportTicketRequest
  >({
    ...nowOrNever(supportService.createTicket),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: supportKeys.all });
    },
  });
}

/** After a reply or a status change: the ticket as the server now has it. */
function useStoreTicket() {
  const queryClient = useQueryClient();
  const account = useAuthStore((state) => state.user?.id) ?? "";
  return (ticket: SupportTicketDetail) => {
    queryClient.setQueryData(
      [...supportKeys.ticket(ticket.id, ticket.viewerIsStaff), account],
      ticket,
    );
    void queryClient.invalidateQueries({ queryKey: supportKeys.mine() });
    void queryClient.invalidateQueries({ queryKey: supportKeys.staffLists() });
    void queryClient.invalidateQueries({ queryKey: supportKeys.staffStats() });
  };
}

export function usePostSupportMessage(ticketId: string, asStaff = false) {
  const queryClient = useQueryClient();
  const storeTicket = useStoreTicket();
  return useMutation<
    SupportTicketDetail,
    ApiError,
    CreateSupportMessageRequest
  >({
    ...nowOrNever((body) =>
      supportService.postMessage(ticketId, body, asStaff),
    ),
    onSuccess: storeTicket,
    onSettled: (_ticket, error, { repeatIds }) => {
      if (!repeatIds?.length && !error) return;
      // The other reports of the row may be kept, as they were before.
      void queryClient.invalidateQueries({
        queryKey: [...supportKeys.all, "ticket"],
      });
      // Refused as it has changed: sent again, it goes by what is so now.
      if (error)
        void queryClient.invalidateQueries({
          queryKey: supportKeys.staffLists(),
        });
    },
  });
}

/**
 * Status, assignee, priority or category, from a row or the open report.
 * Resolves once the list is up to date, so the page can say when the row
 * left it.
 */
export function useChangeSupportRow() {
  const queryClient = useQueryClient();
  const account = useAuthStore((state) => state.user?.id) ?? "";
  const refresh = async () => {
    for (const queryKey of [
      // The other reports of the row may be open or kept too.
      [...supportKeys.all, "ticket"],
      supportKeys.staffStats(),
      supportKeys.team(),
    ])
      void queryClient.invalidateQueries({ queryKey });
    await queryClient.invalidateQueries({ queryKey: supportKeys.staffLists() });
  };
  /**
   * Read from what was loaded: the page itself is drawn a moment later. Null
   * when the list could not be loaded again, so nobody knows.
   */
  const isListed = useCallback(
    (filters: SupportAdminFilters, ticketId: string): boolean | null => {
      const list = queryClient.getQueryState<
        InfiniteData<SupportAdminListResponse>
      >([...supportKeys.staffList(filters), account]);
      if (list?.isInvalidated || list?.status === "error") return null;
      return Boolean(
        list?.data?.pages.some((page) =>
          page.tickets.some(
            (ticket) =>
              ticket.id === ticketId ||
              ticket.repeats?.some((repeat) => repeat.id === ticketId),
          ),
        ),
      );
    },
    [queryClient, account],
  );
  const change = useMutation<
    UpdateSupportTicketResponse,
    ApiError,
    { ticketId: string; body: UpdateSupportTicketRequest }
  >({
    ...nowOrNever(({ ticketId, body }) =>
      supportService.updateTicket(ticketId, body),
    ),
    onSuccess: (ticket) => {
      const key = [...supportKeys.ticket(ticket.id, true), account];
      // Shown at once where it is open; one never opened is not kept.
      if (queryClient.getQueryData(key)) queryClient.setQueryData(key, ticket);
    },
    onSettled: refresh,
  });
  return {
    changeRow: change.mutateAsync,
    changing: change.isPending,
    isListed,
  };
}

export type SupportMessageAction =
  | { type: "edit"; messageId: string; content: string }
  | { type: "pin"; messageId: string; pinned: boolean }
  | { type: "delete"; messageId: string };

/** Edit or delete a staff message (reply or note), or pin a note. */
export function useSupportMessageAction(ticketId: string) {
  const storeTicket = useStoreTicket();
  return useMutation<SupportTicketDetail, ApiError, SupportMessageAction>({
    ...nowOrNever((action) =>
      action.type === "edit"
        ? supportService.editMessage(ticketId, action.messageId, action.content)
        : action.type === "pin"
          ? supportService.pinNote(ticketId, action.messageId, action.pinned)
          : supportService.deleteMessage(ticketId, action.messageId),
    ),
    onSuccess: storeTicket,
  });
}

/** A second press, or a colleague's, answers the task that is there. */
export function useMakeDeveloperTask(ticketId: string) {
  const queryClient = useQueryClient();
  const storeTicket = useStoreTicket();
  return useMutation<SupportTicketDetail, ApiError, void>({
    mutationFn: () => supportService.makeDeveloperTask(ticketId),
    onSuccess: (ticket) => {
      storeTicket(ticket);
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
    },
  });
}

export function useSetSupportRoute(category: SupportTicketCategory) {
  const queryClient = useQueryClient();
  return useMutation<
    SupportRoutesResponse,
    ApiError,
    UpdateSupportRouteRequest
  >({
    ...nowOrNever((people) => supportService.setRoute(category, people)),
    // One after the other: each says what it was picked from.
    scope: { id: `support-route-${category}` },
    // Before it waits for its turn: the network may be back by then.
    onMutate: () => refuseOffline(),
    // Waited for, so the picked names stay shown until the list has them.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: supportKeys.routes() }),
  });
}

export function useSetSupportAway() {
  const queryClient = useQueryClient();
  return useMutation<
    SupportRoutesResponse,
    ApiError,
    { userId: string; away: boolean }
  >({
    mutationFn: ({ userId, away }) => supportService.setAway(userId, away),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: supportKeys.routes() }),
  });
}
