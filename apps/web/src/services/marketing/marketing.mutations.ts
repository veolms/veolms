import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  AddMarketingListPeopleRequest,
  CheckMarketingPeopleRequest,
  CheckMarketingPeopleResponse,
  CreateMarketingEmailRequest,
  CreateMarketingEmailTemplateRequest,
  CreateMarketingListRequest,
  MarketingAutomationKey,
  MarketingCardFill,
  MarketingEmail,
  MarketingEmailTemplate,
  MarketingList,
  UpdateMarketingEmailRequest,
  UpdateMarketingEmailTemplateRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { marketingKeys } from "./marketing.keys";
import { marketingService } from "./marketing.service";

function useRefresh() {
  const queryClient = useQueryClient();
  return (email?: MarketingEmail) => {
    if (email) queryClient.setQueryData(marketingKeys.email(email.id), email);
    void queryClient.invalidateQueries({ queryKey: marketingKeys.emails() });
    void queryClient.invalidateQueries({
      queryKey: marketingKeys.automations(),
    });
  };
}

export function useCreateMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<MarketingEmail, ApiError, CreateMarketingEmailRequest>({
    mutationFn: (body) => marketingService.create(body),
    onSuccess: refresh,
  });
}

export function useUpdateMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<
    MarketingEmail,
    ApiError,
    { id: string; body: UpdateMarketingEmailRequest }
  >({
    mutationFn: ({ id, body }) => marketingService.update(id, body),
    onSuccess: refresh,
  });
}

export function useDuplicateMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<MarketingEmail, ApiError, string>({
    mutationFn: (id) => marketingService.duplicate(id),
    onSuccess: refresh,
  });
}

export function useDeleteMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<{ deleted: true }, ApiError, string>({
    mutationFn: (id) => marketingService.remove(id),
    onSuccess: () => refresh(),
  });
}

export function useScheduleMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<
    MarketingEmail,
    ApiError,
    { id: string; sendAt: string | null }
  >({
    mutationFn: ({ id, sendAt }) => marketingService.schedule(id, sendAt),
    onSuccess: refresh,
  });
}

export function useCancelMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<MarketingEmail, ApiError, string>({
    mutationFn: (id) => marketingService.cancel(id),
    onSuccess: refresh,
  });
}

export function usePauseMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<MarketingEmail, ApiError, { id: string; paused: boolean }>(
    {
      mutationFn: ({ id, paused }) => marketingService.setPaused(id, paused),
      onSuccess: refresh,
    },
  );
}

export function useResendMarketingEmail() {
  const refresh = useRefresh();
  return useMutation<MarketingEmail, ApiError, { id: string; subject: string }>(
    {
      mutationFn: ({ id, subject }) => marketingService.resend(id, subject),
      onSuccess: refresh,
    },
  );
}

export function useSendMarketingTest() {
  return useMutation<{ sentTo: string }, ApiError, string>({
    mutationFn: (id) => marketingService.sendTest(id),
  });
}

export function useOpenMarketingAutomation() {
  const refresh = useRefresh();
  return useMutation<
    MarketingEmail,
    ApiError,
    { key: MarketingAutomationKey; step?: 1 | 2 }
  >({
    mutationFn: ({ key, step }) => marketingService.openAutomation(key, step),
    onSuccess: refresh,
  });
}

export function useSetMarketingAutomationActive() {
  const refresh = useRefresh();
  return useMutation<
    MarketingEmail,
    ApiError,
    { key: MarketingAutomationKey; active: boolean }
  >({
    mutationFn: ({ key, active }) =>
      marketingService.setAutomationActive(key, active),
    onSuccess: refresh,
  });
}

export function useUploadMarketingImage() {
  return useMutation<
    { url: string },
    ApiError,
    { file: File; signal?: AbortSignal }
  >({
    mutationFn: ({ file, signal }) =>
      marketingService.uploadImage(file, signal),
  });
}

export function useMarketingCardFill() {
  return useMutation<
    MarketingCardFill,
    ApiError,
    { source: "course" | "workshop"; id: string }
  >({
    mutationFn: ({ source, id }) => marketingService.cardFill(source, id),
  });
}

// --- Email templates ---

function useRefreshTemplates() {
  const queryClient = useQueryClient();
  return (template?: MarketingEmailTemplate) => {
    if (template) {
      queryClient.setQueryData(marketingKeys.template(template.id), template);
    }
    void queryClient.invalidateQueries({ queryKey: marketingKeys.templates() });
  };
}

export function useCreateEmailTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<
    MarketingEmailTemplate,
    ApiError,
    CreateMarketingEmailTemplateRequest
  >({
    mutationFn: (body) => marketingService.createTemplate(body),
    onSuccess: refresh,
  });
}

export function useUpdateEmailTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<
    MarketingEmailTemplate,
    ApiError,
    { id: string; body: UpdateMarketingEmailTemplateRequest }
  >({
    mutationFn: ({ id, body }) => marketingService.updateTemplate(id, body),
    onSuccess: refresh,
  });
}

export function useDeleteEmailTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<{ deleted: true }, ApiError, string>({
    mutationFn: (id) => marketingService.removeTemplate(id),
    onSuccess: () => refresh(),
  });
}

// --- Lists of people ---

/** A changed list also changes who an audience reaches. */
function useRefreshLists() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: marketingKeys.lists() });
    void queryClient.invalidateQueries({
      queryKey: marketingKeys.audiencePreviews(),
    });
  };
}

export function useCheckPeople() {
  return useMutation<
    CheckMarketingPeopleResponse,
    ApiError,
    CheckMarketingPeopleRequest
  >({ mutationFn: (body) => marketingService.checkPeople(body) });
}

export function useCreatePeopleList() {
  const refresh = useRefreshLists();
  return useMutation<MarketingList, ApiError, CreateMarketingListRequest>({
    mutationFn: (body) => marketingService.createList(body),
    onSuccess: refresh,
  });
}

export function useAddPeopleToList() {
  const refresh = useRefreshLists();
  return useMutation<
    MarketingList,
    ApiError,
    { id: string; body: AddMarketingListPeopleRequest }
  >({
    mutationFn: ({ id, body }) => marketingService.addListPeople(id, body),
    onSuccess: refresh,
  });
}

export function useRenamePeopleList() {
  const refresh = useRefreshLists();
  return useMutation<MarketingList, ApiError, { id: string; name: string }>({
    mutationFn: ({ id, name }) => marketingService.renameList(id, name),
    onSuccess: refresh,
  });
}

export function useDeletePeopleList() {
  const refresh = useRefreshLists();
  return useMutation<{ deleted: true }, ApiError, string>({
    mutationFn: (id) => marketingService.removeList(id),
    onSuccess: refresh,
  });
}

export function useRemovePersonFromList() {
  const refresh = useRefreshLists();
  return useMutation<
    { deleted: true },
    ApiError,
    { id: string; personId: string }
  >({
    mutationFn: ({ id, personId }) =>
      marketingService.removeListPerson(id, personId),
    onSuccess: refresh,
  });
}
