export const GEO_MODES = [
  "audit", "quick", "citability", "crawlers", "llmstxt", "brands", "platforms",
  "schema", "technical", "content", "report", "report-pdf", "compare", "proposal", "prospect",
] as const;
export const SKILL_PROGRAMS = [
  { program: "geo", label: "GEO Tool", sections: ["all", ...GEO_MODES] },
  { program: "skills", label: "Skills Workbench", sections: ["all", "instructions", "scripts"] },
  { program: "serp", label: "Share of Voice", sections: ["recommendations"] },
  { program: "ai", label: "AI Insights", sections: ["insights"] },
] as const;
