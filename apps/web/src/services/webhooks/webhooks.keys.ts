export const webhooksKeys = {
  all: ["webhooks"] as const,
  list: () => [...webhooksKeys.all, "list"] as const,
  detail: (id: string) => [...webhooksKeys.all, "detail", id] as const,
  eventTypes: () => [...webhooksKeys.all, "event-types"] as const,
};
