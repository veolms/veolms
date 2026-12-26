import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate } from "react-router";

import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { LoadError } from "../components/LoadError";
import { CouponsAccessDenied } from "../coupons/CouponsAccessDenied";
import { PlaceholderPage } from "../courses/PlaceholderPage";
import { getApiError } from "../lib/api-error";
import { NOT_FOUND_SECTION } from "../routing/routeDescriptors";
import { pageLinksService } from "../services/page-links";

/**
 * `/s/<code>`: goes on to the page the short link was made for. It takes the
 * link's place in the history, so Back does not come here again.
 */
export function PageLinkPage({ code }: { code: string }) {
  const navigate = useNavigate();
  const link = useQuery({
    queryKey: ["page-link", code],
    queryFn: () => pageLinksService.open(code),
    // Each opening asks again: the permission may be gone since the last one.
    gcTime: 0,
  });
  const path = link.data?.path;
  useEffect(() => {
    if (path) void navigate(path, { replace: true });
  }, [navigate, path]);

  if (!link.isError) {
    return (
      <CenteredLoadingSpinner
        label="Opening the link"
        className="min-h-52 py-24"
      />
    );
  }
  const { status } = getApiError(link.error);
  if (status === 404) {
    return <PlaceholderPage section={NOT_FOUND_SECTION} role="student" />;
  }
  // shortcut: only coupons can be linked to; when more pages can, the refusal
  // has to say which page's "no access" to show.
  if (status === 403) {
    return <CouponsAccessDenied onNavigatePage={(to) => void navigate(to)} />;
  }
  return (
    <LoadError
      subject="this link"
      error={link.error}
      onRetry={() => void link.refetch()}
      retrying={link.isFetching}
    />
  );
}
