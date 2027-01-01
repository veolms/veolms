/* eslint-disable no-console -- an operator CLI: the terminal is its output */
/**
 * Updates or clears the Claude chat assistant's profile image.
 *
 *   pnpm --filter @veolms/api assistant:avatar ./claude-avatar.png
 *   pnpm --filter @veolms/api assistant:avatar --remove
 */
import fsp from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { parseArgs } from "node:util";
import { cacheTags, publishCacheInvalidation } from "@veolms/api-core";
import { CLAUDE_ASSISTANT_USER_ID, createDatabase } from "@veolms/database";
import { sql } from "kysely";

import { config } from "../config.ts";
import {
  loadSavedStorage,
  stderrLogger,
} from "../modules/auth/setup/setup-storage.ts";
import { createAuthService } from "../modules/auth/index.ts";
import {
  AVATAR_UPLOAD_MAX_BYTES,
  avatarOriginalKey,
  detectImageContentType,
} from "../modules/avatars/index.ts";
import { CHAT_CHANNEL, encodeChatEvent } from "../modules/chat/index.ts";
import { createServices } from "../services/index.ts";

const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

const cliLogger = {
  child: () => cliLogger,
  info: () => {},
  warn: () => {},
  error: (obj: unknown, msg?: string) => console.error(red(msg ?? String(obj))),
  debug: () => {},
  trace: () => {},
  fatal: () => {},
};

function printHelp() {
  console.log(`\n${bold("Update Claude assistant profile image")}`);
  console.log(
    `  ${dim("Upload:")} pnpm --filter @veolms/api assistant:avatar <image-path>`,
  );
  console.log(
    `  ${dim("Remove:")} pnpm --filter @veolms/api assistant:avatar --remove\n`,
  );
}

async function notifyAssistantRooms(
  database: ReturnType<typeof createDatabase>,
  assistantId: string,
) {
  try {
    const conversations = await database
      .selectFrom("assistant_conversations")
      .select("room_id")
      .where("assistant_id", "=", assistantId)
      .execute();

    for (const row of conversations) {
      const payload = encodeChatEvent({
        type: "room",
        roomId: row.room_id,
        eventSeq: 0,
      });
      await sql`select pg_notify(${CHAT_CHANNEL}, ${payload})`.execute(
        database,
      );
    }
    await publishCacheInvalidation(database, [cacheTags.user(assistantId)]);
  } catch {
    // Best effort: active clients refresh on the next poll or reconnect.
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      file: { type: "string", short: "f" },
      remove: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    printHelp();
    return;
  }

  let remove = values.remove;
  let filePath = values.file ?? positionals[0] ?? "";

  if (!remove && !filePath) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    try {
      const answer = (
        await rl.question(
          `${cyan("? ")}${bold('Image path (JPEG/PNG/WebP/GIF, max 2 MB) or "remove": ')}`,
        )
      ).trim();
      if (answer.toLowerCase() === "remove" || answer === "--remove") {
        remove = true;
      } else {
        filePath = answer;
      }
    } finally {
      rl.close();
    }
  }

  if (!remove && !filePath) {
    printHelp();
    process.exitCode = 1;
    return;
  }

  const database = createDatabase(config.DATABASE_URL);
  await loadSavedStorage(database, stderrLogger);
  const services = createServices({ config, logger: cliLogger as never });
  const auth = createAuthService({ database, storage: services.storage });

  try {
    const assistant = await auth.findUserById(CLAUDE_ASSISTANT_USER_ID);
    if (!assistant) {
      throw new Error(
        `Assistant account ${CLAUDE_ASSISTANT_USER_ID} was not found in users.`,
      );
    }

    if (remove) {
      await auth.deleteUploadedAvatars(CLAUDE_ASSISTANT_USER_ID, {
        fallbackToDefault: false,
      });
      await notifyAssistantRooms(database, CLAUDE_ASSISTANT_USER_ID);
      console.log(
        `\n${green("✓")} Removed Claude's custom photo (reverted to default Sparkle badge).\n`,
      );
      return;
    }

    const resolved = path.resolve(filePath);
    const bytes = await fsp.readFile(resolved);
    if (bytes.length === 0) {
      throw new Error(`File is empty: ${resolved}`);
    }
    if (bytes.length > AVATAR_UPLOAD_MAX_BYTES) {
      throw new Error(
        `File is ${bytes.length} bytes; assistant avatar limit is ${AVATAR_UPLOAD_MAX_BYTES} bytes (2 MB).`,
      );
    }

    const contentType = detectImageContentType(bytes);
    if (!contentType) {
      throw new Error(
        `Unsupported image format for ${resolved}. Use JPEG, PNG, WebP, or GIF.`,
      );
    }

    const { uploadId } = await auth.presignAvatarUpload(
      CLAUDE_ASSISTANT_USER_ID,
      { contentType, fileSize: bytes.length },
    );
    const key = avatarOriginalKey(
      CLAUDE_ASSISTANT_USER_ID,
      contentType,
      uploadId,
    );
    await services.storage.putObject(key, bytes, contentType, bytes.length);
    const updated = await auth.completeAvatarUpload(CLAUDE_ASSISTANT_USER_ID, {
      uploadId,
      contentType,
      fileSize: bytes.length,
    });
    await notifyAssistantRooms(database, CLAUDE_ASSISTANT_USER_ID);

    console.log(`\n${green("✓")} Updated Claude assistant profile image.`);
    console.log(`  ${dim("•")} File:   ${cyan(resolved)}`);
    console.log(`  ${dim("•")} Type:   ${cyan(contentType)}`);
    console.log(
      `  ${dim("•")} Avatar: ${cyan(updated.avatar_data_url ?? "(none)")}\n`,
    );
  } catch (error) {
    console.error(
      `\n${red("✘ Error:")}`,
      error instanceof Error ? error.message : String(error),
      "\n",
    );
    process.exitCode = 1;
  } finally {
    await database.destroy();
  }
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
