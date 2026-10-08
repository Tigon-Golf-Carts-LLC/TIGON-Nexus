/** Vosk reports initialization failures in its worker message's error field. */
export function voiceModelError(message: unknown): string {
  const raw = message && typeof message === "object" && "error" in message
    ? (message as { error: unknown }).error : undefined;
  // Keep diagnostics bounded and omit URLs (which may contain auth parameters).
  const detail = typeof raw === "string"
    ? raw.replace(/(?:https?|blob):\/\/\S+/gi, "[model URL]").replace(/[\r\n]+/g, " ").slice(0, 300)
    : "";
  let advice = "Try again. If it still fails, share this error and your browser/device.";
  if (/indexeddb|idbfs|quota|storage|database/i.test(detail)) {
    advice = "Allow site storage and try in a normal (not private) browser window.";
  } else if (/memory|allocation|out of bounds/i.test(detail)) {
    advice = "Close other tabs and retry; this browser may not have enough memory for local recognition.";
  } else if (/fetch|network|download|xhr|http/i.test(detail)) {
    advice = "Check your connection and reload the page before retrying the model download.";
  }
  return `Local speech recognition failed to initialize.${detail ? ` Details: ${detail}.` : ""} ${advice} No cloud fallback was used.`;
}
