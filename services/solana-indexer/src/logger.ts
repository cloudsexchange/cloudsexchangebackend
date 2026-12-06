export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogFields {
  [key: string]: unknown;
}

/**
 * Structured JSON logger. One line per event so Railway can filter by level,
 * message, or any field. Callers must never pass secrets in `fields`.
 */
export function createLogger(service: string) {
  return function log(level: LogLevel, message: string, fields: LogFields = {}): void {
    const line = JSON.stringify({
      ...fields,
      ts: new Date().toISOString(),
      level,
      service,
      message,
    });
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  };
}
