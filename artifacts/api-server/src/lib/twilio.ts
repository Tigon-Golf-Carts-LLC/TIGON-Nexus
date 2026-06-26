// Twilio call analytics via the Replit Twilio integration (@replit/connectors-sdk).
// The connector proxy injects authentication automatically; we never handle raw
// Twilio credentials and never expose them to the frontend. All calls are server-side.
import { ReplitConnectors } from "@replit/connectors-sdk";
import { logger } from "./logger";

const TWILIO = "twilio";
const API_VERSION = "2010-04-01";

// Single SDK instance is fine — it fetches/refreshes credentials per request internally.
const connectors = new ReplitConnectors();

export class TwilioNotConfiguredError extends Error {
  constructor(message = "Twilio is not configured") {
    super(message);
    this.name = "TwilioNotConfiguredError";
  }
}

export class TwilioApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "TwilioApiError";
    this.status = status;
  }
}

// ─── Low-level proxy helpers ──────────────────────────────────────────────────

async function twilioRequest<T>(
  path: string,
  options: { method?: string; form?: Record<string, string> } = {},
): Promise<T> {
  const method = options.method ?? "GET";
  const init: { method: string; body?: string; headers?: Record<string, string> } = { method };
  if (options.form) {
    init.body = new URLSearchParams(options.form).toString();
    init.headers = { "Content-Type": "application/x-www-form-urlencoded" };
  }
  const res = await connectors.proxy(TWILIO, path, init);
  const text = await res.text();
  if (!res.ok) {
    let message = `Twilio request failed (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { message?: string; detail?: string };
      if (parsed.message) message = parsed.message;
      else if (parsed.detail) message = parsed.detail;
    } catch {
      // non-JSON error body; keep generic message
    }
    throw new TwilioApiError(message, res.status);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

/** Whether a Twilio connection has been authorized for this project. */
export async function isTwilioConfigured(): Promise<boolean> {
  try {
    const conns = await connectors.listConnections({ connector_names: TWILIO });
    return Array.isArray(conns) && conns.length > 0;
  } catch (err) {
    logger.warn({ err }, "Twilio listConnections failed");
    return false;
  }
}

// The account SID is required in REST paths; discover once and cache in memory.
let cachedAccountSid: string | null = null;

interface AccountsResponse {
  accounts: Array<{ sid: string; friendly_name: string; status: string }>;
}

async function getAccount(): Promise<{ sid: string; friendlyName: string; status: string }> {
  const data = await twilioRequest<AccountsResponse>(`/${API_VERSION}/Accounts.json`);
  const account = data.accounts?.[0];
  if (!account?.sid) {
    throw new TwilioApiError("No Twilio account found for these credentials", 404);
  }
  cachedAccountSid = account.sid;
  return { sid: account.sid, friendlyName: account.friendly_name, status: account.status };
}

async function getAccountSid(): Promise<string> {
  if (cachedAccountSid) return cachedAccountSid;
  return (await getAccount()).sid;
}

// ─── Status / numbers ─────────────────────────────────────────────────────────

export interface TwilioNumber {
  sid: string;
  phoneNumber: string;
  friendlyName: string | null;
}

interface IncomingNumbersResponse {
  incoming_phone_numbers: Array<{ sid: string; phone_number: string; friendly_name: string | null }>;
}

export async function listIncomingNumbers(): Promise<TwilioNumber[]> {
  const sid = await getAccountSid();
  const data = await twilioRequest<IncomingNumbersResponse>(
    `/${API_VERSION}/Accounts/${sid}/IncomingPhoneNumbers.json?PageSize=1000`,
  );
  return (data.incoming_phone_numbers ?? []).map((n) => ({
    sid: n.sid,
    phoneNumber: n.phone_number,
    friendlyName: n.friendly_name,
  }));
}

export interface TwilioStatus {
  configured: boolean;
  connected: boolean;
  accountFriendlyName: string | null;
  numbers: TwilioNumber[];
  error: string | null;
}

export async function getTwilioStatus(): Promise<TwilioStatus> {
  if (!(await isTwilioConfigured())) {
    return { configured: false, connected: false, accountFriendlyName: null, numbers: [], error: null };
  }
  try {
    const account = await getAccount();
    const numbers = await listIncomingNumbers();
    return {
      configured: true,
      connected: true,
      accountFriendlyName: account.friendlyName,
      numbers,
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to reach Twilio";
    logger.warn({ err }, "Twilio status check failed");
    return { configured: true, connected: false, accountFriendlyName: null, numbers: [], error: message };
  }
}

// ─── Available numbers / purchase ─────────────────────────────────────────────

export interface AvailableNumber {
  phoneNumber: string;
  friendlyName: string;
  locality: string | null;
  region: string | null;
  isoCountry: string;
}

interface AvailableNumbersResponse {
  available_phone_numbers: Array<{
    phone_number: string;
    friendly_name: string;
    locality: string | null;
    region: string | null;
    iso_country: string;
  }>;
}

export async function searchAvailableNumbers(
  country: string,
  areaCode?: string,
  contains?: string,
): Promise<AvailableNumber[]> {
  const sid = await getAccountSid();
  const params = new URLSearchParams({ PageSize: "20" });
  if (areaCode) params.set("AreaCode", areaCode);
  if (contains) params.set("Contains", contains);
  const data = await twilioRequest<AvailableNumbersResponse>(
    `/${API_VERSION}/Accounts/${sid}/AvailablePhoneNumbers/${encodeURIComponent(country)}/Local.json?${params.toString()}`,
  );
  return (data.available_phone_numbers ?? []).map((n) => ({
    phoneNumber: n.phone_number,
    friendlyName: n.friendly_name,
    locality: n.locality,
    region: n.region,
    isoCountry: n.iso_country,
  }));
}

interface PurchasedNumberResponse {
  sid: string;
  phone_number: string;
  friendly_name: string | null;
}

/** Purchase a number. This bills the connected Twilio account — caller must confirm first. */
export async function purchaseNumber(phoneNumber: string): Promise<TwilioNumber> {
  const sid = await getAccountSid();
  const data = await twilioRequest<PurchasedNumberResponse>(
    `/${API_VERSION}/Accounts/${sid}/IncomingPhoneNumbers.json`,
    { method: "POST", form: { PhoneNumber: phoneNumber } },
  );
  return { sid: data.sid, phoneNumber: data.phone_number, friendlyName: data.friendly_name };
}

// ─── Call analytics (cached) ──────────────────────────────────────────────────

export interface CallRecord {
  sid: string;
  direction: string;
  from: string;
  to: string;
  status: string;
  startTime: string | null;
  duration: number | null;
}

export interface CallAnalytics {
  inbound: number;
  outbound: number;
  total: number;
  recentCalls: CallRecord[];
}

interface CallsResponse {
  calls: Array<{
    sid: string;
    direction: string;
    from: string;
    to: string;
    status: string;
    start_time: string | null;
    duration: string | null;
  }>;
  next_page_uri: string | null;
}

const MAX_PAGES = 100;

function addDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function listCalls(
  accountSid: string,
  filter: { to?: string; from?: string },
  startDate: string,
  endDate: string,
): Promise<CallRecord[]> {
  const params = new URLSearchParams({ PageSize: "1000" });
  if (filter.to) params.set("To", filter.to);
  if (filter.from) params.set("From", filter.from);
  // Twilio inequality filters; end is exclusive of the day after to make the range inclusive.
  params.set("StartTime>", startDate);
  params.set("StartTime<", addDay(endDate));

  let path: string | null =
    `/${API_VERSION}/Accounts/${accountSid}/Calls.json?${params.toString()}`;
  const out: CallRecord[] = [];
  let pages = 0;
  while (path && pages < MAX_PAGES) {
    const data: CallsResponse = await twilioRequest<CallsResponse>(path);
    for (const c of data.calls ?? []) {
      out.push({
        sid: c.sid,
        direction: c.direction,
        from: c.from,
        to: c.to,
        status: c.status,
        startTime: c.start_time,
        duration: c.duration != null ? Number(c.duration) : null,
      });
    }
    path = data.next_page_uri ?? null;
    pages += 1;
  }
  return out;
}

interface CacheEntry<T> {
  value: T;
  expires: number;
}
const CACHE_TTL_MS = 5 * 60 * 1000;
const analyticsCache = new Map<string, CacheEntry<CallAnalytics>>();

export async function getCallAnalytics(
  phoneNumber: string,
  startDate: string,
  endDate: string,
): Promise<CallAnalytics> {
  const key = `calls:${phoneNumber}:${startDate}:${endDate}`;
  const cached = analyticsCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;

  const sid = await getAccountSid();
  const [inboundCalls, outboundCalls] = await Promise.all([
    listCalls(sid, { to: phoneNumber }, startDate, endDate),
    listCalls(sid, { from: phoneNumber }, startDate, endDate),
  ]);

  const bySid = new Map<string, CallRecord>();
  for (const c of [...inboundCalls, ...outboundCalls]) bySid.set(c.sid, c);
  const recentCalls = Array.from(bySid.values())
    .sort((a, b) => (b.startTime ?? "").localeCompare(a.startTime ?? ""))
    .slice(0, 50);

  const value: CallAnalytics = {
    inbound: inboundCalls.length,
    outbound: outboundCalls.length,
    total: inboundCalls.length + outboundCalls.length,
    recentCalls,
  };
  analyticsCache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
  return value;
}

// ─── Account-wide usage (cached) ──────────────────────────────────────────────

export interface UsageTotals {
  inbound: number;
  outbound: number;
  total: number;
}

interface UsageResponse {
  usage_records: Array<{ category: string; count: string }>;
}

const usageCache = new Map<string, CacheEntry<UsageTotals>>();

async function usageCountForCategory(
  accountSid: string,
  category: string,
  startDate: string,
  endDate: string,
): Promise<number> {
  const params = new URLSearchParams({
    Category: category,
    StartDate: startDate,
    EndDate: endDate,
    PageSize: "1000",
  });
  const data = await twilioRequest<UsageResponse>(
    `/${API_VERSION}/Accounts/${accountSid}/Usage/Records/Daily.json?${params.toString()}`,
  );
  return (data.usage_records ?? []).reduce((sum, r) => sum + (Number(r.count) || 0), 0);
}

export async function getUsageTotals(startDate: string, endDate: string): Promise<UsageTotals> {
  const key = `usage:${startDate}:${endDate}`;
  const cached = usageCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;

  const sid = await getAccountSid();
  const [total, inbound, outbound] = await Promise.all([
    usageCountForCategory(sid, "calls", startDate, endDate),
    usageCountForCategory(sid, "calls-inbound", startDate, endDate),
    usageCountForCategory(sid, "calls-outbound", startDate, endDate),
  ]);
  const value: UsageTotals = { inbound, outbound, total };
  usageCache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
  return value;
}
