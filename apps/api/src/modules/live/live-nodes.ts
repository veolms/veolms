import {
  EgressClient,
  RoomServiceClient,
  WebhookReceiver,
} from "livekit-server-sdk";

/** One live server (LiveKit) from LIVE_NODES. */
export interface LiveNodeConfig {
  id: string;
  /** What browsers connect to (wss://...). */
  wsUrl: string;
  /** How this API reaches the server's API (private network). */
  apiUrl: string;
  apiKey: string;
  apiSecret: string;
  /** Live seats it can carry at once, over all its rooms. */
  seats: number;
}

export interface LiveNode extends LiveNodeConfig {
  rooms: RoomServiceClient;
  egress: EgressClient;
  webhooks: WebhookReceiver;
}

/**
 * The live servers, with their API clients made once. Adding a server is
 * one more entry in LIVE_NODES; nothing in the code changes.
 */
export function createLiveNodes(configs: readonly LiveNodeConfig[]): {
  list(): readonly LiveNode[];
  get(id: string | null | undefined): LiveNode | undefined;
  /** The node whose API key signed a webhook. */
  byApiKey(apiKey: string): LiveNode | undefined;
} {
  const nodes = configs.map((node) => ({
    ...node,
    rooms: new RoomServiceClient(node.apiUrl, node.apiKey, node.apiSecret),
    egress: new EgressClient(node.apiUrl, node.apiKey, node.apiSecret),
    webhooks: new WebhookReceiver(node.apiKey, node.apiSecret),
  }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return {
    list: () => nodes,
    get: (id) => (id ? byId.get(id) : undefined),
    byApiKey: (apiKey) => nodes.find((node) => node.apiKey === apiKey),
  };
}

/**
 * Picks a server for a class that wants `wanted` live seats: the one with
 * the most free seats. `booked` is what running classes already hold on
 * each node. The class gets at most what is free there.
 */
export function pickLiveNode(
  nodes: readonly { id: string; seats: number }[],
  booked: ReadonlyMap<string, number>,
  wanted: number,
): { id: string; seatCap: number } | null {
  let best: { id: string; free: number } | null = null;
  for (const node of nodes) {
    const free = node.seats - (booked.get(node.id) ?? 0);
    if (free > 0 && (!best || free > best.free)) best = { id: node.id, free };
  }
  if (!best) return null;
  return { id: best.id, seatCap: Math.min(wanted, best.free) };
}

/** The room name for a session. One place, so tenancy can prefix it later. */
export function liveRoomName(sessionId: string): string {
  return `ws-${sessionId}`;
}

/** Not in a user id (a UUID), so it cleanly ends one. */
const DEVICE_SEPARATOR = "~";

/**
 * A participant identity: the user id and which of their devices it is. The
 * live server drops whoever holds an identity when another takes it, so two
 * devices of one person must not share one.
 */
export function liveIdentity(userId: string, deviceId?: string): string {
  return deviceId ? `${userId}${DEVICE_SEPARATOR}${deviceId}` : userId;
}

/** Whose participant an identity is. */
export function liveUserId(identity: string): string {
  const end = identity.indexOf(DEVICE_SEPARATOR);
  return end < 0 ? identity : identity.slice(0, end);
}
