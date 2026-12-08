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
  /**
   * Someone who just joined asks for the room's state; each person answers
   * for themselves only (their raised hand, their request to join).
   */
  | { t: "sync" };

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
      return text("id", 64) &&
        text("userId", 64) &&
        text("name") &&
        text("text", LIVE_CHAT_MAX_LENGTH) &&
        typeof message["at"] === "number"
        ? (message as LiveMessage)
        : null;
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
      return { t: "sync" };
    case "ask-answer":
      return text("userId", 64) && typeof message["admitted"] === "boolean"
        ? (message as LiveMessage)
        : null;
    default:
      return null;
  }
}
