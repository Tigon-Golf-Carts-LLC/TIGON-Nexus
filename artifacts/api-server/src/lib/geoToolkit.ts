import bundle from "./geoBundle.json";

const supported = new Set(["scripts/fetch_page.py", "scripts/citability_scorer.py", "scripts/llmstxt_generator.py", "white-label/brand_config.py"]);
const unsupported: Record<string, string> = {
  "scripts/brand_scanner.py": "Unsupported: requires external platform searches; site snapshots cannot establish brand presence.",
  "scripts/crm_dashboard.py": "Unsupported: requires a local prospect database and terminal UI; no Nexus CRM data adapter.",
  "scripts/webapp/app.py": "Unsupported: a persistent Flask server cannot run in the hosted job sandbox.",
};

export function toolkitSupport(key: string | null) {
  if (!key) return { status: "unverified", reason: "Custom script: hosted execution only; network and additional packages are unavailable." };
  if (supported.has(key)) return { status: "supported", reason: key.startsWith("scripts/") ? "Snapshot adapter: sampled public pages only; no live sandbox network. Requires preinstalled requests, bs4 and lxml." : "Hosted config loader with bundled example configuration." };
  return { status: "unsupported", reason: unsupported[key] ?? "Not an executable toolkit entry point." };
}

// Source files, relative dependencies, example config and MIT license travel together.
// Only this checked-in bundle is packaged; never read arbitrary server filesystem paths.
export function toolkitPackage(key: string) {
  const support = toolkitSupport(key);
  if (support.status !== "supported") throw new Error(support.reason);
  return { entry: key, files: bundle.filter((f) => f.path === "LICENSE" || f.path.startsWith("scripts/") || f.path.startsWith("white-label/") || f.path.startsWith("templates/")) };
}

// Runs ONLY inside Anthropic's hosted sandbox. Original utilities remain unmodified.
export const toolkitRunner = `
import json, sys, pathlib, runpy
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
if entry.startswith("scripts/"):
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
origin = evidence["origin"]
if entry.endswith("/fetch_page.py"):
    result = {"page": module["fetch_page"](origin),
              "robots": module["fetch_robots_txt"](origin),
              "llms": module["fetch_llms_txt"](origin),
              "sitemap": module["crawl_sitemap"](origin)}
elif entry.endswith("/citability_scorer.py"):
    result = module["analyze_page_citability"](origin)
elif entry.endswith("/llmstxt_generator.py"):
    result = {"validation": module["validate_llmstxt"](origin), "generation": module["generate_llmstxt"](origin)}
else:
    result = module["load_brand"](str(root / "white-label/brand.example.json"))
if isinstance(result, dict) and result.get("error"):
    raise RuntimeError(result["error"])
if entry.startswith("scripts/") and evidence["origin"] not in evidence["snapshots"]:
    raise RuntimeError("Homepage unavailable; cannot execute utility against live evidence")
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/mnt/data/nexus-output")
out.mkdir(parents=True, exist_ok=True)
payload = {"utility": entry, "result": result, "unavailable_urls": sorted(set(misses)),
           "limitations": ["Sampled snapshot, not a complete crawl. Redirect history is not reproduced.", "Generated llms contact details are upstream placeholders: review before publishing."]}
(out / "result.json").write_text(json.dumps(payload, indent=2))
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
