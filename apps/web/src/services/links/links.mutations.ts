import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateShortLinkRequest,
  ShortLink,
  UpdateShortLinkRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { marketingKeys } from "../marketing";
import { linksKeys } from "./links.keys";
import { linksService } from "./links.service";

function useInvalidateLinks() {
  const queryClient = useQueryClient();
  return () => {
    // Analytics shows links' names too; the forms don't wait for it.
    void queryClient.invalidateQueries({
      queryKey: marketingKeys.allSources(),
    });
    // Not refetched: an open form would be told its own new link has its path.
    void queryClient.invalidateQueries({
      queryKey: linksKeys.pathChecks(),
      refetchType: "none",
    });
    return queryClient.invalidateQueries({ queryKey: linksKeys.list() });
  };
}

export function useCreateShortLink() {
  const invalidate = useInvalidateLinks();
  return useMutation<ShortLink, ApiError, CreateShortLinkRequest>({
    mutationFn: (body) => linksService.create(body),
    onSuccess: invalidate,
  });
}

export function useUpdateShortLink() {
  const invalidate = useInvalidateLinks();
  return useMutation<
    ShortLink,
    ApiError,
    { id: string; body: UpdateShortLinkRequest }
  >({
    mutationFn: ({ id, body }) => linksService.update(id, body),
    onSuccess: invalidate,
  });
}

export function useDeleteShortLink() {
  const invalidate = useInvalidateLinks();
  return useMutation<{ deleted: true }, ApiError, string>({
    mutationFn: (id) => linksService.remove(id),
    onSuccess: invalidate,
  });
}
