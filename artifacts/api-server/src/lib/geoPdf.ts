import { z } from "zod/v4";
import type { collectGeoEvidence } from "./geoEvidence";

export const GEO_PDF_ENTRY = "scripts/generate_pdf_report.py";
const page = z.object({
  url: z.url(), available: z.boolean(),
  title: z.boolean(), description: z.boolean(), canonical: z.boolean(), schema: z.boolean(),
});
export const geoPdfInput = z.object({
  origin: z.url(), brand: z.string().min(1).max(300), measuredAt: z.iso.datetime(),
  pages: z.array(page).min(1).max(6),
  limitations: z.array(z.string().max(1000)).max(20),
}).strict();

// No LLM-authored scores or historical prose are accepted as chart data.
export function buildGeoPdfInput(evidence: Awaited<ReturnType<typeof collectGeoEvidence>>, brand: string) {
  return geoPdfInput.parse({
    origin: evidence.origin, brand, measuredAt: evidence.fetchedAt,
    pages: evidence.pages.map((p) => ({
      url: p.url, available: !p.error,
      title: !!p.title?.trim(), description: !!p.description?.trim(),
      canonical: !!p.canonical?.trim(), schema: !!p.schemas?.length,
    })),
    limitations: [...evidence.limitations,
      "Charts show markup presence among successfully fetched sample pages, not quality, validity, AI readiness or a GEO score.",
      "Brand authority, AI citations and overall GEO score are unavailable. No synthetic or inferred scores are plotted.",
    ],
  });
}

// Measured-evidence adapter for the pinned upstream ReportLab generator. Reuses
// its real chart, typography and page renderer; bypasses its default zero scores.
export const geoPdfAdapter = `
def generate_measured_report(data, output_path, generator, brand=None):
    from xml.sax.saxutils import escape
    import math
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak
    from reportlab.lib.pagesizes import letter
    from reportlab.graphics.charts.barcharts import VerticalBarChart
    pages = data["pages"]
    observed = [p for p in pages if p["available"]]
    if not observed:
        raise ValueError("Charted PDF unavailable: no pages were successfully measured.")
    if brand:
        generator["create_bar_chart"].__globals__["ACCENT"] = generator["HexColor"](brand["colors"]["primary"])
        generator["ACCENT"] = generator["HexColor"](brand["colors"]["primary"])
    styles = generator["build_styles"]()
    def text(value, style="BodyText"):
        return Paragraph(escape(str(value)), styles[style])
    elements = [text(data["brand"], "ReportTitle"),
                text("GEO measured-evidence report", "ReportSubtitle"),
                text(data["origin"]), text("Measured: " + data["measuredAt"]),
                Spacer(1, 20),
                text("Sample coverage", "SectionHeader"),
                text(str(len(observed)) + " of " + str(len(pages)) + " sampled pages fetched. Failed fetches are unavailable, not zero scores."),
                Spacer(1, 14), text("Markup presence (% of fetched pages)", "Heading2")]
    if brand:
        elements.insert(3, text("Prepared by " + brand["name"] + " | " + brand.get("website", "")))
    keys = ["title", "description", "canonical", "schema"]
    labels = ["Title", "Description", "Canonical", "JSON-LD"]
    values = [100 * sum(1 for p in observed if p[k]) / len(observed) for k in keys]
    if any(not math.isfinite(v) or v < 0 or v > 100 for v in values):
        raise ValueError("Invalid measured chart data")
    chart = generator["create_bar_chart"](values, labels, width=480, height=220)
    # These are presence percentages, NOT quality scores; use a neutral series color.
    for child in chart.contents:
        if isinstance(child, VerticalBarChart):
            child.bars[0].fillColor = generator["ACCENT"]
    elements.extend([chart, text("Denominator: " + str(len(observed)) + " successfully fetched pages. JSON-LD presence does not establish valid schema.")])
    for key, label, value in zip(keys, labels, values):
        count = sum(1 for p in observed if p[key])
        elements.append(text(label + ": " + str(count) + "/" + str(len(observed)) + " (" + format(value, ".1f") + "%)"))
    elements.extend([PageBreak(), text("Source evidence", "SectionHeader")])
    for p in pages:
        elements.append(text(p["url"], "Heading3"))
        elements.append(text(", ".join(label + ": " + ("present" if p[key] else "not found") for key, label in zip(keys, labels)) if p["available"] else "Unavailable: page could not be fetched."))
    elements.extend([Spacer(1, 18), text("Limitations and unperformed checks", "SectionHeader")])
    for limitation in data["limitations"]:
        elements.append(text(limitation))
    doc = SimpleDocTemplate(str(output_path), pagesize=letter, rightMargin=50, leftMargin=50, topMargin=65, bottomMargin=55)
    doc.build(elements, onFirstPage=generator["header_footer"], onLaterPages=generator["header_footer"])
    return {"measuredAt": data["measuredAt"], "fetchedPages": len(observed), "sampledPages": len(pages),
            "chart": {"labels": labels, "percentages": values, "denominator": len(observed)},
            "limitations": data["limitations"]}
`;
