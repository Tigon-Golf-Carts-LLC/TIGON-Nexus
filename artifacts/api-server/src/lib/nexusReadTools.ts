import type { PoolClient } from "@workspace/db";

const commands = {
  portfolio: ["portfolio summary", "show my portfolio"],
  websites: ["show my websites", "list my websites", "list my assets"],
  alerts: ["show my alerts", "list open alerts"],
  performance: ["show website performance", "show top websites"],
  time: ["what time is it", "what is today's date", "what is the current year"],
} as const;
export type NexusReadTool = keyof typeof commands;

/** Exact opt-in commands only. No LLM-generated SQL, URLs, shell, or writes. */
export function resolveReadTool(text: string): NexusReadTool | null {
  const normalized = text.trim().toLowerCase().replace(/[?.!]$/, "");
  for (const [tool, aliases] of Object.entries(commands)) {
    if (normalized === `/tool ${tool}` || (aliases as readonly string[]).includes(normalized)) return tool as NexusReadTool;
  }
  return null;
}

export async function runReadTool(client: PoolClient, tool: NexusReadTool): Promise<string> {
  if (tool === "time") return `The current date and time is ${new Date().toISOString()} (UTC).`;
  if (tool === "portfolio") {
    const { rows } = await client.query("SELECT (SELECT count(*)::int FROM websites) AS websites, (SELECT count(*)::int FROM alerts WHERE status <> 'resolved') AS open_alerts");
    return `Your portfolio contains ${rows[0].websites} websites/assets and ${rows[0].open_alerts} unresolved alerts. These are full database counts.`;
  }
  if (tool === "alerts") {
    const { rows } = await client.query("SELECT id,title,severity FROM alerts WHERE status <> 'resolved' ORDER BY created_at DESC LIMIT 10");
    return rows.length ? `Latest ${rows.length} unresolved alerts:\n${rows.map(r => `• #${r.id} [${r.severity}] ${r.title}`).join("\n")}` : "There are no unresolved alerts.";
  }
  if (tool === "performance") {
    const { rows } = await client.query("SELECT id,domain,clicks_7d,impressions_7d,data_status FROM websites ORDER BY clicks_7d DESC NULLS LAST,id LIMIT 10");
    return rows.length ? `Top ${rows.length} websites by stored seven-day clicks (not a live sync):\n${rows.map(r => `• ${r.domain}: ${r.clicks_7d ?? "unknown"} clicks, ${r.impressions_7d ?? "unknown"} impressions; data status: ${r.data_status ?? "unknown"}`).join("\n")}` : "There are no websites to report.";
  }
  const { rows } = await client.query("SELECT id,domain,display_name FROM websites ORDER BY id LIMIT 20");
  return rows.length ? `First ${rows.length} websites/assets by ID:\n${rows.map(r => `• #${r.id} ${r.display_name || r.domain} — ${r.domain}`).join("\n")}` : "There are no websites/assets in the portfolio.";
}
