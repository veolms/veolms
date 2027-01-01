export const veoAgentKeys = {
  all: ["veo-agent"] as const,
  info: () => [...veoAgentKeys.all, "info"] as const,
  features: () => [...veoAgentKeys.all, "features"] as const,
  help: () => [...veoAgentKeys.all, "help"] as const,
  corrections: () => [...veoAgentKeys.all, "corrections"] as const,
  conversations: () => [...veoAgentKeys.all, "conversations"] as const,
  conversation: (roomId: string) =>
    [...veoAgentKeys.all, "conversation", roomId] as const,
  prefill: (cardId: string) =>
    [...veoAgentKeys.all, "support-prefill", cardId] as const,
  keepTogether: (roomId: string) =>
    [...veoAgentKeys.all, "keep-together", roomId] as const,
  cards: (roomId: string) => [...veoAgentKeys.all, "cards", roomId] as const,
};
