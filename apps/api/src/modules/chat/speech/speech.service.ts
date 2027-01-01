import {
  CHAT_SPEECH_MAX_SECONDS,
  CHAT_SPEECH_PART_MAX_SECONDS,
  type ChatSpeechOutput,
  type ChatSpeechResponse,
  type ChatSpeechStatus,
} from "@veolms/contracts";

import { AppError } from "../../../lib/errors.ts";
import type { ChatRuntime } from "../shared/chat.runtime.ts";
import type { SpeechRepository } from "./speech.repository.ts";
import { SpeechProviderError, type SpeechProvider } from "./sarvam.provider.ts";
import { readWav } from "./speech.wav.ts";

/**
 * Speak to text (staff only): one part of a recording in, its text out.
 * The audio is held in memory for the call and never stored.
 */
export const SpeechErrors = {
  off: () =>
    new AppError(403, "CHAT_SPEECH_OFF", "Speak to text is turned off."),
  notStaff: () =>
    new AppError(
      403,
      "CHAT_SPEECH_STAFF_ONLY",
      "Speak to text is for the academy's team.",
    ),
  badAudio: () =>
    new AppError(
      400,
      "CHAT_SPEECH_BAD_AUDIO",
      "The recording could not be read. Try again.",
    ),
  partTooLong: () =>
    new AppError(
      400,
      "CHAT_SPEECH_PART_TOO_LONG",
      `Each part can be at most ${CHAT_SPEECH_PART_MAX_SECONDS} seconds.`,
    ),
  dailyLimit: () =>
    new AppError(
      429,
      "CHAT_SPEECH_DAILY_LIMIT",
      "You've used today's Speak to text minutes. Type, or send a voice message.",
    ),
  unavailable: () =>
    new AppError(
      503,
      "CHAT_SPEECH_UNAVAILABLE",
      "Couldn't convert your voice right now. Try again in a moment.",
    ),
};

/**
 * Words the speech service should always spell right, after the academy's
 * own list (which comes first: Sarvam reads at most 50).
 */
const BASE_KEYTERMS = [
  "JavaScript",
  "TypeScript",
  "React",
  "Node.js",
  "Next.js",
  "API",
  "GitHub",
  "Git",
  "OTP",
  "iPhone",
  "Android",
  "Q&A",
];
const KEYTERMS_MAX = 50;

export function keytermsFor(academyTerms: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const term of [...academyTerms, ...BASE_KEYTERMS]) {
    const key = term.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(term.trim());
    if (out.length === KEYTERMS_MAX) break;
  }
  return out;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function createSpeechService(
  runtime: ChatRuntime,
  repository: SpeechRepository,
  provider: SpeechProvider | null,
  now: () => Date = () => new Date(),
) {
  const { database, access } = runtime;

  async function isStaff(userId: string) {
    return (
      (await access.isChatStaff(database, userId)) ||
      (await access.isManager(database, userId))
    );
  }

  async function allowance(userId: string, minutesPerDay: number) {
    const used = await repository.secondsUsedSince(
      database,
      userId,
      new Date(now().getTime() - DAY_MS),
    );
    return Math.max(0, Math.floor(minutesPerDay * 60 - used));
  }

  return {
    async status(userId: string): Promise<ChatSpeechStatus> {
      const settings = await runtime.repository.getSettings(database);
      const available =
        provider !== null &&
        settings.speech_to_text_enabled &&
        settings.speech_minutes_per_day > 0 &&
        (await isStaff(userId));
      return {
        available,
        maxSeconds: CHAT_SPEECH_MAX_SECONDS,
        partSeconds: CHAT_SPEECH_PART_MAX_SECONDS,
        secondsLeftToday: available
          ? await allowance(userId, settings.speech_minutes_per_day)
          : 0,
      };
    },

    async convert(
      userId: string,
      output: ChatSpeechOutput,
      body: Uint8Array,
    ): Promise<ChatSpeechResponse> {
      const settings = await runtime.repository.getSettings(database);
      if (!provider || !settings.speech_to_text_enabled) {
        throw SpeechErrors.off();
      }
      if (!(await isStaff(userId))) throw SpeechErrors.notStaff();

      const wav = readWav(body);
      if (!wav) throw SpeechErrors.badAudio();
      // A little slack for rounding at the cut.
      if (wav.seconds > CHAT_SPEECH_PART_MAX_SECONDS + 1) {
        throw SpeechErrors.partTooLong();
      }

      // A part is refused only once the allowance is used up, so a long
      // recording that crosses the line mid-way still comes back whole.
      const left = await allowance(userId, settings.speech_minutes_per_day);
      if (left <= 0) throw SpeechErrors.dailyLimit();

      const started = Date.now();
      try {
        // Sarvam puts each sentence on its own line; a chat message reads
        // as one paragraph, as typed.
        const text = (
          await provider.transcribe({
            wav: body,
            output,
            keyterms: keytermsFor(settings.speech_keyterms),
          })
        )
          .replace(/\s+/gu, " ")
          .trim();
        await repository.record(database, {
          userId,
          output,
          seconds: wav.seconds,
          ok: true,
          error: null,
          durationMs: Date.now() - started,
        });
        return {
          text,
          seconds: Math.round(wav.seconds * 10) / 10,
          secondsLeftToday: Math.max(0, Math.floor(left - wav.seconds)),
        };
      } catch (error) {
        await repository
          .record(database, {
            userId,
            output,
            seconds: wav.seconds,
            ok: false,
            error:
              error instanceof SpeechProviderError ? error.code : "unexpected",
            durationMs: Date.now() - started,
          })
          .catch(() => {});
        throw SpeechErrors.unavailable();
      }
    },
  };
}

export type SpeechService = ReturnType<typeof createSpeechService>;
