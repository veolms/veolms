export const legalPagesKeys = {
  all: ["legal-pages"] as const,
  page: (slug: string) => [...legalPagesKeys.all, "page", slug] as const,
  list: () => [...legalPagesKeys.all, "list"] as const,
};
