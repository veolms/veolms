export const linksKeys = {
  all: ["links"] as const,
  list: () => [...linksKeys.all, "list"] as const,
  pathChecks: () => [...linksKeys.all, "path-check"] as const,
  pathCheck: (path: string, linkId?: string) =>
    [...linksKeys.pathChecks(), path, linkId ?? null] as const,
};
