export const veoAgentKeys = {
  all: ["veo-agent"] as const,
  info: () => [...veoAgentKeys.all, "info"] as const,
  cards: (roomId: string) => [...veoAgentKeys.all, "cards", roomId] as const,
};
