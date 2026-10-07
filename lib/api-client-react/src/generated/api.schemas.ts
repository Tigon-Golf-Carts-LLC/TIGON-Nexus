export interface NexusGeoPayload { [key: string]: unknown }

export type NexusGeoInputProvider = typeof NexusGeoInputProvider[keyof typeof NexusGeoInputProvider];


export const NexusGeoInputProvider = {
  claude: 'claude',
  openai: 'openai',
  gemini: 'gemini',
} as const;

export interface NexusGeoInput {
  targetUrl?: string;
  websiteId?: number;
  mode: string;
  provider: NexusGeoInputProvider;
  skillId?: number;
  /** @maxLength 10000 */
  instructions?: string;
  confirmCost?: boolean;
  confirmExternalSearchCost?: boolean;
}

export interface NexusSkillAssignment {
  program: string;
  section: string;
}

export interface NexusSkillUpdate {
  name?: string;
  enabled?: boolean;
  assignments?: NexusSkillAssignment[];
}

export interface NexusSkillInput {
  name: string;
  filename: string;
  /** @maxLength 200000 */
  content: string;
  assignments: NexusSkillAssignment[];
}

export interface ReplitProject {
  id: number;
  name: string;
  replId: string;
  replSlug?: string | null;
  websiteId?: number | null;
  websiteDomain?: string | null;
  status: string;
  lastFixAt?: string | null;
  lastDeployAt?: string | null;
  createdAt: string;
}

export interface CreateReplitProjectRequest {
  name: string;
  replId: string;
  apiToken: string;
  websiteId?: number | null;
}

export interface ReplitVerifyResult {
  ok: boolean;
  replTitle?: string | null;
  replUrl?: string | null;
  error?: string | null;
}

export type ReplitFixJobStatus = typeof ReplitFixJobStatus[keyof typeof ReplitFixJobStatus];


export const ReplitFixJobStatus = {
  pending: 'pending',
  running: 'running',
  completed: 'completed',
  failed: 'failed',
} as const;

export interface ReplitFixJob {
  id: number;
  projectId: number;
  status: ReplitFixJobStatus;
  summary?: string | null;
  fixesApplied?: unknown | null;
  error?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
}

export interface FixAndDeployResponse {
  jobId: number;
  message: string;
}

export interface TwilioNumber {
  sid: string;
  phoneNumber: string;
  /** @nullable */
  friendlyName?: string | null;
}

export interface TwilioStatus {
  configured: boolean;
  connected: boolean;
  /** @nullable */
  accountFriendlyName?: string | null;
  /** @nullable */
  error?: string | null;
  numbers: TwilioNumber[];
}

export interface TwilioAvailableNumber {
  phoneNumber: string;
  friendlyName: string;
  /** @nullable */
  locality?: string | null;
  /** @nullable */
  region?: string | null;
  isoCountry: string;
}

export interface TwilioAvailableNumbers {
  numbers: TwilioAvailableNumber[];
}

export interface TwilioPurchaseInput {
  websiteId: number;
  /** @minLength 1 */
  phoneNumber: string;
}

export interface TwilioPurchaseResult {
  websiteId: number;
  phoneNumber: string;
}

export interface TwilioNumberInput {
  /** @nullable */
  phoneNumber?: string | null;
}

export interface TwilioNumberResult {
  websiteId: number;
  /** @nullable */
  phoneNumber?: string | null;
}

export interface CallRecord {
  sid: string;
  direction: string;
  from: string;
  to: string;
  status: string;
  /** @nullable */
  startTime?: string | null;
  /** @nullable */
  duration?: number | null;
}

export interface CallAnalytics {
  available: boolean;
  /** @nullable */
  message?: string | null;
  /** @nullable */
  phoneNumber?: string | null;
  inbound: number;
  outbound: number;
  total: number;
  recentCalls: CallRecord[];
}

export interface CallReportRow {
  websiteId: number;
  domain: string;
  /** @nullable */
  phoneNumber?: string | null;
  /** @nullable */
  inbound: number | null;
  /** @nullable */
  outbound: number | null;
  /** @nullable */
  total: number | null;
}

export interface CallReportTotals {
  inbound: number;
  outbound: number;
  total: number;
}

export interface CallReport {
  available: boolean;
  /** @nullable */
  message?: string | null;
  startDate: string;
  endDate: string;
  rows: CallReportRow[];
  accountTotals: CallReportTotals;
}

export interface ResetSampleDataResult {
  deletedWebsites: number;
  deletedSyncJobs: number;
  deletedDiscoveries: number;
}

export interface HealthStatus {
  status: string;
}

export type UserRole = typeof UserRole[keyof typeof UserRole];


export const UserRole = {
  admin: 'admin',
  analyst: 'analyst',
  publisher: 'publisher',
  viewer: 'viewer',
} as const;

export interface User {
  id: number;
  clerkId: string;
  email: string;
  /** @nullable */
  name?: string | null;
  /** @nullable */
  avatarUrl?: string | null;
  role: UserRole;
  createdAt: string;
}

export type UserRoleUpdateRole = typeof UserRoleUpdateRole[keyof typeof UserRoleUpdateRole];


export const UserRoleUpdateRole = {
  admin: 'admin',
  analyst: 'analyst',
  publisher: 'publisher',
  viewer: 'viewer',
} as const;

export interface UserRoleUpdate {
  role: UserRoleUpdateRole;
}

export interface PlatformCredentialStatus {
  platform: string;
  displayName: string;
  configured: boolean;
  /** Provided/billed via Replit AI Integrations; no key required */
  managed?: boolean;
  oauthSupported: boolean;
  redirectUri: string;
  setupSteps?: string[];
  /** @nullable */
  consoleUrl?: string | null;
  /** @nullable */
  testedAt?: string | null;
  /** @nullable */
  testPassed?: boolean | null;
}

export type PlatformCredentialInputAdditionalConfig = {[key: string]: string};

export interface PlatformCredentialInput {
  clientId: string;
  clientSecret: string;
  additionalConfig?: PlatformCredentialInputAdditionalConfig;
}

export interface CredentialTestResult {
  success: boolean;
  message: string;
}

export type ConnectionStatus = typeof ConnectionStatus[keyof typeof ConnectionStatus];


export const ConnectionStatus = {
  connected: 'connected',
  expired: 'expired',
  error: 'error',
  syncing: 'syncing',
} as const;

export interface Connection {
  id: number;
  platform: string;
  accountName: string;
  /** @nullable */
  accountEmail?: string | null;
  /** @nullable */
  avatarUrl?: string | null;
  status: ConnectionStatus;
  propertyCount: number;
  /** @nullable */
  lastSynced?: string | null;
  /** @nullable */
  errorMessage?: string | null;
  createdAt: string;
  userId: number;
}

export interface OAuthInitiateInput {
  platform: string;
  /** @nullable */
  redirectTo?: string | null;
}

export interface OAuthInitiateResult {
  authUrl: string;
  state: string;
}

export interface TokenConnectInput {
  platform: string;
  apiToken: string;
  /** @nullable */
  accountLabel?: string | null;
}

export type WebsiteDataStatus = typeof WebsiteDataStatus[keyof typeof WebsiteDataStatus];


export const WebsiteDataStatus = {
  synced: 'synced',
  syncing: 'syncing',
  error: 'error',
  pending: 'pending',
  new: 'new',
} as const;

export interface Website {
  id: number;
  domain: string;
  /** @nullable */
  displayName?: string | null;
  starred: boolean;
  /** 0-100 health score */
  healthScore: number;
  dataStatus: WebsiteDataStatus;
  clicks7d: number;
  impressions7d: number;
  /** Click-through rate as a percentage */
  ctr7d: number;
  avgPosition7d: number;
  /** @nullable */
  sessions7d?: number | null;
  /** Percentage change vs previous period */
  clicksChange: number;
  impressionsChange: number;
  /** @nullable */
  sessionsChange?: number | null;
  /** @nullable */
  lastSynced?: string | null;
  tags?: string[];
  /** @nullable */
  gscPropertyUrl?: string | null;
  /** @nullable */
  ga4PropertyId?: string | null;
  /** @nullable */
  bingSiteUrl?: string | null;
  /** @nullable */
  yandexHostId?: string | null;
  /** @nullable */
  bingClicks7d?: number | null;
  /** @nullable */
  bingImpressions7d?: number | null;
  /** @nullable */
  yandexClicks7d?: number | null;
  /** @nullable */
  yandexImpressions7d?: number | null;
  /** @nullable */
  cfRequests7d?: number | null;
  /** @nullable */
  cfThreatsBlocked7d?: number | null;
  /** @nullable */
  cfCachePercent?: number | null;
  /** @nullable */
  cfBotPercent?: number | null;
  /** @nullable */
  youtubeChannelId?: string | null;
  /** @nullable */
  ytSubscribers?: number | null;
  /** @nullable */
  ytViews28d?: number | null;
  /** @nullable */
  ytWatchHours28d?: number | null;
  /** @nullable */
  ytVideos?: number | null;
  /** @nullable */
  merchantCenterId?: string | null;
  /** @nullable */
  mcProductsActive?: number | null;
  /** @nullable */
  mcProductsDisapproved?: number | null;
  /** @nullable */
  mcProductsPending?: number | null;
  /**
     * E.164 phone number assigned to this asset for Twilio call tracking
     * @nullable
     */
  twilioPhoneNumber?: string | null;
  /**
     * Free-form strategy notes written by the team for this asset
     * @nullable
     */
  strategyNotes?: string | null;
  /**
     * Specific instructions for the team to follow for this asset
     * @nullable
     */
  instructions?: string | null;
  /** @nullable */
  mcShoppingClicks7d?: number | null;
  /** @nullable */
  mcShoppingImpressions7d?: number | null;
  createdAt: string;
}

export type SearchQueryTrend = typeof SearchQueryTrend[keyof typeof SearchQueryTrend];


export const SearchQueryTrend = {
  rising: 'rising',
  falling: 'falling',
  stable: 'stable',
} as const;

export interface SearchQuery {
  query: string;
  /** The page URL this query most often ranks on (top page by clicks), or null if unknown. */
  page?: string | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  trend?: SearchQueryTrend;
}

