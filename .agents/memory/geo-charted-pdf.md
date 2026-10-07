---
name: GEO charted PDF evidence boundary
description: Why the hosted PDF uses a measured adapter and pinned upstream chart renderer.
---
The upstream toolkit replaced its charted ReportLab generator with a pandoc/Chrome print pipeline; the imported bundle contained instructions but no executable PDF generator.

**Why:** Calling the historical generator's default report layout would silently render absent GEO, brand, and platform scores as zero. Those scores are not measured by Nexus.

**How to apply:** Retain the pinned, MIT-licensed chart renderer and measured-evidence adapter when updating the toolkit. Do not replace missing measurements with zero or model-written scores. Direct Anthropic hosted execution is a separate credential boundary from text AI integrations; an unavailable runtime must fail explicitly without a Markdown/print fallback.
