export const webhooksKeys = {
  all: ["webhooks"] as const,
  list: () => [...webhooksKeys.all, "list"] as const,
  detail: (id: string) => [...webhooksKeys.all, "detail", id] as const,
  deliveries: (id: string, status: string) =>
    [...webhooksKeys.all, "deliveries", id, status] as const,
  delivery: (id: string) => [...webhooksKeys.all, "delivery", id] as const,
  eventTypes: () => [...webhooksKeys.all, "event-types"] as const,
};
