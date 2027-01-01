import type { PageLink, PageLinkTarget } from "@veolms/contracts";

import { api } from "../../lib/api-client";

export const pageLinksService = {
  create: (path: string): Promise<PageLink> =>
    api.post<PageLink>("/short-links", { path }),

  open: (code: string): Promise<PageLinkTarget> =>
    api.get<PageLinkTarget>(`/short-links/${encodeURIComponent(code)}`),
};
