/**
 * The small messages people in a class send each other over the room's
 * data channel: chat, raised hands, and viewers asking to join the call.
 * Viewers are hidden in the room, so every message carries the sender's
 * user id and name itself.
 */
export const LIVE_DATA_TOPIC = "veo-class";

export type LiveMessage =
  | {
      t: "chat";
      id: string;
      userId: string;
      name: string;
      text: string;
      at: number;
    }
  | { t: "hand"; userId: string; name: string; up: boolean; at: number }
  /** A viewer asks the host to let them onto the call. */
  | { t: "ask"; userId: string; name: string; at: number }
  | { t: "ask-cancel"; userId: string }
  /** The host's answer, for everyone to clear the request. */
  | { t: "ask-answer"; userId: string; admitted: boolean }
  /** The host lowers someone's hand. */
  | { t: "lower-hand"; userId: string }
  /** A quick reaction (Meet's "Send a reaction"): floats up for everyone. */
  | { t: "reaction"; userId: string; name: string; emoji: LiveReaction }
  /** A reaction on a chat message, added (`on`) or taken back. */
  | {
      t: "chat-react";
      id: string;
      userId: string;
      emoji: LiveReaction;
      on: boolean;
    }
  /**
   * The chat so far, sent by a host to someone who just joined, so the
   * conversation doesn't start blank for them.
   */
  | { t: "chat-history"; messages: LiveChatLine[] }
  /**
   * Someone who just joined asks for the room's state; each person answers
   * for themselves only (their raised hand, their request to join), and a
   * host sends the chat so far.
   */
  | { t: "sync"; userId?: string; identity?: string }
  /**
   * A host turned off someone's mic or camera through the server (or every
   * learner's, with no userId): tells them who did it.
   */
  | { t: "host-muted"; what: LiveDevice; userId?: string; by: string }
  /**
   * A host asks someone (or every learner) to turn their mic or camera on;
   * LiveKit can't do that for them, as in Meet.
   */
  | { t: "ask-unmute"; what: LiveDevice; userId?: string; by: string };

export type LiveDevice = "microphone" | "camera";

/** One chat message as it travels. */
export interface LiveChatLine {
  id: string;
  userId: string;
  name: string;
  text: string;
  at: number;
}

/** The reactions on offer, Meet's default set. */
export const LIVE_REACTIONS = [
  "💖",
  "👍",
  "🎉",
  "👏",
  "😂",
  "😮",
  "😢",
  "🤔",
  "👎",
] as const;
export type LiveReaction = (typeof LIVE_REACTIONS)[number];

export const LIVE_CHAT_MAX_LENGTH = 1000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeLiveMessage(
  message: LiveMessage,
): Uint8Array<ArrayBuffer> {
  return encoder.encode(JSON.stringify(message));
}

function isChatLine(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const line = value as Record<string, unknown>;
  const text = (key: string, max: number) =>
    typeof line[key] === "string" &&
    (line[key] as string).length > 0 &&
    (line[key] as string).length <= max;
  return (
    text("id", 64) &&
    text("userId", 64) &&
    text("name", 200) &&
    text("text", LIVE_CHAT_MAX_LENGTH) &&
    typeof line["at"] === "number"
  );
}

/** Parses a message from someone else; anything malformed is dropped. */
export function decodeLiveMessage(payload: Uint8Array): LiveMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(payload));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;
  const text = (key: string, max = 200) =>
    typeof message[key] === "string" &&
    (message[key] as string).length > 0 &&
    (message[key] as string).length <= max;
  switch (message["t"]) {
    case "chat":
      return isChatLine(message) ? (message as LiveMessage) : null;
    case "chat-react":
      return text("id", 64) &&
        text("userId", 64) &&
        typeof message["on"] === "boolean" &&
        (LIVE_REACTIONS as readonly unknown[]).includes(message["emoji"])
        ? (message as LiveMessage)
        : null;
    case "chat-history": {
      const lines = message["messages"];
      if (!Array.isArray(lines) || lines.length > 200) return null;
      return {
        t: "chat-history",
        messages: lines.filter(isChatLine).map((line) => ({
          id: line["id"] as string,
          userId: line["userId"] as string,
          name: line["name"] as string,
          text: line["text"] as string,
          at: line["at"] as number,
        })),
      };
    }
    case "hand":
      return text("userId", 64) &&
        text("name") &&
        typeof message["up"] === "boolean" &&
        typeof message["at"] === "number"
        ? (message as LiveMessage)
        : null;
    case "ask":
      return text("userId", 64) &&
        text("name") &&
        typeof message["at"] === "number"
        ? (message as LiveMessage)
        : null;
    case "ask-cancel":
    case "lower-hand":
      return text("userId", 64) ? (message as LiveMessage) : null;
    case "reaction":
      return text("userId", 64) &&
        text("name") &&
        (LIVE_REACTIONS as readonly unknown[]).includes(message["emoji"])
        ? (message as LiveMessage)
        : null;
    case "sync":
      // Viewers are hidden, so the asker says who they are, and where in
      // the room the answer goes (left out by pages from before that).
      return {
        t: "sync",
        ...(text("userId", 64) ? { userId: message["userId"] as string } : {}),
        ...(text("identity", 128)
          ? { identity: message["identity"] as string }
          : {}),
      };
    case "ask-answer":
      return text("userId", 64) && typeof message["admitted"] === "boolean"
        ? (message as LiveMessage)
        : null;
    case "host-muted":
    case "ask-unmute":
      return (message["what"] === "microphone" ||
        message["what"] === "camera") &&
        text("by") &&
        (message["userId"] === undefined || text("userId", 64))
        ? (message as LiveMessage)
        : null;
    default:
      return null;
  }
}
