export const SALES_MODES = [
  { key: "prospect", label: "Full prospect analysis", description: "Five specialist analyses and a consolidated sales brief.", requiresUrl: true, calls: 6 },
  { key: "quick", label: "Quick snapshot", description: "A focused prospect overview.", requiresUrl: true, calls: 1 },
  { key: "research", label: "Company research", description: "Evidence-based company profile and business context.", requiresUrl: true, calls: 1 },
  { key: "qualify", label: "Lead qualification", description: "BANT and MEDDIC assessment; unknown facts stay unknown.", requiresUrl: true, calls: 1 },
  { key: "contacts", label: "Decision makers", description: "Publicly listed people and buying-committee research gaps.", requiresUrl: true, calls: 1 },
  { key: "outreach", label: "Outreach sequence", description: "Personalized email drafts; nothing is sent.", requiresUrl: false, calls: 1 },
  { key: "followup", label: "Follow-up sequence", description: "Draft follow-ups using your supplied conversation context.", requiresUrl: false, calls: 1 },
  { key: "prep", label: "Meeting preparation", description: "Questions, agenda, and a prospect briefing.", requiresUrl: true, calls: 1 },
  { key: "proposal", label: "Client proposal", description: "A draft proposal from your offer, scope, and pricing.", requiresUrl: false, calls: 1 },
  { key: "objections", label: "Objection handling", description: "Responses to objections for your offer and audience.", requiresUrl: false, calls: 1 },
  { key: "icp", label: "Ideal customer profile", description: "Build an ICP from your product and target-market context.", requiresUrl: false, calls: 1 },
  { key: "competitors", label: "Competitive intelligence", description: "Positioning analysis with clearly marked research gaps.", requiresUrl: true, calls: 1 },
  { key: "report", label: "Sales report", description: "Summarize your latest completed sales runs and supplied pipeline facts.", requiresUrl: false, calls: 1 },
  { key: "report-pdf", label: "PDF report", description: "Create a sales report ready for local PDF export.", requiresUrl: false, calls: 1 },
] as const;
export const SALES_AGENT_KEYS = ["company", "contacts", "opportunity", "competitive", "strategy"];
