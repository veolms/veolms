import type { DatabaseExecutor as Executor } from "@veolms/database";
import { sql } from "kysely";

/** `chat_speech_usage`: one row per converted part (no audio, no text). */
export function createSpeechRepository() {
  return {
    async secondsUsedSince(db: Executor, userId: string, since: Date) {
      const row = await db
        .selectFrom("chat_speech_usage")
        .select(sql<number>`coalesce(sum(seconds), 0)::float8`.as("seconds"))
        .where("user_id", "=", userId)
        .where("ok", "=", true)
        .where("created_at", ">=", since)
        .executeTakeFirst();
      return Number(row?.seconds ?? 0);
    },

    async record(
      db: Executor,
      row: {
        userId: string;
        output: string;
        seconds: number;
        ok: boolean;
        error: string | null;
        durationMs: number;
      },
    ) {
      await db
        .insertInto("chat_speech_usage")
        .values({
          user_id: row.userId,
          output: row.output,
          seconds: row.seconds,
          ok: row.ok,
          error: row.error,
          duration_ms: row.durationMs,
        })
        .execute();
    },
  };
}

export type SpeechRepository = ReturnType<typeof createSpeechRepository>;
