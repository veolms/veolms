import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  ImportWorkshopRegistrantsRequest,
  ImportWorkshopRegistrantsResponse,
  WorkshopRegistrantsResponse,
  CancelWorkshopRequest,
  CreateWorkshopRequest,
  UpdateWorkshopRequest,
  WorkshopAdmin,
  WorkshopRegistrationResponse,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { nowOrNever } from "../../lib/nowOrNever";
import { workshopKeys, workshopPublicKeys } from "./workshops.keys";
import { workshopsPublicService, workshopsService } from "./workshops.service";

function useRefreshWorkshops() {
  const queryClient = useQueryClient();
  return (workshop?: WorkshopAdmin) => {
    void queryClient.invalidateQueries({ queryKey: workshopKeys.adminLists() });
    if (workshop) {
      queryClient.setQueryData(workshopKeys.adminDetail(workshop.id), workshop);
      void queryClient.invalidateQueries({
        queryKey: workshopKeys.publishCheck(workshop.id),
      });
    }
  };
}

export function useCreateWorkshop() {
  const refresh = useRefreshWorkshops();
  return useMutation<WorkshopAdmin, ApiError, CreateWorkshopRequest>({
    ...nowOrNever((payload) => workshopsService.create(payload)),
    onSuccess: (workshop) => refresh(workshop),
  });
}

export function useUpdateWorkshop() {
  const refresh = useRefreshWorkshops();
  return useMutation<
    WorkshopAdmin,
    ApiError,
    { workshopId: string; payload: UpdateWorkshopRequest }
  >({
    ...nowOrNever(({ workshopId, payload }) =>
      workshopsService.update(workshopId, payload),
    ),
    onSuccess: (workshop) => refresh(workshop),
  });
}

export function usePublishWorkshop() {
  const refresh = useRefreshWorkshops();
  return useMutation<
    WorkshopAdmin,
    ApiError,
    { workshopId: string; announce?: boolean }
  >({
    ...nowOrNever(({ workshopId, announce }) =>
      workshopsService.publish(workshopId, announce),
    ),
    onSuccess: (workshop) => refresh(workshop),
  });
}

export function useUnpublishWorkshop() {
  const refresh = useRefreshWorkshops();
  return useMutation<WorkshopAdmin, ApiError, string>({
    ...nowOrNever((workshopId) => workshopsService.unpublish(workshopId)),
    onSuccess: (workshop) => refresh(workshop),
  });
}

export function useCancelWorkshop() {
  const refresh = useRefreshWorkshops();
  return useMutation<
    WorkshopAdmin,
    ApiError,
    { workshopId: string; payload: CancelWorkshopRequest }
  >({
    ...nowOrNever(({ workshopId, payload }) =>
      workshopsService.cancel(workshopId, payload),
    ),
    onSuccess: (workshop) => refresh(workshop),
  });
}

export function useDeleteWorkshop() {
  const queryClient = useQueryClient();
  return useMutation<{ deleted: true }, ApiError, string>({
    ...nowOrNever((workshopId) => workshopsService.remove(workshopId)),
    onSuccess: (_result, workshopId) => {
      void queryClient.invalidateQueries({
        queryKey: workshopKeys.adminLists(),
      });
      // While its panel still closes, removing it would ask for it once more:
      // then the panel does it when it goes.
      queryClient.removeQueries({
        queryKey: workshopKeys.adminDetail(workshopId),
        type: "inactive",
      });
    },
  });
}

// --- Learners ---

function useRefreshViewer() {
  const queryClient = useQueryClient();
  return (slug: string) => {
    void queryClient.invalidateQueries({
      queryKey: workshopPublicKeys.viewer(slug),
    });
    void queryClient.invalidateQueries({
      queryKey: workshopPublicKeys.detail(slug),
    });
    void queryClient.invalidateQueries({ queryKey: workshopPublicKeys.list() });
  };
}