export interface PageMetric {
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface DailyMetric {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  avgPosition: number;
  /** @nullable */
  sessions?: number | null;
}

export type OpportunityFlagType = typeof OpportunityFlagType[keyof typeof OpportunityFlagType];


export const OpportunityFlagType = {
  low_ctr: 'low_ctr',
  striking_distance: 'striking_distance',
  rising_query: 'rising_query',
  traffic_drop: 'traffic_drop',
  new_content_gap: 'new_content_gap',
} as const;

export type OpportunityFlagPriority = typeof OpportunityFlagPriority[keyof typeof OpportunityFlagPriority];


export const OpportunityFlagPriority = {
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export interface OpportunityFlag {
  type: OpportunityFlagType;
  label: string;
  description: string;
  priority: OpportunityFlagPriority;
  /** @nullable */
  affectedQuery?: string | null;
}

export interface WebsiteDetail {
  website: Website;
  topQueries: SearchQuery[];
  topPages: PageMetric[];
  recentMetrics: DailyMetric[];
  opportunityFlags?: OpportunityFlag[];
}

export type WebsiteMetricsPeriod = typeof WebsiteMetricsPeriod[keyof typeof WebsiteMetricsPeriod];


export const WebsiteMetricsPeriod = {
  NUMBER_7: 7,
  NUMBER_28: 28,
  NUMBER_90: 90,
} as const;

export interface YoyMetric {
  date: string;
  clicks: number;
  impressions: number;
  /** @nullable */
  sessions?: number | null;
}

export interface MetricTotals {
  clicks: number;
  impressions: number;
  avgCtr: number;
  avgPosition: number;
  /** @nullable */
  sessions?: number | null;
}

export interface WebsiteMetrics {
  websiteId: number;
  period: WebsiteMetricsPeriod;
  /** Whether enough continuous history (13+ months) exists for a year-over-year comparison */
  yoyAvailable?: boolean;
  /**
     * Prior-year daily series aligned to the current window (included automatically when 13+ months of history exists; otherwise null)
     * @nullable
     */
  yoy?: YoyMetric[] | null;
  daily: DailyMetric[];
  totals?: MetricTotals;
}

export type PortfolioSummaryWebsitesByStatus = {[key: string]: number};

export interface PortfolioSummary {
  totalWebsites: number;
  starredWebsites?: number;
  totalClicks7d: number;
  totalImpressions7d: number;
  avgCtr7d: number;
  avgPosition7d: number;
  totalSessions7d: number;
  clicksChange: number;
  impressionsChange: number;
  sessionsChange: number;
  websitesByStatus: PortfolioSummaryWebsitesByStatus;
  activeConnections?: number;
  newWebsitesDiscovered?: number;
}

export interface MoverWebsite {
  websiteId: number;
  domain: string;
  clicksChange: number;
  clicks7d: number;
  clicks14d: number;
  impressionsChange?: number;
}

export interface PortfolioMovers {
  gainers: MoverWebsite[];
  losers: MoverWebsite[];
}

export type SyncJobStatusStatus = typeof SyncJobStatusStatus[keyof typeof SyncJobStatusStatus];


export const SyncJobStatusStatus = {
  pending: 'pending',
  running: 'running',
  completed: 'completed',
  failed: 'failed',
} as const;

export interface SyncJobStatus {
  id: number;
  source: string;
  /** @nullable */
  connectionId?: number | null;
  status: SyncJobStatusStatus;
  /**
     * 0-100 percentage
     * @nullable
     */
  progress?: number | null;
  /** @nullable */
  propertiesSynced?: number | null;
  /** @nullable */
  newPropertiesFound?: number | null;
  /** @nullable */
  errorMessage?: string | null;
  startedAt: string;
  /** @nullable */
  completedAt?: string | null;
}

export type SyncTriggerInputSource = typeof SyncTriggerInputSource[keyof typeof SyncTriggerInputSource];


export const SyncTriggerInputSource = {
  google_search_console: 'google_search_console',
  google_analytics: 'google_analytics',
  cloudflare: 'cloudflare',
  bing: 'bing',
  yandex: 'yandex',
  all: 'all',
} as const;

export interface SyncTriggerInput {
  source: SyncTriggerInputSource;
  /** @nullable */
  connectionId?: number | null;
  /**
     * Scope the sync to a single website (by id) instead of the whole portfolio.
     * @nullable
     */
  websiteId?: number | null;
}

export interface BreakdownItem {
  label: string;
  /** @nullable */
  clicks?: number | null;
  /** @nullable */
  impressions?: number | null;
  /** @nullable */
  ctr?: number | null;
  /** @nullable */
  position?: number | null;
  /** @nullable */
  sessions?: number | null;
  /** @nullable */
  percentage?: number | null;
}

export interface WebsiteBreakdowns {
  websiteId: number;
  trafficSources: BreakdownItem[];
  topPages: BreakdownItem[];
  countries: BreakdownItem[];
  devices: BreakdownItem[];
}

export type SearchSurfaceMetricSurface = typeof SearchSurfaceMetricSurface[keyof typeof SearchSurfaceMetricSurface];


export const SearchSurfaceMetricSurface = {
  web: 'web',
  image: 'image',
  ai_overview: 'ai_overview',
  shopping: 'shopping',
  video: 'video',
} as const;

export interface SearchSurfaceMetric {
  surface: SearchSurfaceMetricSurface;
  clicks7d: number;
  impressions7d: number;
  /** Click-through rate as a percentage */
  ctr: number;
  avgPosition: number;
  /** Percentage change vs previous period */
  clicksChange: number;
  /**
     * For ai_overview, percentage of tracked queries where the site appears
     * @nullable
     */
  presencePct?: number | null;
}

export interface WebsiteSearchSurfaces {
  websiteId: number;
  surfaces: SearchSurfaceMetric[];
}

export interface PortfolioSearchSurfaces {
  surfaces: SearchSurfaceMetric[];
}

export interface YoutubeChannel {
  id: string;
  title: string;
  /** @nullable */
  customUrl?: string | null;
  subscriberCount: number;
  /** @nullable */
  thumbnailUrl?: string | null;
}

export interface MerchantAccount {
  id: string;
  name: string;
}

export interface StrategyNotesUpdateRequest {
  /** @nullable */
  strategyNotes?: string | null;
  /** @nullable */
  instructions?: string | null;
}

export interface StrategyNotesResponse {
  /** @nullable */
  strategyNotes?: string | null;
  /** @nullable */
  instructions?: string | null;
}

export interface YoutubeChannelLinkRequest {
  /** @minLength 1 */
  channelId: string;
}

export interface MerchantCenterLinkRequest {
  /** @minLength 1 */
  merchantId: string;
}

export interface YoutubeVideo {
  title: string;
  views: number;
  watchHours: number;
  likes: number;
  comments: number;
  impressions: number;
  ctr: number;
  /** @nullable */
  publishedAt?: string | null;
}

export interface YoutubeOverview {
  websiteId: number;
  connected: boolean;
  /** @nullable */
  channelId?: string | null;
  /** @nullable */
  subscribers?: number | null;
  /** @nullable */
  views28d?: number | null;
  /** @nullable */
  watchHours28d?: number | null;
  /** @nullable */
  videoCount?: number | null;
  topVideos?: YoutubeVideo[];
}

export type MerchantProductStatus = typeof MerchantProductStatus[keyof typeof MerchantProductStatus];


export const MerchantProductStatus = {
  approved: 'approved',
  disapproved: 'disapproved',
  pending: 'pending',
} as const;

export interface MerchantProduct {
  title: string;
  status: MerchantProductStatus;
  /** @nullable */
  issue?: string | null;
  /** @nullable */
  price?: number | null;
  clicks7d: number;
  impressions7d: number;
}

export interface MerchantOverview {
  websiteId: number;
  connected: boolean;
  /** @nullable */
  merchantCenterId?: string | null;
  /** @nullable */
  productsActive?: number | null;
  /** @nullable */
  productsDisapproved?: number | null;
  /** @nullable */
  productsPending?: number | null;
  /** @nullable */
  shoppingClicks7d?: number | null;
  /** @nullable */
  shoppingImpressions7d?: number | null;
  products?: MerchantProduct[];
}

export interface DiscoveryAsset {
  id: number;
  domain: string;
  displayName: string;
  dataStatus: string;
  /** @nullable */
  healthScore: number | null;
  clicks7d?: number;
  impressions7d?: number;
  /** @nullable */
  lastSynced?: string | null;
  tags?: string[];
}

export type DiscoveryStatus = typeof DiscoveryStatus[keyof typeof DiscoveryStatus];


export const DiscoveryStatus = {
  new: 'new',
  reviewed: 'reviewed',
  dismissed: 'dismissed',
  merged: 'merged',
} as const;

export interface Discovery {
  id: number;
  domain: string;
  source: string;
  /** @nullable */
  websiteId?: number | null;
  status: DiscoveryStatus;
  /** @nullable */
  message?: string | null;
  discoveredAt: string;
  asset?: DiscoveryAsset | null;
}

export type DiscoveryUpdateInputStatus = typeof DiscoveryUpdateInputStatus[keyof typeof DiscoveryUpdateInputStatus];


export const DiscoveryUpdateInputStatus = {
  new: 'new',
  reviewed: 'reviewed',
  dismissed: 'dismissed',
  merged: 'merged',
} as const;

export interface DiscoveryUpdateInput {
  status: DiscoveryUpdateInputStatus;
}

export interface DiscoveryRunResult {
  /** Number of new properties discovered in this scan */
  discovered: number;
  jobId: number;
  message?: string;
}

export interface AiActionStep {
  step: string;
  detail: string;
  expectedImpact: string;
}

export interface AiMetricSnapshot {
  capturedAt: string;
  clicks7d: number;
  impressions7d: number;
  ctr7d: number;
  avgPosition7d: number;
}

export type AiInsightScope = typeof AiInsightScope[keyof typeof AiInsightScope];


export const AiInsightScope = {
  portfolio: 'portfolio',
  site: 'site',
} as const;

export type AiInsightCategory = typeof AiInsightCategory[keyof typeof AiInsightCategory];


export const AiInsightCategory = {
  working: 'working',
  declining: 'declining',
  gap: 'gap',
  quick_win: 'quick_win',
  trend: 'trend',
} as const;

export type AiInsightPriority = typeof AiInsightPriority[keyof typeof AiInsightPriority];


export const AiInsightPriority = {
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export type AiInsightStatus = typeof AiInsightStatus[keyof typeof AiInsightStatus];


export const AiInsightStatus = {
  new: 'new',
  done: 'done',
  dismissed: 'dismissed',
  snoozed: 'snoozed',
} as const;

export interface AiInsight {
  id: number;
  scope: AiInsightScope;
  /** @nullable */
  websiteId?: number | null;
  /** @nullable */
  websiteDomain?: string | null;
  category: AiInsightCategory;
  title: string;
  summary: string;
  priority: AiInsightPriority;
  /** @nullable */
  expectedImpact?: string | null;
  actionPlan: AiActionStep[];
  status: AiInsightStatus;
  /** @nullable */
  snoozedUntil?: string | null;
  /** @nullable */
  doneAt?: string | null;
  /**
     * Email of the team member who marked this insight reviewed & fixed (set when status becomes done)
     * @nullable
     */
  reviewedBy?: string | null;
  createdAt: string;
}

export type MarkAllReviewedInputScope = typeof MarkAllReviewedInputScope[keyof typeof MarkAllReviewedInputScope];


export const MarkAllReviewedInputScope = {
  portfolio: 'portfolio',
  site: 'site',
} as const;

export interface MarkAllReviewedInput {
  scope: MarkAllReviewedInputScope;
  websiteId?: number;
}

export interface MarkAllReviewedResult {
  /** Number of insights transitioned to done/reviewed */
  count: number;
}

export interface AssetReview {
  id: number;
  websiteId: number;
  /** @nullable */
  reviewedBy?: string | null;
  reviewedAt: string;
}

export interface AssetReviewInput {
  websiteId: number;
}

export interface AssetReviewBulkInput {
  websiteIds: number[];
}

export type CompletedWorkItemKind = typeof CompletedWorkItemKind[keyof typeof CompletedWorkItemKind];


export const CompletedWorkItemKind = {
  insight: 'insight',
  asset_review: 'asset_review',
  recommendation_step: 'recommendation_step',
} as const;

export interface CompletedWorkItem {
  id: string;
  kind: CompletedWorkItemKind;
  title: string;
  /** @nullable */
  domain?: string | null;
  /** @nullable */
  websiteId?: number | null;
  /** @nullable */
  category?: string | null;
  /** @nullable */
  priority?: string | null;
  /** @nullable */
  reviewedBy?: string | null;
  completedAt: string;
}

export interface PerformanceTotals {
  websites: number;
  clicks7d: number;
  impressions7d: number;
  sessions7d: number;
  avgCtr: number;
  avgPosition: number;
  avgHealth: number;
  /** @nullable */
  avgAiVisibility: number | null;
  threatsBlocked7d: number;
}

export interface StatusBreakdownItem {
  status: string;
  count: number;
}

export interface PerformerItem {
  websiteId: number;
  domain: string;
  clicks7d: number;
  clicksChange: number;
  healthScore: number;
}

export interface NeedsAttentionItem {
  websiteId: number;
  domain: string;
  reason: string;
  clicks7d: number;
  healthScore: number;
  avgPosition: number;
}

export interface PerformanceReport {
  generatedAt: string;
  totals: PerformanceTotals;
  statusBreakdown: StatusBreakdownItem[];
  topPerformers: PerformerItem[];
  bottomPerformers: PerformerItem[];
  needsAttention: NeedsAttentionItem[];
}

export interface MarketingBucket {
  period: string;
  periodStart: string;
  clicks: number;
  impressions: number;
  sessions: number;
  postsPublished: number;
  attributedSessions: number;
  conversions: number;
  revenue: number;
}

export interface MarketingTotals {
  clicks: number;
  impressions: number;
  sessions: number;
  postsPublished: number;
  attributedSessions: number;
  conversions: number;
  revenue: number;
}

export type MarketingReportGranularity = typeof MarketingReportGranularity[keyof typeof MarketingReportGranularity];


export const MarketingReportGranularity = {
  week: 'week',
  month: 'month',
  quarter: 'quarter',
  year: 'year',
} as const;

export interface MarketingReport {
  granularity: MarketingReportGranularity;
  generatedAt: string;
  buckets: MarketingBucket[];
  totals: MarketingTotals;
}

export type FocusItemSeverity = typeof FocusItemSeverity[keyof typeof FocusItemSeverity];


export const FocusItemSeverity = {
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export type FocusItemKind = typeof FocusItemKind[keyof typeof FocusItemKind];


export const FocusItemKind = {
  declining: 'declining',
  insight: 'insight',
  unreviewed: 'unreviewed',
  error: 'error',
  opportunity: 'opportunity',
} as const;

export interface FocusItem {
  title: string;
  detail: string;
  severity: FocusItemSeverity;
  kind: FocusItemKind;
  /** @nullable */
  domain?: string | null;
}

export interface PrioritiesSummary {
  completedLast30d: number;
  openHighPriorityInsights: number;
  decliningDomains: number;
  needsAttention: number;
}

export interface PrioritiesReport {
  generatedAt: string;
  monthLabel: string;
  narrative: string;
  focusItems: FocusItem[];
  summary: PrioritiesSummary;
}

export type SerpCostReportRowFrequency = typeof SerpCostReportRowFrequency[keyof typeof SerpCostReportRowFrequency];


export const SerpCostReportRowFrequency = {
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'monthly',
} as const;

export interface SerpCostReportRow {
  websiteId: number;
  domain: string;
  frequency: SerpCostReportRowFrequency;
  enabled: boolean;
  keywordCount: number;
  estimatedMonthlyCostUsd: number;
  actualCostUsd: number;
  actualQueries: number;
  /** @nullable */
  lastRunAt: string | null;
}

export interface SerpCostRecentRun {
  /** @nullable */
  websiteId: number | null;
  /** @nullable */
  domain: string | null;
  queries: number;
  costUsd: number;
  triggeredBy: string;
  createdAt: string;
}

export interface SerpCostReportTotals {
  estimatedMonthlyCostUsd: number;
  actualCostUsd: number;
  actualQueries: number;
  trackedDomains: number;
  scheduledDomains: number;
}

export interface SerpCostReport {
  costPerQueryUsd: number;
  totals: SerpCostReportTotals;
  perDomain: SerpCostReportRow[];
  recentRuns: SerpCostRecentRun[];
}

export type GenerateAiInsightsInputScope = typeof GenerateAiInsightsInputScope[keyof typeof GenerateAiInsightsInputScope];


export const GenerateAiInsightsInputScope = {
  portfolio: 'portfolio',
  site: 'site',
} as const;

export interface GenerateAiInsightsInput {
  scope: GenerateAiInsightsInputScope;
  websiteId?: number;
  /** Bypass the cache and regenerate even if a recent run exists */
  force?: boolean;
}

export interface AiRunContextSummary {
  focusKeywords: number;
  declinedPlays: number;
  completedSteps: number;
  hasStrategyNotes: boolean;
}

export interface AiRun {
  id: number;
  scope: string;
  /** @nullable */
  websiteId?: number | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  insightCount: number;
  triggeredBy: string;
  contextSummary?: null | AiRunContextSummary;
  createdAt: string;
}

export interface GenerateAiInsightsResult {
  insights: AiInsight[];
  run: AiRun | null;
  cached: boolean;
}

export type AiInsightUpdateInputStatus = typeof AiInsightUpdateInputStatus[keyof typeof AiInsightUpdateInputStatus];


export const AiInsightUpdateInputStatus = {
  new: 'new',
  done: 'done',
  dismissed: 'dismissed',
  snoozed: 'snoozed',
} as const;

export interface AiInsightUpdateInput {
  status: AiInsightUpdateInputStatus;
  /** @nullable */
  snoozedUntil?: string | null;
}

export interface AiResult {
  insight: AiInsight;
  baseline: AiMetricSnapshot | null;
  current?: AiMetricSnapshot | null;
  /** @nullable */
  clicksDelta?: number | null;
  /** @nullable */
  impressionsDelta?: number | null;
  /** @nullable */
  ctrDelta?: number | null;
  /** @nullable */
  positionDelta?: number | null;
}

export interface AiDigestAction {
  title: string;
  /** @nullable */
  websiteId?: number | null;
  /** @nullable */
  domain?: string | null;
  priority: string;
  expectedImpact: string;
}

export interface AiDigest {
  id: number;
  weekOf: string;
  summary: string;
  topActions: AiDigestAction[];
  createdAt: string;
}

export type AiDigestOrNull = AiDigest | null;

export type AiRunOrNull = AiRun | null;

export interface AiUsage {
  totalRuns: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  recentRuns: AiRun[];
}

export type SocialPostTargetStatus = typeof SocialPostTargetStatus[keyof typeof SocialPostTargetStatus];


export const SocialPostTargetStatus = {
  pending: 'pending',
  published: 'published',
  failed: 'failed',
} as const;

export interface SocialPostTarget {
  id: number;
  postId: number;
  platform: string;
  /**
     * Per-platform content override; null means use the post body
     * @nullable
     */
  content: string | null;
  status: SocialPostTargetStatus;
  /** @nullable */
  publishedAt?: string | null;
  /** @nullable */
  externalUrl?: string | null;
  /**
     * UTM-tagged destination link computed when the post is scheduled
     * @nullable
     */
  taggedUrl?: string | null;
  likes: number;
  reach: number;
  clicks: number;
  /** @nullable */
  errorMessage?: string | null;
  createdAt: string;
}

export type SocialPostStatus = typeof SocialPostStatus[keyof typeof SocialPostStatus];


export const SocialPostStatus = {
  draft: 'draft',
  approved: 'approved',
  scheduled: 'scheduled',
  published: 'published',
  failed: 'failed',
} as const;

export interface SocialPost {
  id: number;
  title: string;
  body: string;
  status: SocialPostStatus;
  /** @nullable */
  websiteId?: number | null;
  /** @nullable */
  websiteDomain?: string | null;
  /** @nullable */
  websiteDisplayName?: string | null;
  authorUserId: number;
  /** @nullable */
  authorName?: string | null;
  mediaUrls: string[];
  utmEnabled?: boolean;
  /** @nullable */
  utmCampaign?: string | null;
  /** @nullable */
  landingUrl?: string | null;
  /** @nullable */
  scheduledFor?: string | null;
  /** @nullable */
  publishedAt?: string | null;
  targets: SocialPostTarget[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateSocialPostTargetInput {
  platform: string;
  /** @nullable */
  content?: string | null;
}

export type CreateSocialPostInputStatus = typeof CreateSocialPostInputStatus[keyof typeof CreateSocialPostInputStatus];


export const CreateSocialPostInputStatus = {
  draft: 'draft',
  approved: 'approved',
  scheduled: 'scheduled',
  published: 'published',
  failed: 'failed',
} as const;

export interface CreateSocialPostInput {
  /** @minLength 1 */
  title: string;
  body: string;
  status?: CreateSocialPostInputStatus;
  /** @nullable */
  websiteId?: number | null;
  mediaUrls?: string[];
  utmEnabled?: boolean;
  /** @nullable */
  utmCampaign?: string | null;
  /** @nullable */
  landingUrl?: string | null;
  /** @nullable */
  scheduledFor?: string | null;
  /** @minItems 1 */
  targets: CreateSocialPostTargetInput[];
}

export interface UpdateSocialPostInput {
  title?: string;
  body?: string;
  /** @nullable */
  websiteId?: number | null;
  mediaUrls?: string[];
  utmEnabled?: boolean;
  /** @nullable */
  utmCampaign?: string | null;
  /** @nullable */
  landingUrl?: string | null;
  /** @nullable */
  scheduledFor?: string | null;
  targets?: CreateSocialPostTargetInput[];
}

export type UpdatePostStatusInputStatus = typeof UpdatePostStatusInputStatus[keyof typeof UpdatePostStatusInputStatus];


export const UpdatePostStatusInputStatus = {
  draft: 'draft',
  approved: 'approved',
  scheduled: 'scheduled',
} as const;

export interface UpdatePostStatusInput {
  status: UpdatePostStatusInputStatus;
  /** @nullable */
  scheduledFor?: string | null;
}

export type UtmSettingsSourceMap = {[key: string]: string};

export interface UtmSettings {
  medium: string;
  defaultCampaign: string;
  sourceMap: UtmSettingsSourceMap;
}

export type UtmSettingsInputSourceMap = {[key: string]: string};

export interface UtmSettingsInput {
  medium?: string;
  defaultCampaign?: string;
  sourceMap?: UtmSettingsInputSourceMap;
}

export interface AttributionRow {
  sessions: number;
  conversions: number;
  revenue: number;
  conversionRatePct: number;
}

export interface AttributionTotals {
  sessions: number;
  conversions: number;
  revenue: number;
  conversionRatePct: number;
  posts: number;
}

export interface PostAttributionEntry {
  postId: number;
  title: string;
  status: string;
  /** @nullable */
  websiteId?: number | null;
  campaign: string;
  platforms: string[];
  sessions: number;
  conversions: number;
  revenue: number;
  conversionRatePct: number;
}

export interface PlatformAttributionEntry {
  platform: string;
  posts: number;
  sessions: number;
  conversions: number;
  revenue: number;
  conversionRatePct: number;
  revenuePerPost: number;
  revenuePerSession: number;
}

export interface CampaignAttributionEntry {
  campaign: string;
  posts: number;
  sessions: number;
  conversions: number;
  revenue: number;
  conversionRatePct: number;
}

export type AttributionReportPeriod = typeof AttributionReportPeriod[keyof typeof AttributionReportPeriod];


export const AttributionReportPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export interface AttributionReport {
  period: AttributionReportPeriod;
  /** @nullable */
  platform: string | null;
  totals: AttributionTotals;
  topPosts: PostAttributionEntry[];
  byPlatform: PlatformAttributionEntry[];
  byCampaign: CampaignAttributionEntry[];
}

export type MediaAssetType = typeof MediaAssetType[keyof typeof MediaAssetType];


export const MediaAssetType = {
  image: 'image',
  video: 'video',
} as const;

export interface MediaAsset {
  id: number;
  url: string;
  type: MediaAssetType;
  fileName: string;
  /** @nullable */
  width?: number | null;
  /** @nullable */
  height?: number | null;
  createdAt: string;
}

export type CreateMediaInputType = typeof CreateMediaInputType[keyof typeof CreateMediaInputType];


export const CreateMediaInputType = {
  image: 'image',
  video: 'video',
} as const;

export interface CreateMediaInput {
  /** @minLength 1 */
  url: string;
  type?: CreateMediaInputType;
  /** @minLength 1 */
  fileName: string;
  /** @nullable */
  width?: number | null;
  /** @nullable */
  height?: number | null;
}

export interface AiAssistInput {
  /**
     * A topic, URL, or brief describing the post
     * @minLength 1
     */
  topic: string;
  /** @minItems 1 */
  platforms: string[];
  /** @nullable */
  tone?: string | null;
}

export interface AiAssistVariation {
  platform: string;
  content: string;
}

export interface AiAssistResult {
  variations: AiAssistVariation[];
}

/**
 * @nullable
 */
export type AuditLogMetadata = { [key: string]: unknown } | null;

export interface AuditLog {
  id: number;
  /** @nullable */
  actorUserId?: number | null;
  /** @nullable */
  actorEmail?: string | null;
  action: string;
  entityType: string;
  /** @nullable */
  entityId?: string | null;
  summary: string;
  /** @nullable */
  metadata?: AuditLogMetadata;
  createdAt: string;
}

export type DataSourceSettingSyncFrequency = typeof DataSourceSettingSyncFrequency[keyof typeof DataSourceSettingSyncFrequency];


export const DataSourceSettingSyncFrequency = {
  manual: 'manual',
  hourly: 'hourly',
  every_6h: 'every_6h',
  every_12h: 'every_12h',
  daily: 'daily',
} as const;

export interface DataSourceSetting {
  id: number;
  source: string;
  label: string;
  syncFrequency: DataSourceSettingSyncFrequency;
  enabled: boolean;
  /** @nullable */
  lastSyncAt?: string | null;
  quotaUsed: number;
  quotaLimit: number;
  /** @nullable */
  quotaResetAt?: string | null;
  updatedAt: string;
}

export type UpdateDataSourceInputSyncFrequency = typeof UpdateDataSourceInputSyncFrequency[keyof typeof UpdateDataSourceInputSyncFrequency];


export const UpdateDataSourceInputSyncFrequency = {
  manual: 'manual',
  hourly: 'hourly',
  every_6h: 'every_6h',
  every_12h: 'every_12h',
  daily: 'daily',
} as const;

export interface UpdateDataSourceInput {
  syncFrequency?: UpdateDataSourceInputSyncFrequency;
  enabled?: boolean;
}

export type PriorityKeywordSource = typeof PriorityKeywordSource[keyof typeof PriorityKeywordSource];


export const PriorityKeywordSource = {
  manual: 'manual',
  promoted: 'promoted',
} as const;

export interface PriorityKeyword {
  id: number;
  websiteId: number;
  keyword: string;
  source: PriorityKeywordSource;
  createdAt: string;
}

export interface GlobalCompetitorTrackedSite {
  websiteId: number;
  websiteName: string;
}

export interface GlobalCompetitor {
  id: number;
  name: string;
  url: string;
  /** @nullable */
  location: string | null;
  /** @nullable */
  state: string | null;
  createdAt: string;
  /** Websites that already track this competitor's domain */
  trackedOn: GlobalCompetitorTrackedSite[];
}

export interface GlobalCompetitorInput {
  /** @minLength 1 */
  name: string;
  /** @minLength 1 */
  url: string;
  /** @nullable */
  location?: string | null;
  /** @nullable */
  state?: string | null;
}

export interface GlobalCompetitorUpdate {
  /** @minLength 1 */
  name?: string;
  /** @minLength 1 */
  url?: string;
  /** @nullable */
  location?: string | null;
  /** @nullable */
  state?: string | null;
}

export type GlobalCompetitorsImportInputRowsItem = {
  /** @minLength 1 */
  name: string;
  /** @minLength 1 */
  url: string;
  /** @nullable */
  location?: string | null;
  /** @nullable */
  state?: string | null;
};

export interface GlobalCompetitorsImportInput {
  /**
     * @minItems 1
     * @maxItems 10000
     */
  rows: GlobalCompetitorsImportInputRowsItem[];
}

export interface GlobalCompetitorsImportResult {
  added: number;
  skipped: number;
  skippedHostnames: string[];
}

export interface CompetitorsFromDirectoryInput {
  /** @minItems 1 */
  states: string[];
}

export interface Competitor {
  id: number;
  websiteId: number;
  domain: string;
  /** @nullable */
  label?: string | null;
  createdAt: string;
}

export interface CompetitorsFromDirectoryResult {
  added: number;
  skipped: number;
  competitors: Competitor[];
}

export interface PriorityKeywordPage {
  keywords: PriorityKeyword[];
  total: number;
  page: number;
  pageSize: number;
}

export type KeywordInputSource = typeof KeywordInputSource[keyof typeof KeywordInputSource];


export const KeywordInputSource = {
  manual: 'manual',
  promoted: 'promoted',
} as const;

export interface KeywordInput {
  /** @minLength 1 */
  keyword: string;
  source?: KeywordInputSource;
}

export interface BulkKeywordsInput {
  /**
     * @minItems 1
     * @maxItems 10000
     */
  keywords: string[];
}

export interface BulkKeywordsResult {
  added: number;
  skipped: number;
  keywords: PriorityKeyword[];
}

export interface CompetitorInput {
  /** @minLength 1 */
  domain: string;
  /** @nullable */
  label?: string | null;
}

export type SerpConfigFrequency = typeof SerpConfigFrequency[keyof typeof SerpConfigFrequency];


export const SerpConfigFrequency = {
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'monthly',
} as const;

export interface SerpConfig {
  websiteId: number;
  frequency: SerpConfigFrequency;
  enabled: boolean;
  /** @nullable */
  lastTrackedAt?: string | null;
  /** @nullable */
  sitemapUrl?: string | null;
  /** @nullable */
  pagesCrawledAt?: string | null;
  pageCount: number;
  keywordCount: number;
  competitorCount: number;
  costPerQueryUsd: number;
  estimatedMonthlyQueries?: number;
  estimatedMonthlyCostUsd: number;
}

export type SerpConfigInputFrequency = typeof SerpConfigInputFrequency[keyof typeof SerpConfigInputFrequency];


export const SerpConfigInputFrequency = {
  daily: 'daily',
  weekly: 'weekly',
  monthly: 'monthly',
} as const;

export interface SerpConfigInput {
  frequency?: SerpConfigInputFrequency;
  enabled?: boolean;
  /** @nullable */
  sitemapUrl?: string | null;
}

export interface SitemapCrawlResult {
  pageCount: number;
  /** @nullable */
  crawledAt?: string | null;
  message: string;
}

export type SitemapEntryStatus = typeof SitemapEntryStatus[keyof typeof SitemapEntryStatus];


export const SitemapEntryStatus = {
  pending: 'pending',
  crawling: 'crawling',
  done: 'done',
  error: 'error',
} as const;

export interface SitemapEntry {
  id: number;
  websiteId: number;
  url: string;
  /** @nullable */
  label?: string | null;
  status: SitemapEntryStatus;
  pageCount: number;
  /** @nullable */
  crawledAt?: string | null;
  /** @nullable */
  errorMessage?: string | null;
  createdAt: string;
}

export interface AddSitemapRequest {
  url: string;
  label?: string;
}

export interface ShareOfVoiceEntity {
  domain: string;
  /** @nullable */
  label?: string | null;
  isUs: boolean;
  sov: number;
}

export type ShareOfVoiceTrendPointEntriesItem = {
  domain: string;
  sov: number;
};

export interface ShareOfVoiceTrendPoint {
  date: string;
  entries: ShareOfVoiceTrendPointEntriesItem[];
}

export interface ShareOfVoice {
  websiteId: number;
  domain: string;
  keywordCount: number;
  /** @nullable */
  latestDate?: string | null;
  entities: ShareOfVoiceEntity[];
  trend: ShareOfVoiceTrendPoint[];
}

export interface CompetitorMovement {
  keyword: string;
  /** @nullable */
  ourPreviousPosition: number | null;
  /** @nullable */
  ourCurrentPosition: number | null;
  delta: number;
  /** @nullable */
  takenByDomain: string | null;
  /** @nullable */
  takenByLabel?: string | null;
  /** @nullable */
  takenByPreviousPosition?: number | null;
  /** @nullable */
  takenByCurrentPosition?: number | null;
}

export interface CompetitorMovementSummary {
  domain: string;
  /** @nullable */
  label?: string | null;
  keywordsTaken: number;
}

export type CompetitorMovementsPeriod = typeof CompetitorMovementsPeriod[keyof typeof CompetitorMovementsPeriod];


export const CompetitorMovementsPeriod = {
  week: 'week',
  month: 'month',
} as const;

export interface CompetitorMovements {
  websiteId: number;
  domain: string;
  period: CompetitorMovementsPeriod;
  /** @nullable */
  fromDate?: string | null;
  /** @nullable */
  toDate?: string | null;
  keywordsLost: number;
  movements: CompetitorMovement[];
  byCompetitor: CompetitorMovementSummary[];
}

export type SerpFeatureRowFeatures = {[key: string]: string | null};

export interface SerpFeatureRow {
  keyword: string;
  features: SerpFeatureRowFeatures;
}

export type SerpFeatureOwnershipOwnershipByCompetitorItem = {
  domain: string;
  count: number;
};

export type SerpFeatureOwnershipOwnership = {
  us: number;
  other: number;
  byCompetitor: SerpFeatureOwnershipOwnershipByCompetitorItem[];
};

export interface SerpFeatureOwnership {
  websiteId: number;
  domain: string;
  /** @nullable */
  latestDate?: string | null;
  features: string[];
  rows: SerpFeatureRow[];
  ownership: SerpFeatureOwnershipOwnership;
}

export interface KeywordRankingEntity {
  domain: string;
  /** @nullable */
  label?: string | null;
  isUs: boolean;
}

export type KeywordRankingRowPositions = {[key: string]: number | null};

export type KeywordRankingRowBestCompetitor = null | {
  domain: string;
  /** @nullable */
  label?: string | null;
  position: number;
};

export type KeywordRankingRowFeatures = {[key: string]: string | null};

export interface KeywordRankingRow {
  keywordId: number;
  keyword: string;
  /** @nullable */
  ourPosition: number | null;
  positions: KeywordRankingRowPositions;
  bestCompetitor: KeywordRankingRowBestCompetitor;
  /** @nullable */
  gapToBestCompetitor: number | null;
  features: KeywordRankingRowFeatures;
}

export interface KeywordRankings {
  websiteId: number;
  domain: string;
  /** @nullable */
  latestDate?: string | null;
  entities: KeywordRankingEntity[];
  rows: KeywordRankingRow[];
}

export interface CompetitorRankedKeywordRow {
  keyword: string;
  /** @nullable */
  position: number | null;
  /** @nullable */
  searchVolume: number | null;
  /** @nullable */
  cpc: number | null;
  /** @nullable */
  competition: number | null;
  /** @nullable */
  url: string | null;
  /** True when this keyword is also in the site's own tracked priority list. */
  isTracked: boolean;
}

export interface CompetitorKeywordProfile {
  competitorId: number;
  domain: string;
  /** @nullable */
  discoveredAt: string | null;
  keywordCount: number;
  rows: CompetitorRankedKeywordRow[];
  defaultLimit: number;
  estimatedCostUsd: number;
  taskCostUsd: number;
  perResultCostUsd: number;
  dataForSeoConfigured: boolean;
}

export interface CompetitorStrategyNote {
  competitorId: number;
  websiteId: number;
  /** @nullable */
  notes?: string | null;
  /** @nullable */
  instructions?: string | null;
  /** @nullable */
  assignedToUserId?: number | null;
  /** @nullable */
  assignedToName?: string | null;
  /** @nullable */
  assignedToEmail?: string | null;
  /** @nullable */
  updatedAt?: string | null;
}

export interface UpsertCompetitorStrategyNoteBody {
  /** @nullable */
  notes?: string | null;
  /** @nullable */
  instructions?: string | null;
  /** @nullable */
  assignedToUserId?: number | null;
}

export interface DiscoverCompetitorKeywordsInput {
  /**
     * @minimum 1
     * @maximum 1000
     */
  limit?: number;
}

export type SerpRecommendationStepActionType = typeof SerpRecommendationStepActionType[keyof typeof SerpRecommendationStepActionType];


export const SerpRecommendationStepActionType = {
  create: 'create',
  update: 'update',
} as const;

export interface SerpRecommendationStep {
  step: string;
  detail: string;
  expectedImpact: string;
  actionType: SerpRecommendationStepActionType;
  completed: boolean;
  /** @nullable */
  completedBy?: string | null;
  /** @nullable */
  completedAt?: string | null;
}

/**
 * @nullable
 */
export type RecommendationStepCompletionActionType = typeof RecommendationStepCompletionActionType[keyof typeof RecommendationStepCompletionActionType] | null;


export const RecommendationStepCompletionActionType = {
  create: 'create',
  update: 'update',
} as const;

export interface RecommendationStepCompletion {
  id: number;
  websiteId: number;
  /** @nullable */
  recommendationId: number | null;
  keyword: string;
  stepIndex: number;
  stepText: string;
  /** @nullable */
  actionType?: RecommendationStepCompletionActionType;
  completed: boolean;
  /** @nullable */
  completedBy?: string | null;
  completedAt: string;
}

export type SerpRecommendationPriority = typeof SerpRecommendationPriority[keyof typeof SerpRecommendationPriority];


export const SerpRecommendationPriority = {
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export interface SerpRecommendation {
  id: number;
  websiteId: number;
  /** @nullable */
  keywordId?: number | null;
  keyword: string;
  /** @nullable */
  ourPosition: number | null;
  /** @nullable */
  targetCompetitorDomain?: string | null;
  /** @nullable */
  targetCompetitorPosition?: number | null;
  /** @nullable */
  targetPageUrl?: string | null;
  /** @nullable */
  suggestedTitle?: string | null;
  priority: SerpRecommendationPriority;
  summary: string;
  actionPlan: SerpRecommendationStep[];
  /** "ranking" for standard outrank plays; "featured_snippet" for snippet capture opportunities */
  recommendationType: string;
  createdAt: string;
}

export interface SerpRunContextSummary {
  focusKeywords: number;
  declinedPlays: number;
  completedSteps: number;
  hasStrategyNotes: boolean;
}

export interface SerpRecommendationRun {
  id: number;
  /** @nullable */
  websiteId?: number | null;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd: number;
  triggeredBy?: string;
  contextSummary?: null | SerpRunContextSummary;
  createdAt: string;
}

export interface SerpRecommendations {
  recommendations: SerpRecommendation[];
  run: null | SerpRecommendationRun;
}

export interface SerpRecommendationGenerateInput {
  force?: boolean;
}

export interface SerpRecommendationsGenerateResult {
  recommendations: SerpRecommendation[];
  run: null | SerpRecommendationRun;
  cached: boolean;
}

export type PageFocusKeywordSource = typeof PageFocusKeywordSource[keyof typeof PageFocusKeywordSource];


export const PageFocusKeywordSource = {
  manual: 'manual',
  promoted: 'promoted',
} as const;

export interface PageFocusKeyword {
  id: number;
  websiteId: number;
  url: string;
  focusKeyword: string;
  /** @nullable */
  note?: string | null;
  source: PageFocusKeywordSource;
  updatedAt: string;
}

export type PageFocusKeywordInputSource = typeof PageFocusKeywordInputSource[keyof typeof PageFocusKeywordInputSource];


export const PageFocusKeywordInputSource = {
  manual: 'manual',
  promoted: 'promoted',
} as const;

export interface PageFocusKeywordInput {
  /** @minLength 1 */
  url: string;
  focusKeyword: string;
  /** @nullable */
  note?: string | null;
  source?: PageFocusKeywordInputSource;
}

export interface SerpDecline {
  id: number;
  websiteId: number;
  keyword: string;
  /** @nullable */
  targetPageUrl?: string | null;
  /** @nullable */
  suggestedTitle?: string | null;
  /** @nullable */
  summary?: string | null;
  reason: string;
  /** @nullable */
  declinedBy?: string | null;
  declinedAt: string;
}

export interface SerpRecommendationDeclineInput {
  /** @minLength 1 */
  reason: string;
}

export interface UpdateRecommendationUrlInput {
  /** @nullable */
  targetPageUrl: string | null;
  /** @nullable */
  suggestedTitle?: string | null;
}

export interface SerpStrategyNotes {
  markdown: string;
}

export interface SerpTrackingRunResult {
  sitesTracked: number;
  snapshotsWritten: number;
  message?: string;
}

export interface TechnicalConfig {
  websiteId: number;
  crawlDepth: number;
  crawlRatePerMin: number;
  enabled: boolean;
  /** @nullable */
  lastCrawledAt?: string | null;
  /** @nullable */
  technicalScore?: number | null;
  /** @nullable */
  lastScoredAt?: string | null;
}

export interface TechnicalConfigInput {
  /**
     * @minimum 1
     * @maximum 10
     */
  crawlDepth?: number;
  /**
     * @minimum 1
     * @maximum 600
     */
  crawlRatePerMin?: number;
  enabled?: boolean;
}

export type CwvSampleDevice = typeof CwvSampleDevice[keyof typeof CwvSampleDevice];


export const CwvSampleDevice = {
  mobile: 'mobile',
  desktop: 'desktop',
} as const;

export type CwvSampleStatus = typeof CwvSampleStatus[keyof typeof CwvSampleStatus];


export const CwvSampleStatus = {
  good: 'good',
  needs_improvement: 'needs_improvement',
  poor: 'poor',
} as const;

export interface CwvSample {
  pageUrl: string;
  device: CwvSampleDevice;
  lcpMs: number;
  inpMs: number;
  cls: number;
  status: CwvSampleStatus;
}

export interface CwvTrendPoint {
  date: string;
  lcpMs: number;
  inpMs: number;
  cls: number;
  passRate: number;
}

export type TechnicalFindingSeverity = typeof TechnicalFindingSeverity[keyof typeof TechnicalFindingSeverity];


export const TechnicalFindingSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export interface TechnicalFinding {
  issueType: string;
  severity: TechnicalFindingSeverity;
  pageUrl: string;
  detail: string;
}

export type StructuredDataResultSchemaType = typeof StructuredDataResultSchemaType[keyof typeof StructuredDataResultSchemaType];


export const StructuredDataResultSchemaType = {
  product: 'product',
  local_business: 'local_business',
  faq: 'faq',
  review: 'review',
  breadcrumb: 'breadcrumb',
  organization: 'organization',
} as const;

export type StructuredDataResultStatus = typeof StructuredDataResultStatus[keyof typeof StructuredDataResultStatus];


export const StructuredDataResultStatus = {
  valid: 'valid',
  warning: 'warning',
  error: 'error',
} as const;

export interface StructuredDataResult {
  pageUrl: string;
  schemaType: StructuredDataResultSchemaType;
  status: StructuredDataResultStatus;
  message: string;
}

export type TechnicalHealthCwv = {
  latest: CwvSample[];
  trend: CwvTrendPoint[];
};

export type TechnicalHealthFindingsBySeverity = {
  critical: number;
  high: number;
  medium: number;
  low: number;
};

export type TechnicalHealthFindings = {
  bySeverity: TechnicalHealthFindingsBySeverity;
  items: TechnicalFinding[];
};

export type TechnicalHealthStructuredDataSummary = {
  valid: number;
  warning: number;
  error: number;
};

export type TechnicalHealthStructuredData = {
  summary: TechnicalHealthStructuredDataSummary;
  items: StructuredDataResult[];
};

export interface TechnicalHealth {
  websiteId: number;
  domain: string;
  /** @nullable */
  technicalScore?: number | null;
  healthScore: number;
  /** @nullable */
  lastCrawledAt?: string | null;
  /** @nullable */
  latestCrawlDate?: string | null;
  cwv: TechnicalHealthCwv;
  findings: TechnicalHealthFindings;
  structuredData: TechnicalHealthStructuredData;
}

export type TechnicalIssueSeverity = typeof TechnicalIssueSeverity[keyof typeof TechnicalIssueSeverity];


export const TechnicalIssueSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export interface TechnicalIssue {
  websiteId: number;
  domain: string;
  issueType: string;
  severity: TechnicalIssueSeverity;
  pageUrl: string;
  detail: string;
  crawlDate: string;
}

export interface TechnicalCrawlResult {
  sitesCrawled: number;
  findingsWritten: number;
  message?: string;
}

export interface AiBotTotal {
  bot: string;
  label: string;
  requests: number;
}

export interface AiVisibilitySiteSummary {
  websiteId: number;
  domain: string;
  /** @nullable */
  aiVisibilityScore: number | null;
  totalRequests7d: number;
  activeBots: number;
  citationRatePct: number;
  invisible: boolean;
  clicks7d: number;
}

export interface AiVisibilityPortfolio {
  trackedSites: number;
  invisibleCount: number;
  avgScore: number;
  totalRequests7d: number;
  byBot: AiBotTotal[];
  sites: AiVisibilitySiteSummary[];
}

export interface AiBotActivity {
  bot: string;
  label: string;
  requests7d: number;
  pagesCrawled7d: number;
  sharePct: number;
}

export interface AiCrawlerTrendPoint {
  date: string;
  requests: number;
}

export interface AiTopPage {
  pageUrl: string;
  estRequests: number;
}

export interface AiCitationKeyword {
  keyword: string;
  cited: boolean;
  /** @nullable */
  ownerDomain: string | null;
}

export interface AiCitationTrendPoint {
  date: string;
  citationRatePct: number;
}

export interface AiOverviewCitations {
  /** @nullable */
  latestDate: string | null;
  citedCount: number;
  totalKeywords: number;
  citationRatePct: number;
  keywords: AiCitationKeyword[];
  trend: AiCitationTrendPoint[];
}

export type AiRobotsFindingFileType = typeof AiRobotsFindingFileType[keyof typeof AiRobotsFindingFileType];


export const AiRobotsFindingFileType = {
  robots_txt: 'robots_txt',
  llms_txt: 'llms_txt',
} as const;

export type AiRobotsFindingStatus = typeof AiRobotsFindingStatus[keyof typeof AiRobotsFindingStatus];


export const AiRobotsFindingStatus = {
  ok: 'ok',
  warning: 'warning',
  blocked: 'blocked',
  missing: 'missing',
} as const;

export type AiRobotsFindingSeverity = typeof AiRobotsFindingSeverity[keyof typeof AiRobotsFindingSeverity];


export const AiRobotsFindingSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export interface AiRobotsFinding {
  fileType: AiRobotsFindingFileType;
  /** @nullable */
  bot: string | null;
  status: AiRobotsFindingStatus;
  severity: AiRobotsFindingSeverity;
  detail: string;
}

export interface AiClassicComparison {
  clicks7d: number;
  impressions7d: number;
  aiRequests7d: number;
}

export interface AiVisibilityDetail {
  websiteId: number;
  domain: string;
  /** @nullable */
  aiVisibilityScore: number | null;
  /** @nullable */
  lastScoredAt?: string | null;
  invisible: boolean;
  totalRequests7d: number;
  activeBots: number;
  byBot: AiBotActivity[];
  trend: AiCrawlerTrendPoint[];
  topPages: AiTopPage[];
  citations: AiOverviewCitations;
  robotsAudit: AiRobotsFinding[];
  classicVsAi: AiClassicComparison;
}

export interface AiVisibilityRunResult {
  sitesChecked: number;
  message?: string;
}

export interface PaidTotals {
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionValue: number;
  roas: number;
  cpa: number;
  calls: number;
}

export interface PaidTrendPoint {
  date: string;
  cost: number;
  conversions: number;
}

export interface AdAccountSummary {
  accountId: number;
  platform: string;
  accountName: string;
  externalId: string;
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionValue: number;
  roas: number;
  campaigns: number;
}

export interface AdCampaignSummary {
  campaignId: number;
  name: string;
  platform: string;
  accountName: string;
  /** @nullable */
  websiteId: number | null;
  /** @nullable */
  domain: string | null;
  status: string;
  cost: number;
  clicks: number;
  impressions: number;
  conversions: number;
  conversionValue: number;
  roas: number;
}

export type PaidPortfolioPeriod = typeof PaidPortfolioPeriod[keyof typeof PaidPortfolioPeriod];


export const PaidPortfolioPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export interface PaidPortfolio {
  period: PaidPortfolioPeriod;
  totals: PaidTotals;
  byAccount: AdAccountSummary[];
  topCampaigns: AdCampaignSummary[];
  trend: PaidTrendPoint[];
}

export interface BlendedKeyword {
  keyword: string;
  matchType: string;
  paidCost: number;
  paidClicks: number;
  paidConversions: number;
  /** @nullable */
  organicPosition: number | null;
  organicClicks: number;
  wastedSpend: boolean;
}

export type WebsitePaidPerformancePeriod = typeof WebsitePaidPerformancePeriod[keyof typeof WebsitePaidPerformancePeriod];


export const WebsitePaidPerformancePeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export interface WebsitePaidPerformance {
  websiteId: number;
  domain: string;
  connected: boolean;
  period: WebsitePaidPerformancePeriod;
  totals: PaidTotals;
  campaigns: AdCampaignSummary[];
  blendedKeywords: BlendedKeyword[];
  wastedSpendTotal: number;
  trend: PaidTrendPoint[];
}

export interface CallConversionEntry {
  id: number;
  websiteId: number;
  /** @nullable */
  domain: string | null;
  source: string;
  callerMasked: string;
  durationSec: number;
  firstTime: boolean;
  /** @nullable */
  value: number | null;
  /** @nullable */
  recordingUrl: string | null;
  occurredAt: string;
}

export interface CallSourceBreakdown {
  source: string;
  calls: number;
  qualified: number;
  value: number;
}

export interface CallTrendPoint {
  date: string;
  calls: number;
}

export type CallConversionsReportPeriod = typeof CallConversionsReportPeriod[keyof typeof CallConversionsReportPeriod];


export const CallConversionsReportPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export type CallConversionsReportTotals = {
  calls: number;
  qualified: number;
  firstTimeCallers: number;
  totalValue: number;
  avgDurationSec: number;
};

export interface CallConversionsReport {
  period: CallConversionsReportPeriod;
  /** @nullable */
  websiteId: number | null;
  totals: CallConversionsReportTotals;
  bySource: CallSourceBreakdown[];
  trend: CallTrendPoint[];
  recent: CallConversionEntry[];
}

export interface PaidRunResult {
  sitesIngested: number;
  message?: string;
}

/**
 * annotation = editable timeline event; algorithm = read-only Google algorithm update derived from the reference table
 */
export type AnnotationKind = typeof AnnotationKind[keyof typeof AnnotationKind];


export const AnnotationKind = {
  annotation: 'annotation',
  algorithm: 'algorithm',
} as const;

export type AnnotationScope = typeof AnnotationScope[keyof typeof AnnotationScope];


export const AnnotationScope = {
  global: 'global',
  site: 'site',
} as const;

export type AnnotationSource = typeof AnnotationSource[keyof typeof AnnotationSource];


export const AnnotationSource = {
  manual: 'manual',
  auto: 'auto',
} as const;

export interface Annotation {
  id: number;
  /** annotation = editable timeline event; algorithm = read-only Google algorithm update derived from the reference table */
  kind: AnnotationKind;
  scope: AnnotationScope;
  /** @nullable */
  websiteId?: number | null;
  date: string;
  title: string;
  /** @nullable */
  description?: string | null;
  source: AnnotationSource;
  category: string;
  /** @nullable */
  createdByEmail?: string | null;
  /** @nullable */
  createdAt?: string | null;
}

export type AnnotationInputScope = typeof AnnotationInputScope[keyof typeof AnnotationInputScope];


export const AnnotationInputScope = {
  global: 'global',
  site: 'site',
} as const;

export interface AnnotationInput {
  scope: AnnotationInputScope;
  /**
     * Required when scope is "site"
     * @nullable
     */
  websiteId?: number | null;
  date: string;
  /** @minLength 1 */
  title: string;
  /** @nullable */
  description?: string | null;
  /** Free-text classifier, e.g. redesign | migration | campaign | content | technical | other */
  category?: string;
}

export type AnnotationUpdateScope = typeof AnnotationUpdateScope[keyof typeof AnnotationUpdateScope];


export const AnnotationUpdateScope = {
  global: 'global',
  site: 'site',
} as const;

export interface AnnotationUpdate {
  scope?: AnnotationUpdateScope;
  /** @nullable */
  websiteId?: number | null;
  date?: string;
  /** @minLength 1 */
  title?: string;
  /** @nullable */
  description?: string | null;
  category?: string;
}

export interface ConnectedApp {
  id: number;
  clientName: string;
  /** @nullable */
  scope: string | null;
  createdAt: string;
  /** @nullable */
  lastUsedAt: string | null;
  accessExpiresAt: string;
}

export type AlertSeverity = typeof AlertSeverity[keyof typeof AlertSeverity];


export const AlertSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'info',
} as const;

export type AlertStatus = typeof AlertStatus[keyof typeof AlertStatus];


export const AlertStatus = {
  open: 'open',
  acknowledged: 'acknowledged',
  resolved: 'resolved',
} as const;

/**
 * @nullable
 */
export type AlertPayload = { [key: string]: unknown } | null;

export interface Alert {
  id: number;
  type: string;
  severity: AlertSeverity;
  status: AlertStatus;
  /** @nullable */
  websiteId?: number | null;
  /** @nullable */
  websiteDomain?: string | null;
  title: string;
  message: string;
  /** @nullable */
  metric?: string | null;
  /** @nullable */
  value?: number | null;
  /** @nullable */
  baseline?: number | null;
  /** @nullable */
  deviation?: number | null;
  /** @nullable */
  payload?: AlertPayload;
  /** @nullable */
  acknowledgedAt?: string | null;
  /** @nullable */
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type AlertTestInputSeverity = typeof AlertTestInputSeverity[keyof typeof AlertTestInputSeverity];


export const AlertTestInputSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'info',
} as const;

export interface AlertTestInput {
  severity: AlertTestInputSeverity;
  message?: string;
  /** @nullable */
  websiteId?: number | null;
}

export interface AlertDetectionResult {
  anomaliesFound: number;
  criticalFound: number;
  alertsCreated: number;
}

export type UptimeSummaryLastStatus = typeof UptimeSummaryLastStatus[keyof typeof UptimeSummaryLastStatus];


export const UptimeSummaryLastStatus = {
  up: 'up',
  down: 'down',
  unknown: 'unknown',
} as const;

export interface UptimeSummary {
  websiteId: number;
  uptimePct: number;
  lastStatus: UptimeSummaryLastStatus;
  /** @nullable */
  lastCheckedAt?: string | null;
  /** @nullable */
  sslExpiresAt?: string | null;
  /** @nullable */
  avgResponseMs?: number | null;
}

export type NotificationChannel = typeof NotificationChannel[keyof typeof NotificationChannel];


export const NotificationChannel = {
  in_app: 'in_app',
  email: 'email',
  slack: 'slack',
} as const;

export interface Notification {
  id: number;
  alertId: number;
  channel: NotificationChannel;
  read: boolean;
  /** @nullable */
  readAt?: string | null;
  createdAt: string;
  alert: Alert;
}

export interface UnreadCount {
  count: number;
}

export type AlertPreferencesMinSeverity = typeof AlertPreferencesMinSeverity[keyof typeof AlertPreferencesMinSeverity];


export const AlertPreferencesMinSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'info',
} as const;

export interface AlertPreferences {
  channelInApp: boolean;
  channelEmail: boolean;
  channelSlack: boolean;
  minSeverity: AlertPreferencesMinSeverity;
  mutedTypes: string[];
  starredSitesOnly: boolean;
}

export type AlertPreferencesInputMinSeverity = typeof AlertPreferencesInputMinSeverity[keyof typeof AlertPreferencesInputMinSeverity];


export const AlertPreferencesInputMinSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'info',
} as const;

export interface AlertPreferencesInput {
  channelInApp?: boolean;
  channelEmail?: boolean;
  channelSlack?: boolean;
  minSeverity?: AlertPreferencesInputMinSeverity;
  mutedTypes?: string[];
  starredSitesOnly?: boolean;
}

export interface SlackWebhookStatus {
  configured: boolean;
  /** @nullable */
  maskedUrl?: string | null;
  /** @nullable */
  updatedAt?: string | null;
}

export interface SlackWebhookInput {
  url: string;
}

export interface GbpLocationSummary {
  locationId: number;
  /** @nullable */
  websiteId: number | null;
  /** @nullable */
  domain: string | null;
  locationName: string;
  city: string;
  state: string;
  phone: string;
  avgRating: number;
  reviewCount: number;
  velocity30d: number;
  unanswered: number;
  responseRate: number;
  searchViews: number;
  mapViews: number;
  directionRequests: number;
  calls: number;
}

export interface RatingTrendPoint {
  date: string;
  avgRating: number;
  count: number;
}

export type ReviewResponseStatus = typeof ReviewResponseStatus[keyof typeof ReviewResponseStatus];


export const ReviewResponseStatus = {
  none: 'none',
  draft: 'draft',
  approved: 'approved',
  posted: 'posted',
} as const;

export interface Review {
  id: number;
  locationId: number;
  locationName: string;
  /** @nullable */
  domain: string | null;
  authorName: string;
  rating: number;
  text: string;
  responseStatus: ReviewResponseStatus;
  reviewedAt: string;
  /** @nullable */
  draftText: string | null;
  /** @nullable */
  responsePostedAt: string | null;
}

export interface ReviewList {
  reviews: Review[];
}

export type LocalReputationTotals = {
  avgRating: number;
  reviewCount: number;
  unanswered: number;
  negative: number;
  responseRate: number;
  searchViews: number;
  mapViews: number;
  directionRequests: number;
  calls: number;
};

export interface LocalReputation {
  totals: LocalReputationTotals;
  locations: GbpLocationSummary[];
  ratingTrend: RatingTrendPoint[];
  recentReviews: Review[];
}

export interface ReviewResponse {
  reviewId: number;
  draftText: string;
  status: string;
  generatedByAi: boolean;
}

export interface ApproveReviewResponseInput {
  editedText?: string;
}

export interface ReviewResponsePosted {
  reviewId: number;
  status: string;
  postedAt: string;
}

export interface ReviewsRunResult {
  locationsIngested: number;
  newReviews: number;
  alertsRaised: number;
  message: string;
}

export type ArchiveSourceCoverageStatus = typeof ArchiveSourceCoverageStatus[keyof typeof ArchiveSourceCoverageStatus];


export const ArchiveSourceCoverageStatus = {
  first_party: 'first_party',
  beyond: 'beyond',
  building: 'building',
} as const;

export interface ArchiveSource {
  key: string;
  label: string;
  category: string;
  /** @nullable */
  platformRetentionMonths: number | null;
  note: string;
  /** @nullable */
  earliest: string | null;
  /** @nullable */
  latest: string | null;
  points: number;
  heldMonths: number;
  coverageStatus: ArchiveSourceCoverageStatus;
  monthsBeyondPlatform: number;
  yoyEligible: boolean;
}

export type DataArchiveTotals = {
  sources: number;
  sourcesBeyondPlatform: number;
  yoyEligibleSources: number;
  totalDataPoints: number;
};

export interface DataArchive {
  generatedAt: string;
  yoyThresholdMonths: number;
  totals: DataArchiveTotals;
  sources: ArchiveSource[];
}

export type BackupRunStatus = typeof BackupRunStatus[keyof typeof BackupRunStatus];


export const BackupRunStatus = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
} as const;

export interface BackupRun {
  id: number;
  status: BackupRunStatus;
  trigger: string;
  /** @nullable */
  fileName?: string | null;
  /**
     * Durable object-storage copy of the dump (`/<bucket>/<object>`); null when the dump is local-only.
     * @nullable
     */
  storagePath?: string | null;
  /** @nullable */
  sizeBytes?: number | null;
  /** @nullable */
  tableCount?: number | null;
  verified: boolean;
  /** @nullable */
  verifiedAt?: string | null;
  /** @nullable */
  integrityCheckedAt?: string | null;
  /** @nullable */
  integrityOk?: boolean | null;
  /** @nullable */
  integrityMessage?: string | null;
  /** @nullable */
  errorMessage?: string | null;
  startedAt: string;
  /** @nullable */
  completedAt?: string | null;
  /** @nullable */
  createdByEmail?: string | null;
}

export type IntegrityCadence = typeof IntegrityCadence[keyof typeof IntegrityCadence];


export const IntegrityCadence = {
  off: 'off',
  daily: 'daily',
  weekly: 'weekly',
} as const;

export interface IntegrityHistoryEntry {
  id: number;
  /** @nullable */
  backupId?: number | null;
  ran: boolean;
  /** @nullable */
  integrityOk: boolean | null;
  alerted: boolean;
  triggeredBy: string;
  message: string;
  createdAt: string;
}

export type IntegrityOutcome = typeof IntegrityOutcome[keyof typeof IntegrityOutcome];


export const IntegrityOutcome = {
  passed: 'passed',
  failed: 'failed',
  inconclusive: 'inconclusive',
  skipped: 'skipped',
} as const;

export interface IntegrityHistoryList {
  /** Total number of rows matching the filters (across all pages), independent of limit/offset. */
  total: number;
  /** The requested page of matching rows (or all rows when no limit is supplied), newest first. */
  entries: IntegrityHistoryEntry[];
}

export interface BackupOverview {
  schedule: string;
  integrityCheckSchedule?: string;
  integrityCadence: IntegrityCadence;
  backupDir?: string;
  /** @nullable */
  lastBackupAt: string | null;
  /** @nullable */
  lastVerifiedAt?: string | null;
  totalBackups: number;
  totalSizeBytes: number;
  runs: BackupRun[];
  integrityHistory: IntegrityHistoryEntry[];
}

export interface UpdateIntegritySchedule {
  cadence: IntegrityCadence;
}

export interface IntegrityScheduleResult {
  cadence: IntegrityCadence;
}

export interface RunBackupResult {
  message: string;
}

export type BackupVerifyResultStatus = typeof BackupVerifyResultStatus[keyof typeof BackupVerifyResultStatus];


export const BackupVerifyResultStatus = {
  running: 'running',
  completed: 'completed',
  failed: 'failed',
} as const;

export interface BackupVerifyResult {
  id: number;
  verified: boolean;
  status: BackupVerifyResultStatus;
  tableCount: number;
  sizeBytes: number;
  verifiedAt: string;
}

export interface RestoreCheckTable {
  table: string;
  liveCount: number;
  restoredCount: number;
  match: boolean;
}

export interface RestoreCheckResult {
  id: number;
  ok: boolean;
  scratchDb: string;
  durationMs: number;
  tables: RestoreCheckTable[];
  mismatchCount: number;
  message: string;
  completed: boolean;
  environmentLimited: boolean;
  regressionCount: number;
  /** @nullable */
  integrityOk: boolean | null;
}

export interface ScheduledIntegrityResult {
  ran: boolean;
  /** @nullable */
  backupId: number | null;
  /** @nullable */
  integrityOk: boolean | null;
  alerted: boolean;
  message: string;
}

export type ListGeoRunsParams = {
websiteId?: number;
targetUrl?: string;
};

export type ReconnectConnection422 = {
  error: string;
};

export type ListWebsitesParams = {
starred?: boolean;
search?: string;
sortBy?: ListWebsitesSortBy;
sortDir?: ListWebsitesSortDir;
};

export type ListWebsitesSortBy = typeof ListWebsitesSortBy[keyof typeof ListWebsitesSortBy];


export const ListWebsitesSortBy = {
  domain: 'domain',
  clicks: 'clicks',
  impressions: 'impressions',
  sessions: 'sessions',
  healthScore: 'healthScore',
  lastSynced: 'lastSynced',
} as const;

export type ListWebsitesSortDir = typeof ListWebsitesSortDir[keyof typeof ListWebsitesSortDir];


export const ListWebsitesSortDir = {
  asc: 'asc',
  desc: 'desc',
} as const;

export type LinkYoutubeChannel200 = {
  websiteId: number;
  youtubeChannelId: string;
};

export type LinkMerchantCenter200 = {
  websiteId: number;
  merchantCenterId: string;
};

export type AddGlobalCompetitor409 = {
  error: string;
};

export type SearchPriorityKeywordsParams = {
websiteId: number;
/**
 * @minimum 1
 */
page?: number;
/**
 * @minimum 1
 * @maximum 200
 */
pageSize?: number;
search?: string;
sortBy?: SearchPriorityKeywordsSortBy;
sortDir?: SearchPriorityKeywordsSortDir;
};

export type SearchPriorityKeywordsSortBy = typeof SearchPriorityKeywordsSortBy[keyof typeof SearchPriorityKeywordsSortBy];


export const SearchPriorityKeywordsSortBy = {
  keyword: 'keyword',
  createdAt: 'createdAt',
  source: 'source',
} as const;

export type SearchPriorityKeywordsSortDir = typeof SearchPriorityKeywordsSortDir[keyof typeof SearchPriorityKeywordsSortDir];


export const SearchPriorityKeywordsSortDir = {
  asc: 'asc',
  desc: 'desc',
} as const;

export type ListTechnicalIssuesParams = {
severity?: ListTechnicalIssuesSeverity;
issueType?: string;
search?: string;
};

export type ListTechnicalIssuesSeverity = typeof ListTechnicalIssuesSeverity[keyof typeof ListTechnicalIssuesSeverity];


export const ListTechnicalIssuesSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
} as const;

export type GetPaidPerformanceParams = {
period?: GetPaidPerformancePeriod;
};

export type GetPaidPerformancePeriod = typeof GetPaidPerformancePeriod[keyof typeof GetPaidPerformancePeriod];


export const GetPaidPerformancePeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export type GetCallConversionsParams = {
period?: GetCallConversionsPeriod;
websiteId?: number;
};

export type GetCallConversionsPeriod = typeof GetCallConversionsPeriod[keyof typeof GetCallConversionsPeriod];


export const GetCallConversionsPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export type ListAnnotationsParams = {
/**
 * When provided, returns that site's annotations plus all global annotations. Omit for the portfolio change log (globals only).
 */
websiteId?: number;
period?: ListAnnotationsPeriod;
};

export type ListAnnotationsPeriod = typeof ListAnnotationsPeriod[keyof typeof ListAnnotationsPeriod];


export const ListAnnotationsPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export type GetMarketingReportParams = {
granularity?: GetMarketingReportGranularity;
};

export type GetMarketingReportGranularity = typeof GetMarketingReportGranularity[keyof typeof GetMarketingReportGranularity];


export const GetMarketingReportGranularity = {
  week: 'week',
  month: 'month',
  quarter: 'quarter',
  year: 'year',
} as const;

export type ListAiInsightsParams = {
scope: ListAiInsightsScope;
websiteId?: number;
/**
 * Filter by status; defaults to active (new + snoozed)
 */
status?: ListAiInsightsStatus;
};

export type ListAiInsightsScope = typeof ListAiInsightsScope[keyof typeof ListAiInsightsScope];


export const ListAiInsightsScope = {
  portfolio: 'portfolio',
  site: 'site',
} as const;

export type ListAiInsightsStatus = typeof ListAiInsightsStatus[keyof typeof ListAiInsightsStatus];


export const ListAiInsightsStatus = {
  new: 'new',
  done: 'done',
  dismissed: 'dismissed',
  snoozed: 'snoozed',
  active: 'active',
  all: 'all',
} as const;

export type GetLastAiRunParams = {
scope: GetLastAiRunScope;
websiteId?: number;
};

export type GetLastAiRunScope = typeof GetLastAiRunScope[keyof typeof GetLastAiRunScope];


export const GetLastAiRunScope = {
  portfolio: 'portfolio',
  site: 'site',
} as const;

export type ListPostsParams = {
status?: ListPostsStatus;
platform?: string;
websiteId?: number;
/**
 * ISO date-time lower bound on scheduledFor
 */
from?: string;
/**
 * ISO date-time upper bound on scheduledFor
 */
to?: string;
};

export type ListPostsStatus = typeof ListPostsStatus[keyof typeof ListPostsStatus];


export const ListPostsStatus = {
  draft: 'draft',
  approved: 'approved',
  scheduled: 'scheduled',
  published: 'published',
  failed: 'failed',
} as const;

export type GetAttributionParams = {
period?: GetAttributionPeriod;
platform?: string;
};

export type GetAttributionPeriod = typeof GetAttributionPeriod[keyof typeof GetAttributionPeriod];


export const GetAttributionPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export type RegenerateAttribution200 = {
  rowsWritten: number;
};

export type ListAuditLogsParams = {
action?: string;
entityType?: string;
from?: string;
to?: string;
limit?: number;
};

export type ListAlertsParams = {
status?: ListAlertsStatus;
severity?: ListAlertsSeverity;
type?: string;
websiteId?: number;
limit?: number;
};

export type ListAlertsStatus = typeof ListAlertsStatus[keyof typeof ListAlertsStatus];


export const ListAlertsStatus = {
  open: 'open',
  acknowledged: 'acknowledged',
  resolved: 'resolved',
} as const;

export type ListAlertsSeverity = typeof ListAlertsSeverity[keyof typeof ListAlertsSeverity];


export const ListAlertsSeverity = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  low: 'low',
  info: 'info',
} as const;

export type ListNotificationsParams = {
unreadOnly?: boolean;
limit?: number;
};

export type GetLocalReputationParams = {
period?: GetLocalReputationPeriod;
};

export type GetLocalReputationPeriod = typeof GetLocalReputationPeriod[keyof typeof GetLocalReputationPeriod];


export const GetLocalReputationPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export type ListReviewsParams = {
locationId?: number;
/**
 * Filter by response state
 */
status?: ListReviewsStatus;
period?: ListReviewsPeriod;
};

export type ListReviewsStatus = typeof ListReviewsStatus[keyof typeof ListReviewsStatus];


export const ListReviewsStatus = {
  unanswered: 'unanswered',
  answered: 'answered',
  negative: 'negative',
} as const;

export type ListReviewsPeriod = typeof ListReviewsPeriod[keyof typeof ListReviewsPeriod];


export const ListReviewsPeriod = {
  '7d': '7d',
  '30d': '30d',
  '90d': '90d',
  all: 'all',
} as const;

export type ExportIntegrityHistoryCsvParams = {
/**
 * Inclusive lower bound (ISO date or datetime) on the check timestamp.
 */
from?: string;
/**
 * Inclusive upper bound (ISO date or datetime) on the check timestamp.
 */
to?: string;
/**
 * Filter by verdict.
 */
outcome?: IntegrityOutcome;
};

export type GetIntegrityHistoryParams = {
/**
 * Inclusive lower bound (ISO date or datetime) on the check timestamp.
 */
from?: string;
/**
 * Inclusive upper bound (ISO date or datetime) on the check timestamp.
 */
to?: string;
/**
 * Filter by verdict.
 */
outcome?: IntegrityOutcome;
/**
 * Max rows to return for this page. Omit to return every matching row (used by CSV export). When supplied, must be 1–500.
 * @minimum 1
 * @maximum 500
 */
limit?: number;
/**
 * Number of matching rows to skip before this page (defaults to 0).
 * @minimum 0
 */
offset?: number;
};

export type SearchTwilioNumbersParams = {
country: string;
areaCode?: string;
contains?: string;
};

export type GetCallAnalyticsParams = {
websiteId: number;
startDate: string;
endDate: string;
};

export type GetCallReportParams = {
startDate: string;
endDate: string;
};

export type CreateReplitProject422 = {
  error: string;
};

export type DeleteReplitProject200 = {
  ok: boolean;
};


/**
 * Generated by orval v8.9.1 🍺
 * Do not edit manually.
 * Api
 * Command Center API — unified marketing intelligence platform
 * OpenAPI spec version: 0.1.0
 */
export interface ToolkitBrandInput {
  /** @maxLength 16000 */
  configJson: string;
}

export interface ToolkitBrandState {
  configJson: string;
  source: ToolkitBrandStateSource;
  revision: string;
}

export type ToolkitBrandStateSource = typeof ToolkitBrandStateSource[keyof typeof ToolkitBrandStateSource];

export const ToolkitBrandStateSource = {
  agency: 'agency',
  'bundled-example': 'bundled-example',
} as const;
