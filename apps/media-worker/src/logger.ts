/**
 * Structured logging: one JSON object per line on stdout (pm2 and Docker
 * collect it as is). Errors are flattened to name/message/stack.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

function serialize(value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  return value;
}

export function createLogger(
  base: LogFields = {},
  write: (line: string) => void = (line) => process.stdout.write(line),
): Logger {
  const debugEnabled = process.env.MEDIA_WORKER_DEBUG === "true";
  const log = (level: LogLevel, message: string, fields?: LogFields) => {
    if (level === "debug" && !debugEnabled) return;
    const entry: LogFields = {
      level,
      time: new Date().toISOString(),
      msg: message,
      ...base,
    };
    for (const [key, value] of Object.entries(fields ?? {})) {
      entry[key] = serialize(value);
    }
    write(`${JSON.stringify(entry)}\n`);
  };
  return {
    debug: (message, fields) => log("debug", message, fields),
    info: (message, fields) => log("info", message, fields),
    warn: (message, fields) => log("warn", message, fields),
    error: (message, fields) => log("error", message, fields),
    child: (fields) => createLogger({ ...base, ...fields }, write),
  };
}