export function useRegisterForWorkshop() {
  const refresh = useRefreshViewer();
  return useMutation<
    WorkshopRegistrationResponse,
    ApiError,
    { workshopId: string; slug: string }
  >({
    ...nowOrNever(({ workshopId }) =>
      workshopsPublicService.register(workshopId),
    ),
    onSuccess: (_result, { slug }) => refresh(slug),
  });
}

export function useUnregisterFromWorkshop() {
  const refresh = useRefreshViewer();
  return useMutation<
    { registered: false },
    ApiError,
    { workshopId: string; slug: string }
  >({
    ...nowOrNever(({ workshopId }) =>
      workshopsPublicService.unregister(workshopId),
    ),
    onSuccess: (_result, { slug }) => refresh(slug),
  });
}

/**
 * Attach, replace or remove a session's recording. A video that was just
 * `uploaded` waits for the network: refused, it had to be uploaded again.
 */
export function useSetWorkshopRecording({ uploaded = false } = {}) {
  const refresh = useRefreshWorkshops();
  const set = ({
    workshopId,
    sessionId,
    mediaId,
    sectionId,
  }: {
    workshopId: string;
    sessionId: string;
    mediaId: string | null;
    sectionId?: string | null;
  }) =>
    workshopsService.setRecording(workshopId, sessionId, {
      mediaId,
      ...(sectionId !== undefined ? { sectionId } : {}),
    });
  return useMutation<WorkshopAdmin, ApiError, Parameters<typeof set>[0]>({
    ...(uploaded ? { mutationFn: set } : nowOrNever(set)),
    onSuccess: (workshop) => refresh(workshop),
  });
}

function useRefreshRegistrants() {
  const queryClient = useQueryClient();
  return (workshopId: string, registrants: WorkshopRegistrantsResponse) => {
    void registrants;
    void queryClient.invalidateQueries({
      queryKey: workshopKeys.registrants(workshopId),
    });
    // The seat count on the workshop itself changed too.
    void queryClient.invalidateQueries({
      queryKey: workshopKeys.adminDetail(workshopId),
    });
    void queryClient.invalidateQueries({ queryKey: workshopKeys.adminLists() });
  };
}

export function useAddWorkshopRegistrant() {
  const refresh = useRefreshRegistrants();
  return useMutation<
    WorkshopRegistrantsResponse,
    ApiError,
    { workshopId: string; email: string }
  >({
    ...nowOrNever(({ workshopId, email }) =>
      workshopsService.addRegistrant(workshopId, { email }),
    ),
    onSuccess: (registrants, { workshopId }) =>
      refresh(workshopId, registrants),
  });
}

export function useRemoveWorkshopRegistrant() {
  const refresh = useRefreshRegistrants();
  return useMutation<
    WorkshopRegistrantsResponse,
    ApiError,
    { workshopId: string; userId: string }
  >({
    ...nowOrNever(({ workshopId, userId }) =>
      workshopsService.removeRegistrant(workshopId, userId),
    ),
    onSuccess: (registrants, { workshopId }) =>
      refresh(workshopId, registrants),
  });
}

/** Register a whole list from a CSV file; returns what was added and skipped. */
export function useImportWorkshopRegistrants() {
  const queryClient = useQueryClient();
  return useMutation<
    ImportWorkshopRegistrantsResponse,
    ApiError,
    { workshopId: string } & ImportWorkshopRegistrantsRequest
  >({
    ...nowOrNever(({ workshopId, ...payload }) =>
      workshopsService.importRegistrants(workshopId, payload),
    ),
    onSuccess: (result, { workshopId }) => {
      void result;
      void queryClient.invalidateQueries({
        queryKey: workshopKeys.registrants(workshopId),
      });
      void queryClient.invalidateQueries({
        queryKey: workshopKeys.adminDetail(workshopId),
      });
      void queryClient.invalidateQueries({
        queryKey: workshopKeys.adminLists(),
      });
    },
  });
}
