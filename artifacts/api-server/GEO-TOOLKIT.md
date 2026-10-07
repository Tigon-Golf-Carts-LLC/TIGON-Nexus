# Hosted GEO toolkit utilities

The original `src/lib/geoBundle.json` is unchanged, including its MIT license
and attribution to Zubair Trabzada. Nexus packages the checked-in sources,
relative files, templates and example brand config together. Uploaded scripts
are never executed on the Nexus server.

## Audited executable inventory

| Source | Availability | Execution |
| --- | --- | --- |
| `scripts/fetch_page.py` | Snapshot-adapted | Original page, robots, llms and sitemap functions |
| `scripts/citability_scorer.py` | Snapshot-adapted | Original passage scoring and page analysis |
| `scripts/llmstxt_generator.py` | Snapshot-adapted | Original validation and generation; downloadable llms.txt and llms-full.txt |
| `white-label/brand_config.py` | Hosted | Original config loader with the bundled example config |
| `scripts/brand_scanner.py` | Unsupported | External platform searches are not covered by site snapshots |
| `scripts/crm_dashboard.py` | Unsupported | Requires a local prospect database and terminal UI |
| `scripts/webapp/app.py` | Unsupported | Requires a persistent Flask server, not a bounded hosted job |

The remaining bundle files are instructions, templates, schemas and supporting
assets, not executable entry points. Custom uploads remain **unverified** hosted
scripts: no arbitrary dependency installation or internet access is provided.

## Input and execution boundary

The public-site collector uses the existing connection-time DNS/IP validation,
manual redirects and same-host restrictions. Raw responses retain actual status
and a small allowlist of headers, never cookies. Collection is limited to 12 URLs,
2 MB per response and 4 MB total. Missing requests remain unavailable, not 404s.
Sampling is bounded; nested sitemaps and linked pages outside the sample are
reported as unavailable, never fetched by the sandbox.

The hosted wrapper extracts the source tree, checks preinstalled Python
dependencies (`requests`, `bs4`, `lxml`), and replaces requests' transport with
snapshot lookup. It invokes the original utility functions. The config loader
needs only Python's standard library. Unsupported entry points fail before a
provider execution call. Runtime/package errors fail the run; no pip install,
source rewriting or model-generated substitute results are allowed.

Wrapper defaults are fixed: page fetch runs the combined checks, llms runs both
validation and generation, and config loading uses the example config. Free-text
instructions do not change these entry points. Generated contact details are
upstream placeholders; reports warn to review before publication.

## Outputs

Hosted output bytes go to private App Storage. Run execution JSON holds only
file metadata and storage references. Downloads require the same authenticated,
provisioned account access as GEO run history, resolve file IDs against a saved
run, and force attachment/octet-stream delivery with no-sniff and sandbox headers.
Outputs are capped at 12 files, 10 MB per file and 20 MB total. Partial outputs
are cleaned when a run fails; temporary provider files are deleted after copying.
Required toolkit outputs (including the license) must be present before success.

## Verification

`pnpm --filter @workspace/api-server exec vitest run src/lib/geoToolkit.test.ts src/lib/geoToolkitInputs.test.ts src/lib/geoModels.hosted.test.ts src/lib/geoOutputs.test.ts src/lib/sitemapService.ssrf.test.ts`

Python packages in the root `pyproject.toml` are development fixture dependencies,
not a production execution path. Tests run only the checked-in toolkit with
credentials removed and socket connections forbidden. These tests execute all
four adapted entries and inspect actual output files. Hosted protocol/persistence
tests mock Anthropic to avoid billable calls; they do not certify a live account's
API access or sandbox package inventory.
