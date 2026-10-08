import { z } from "zod/v4";

export class GoogleToolError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const timeZone = z.string().min(1).max(100).refine(value => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}, "Use an IANA timezone.");
export const instant = z.string().datetime({ offset: true });
export function matchesTimeZone(value: string, zone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(value));
    const part = (name: string) => parts.find(p => p.type === name)?.value;
    return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}` === value.slice(0, 19);
  } catch { return false; }
}
const header = z.string().trim().min(1).max(200).refine(v => !/[\r\n\0]/.test(v));
export const mailDraft = z.object({
  to: z.email().max(254).refine(v => !/[\r\n\0]/.test(v)),
  subject: header,
  body: z.string().min(1).max(10000),
});
export const eventDraft = z.object({
  title: header,
  description: z.string().max(5000).default(""),
  location: z.string().max(500).default(""),
  start: instant,
  end: instant,
  timeZone,
  eventId: z.string().min(1).max(1024).optional(),
}).refine(v => Date.parse(v.end) > Date.parse(v.start), "End must be after start.")
  .refine(v => matchesTimeZone(v.start, v.timeZone) && matchesTimeZone(v.end, v.timeZone),
    "The UTC offsets must match the selected timezone on both dates.");
export const eventSearch = z.object({
  q: z.string().max(500).default(""),
  timeMin: instant,
  timeMax: instant,
}).refine(v => {
  const span = Date.parse(v.timeMax) - Date.parse(v.timeMin);
  return span > 0 && span <= 31 * 86400000;
}, "Search a window of at most 31 days.");
export const preferences = z.object({
  emailEnabled: z.boolean(),
  calendarEnabled: z.boolean(),
  calendarId: z.string().min(1).max(1024),
  timeZone,
});
export function hasScope(scopes: string, name: string) {
  return scopes.split(/\s+/).includes(`https://www.googleapis.com/auth/${name}`);
}
export function googleLink(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname === "calendar.google.com" && !u.username && !u.password ? u.href : "";
  } catch { return ""; }
}
// Encoding the body and subject separately prevents user input from injecting MIME headers.
export function mimeMessage(from: string, input: z.infer<typeof mailDraft>, messageId: string) {
  const data = mailDraft.parse(input);
  const sender = z.email().parse(from);
  const raw = [
    `From: ${sender}`, `To: ${data.to}`,
    `Subject: =?UTF-8?B?${Buffer.from(data.subject).toString("base64")}?=`,
    `Message-ID: <${z.string().uuid().parse(messageId)}@nexus.local>`,
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64", "",
    Buffer.from(data.body).toString("base64").match(/.{1,76}/g)!.join("\r\n"),
  ].join("\r\n");
  return Buffer.from(raw).toString("base64url");
}
