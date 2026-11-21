import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateSitePageRequest,
  SaveSitePageDraftRequest,
  SiteLook,
  SiteOverviewResponse,
  SitePageResponse,
  UpdateSitePageRequest,
} from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { websiteKeys } from "./website.keys";
import { websiteService } from "./website.service";

function usePageRefresh() {
  const queryClient = useQueryClient();
  return (page: SitePageResponse) => {
    queryClient.setQueryData(websiteKeys.page(page.page.id), page);
    void queryClient.invalidateQueries({ queryKey: websiteKeys.overview() });
  };
}

export function useSaveWebsiteLook() {
  const queryClient = useQueryClient();
  return useMutation<SiteOverviewResponse, ApiError, SiteLook>({
    mutationFn: (look) => websiteService.saveLook(look),
    onSuccess: (overview) => {
      queryClient.setQueryData(websiteKeys.overview(), overview);
    },
  });
}

/** Puts back the look from before the last change (for ten minutes). */
export function useUndoWebsiteLook() {
  const queryClient = useQueryClient();
  return useMutation<SiteOverviewResponse, ApiError, void>({
    mutationFn: () => websiteService.undoLook(),
    onSuccess: (overview) => {
      queryClient.setQueryData(websiteKeys.overview(), overview);
    },
  });
}

export function useCreateWebsitePage() {
  const refresh = usePageRefresh();
  return useMutation<SitePageResponse, ApiError, CreateSitePageRequest>({
    mutationFn: (body) => websiteService.createPage(body),
    onSuccess: refresh,
  });
}

export function useUpdateWebsitePage() {
  const refresh = usePageRefresh();
  return useMutation<
    SitePageResponse,
    ApiError,
    { id: string; body: UpdateSitePageRequest }
  >({
    mutationFn: ({ id, body }) => websiteService.updatePage(id, body),
    onSuccess: refresh,
  });
}

/**
 * Autosave. The saved page goes into the cache, so opening the page again
 * shows this draft; the page list is refreshed when the editor closes, not
 * on every save.
 */
export function useSaveWebsiteDraft() {
  const queryClient = useQueryClient();
  return useMutation<
    SitePageResponse,
    ApiError,
    { id: string; body: SaveSitePageDraftRequest }
  >({
    mutationFn: ({ id, body }) => websiteService.saveDraft(id, body),
    onSuccess: (page) => {
      queryClient.setQueryData(websiteKeys.page(page.page.id), page);
    },
  });
}

export function usePublishWebsitePage() {
  const refresh = usePageRefresh();
  return useMutation<
    SitePageResponse,
    ApiError,
    { id: string; baseRevision?: number }
  >({
    mutationFn: ({ id, baseRevision }) =>
      websiteService.publish(id, baseRevision),
    onSuccess: refresh,
  });
}

export function useRestoreWebsiteVersion() {
  const refresh = usePageRefresh();
  return useMutation<
    SitePageResponse,
    ApiError,
    { id: string; versionId: string }
  >({
    mutationFn: ({ id, versionId }) => websiteService.restore(id, versionId),
    onSuccess: refresh,
  });
}

export function useUnpublishWebsitePage() {
  const refresh = usePageRefresh();
  return useMutation<SitePageResponse, ApiError, string>({
    mutationFn: (id) => websiteService.unpublish(id),
    onSuccess: refresh,
  });
}

export function useDeleteWebsitePage() {
  const queryClient = useQueryClient();
  return useMutation<{ deleted: true }, ApiError, string>({
    mutationFn: (id) => websiteService.deletePage(id),
    onSuccess: (_result, id) => {
      queryClient.removeQueries({ queryKey: websiteKeys.page(id) });
      void queryClient.invalidateQueries({ queryKey: websiteKeys.overview() });
      void queryClient.invalidateQueries({ queryKey: websiteKeys.deleted() });
    },
  });
}

/** A copy of a page as a new draft. */
export function useDuplicateWebsitePage() {
  const refresh = usePageRefresh();
  return useMutation<SitePageResponse, ApiError, string>({
    mutationFn: (id) => websiteService.duplicatePage(id),
    onSuccess: refresh,
  });
}

/** Brings a page back from Recently deleted. */
export function useRestoreDeletedWebsitePage() {
  const refresh = usePageRefresh();
  const queryClient = useQueryClient();
  return useMutation<SitePageResponse, ApiError, string>({
    mutationFn: (id) => websiteService.restoreDeletedPage(id),
    onSuccess: (page) => {
      refresh(page);
      void queryClient.invalidateQueries({ queryKey: websiteKeys.deleted() });
    },
  });
}
