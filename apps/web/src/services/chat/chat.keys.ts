export const chatKeys = {
  all: ["chat"] as const,
  rooms: () => [...chatKeys.all, "rooms"] as const,
  room: (roomId: string) => [...chatKeys.all, "room", roomId] as const,
  messages: (roomId: string) => [...chatKeys.all, "messages", roomId] as const,
  members: (roomId: string, search: string) =>
    [...chatKeys.all, "members", roomId, search] as const,
  candidates: (search: string) =>
    [...chatKeys.all, "candidates", search] as const,
  blocks: () => [...chatKeys.all, "blocks"] as const,
  person: (userId: string) => [...chatKeys.all, "person", userId] as const,
  stars: () => [...chatKeys.all, "stars"] as const,
  /** One chat's tasks; with a status, that list only. */
  tasks: (roomId: string, status?: "todo" | "doing" | "done", mine = false) =>
    status
      ? ([...chatKeys.all, "tasks", roomId, status, mine] as const)
      : ([...chatKeys.all, "tasks", roomId] as const),
  /** Tasks across every chat (staff). */
  allTasks: (status?: "todo" | "doing" | "done", person?: string) =>
    status
      ? ([...chatKeys.all, "all-tasks", status, person ?? "everyone"] as const)
      : ([...chatKeys.all, "all-tasks"] as const),
  /** The team's tasks, or those you gave (task management v3). */
  taskOverview: (
    view: "team" | "given",
    status: "todo" | "doing" | "done",
    person?: string,
  ) =>
    [...chatKeys.all, "task-overview", view, status, person ?? "all"] as const,
  taskOverviews: () => [...chatKeys.all, "task-overview"] as const,
  /** One task's page. */
  task: (taskId: string) => [...chatKeys.all, "task", taskId] as const,
  profile: () => [...chatKeys.all, "profile"] as const,
  speech: () => [...chatKeys.all, "speech"] as const,
  platformSettings: () => [...chatKeys.all, "platform-settings"] as const,
  search: (roomId: string, q: string) =>
    [...chatKeys.all, "search", roomId, q] as const,
  messageInfo: (roomId: string, seq: number) =>
    [...chatKeys.all, "message-info", roomId, seq] as const,
  messageReactions: (roomId: string, seq: number, version: string) =>
    [...chatKeys.all, "message-reactions", roomId, seq, version] as const,
  reports: (roomId: string | null) =>
    [...chatKeys.all, "reports", roomId ?? "all"] as const,
  restrictions: (roomId: string | null) =>
    [...chatKeys.all, "restrictions", roomId ?? "platform"] as const,
};
