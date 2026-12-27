// Structured JSON logger with secret/PII redaction. Logs never include
// passwords, tokens, authorization headers, cookies, or full request bodies.

const SENSITIVE_KEY = /password|token|cookie|authorization|secret|api[_-]?key|session/i;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const LONG_DIGITS = /\b(?:\d[ -]*?){13,19}\b/g;

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function redactString(value) {
  return String(value)
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(LONG_DIGITS, "[redacted-number]");
}

export function redactValue(value, depth = 0) {
  if (depth > 5) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
  const output = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : redactValue(item, depth + 1);
  }
  return output;
}

export function createLogger({ level = "info", sink = console } = {}) {
  const minLevel = LEVELS[level] ?? LEVELS.info;

  function write(entryLevel, event, fields = {}) {
    if (LEVELS[entryLevel] < minLevel) return;
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level: entryLevel,
      event,
      ...redactValue(fields),
    });
    if (entryLevel === "error") sink.error(line);
    else if (entryLevel === "warn") sink.warn(line);
    else sink.log(line);
  }

  return {
    debug: (event, fields) => write("debug", event, fields),
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  };
}

export const silentLogger = createLogger({ level: "silent" });
