import { Router } from "express";
import { z } from "zod/v4";
import { pool } from "@workspace/db";
import { CreateSalesRunBody } from "@workspace/api-zod";
import { requireAuth, requireAnalyst } from "../middlewares/requireAuth";
import { SALES_MODES } from "../lib/salesCatalog";
import { executeSalesRun } from "../lib/salesAnalysis";
import { salesUrl } from "../lib/salesEvidence";
import { renderSalesPdf } from "../lib/salesPdf";
import { logger } from "../lib/logger";

const router = Router();
router.use("/sales", requireAuth);
const providers = () => [
  ...(process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL ? ["claude"] : []),
  ...(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ? ["openai"] : []),
  ...(process.env.AI_INTEGRATIONS_GEMINI_BASE_URL ? ["gemini"] : []),
];
function view(r: Record<string, any>) {
  return { id: r.id, websiteId: r.website_id, mode: r.mode, provider: r.provider, target: r.target, context: r.context, url: r.url, status: r.status,
    progress: r.progress, report: r.report, error: r.error, createdAt: new Date(r.created_at).toISOString(), evidence: r.evidence };
}
async function expireStale() {
  // Does not rerun paid work after crashes or another replica's restart.
  await pool.query("UPDATE sales_runs SET status='failed',progress='Interrupted',error='This run was interrupted or exceeded its time limit. No automatic retry was made; earlier AI calls may have been billed.',updated_at=now() WHERE status='running' AND updated_at < now()-interval '20 minutes'");
}
router.get("/sales/config", (_req, res) => res.json({ modes: SALES_MODES, providers: providers() }));
router.get("/sales/runs", async (req, res) => {
  await expireStale();
  const { rows } = await pool.query("SELECT * FROM sales_runs WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50", [req.userId]);
  res.json(rows.map(view));
});
router.post("/sales/runs", requireAnalyst, async (req, res) => {
  const parsed = CreateSalesRunBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid sales request. Check the target and context lengths." }); return; }
  const data = parsed.data;
  const mode = SALES_MODES.find(m => m.key === data.mode);
  if (!mode || !data.target.trim()) { res.status(400).json({ error: "Choose a sales command and enter a target." }); return; }
  if (!data.confirmPaid) { res.status(400).json({ error: "Confirm paid AI usage before running this command." }); return; }
  if (!providers().includes(data.provider)) { res.status(503).json({ error: "The selected AI provider is not configured." }); return; }
  // Return a previous accepted request before validation/fetching again; no paid duplicate.
  const existing = await pool.query("SELECT * FROM sales_runs WHERE id=$1 AND user_id=$2", [data.id, req.userId]);
  if (existing.rows[0]) { res.status(202).json(view(existing.rows[0])); return; }
  let url: string | null = null;
  if (data.url?.trim()) {
    try { url = await salesUrl(data.url.trim()); }
    catch { res.status(400).json({ error: "Enter a public HTTP/HTTPS website. Private and internal addresses are not allowed." }); return; }
  }
  if (mode.requiresUrl && !url) { res.status(400).json({ error: "This command requires a public website URL." }); return; }
  if (!url && data.context.trim().length < 20 && !["report", "report-pdf"].includes(data.mode)) {
    res.status(400).json({ error: "Provide at least 20 characters of offer, audience, or prospect context." }); return;
  }
  if (data.websiteId && !(await pool.query("SELECT id FROM websites WHERE id=$1", [data.websiteId])).rowCount) {
    res.status(400).json({ error: "The selected website no longer exists." }); return;
  }
  await expireStale();
  const client = await pool.connect();
  let row: Record<string, any> | undefined;
  let accepted = false;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('nexus-sales-start'))");
    const prior = await client.query("SELECT * FROM sales_runs WHERE id=$1", [data.id]);
    if (prior.rows[0]) {
      if (prior.rows[0].user_id !== req.userId) { await client.query("ROLLBACK"); res.status(409).json({ error: "Request ID is already in use." }); return; }
      row = prior.rows[0];
    } else {
      const { rows: [counts] } = await client.query(`SELECT count(*) FILTER(WHERE status='running')::int active,
        count(*) FILTER(WHERE status='running' AND user_id=$1)::int own,
        count(*) FILTER(WHERE user_id=$1 AND created_at > now()-interval '1 hour')::int recent FROM sales_runs`, [req.userId]);
      if (counts.active >= 4 || counts.own >= 1 || counts.recent >= 10) {
        await client.query("ROLLBACK");
        res.status(429).json({ error: "Sales capacity reached. Wait for your active run to finish; the limit is 10 runs per hour." }); return;
      }
      const result = await client.query(`INSERT INTO sales_runs(id,user_id,website_id,mode,provider,target,context,url)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [data.id,req.userId,data.websiteId ?? null,data.mode,data.provider,data.target.trim(),data.context,url]);
      row = result.rows[0];
      accepted = true;
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  res.status(202).json(view(row!));
  if (accepted) {
    logger.info({ salesRunId: data.id, mode: data.mode }, "Sales run accepted");
    void executeSalesRun(data.id);
  }
});
router.get("/sales/runs/:id", async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success) { res.status(400).json({ error: "Invalid run ID." }); return; }
  await expireStale();
  const { rows } = await pool.query("SELECT * FROM sales_runs WHERE id=$1 AND user_id=$2", [req.params.id, req.userId]);
  if (!rows[0]) { res.status(404).json({ error: "Sales run not found." }); return; }
  res.json(view(rows[0]));
});
router.delete("/sales/runs/:id", requireAnalyst, async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success) { res.status(400).json({ error: "Invalid run ID." }); return; }
  const result = await pool.query("DELETE FROM sales_runs WHERE id=$1 AND user_id=$2 AND status <> 'running' RETURNING id", [req.params.id, req.userId]);
  if (!result.rowCount) { res.status(409).json({ error: "Run not found or still running." }); return; }
  res.status(204).end();
});
router.get("/sales/runs/:id/pdf", async (req, res) => {
  if (!z.uuid().safeParse(req.params.id).success) { res.status(400).json({ error: "Invalid run ID." }); return; }
  const { rows: [run] } = await pool.query("SELECT * FROM sales_runs WHERE id=$1 AND user_id=$2 AND status='completed'", [req.params.id, req.userId]);
  if (!run?.report) { res.status(404).json({ error: "Completed sales report not found." }); return; }
  try {
    const bytes = await renderSalesPdf({ target: run.target, createdAt: new Date(run.created_at).toISOString(), report: run.report });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="nexus-sales-${run.id}.pdf"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(bytes);
  } catch {
    logger.error({ salesRunId: run.id }, "Sales PDF export failed");
    res.status(503).json({ error: "PDF export is temporarily unavailable. Your saved report is unchanged; use Markdown download." });
  }
});
export default router;
