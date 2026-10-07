import { Fragment, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assetFileName } from "@/lib/websiteSlug";

export type GeoProviderId = "claude" | "openai" | "gemini";
export interface GeoProvider { id: GeoProviderId; available: boolean }
export interface GeoProgram { program: string; label: string; sections: string[] }
export interface GeoConfig {
  modes: string[];
  providers: GeoProvider[];
  programs: GeoProgram[];
  scriptExecutionAvailable: boolean;
  externalSearch?: { available: boolean; estimatedCostUsd: number; maxQueries: number; modes: string[] };
}
export type SkillKind = "instruction" | "script" | "reference";
export interface SkillAssignment { program: string; section: string }
export interface NexusSkill {
  id: number;
  name: string;
  filename: string;
  kind: SkillKind;
  assignments: SkillAssignment[];
  enabled: boolean;
  createdAt: string;
  bundledKey: string | null;
  executionSupport: { status: string; reason: string } | null;
}
export interface NexusSkillDetail extends NexusSkill { content: string }
export type GeoRunStatus = "completed" | "failed" | "running";
export interface GeoRun {
  id: number;
  websiteId: number;
  mode: string;
  provider: GeoProviderId;
  status: GeoRunStatus;
  report: string | null;
  error: string | null;
  createdAt: string;
  completedAt: string | null;
  skillIds: number[];
  execution: unknown;
  evidence: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

export function toConfig(v: unknown): GeoConfig | null {
  if (!isObj(v)) return null;
  return {
    modes: Array.isArray(v.modes) ? v.modes.filter((m): m is string => typeof m === "string") : [],
    providers: Array.isArray(v.providers)
      ? v.providers.filter(isObj).map((p) => ({ id: str(p.id) as GeoProviderId, available: !!p.available }))
      : [],
    programs: Array.isArray(v.programs)
      ? v.programs.filter(isObj).map((p) => ({
          program: str(p.program),
          label: str(p.label, str(p.program)),
          sections: Array.isArray(p.sections) ? p.sections.filter((s): s is string => typeof s === "string") : [],
        }))
      : [],
    scriptExecutionAvailable: !!v.scriptExecutionAvailable,
    externalSearch: isObj(v.externalSearch) ? {
      available: v.externalSearch.available === true,
      estimatedCostUsd: Number(v.externalSearch.estimatedCostUsd),
      maxQueries: Number(v.externalSearch.maxQueries),
      modes: Array.isArray(v.externalSearch.modes) ? v.externalSearch.modes.filter((m): m is string => typeof m === "string") : [],
    } : undefined,
  };
}

function toAssignments(v: unknown): SkillAssignment[] {
  return Array.isArray(v) ? v.filter(isObj).map((a) => ({ program: str(a.program), section: str(a.section) })) : [];
}

export function toSkill(v: unknown): NexusSkill | null {
  if (!isObj(v) || typeof v.id !== "number") return null;
  const kind = str(v.kind);
  return {
    id: v.id,
    name: str(v.name, "Untitled"),
    filename: str(v.filename),
    kind: kind === "script" || kind === "reference" ? kind : "instruction",
    assignments: toAssignments(v.assignments),
    enabled: !!v.enabled,
    createdAt: str(v.createdAt),
    bundledKey: typeof v.bundledKey === "string" ? v.bundledKey : null,
    executionSupport: isObj(v.executionSupport) ? { status: str(v.executionSupport.status), reason: str(v.executionSupport.reason) } : null,
  };
}

export function toSkillDetail(v: unknown): NexusSkillDetail | null {
  const s = toSkill(v);
  if (!s || !isObj(v)) return null;
  return { ...s, content: str(v.content) };
}

export function toRun(v: unknown): GeoRun | null {
  if (!isObj(v) || typeof v.id !== "number") return null;
  const st = str(v.status);
  return {
    id: v.id,
    websiteId: Number(v.websiteId),
    mode: str(v.mode),
    provider: str(v.provider, "claude") as GeoProviderId,
    status: st === "failed" || st === "running" ? st : "completed",
    report: typeof v.report === "string" ? v.report : null,
    error: typeof v.error === "string" ? v.error : null,
    createdAt: str(v.createdAt),
    completedAt: typeof v.completedAt === "string" ? v.completedAt : null,
    skillIds: Array.isArray(v.skillIds) ? v.skillIds.filter((n): n is number => typeof n === "number") : [],
    execution: v.execution,
    evidence: v.evidence,
  };
}

export function list<T>(v: unknown, f: (x: unknown) => T | null): T[] {
  return Array.isArray(v) ? v.map(f).filter((x): x is T => x !== null) : [];
}

export function errorMessage(err: unknown): string {
  if (isObj(err)) {
    const data = err.data;
    if (isObj(data) && typeof data.error === "string") return data.error;
    if (isObj(data) && typeof data.message === "string") return data.message;
    if (typeof err.message === "string") return err.message;
  }
  return "Request failed";
}

export const MODE_LABELS: Record<string, string> = {
  audit: "Full audit", quick: "Quick scan", citability: "Citability", crawlers: "AI crawlers",
  llmstxt: "llms.txt", brands: "Brand mentions", platforms: "Platforms", schema: "Schema",
  technical: "Technical", content: "Content", report: "Report", "report-pdf": "Report (PDF)",
  compare: "Compare", proposal: "Proposal", prospect: "Prospect", skill: "Skill workbench",
};
export const PROVIDER_LABELS: Record<GeoProviderId, string> = { claude: "Claude", openai: "OpenAI", gemini: "Gemini" };
export const modeLabel = (m: string) => MODE_LABELS[m] ?? m;

export function fmtDate(s: string | null) {
  if (!s) return "—";
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function downloadText(filename: string, content: string, type = "text/markdown") {
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function reportFileName(domain: string | null | undefined, run: GeoRun) {
  return assetFileName(domain, `geo-${run.mode}-${run.id}.md`);
}

/* ---------- Safe markdown: React elements only, no raw HTML ---------- */

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|\*[^*]+\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const k = `${key}-${i++}`;
    if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("[")) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t);
      const href = lm?.[2] ?? "";
      if (lm && /^https?:\/\//i.test(href)) out.push(<a key={k} href={href} target="_blank" rel="noopener noreferrer">{lm[1]}</a>);
      else out.push(lm?.[1] ?? t);
    } else out.push(<em key={k}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

export function Markdown({ source }: { source: string }) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let b = 0;
  while (i < lines.length) {
    const line = lines[i];
    const k = `b${b++}`;
    if (line.startsWith("```")) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      blocks.push(<pre key={k}><code>{buf.join("\n")}</code></pre>);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      const lvl = Math.min(h[1].length, 4);
      const c = inline(h[2], k);
      blocks.push(lvl === 1 ? <h1 key={k}>{c}</h1> : lvl === 2 ? <h2 key={k}>{c}</h2> : lvl === 3 ? <h3 key={k}>{c}</h3> : <h4 key={k}>{c}</h4>);
      i++;
      continue;
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { blocks.push(<hr key={k} />); i++; continue; }
    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) rows.push(cells(lines[i++]));
      blocks.push(
        <div key={k} className="overflow-x-auto"><table>
          <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `${k}h${j}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, `${k}r${ri}${j}`)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/, ""));
      const lis = items.map((t, j) => <li key={j}>{inline(t, `${k}l${j}`)}</li>);
      blocks.push(ordered ? <ol key={k}>{lis}</ol> : <ul key={k}>{lis}</ul>);
      continue;
    }
    if (line.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) buf.push(lines[i++].replace(/^>\s?/, ""));
      blocks.push(<blockquote key={k}>{inline(buf.join(" "), k)}</blockquote>);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+\.)\s|\s*\|)/.test(lines[i])) buf.push(lines[i++]);
    if (buf.length === 0) buf.push(lines[i++]);
    blocks.push(<p key={k}>{buf.map((t, j) => <Fragment key={j}>{j > 0 && " "}{inline(t, `${k}p${j}`)}</Fragment>)}</p>);
  }
  return <>{blocks}</>;
}

/** Opens a printable window (React-escaped markup) and triggers browser print-to-PDF. */
export function printReport(title: string, markdown: string) {
  const body = renderToStaticMarkup(<article><Markdown source={markdown} /></article>);
  const w = window.open("", "_blank");
  if (!w) return false;
  const doc = w.document;
  doc.title = title;
  const style = doc.createElement("style");
  style.textContent = `body{font-family:Georgia,serif;max-width:760px;margin:40px auto;padding:0 24px;color:#1b2430;line-height:1.55}
h1,h2,h3,h4{font-family:system-ui,sans-serif;color:#0b3f45}h1{border-bottom:3px solid #00838f;padding-bottom:8px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #cfd8dc;padding:6px;text-align:left}
code,pre{font-family:Menlo,monospace;font-size:12px;background:#f1f5f7}pre{padding:12px;white-space:pre-wrap}
.meta{font:12px system-ui;color:#5b6b78;margin-bottom:24px}`;
  doc.head.appendChild(style);
  const meta = doc.createElement("div");
  meta.className = "meta";
  meta.textContent = `${title} · TIGON Nexus GEO · printed ${new Date().toLocaleString()}`;
  doc.body.appendChild(meta);
  const holder = doc.createElement("div");
  holder.innerHTML = body; // produced by React's escaping renderer; no user HTML passes through
  doc.body.appendChild(holder);
  setTimeout(() => w.print(), 300);
  return true;
}

export const ALLOWED_EXT = [".md", ".txt", ".py", ".js", ".ts", ".sh", ".json", ".yaml", ".yml"];
export const MAX_SKILL_BYTES = 200 * 1024;
export const SCRIPT_EXT = [".py", ".js", ".ts", ".sh"];
