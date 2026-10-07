import bundle from "./geoBundle.json";
import { brandState, parseBrand } from "./toolkitBrand";
import pdfGenerator from "./geoPdfGenerator.json";
import { GEO_PDF_ENTRY, geoPdfAdapter } from "./geoPdf";

const supported = new Set(["scripts/fetch_page.py", "scripts/citability_scorer.py", "scripts/llmstxt_generator.py", "white-label/brand_config.py"]);
const unsupported: Record<string, string> = {
  "scripts/brand_scanner.py": "Unsupported: requires external platform searches; site snapshots cannot establish brand presence.",
  "scripts/crm_dashboard.py": "Unsupported: requires a local prospect database and terminal UI; no Nexus CRM data adapter.",
  "scripts/webapp/app.py": "Unsupported: a persistent Flask server cannot run in the hosted job sandbox.",
};

export function toolkitSupport(key: string | null) {
  if (key === GEO_PDF_ENTRY) return { status: "supported", reason: "Hosted charted PDF using measured page evidence only. Requires preinstalled ReportLab and a valid direct Anthropic credential." };
  if (!key) return { status: "unverified", reason: "Custom script: hosted execution only; network and additional packages are unavailable." };
  if (supported.has(key)) return { status: "supported", reason: key.startsWith("scripts/") ? "Snapshot adapter: sampled public pages only; no live sandbox network. Requires preinstalled requests, bs4 and lxml." : "Hosted config loader: saved agency overrides, or bundled example when none is saved." };
  return { status: "unsupported", reason: unsupported[key] ?? "Not an executable toolkit entry point." };
}

// Source files, relative dependencies, example config and MIT license travel together.
// Only this checked-in bundle is packaged; never read arbitrary server filesystem paths.
export function toolkitPackage(key: string, brand = brandState()) {
  const support = toolkitSupport(key);
  if (support.status !== "supported") throw new Error(support.reason);
  const validated = brand.source === "agency" ? brandState(parseBrand(brand.configJson)) : brandState();
  const files = bundle.filter((f) => f.path === "LICENSE" || f.path.startsWith("scripts/") || f.path.startsWith("white-label/") || f.path.startsWith("templates/"));
  if (key === GEO_PDF_ENTRY) files.push(pdfGenerator, { path: "scripts/nexus_pdf_adapter.py", content: geoPdfAdapter });
  if (validated.source === "agency") files.push({ path: "white-label/brand.json", content: validated.configJson });
  return { entry: key, files, brand: {
    source: validated.source, revision: validated.revision,
    path: validated.source === "agency" ? "white-label/brand.json" : "white-label/brand.example.json",
  } };
}

