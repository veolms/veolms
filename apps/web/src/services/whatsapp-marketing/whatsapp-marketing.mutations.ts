import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateWhatsAppCampaignRequest,
  DuplicateWhatsAppTemplateRequest,
  SendWhatsAppTemplateRequest,
  SendWhatsAppTestRequest,
  UpdateWhatsAppCampaignRequest,
  WhatsAppCampaign,
  WhatsAppCampaignTestResponse,
  WhatsAppDeletedResponse,
  WhatsAppOffers,
  WhatsAppTemplateDetail,
  WhatsAppTemplateDraft,
  WhatsAppTemplateSyncResponse,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { whatsAppMarketingKeys as keys } from "./whatsapp-marketing.keys";
import {
  whatsAppMarketingService as service,
  type WhatsAppCampaignAction,
} from "./whatsapp-marketing.service";

function useRefreshTemplates() {
  const queryClient = useQueryClient();
  return (template?: WhatsAppTemplateDetail) => {
    if (template)
      queryClient.setQueryData(keys.template(template.id), template);
    void queryClient.invalidateQueries({ queryKey: keys.templates() });
  };
}

function useRefreshCampaigns() {
  const queryClient = useQueryClient();
  return (campaign?: WhatsAppCampaign) => {
    if (campaign) {
      queryClient.setQueryData(keys.campaign(campaign.id), campaign);
      void queryClient.invalidateQueries({
        queryKey: keys.report(campaign.id),
      });
      // What may still go out today changes with a send.
      void queryClient.invalidateQueries({ queryKey: keys.status() });
    }
    void queryClient.invalidateQueries({ queryKey: keys.campaigns() });
  };
}

export function useCreateWhatsAppTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<WhatsAppTemplateDetail, ApiError, WhatsAppTemplateDraft>({
    mutationFn: (draft) => service.createTemplate(draft),
    onSuccess: refresh,
  });
}

export function useUpdateWhatsAppTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<
    WhatsAppTemplateDetail,
    ApiError,
    { id: string; draft: WhatsAppTemplateDraft }
  >({
    mutationFn: ({ id, draft }) => service.updateTemplate(id, draft),
    onSuccess: refresh,
  });
}

export function useSubmitWhatsAppTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<
    WhatsAppTemplateDetail,
    ApiError,
    { id: string; draft: WhatsAppTemplateDraft }
  >({
    mutationFn: ({ id, draft }) => service.submitTemplate(id, draft),
    onSuccess: refresh,
  });
}

export function useDuplicateWhatsAppTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<
    WhatsAppTemplateDetail,
    ApiError,
    { id: string; body: DuplicateWhatsAppTemplateRequest }
  >({
    mutationFn: ({ id, body }) => service.duplicateTemplate(id, body),
    onSuccess: refresh,
  });
}

export function useDeleteWhatsAppTemplate() {
  const refresh = useRefreshTemplates();
  return useMutation<
    WhatsAppDeletedResponse,
    ApiError,
    { id: string; allLanguages: boolean }
  >({
    mutationFn: ({ id, allLanguages }) =>
      service.deleteTemplate(id, allLanguages),
    onSuccess: () => refresh(),
  });
}

export function useSyncWhatsAppTemplates() {
  const queryClient = useQueryClient();
  return useMutation<WhatsAppTemplateSyncResponse, ApiError, void>({
    mutationFn: () => service.syncTemplates(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useCreateWhatsAppCampaign() {
  const refresh = useRefreshCampaigns();
  return useMutation<WhatsAppCampaign, ApiError, CreateWhatsAppCampaignRequest>(
    {
      mutationFn: (body) => service.createCampaign(body),
      onSuccess: refresh,
    },
  );
}

export function useUpdateWhatsAppCampaign() {
  const refresh = useRefreshCampaigns();
  return useMutation<
    WhatsAppCampaign,
    ApiError,
    { id: string; body: UpdateWhatsAppCampaignRequest }
  >({
    mutationFn: ({ id, body }) => service.updateCampaign(id, body),
    onSuccess: refresh,
  });
}

export function useDeleteWhatsAppCampaign() {
  const refresh = useRefreshCampaigns();
  return useMutation<WhatsAppDeletedResponse, ApiError, string>({
    mutationFn: (id) => service.deleteCampaign(id),
    onSuccess: () => refresh(),
  });
}

export function useDuplicateWhatsAppCampaign() {
  const refresh = useRefreshCampaigns();
  return useMutation<WhatsAppCampaign, ApiError, string>({
    mutationFn: (id) => service.duplicateCampaign(id),
    onSuccess: refresh,
  });
}

export function useTestWhatsAppCampaign() {
  return useMutation<
    WhatsAppCampaignTestResponse,
    ApiError,
    { id: string; body: SendWhatsAppTestRequest }
  >({
    mutationFn: ({ id, body }) => service.testCampaign(id, body),
  });
}

export function useSendWhatsAppTemplate() {
  return useMutation<
    WhatsAppCampaignTestResponse,
    ApiError,
    { id: string; body: SendWhatsAppTemplateRequest }
  >({
    mutationFn: ({ id, body }) => service.sendTemplate(id, body),
  });
}

export function useScheduleWhatsAppCampaign() {
  const refresh = useRefreshCampaigns();
  return useMutation<
    WhatsAppCampaign,
    ApiError,
    { id: string; scheduledAt: string }
  >({
    mutationFn: ({ id, scheduledAt }) =>
      service.scheduleCampaign(id, { scheduledAt }),
    onSuccess: refresh,
  });
}

/** Send now, pause, resume, cancel, or back to a draft. */
export function useWhatsAppCampaignAction() {
  const refresh = useRefreshCampaigns();
  return useMutation<
    WhatsAppCampaign,
    ApiError,
    { id: string; action: WhatsAppCampaignAction }
  >({
    mutationFn: ({ id, action }) => service.campaignAction(id, action),
    onSuccess: refresh,
  });
}

export function useSetWhatsAppOffers() {
  const queryClient = useQueryClient();
  return useMutation<WhatsAppOffers, ApiError, WhatsAppOffers>({
    mutationFn: (body) => service.setOffers(body),
    onSuccess: (offers) => queryClient.setQueryData(keys.offers(), offers),
  });
}
