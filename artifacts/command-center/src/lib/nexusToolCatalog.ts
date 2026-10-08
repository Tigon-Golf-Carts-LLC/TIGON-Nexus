/** Navigation directory of existing app programs. Links only open pages; nothing runs from here. */
export interface ProgramLink { href: string; name: string; desc: string; category: string; admin?: boolean }

const P = (category: string, list: [string, string, string, boolean?][]): ProgramLink[] =>
  list.map(([href, name, desc, admin]) => ({ href, name, desc, category, admin }));

export const PROGRAMS: ProgramLink[] = [
  ...P("Overview", [
    ["/dashboard", "Dashboard", "Portfolio summary and key metrics"],
    ["/nexus/console", "NEXUS Assistant", "Chat and voice console"],
    ["/nexus/google", "My Gmail and Calendar", "Search your own mail and events; approve drafts before anything is sent or saved"],
    ["/digest", "AI Digest", "Periodic AI-written summaries"],
    ["/results", "AI Results", "Outcomes from AI-assisted work"],
  ]),
  ...P("GEO and search", [
    ["/geo", "GEO Tool", "All GEO command modes; scans run only when you start them there"],
    ["/sales", "AI Sales Team", "Prospect research and sales drafts; runs only when you confirm paid AI credits there"],
    ["/skills", "Skills", "Saved GEO skills and playbooks"],
    ["/search-surfaces", "Search Surfaces", "Where your sites appear in search"],
    ["/ai-search", "AI Search", "AI visibility across assistants"],
    ["/technical", "Technical Issues", "SEO and site health findings"],
    ["/discoveries", "Discoveries", "New opportunities found by monitoring"],
  ]),
  ...P("Assets and market", [
    ["/assets", "Digital Assets", "Websites and properties in the portfolio"],
    ["/competitors", "Competitors", "Competitor tracking"],
    ["/reviews", "Reviews", "Review monitoring"],
    ["/publisher", "Publisher", "Content publishing workflow"],
    ["/replit-projects", "Replit Projects", "Linked Replit projects"],
  ]),
  ...P("Revenue and reporting", [
    ["/paid", "Paid Channels", "Paid spend and performance"],
    ["/attribution", "Attribution", "Channel attribution and ROI"],
    ["/reports", "Reports", "Generated reports and exports"],
    ["/changelog", "Change Log", "Recorded site changes"],
    ["/archive", "Historical Archive", "Past data snapshots"],
  ]),
  ...P("Monitoring and connections", [
    ["/alerts", "Alerts", "Open and resolved alerts"],
    ["/connections", "Connections", "Connected data sources"],
  ]),
  ...P("Settings", [
    ["/settings/nexus", "NEXUS Voice", "Voice provider, speed and sample"],
    ["/settings/alerts", "Alert Preferences", "How you receive alerts"],
    ["/settings/connect-claude", "Connect to Claude", "Claude connection"],
    ["/settings/twilio", "Call Tracking", "Call tracking numbers"],
    ["/settings/platform-credentials", "Platform Credentials", "Stored platform credentials"],
    ["/settings/users", "Users", "Team members"],
    ["/settings/sync", "Sync Status", "Data sync health"],
    ["/settings/utm", "UTM Settings", "Campaign tagging rules", true],
    ["/settings/ai-usage", "AI Usage", "AI spend and limits", true],
    ["/settings/audit", "Audit Log", "Security and change audit", true],
  ]),
];

export type QuickTool = "portfolio" | "websites" | "alerts" | "performance" | "time";
export const QUICK_TOOLS: { id: QuickTool; label: string; phrase: string; desc: string }[] = [
  { id: "portfolio", label: "Portfolio summary", phrase: "Show my portfolio", desc: "Global counts across the portfolio" },
  { id: "websites", label: "Websites", phrase: "Show my websites", desc: "Bounded list of websites" },
  { id: "alerts", label: "Open alerts", phrase: "List open alerts", desc: "Bounded list of open alerts" },
  { id: "performance", label: "Website performance", phrase: "Show website performance", desc: "Recent performance summary" },
  { id: "time", label: "Current time", phrase: "What time is it", desc: "Server date and time" },
];