// Runs ONLY inside Anthropic's hosted sandbox. Original utilities remain unmodified.
export const toolkitRunner = `
import json, sys, pathlib, runpy, html
root = pathlib.Path("nexus-toolkit")
package = json.loads(pathlib.Path("nexus-package.json").read_text())
evidence = json.loads(pathlib.Path("nexus-evidence.json").read_text())
for item in package["files"]:
    relative = pathlib.PurePosixPath(item["path"])
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError("Unsafe package path")
    dest = root / relative
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(item["content"])
entry = package["entry"]
sys.path.insert(0, str(root / pathlib.Path(entry).parent))
misses = []
is_pdf = entry == "scripts/generate_pdf_report.py"
if entry.startswith("scripts/") and not is_pdf:
    import requests
    import bs4, lxml
    from urllib.parse import urldefrag
    snapshots = evidence["snapshots"]
    def offline_request(self, method, url, **kwargs):
        key = urldefrag(url)[0]
        if key.rstrip("/") == evidence["origin"].rstrip("/"):
            key = evidence["origin"]
        snapshot = snapshots.get(key)
        if method.upper() != "GET" or snapshot is None:
            misses.append(url)
            raise requests.exceptions.ConnectionError("Not collected by Nexus: " + url)
        response = requests.Response()
        response.status_code = snapshot["status"]
        response._content = snapshot["text"].encode("utf-8")
        response.encoding = "utf-8"
        response.url = snapshot["url"]
        response.headers.update(snapshot["headers"])
        return response
    requests.sessions.Session.request = offline_request
module = runpy.run_path(str(root / entry), run_name="nexus_utility")
brand_module = runpy.run_path(str(root / "white-label/brand_config.py"), run_name="nexus_brand")
config_path = root / package["brand"]["path"]
if not config_path.is_file():
    raise RuntimeError("Packaged brand configuration is missing")
brand = brand_module["load_brand"](str(config_path))
origin = evidence.get("origin")
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/data/nexus-output")
out.mkdir(parents=True, exist_ok=True)
if is_pdf:
    adapter = runpy.run_path(str(root / "scripts/nexus_pdf_adapter.py"))
    result = adapter["generate_measured_report"](evidence, out / "GEO-REPORT.pdf", module, brand)
    (out / "report-input.json").write_text(json.dumps(evidence, indent=2))
elif entry.endswith("/fetch_page.py"):
    result = {"page": module["fetch_page"](origin),
              "robots": module["fetch_robots_txt"](origin),
              "llms": module["fetch_llms_txt"](origin),
              "sitemap": module["crawl_sitemap"](origin)}
elif entry.endswith("/citability_scorer.py"):
    result = module["analyze_page_citability"](origin)
elif entry.endswith("/llmstxt_generator.py"):
    result = {"validation": module["validate_llmstxt"](origin), "generation": module["generate_llmstxt"](origin)}
else:
    result = brand
if isinstance(result, dict) and result.get("error"):
    raise RuntimeError(result["error"])
if entry.startswith("scripts/") and not is_pdf and evidence["origin"] not in evidence["snapshots"]:
    raise RuntimeError("Homepage unavailable; cannot execute utility against live evidence")
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/data/nexus-output")
out.mkdir(parents=True, exist_ok=True)
if entry.endswith("/llmstxt_generator.py") and package["brand"]["source"] == "agency":
    # Explicit attribution adapter; never replace the audited site's title or contact.
    def markdown_text(value):
        value = html.escape(str(value))
        for char in ["\\\\", "*", "_", "[", "]", "(", ")", "#", "\`"]:
            value = value.replace(char, "\\\\" + char)
        return value
    attribution = "\\n\\n## Prepared by\\n" + "\\n".join(
        "- " + label + ": " + markdown_text(brand[key])
        for key, label in [("name", "Agency"), ("website", "Agency website"), ("contact_name", "Agency contact"), ("phone", "Agency phone")]
        if brand.get(key)
    ) + "\\n"
    for key in ["generated_llmstxt", "generated_llmstxt_full"]:
        if result["generation"].get(key):
            result["generation"][key] += attribution
payload = {"utility": entry, "result": result, "unavailable_urls": sorted(set(misses)),
           "brand_config": package["brand"],
           "limitations": evidence["limitations"] if is_pdf else ["Sampled snapshot, not a complete crawl. Redirect history is not reproduced.", "Generated llms contact details are upstream placeholders: review before publishing."]}
if entry == "white-label/brand_config.py":
    payload["brand_config"] = package["brand"]
    payload["limitations"] = ["Merged brand configuration. The HTML report demonstrates the saved branding; no site analysis is performed by this loader."]
    (out / "brand.json").write_text(json.dumps(result, indent=2))
(out / "result.json").write_text(json.dumps(payload, indent=2))
def esc(value):
    return html.escape(str(value), quote=True)
colors = brand["colors"]
report = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + esc(brand["name"]) + ' — Toolkit report</title>'
report += '<style>body{font:16px system-ui;margin:0;padding:32px;background:' + colors["bg_deep"] + ';color:' + colors["text_primary"] + '}main{max-width:1000px;margin:auto}header{border-top:8px solid ' + colors["primary"] + ';padding:24px;background:' + colors["bg_card"] + '}h1{color:' + colors["primary"] + '}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:24px;background:' + colors["bg_dark"] + '}footer{overflow-wrap:anywhere;color:' + colors["text_secondary"] + '}</style></head><body><main><header><h1>' + esc(brand["name"]) + '</h1><p>' + esc(brand["cover_tag"]) + '</p><p>'
report += ' · '.join(esc(brand[k]) for k in ["website", "contact_name", "phone"] if brand.get(k))
report += '</p></header><h2>' + esc(entry) + '</h2><p>Site: ' + esc(origin or "Not applicable — brand configuration") + '</p><pre>' + esc(json.dumps(result, indent=2)) + '</pre><h2>Limitations</h2><ul>'
report += ''.join('<li>' + esc(item) + '</li>' for item in payload["limitations"])
report += '</ul><footer>Brand configuration: ' + esc(package["brand"]["source"]) + ' · SHA-256 ' + esc(package["brand"]["revision"]) + '<p>Upstream toolkit sources are unchanged. See LICENSE.txt for attribution and license.</p></footer></main></body></html>'
(out / "report.html").write_text(report)
if entry.endswith("/llmstxt_generator.py"):
    for key, name in [("generated_llmstxt", "llms.txt"), ("generated_llmstxt_full", "llms-full.txt")]:
        text = result["generation"].get(key)
        if not text:
            raise RuntimeError("Generator produced no " + name)
        (out / name).write_text(text)
(out / "LICENSE.txt").write_text((root / "LICENSE").read_text())
print(json.dumps(payload))
print("NEXUS_TOOLKIT_COMPLETED")
`;
