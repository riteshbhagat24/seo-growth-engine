// Reads web server access logs and counts AI crawler visits. Runs in the browser:
// only the totals are uploaded, so raw lines, IP addresses and user agents never
// leave the user's computer. Client-safe: no Node or server imports.
//
// Formats: Apache/Nginx common and combined (with or without a vhost prefix),
// JSON lines (nginx, Cloudflare and Google Cloud field names) and IIS W3C.
// Every pattern is linear: lines are scanned with indexOf, never with
// backtracking regexes, so hostile logs can't freeze the page.
import { AI_BOTS, type AiBot } from "@sge/seo-rules/ai-bots";

export type LogFormat = "combined" | "common" | "json" | "w3c";
export type StatusClass = "2xx" | "3xx" | "4xx" | "5xx";

export interface PathCount {
  path: string;
  n: number;
}
export interface ErrorPath extends PathCount {
  status: number;
}

export interface BotStats {
  /** AiBot id. */
  id: string;
  requests: number;
  firstDay: string | null;
  lastDay: string | null;
  status: Record<StatusClass, number>;
  topPaths: PathCount[];
  errorPaths: ErrorPath[];
}

export interface CrawlerSummary {
  version: 1;
  format: LogFormat | "mixed" | "unknown";
  /** Lines read, not counting blank lines and # directives. */
  lines: number;
  /** Lines that weren't a request in a known format. */
  skipped: number;
  /** All requests, people and bots. */
  requests: number;
  aiRequests: number;
  searchRequests: number;
  firstDay: string | null;
  lastDay: string | null;
  /** AI and search engine bots seen, most requests first. */
  bots: BotStats[];
  /** AI bot requests per day and company, oldest first. */
  daily: { date: string; counts: Record<string, number> }[];
  /** Status mix of AI bot requests. */
  status: Record<StatusClass, number>;
  /** Pages where AI bots got 4xx or 5xx answers, most first. */
  errorPages: (ErrorPath & { bots: string[] })[];
  /** True when a cap on distinct paths or days was reached, so lists are partial. */
  truncated: boolean;
}

export const LOG_LIMITS = {
  /** Lines longer than this are skipped unread. */
  lineChars: 64 * 1024,
  /** Distinct paths remembered per bot (and for error pages). */
  pathsPerBot: 5_000,
  errorKeys: 5_000,
  days: 1_000,
  topPaths: 10,
  errorPaths: 10,
  errorPages: 20,
  dailyKept: 400
} as const;

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const MATCHERS: [string, AiBot][] = AI_BOTS.filter((b) => b.logs !== null).map((b) => [b.name.toLowerCase(), b]);
const BOT_BY_ID = new Map(AI_BOTS.map((b) => [b.id, b]));

export const botById = (id: string) => BOT_BY_ID.get(id) ?? null;

/** The AI or search bot a user agent belongs to, if any. User agents can be faked. */
export function botForUserAgent(ua: string): AiBot | null {
  if (!ua) return null;
  const l = ua.length > 1024 ? ua.slice(0, 1024).toLowerCase() : ua.toLowerCase();
  for (const [token, b] of MATCHERS) if (l.includes(token)) return b;
  return null;
}

/** A real calendar day as YYYY-MM-DD, or null. */
export function validDay(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1995 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > days) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** "10/Oct/2026:13:55:36 +0530" → "2026-10-10" (the day as logged). */
export function clfDay(s: string): string | null {
  const a = s.indexOf("/");
  const b = a < 0 ? -1 : s.indexOf("/", a + 1);
  if (a < 0 || b < 0) return null;
  const day = Number(s.slice(0, a));
  const month = MONTHS[s.slice(a + 1, b).toLowerCase()];
  const year = Number(s.slice(b + 1, b + 5));
  return month ? validDay(year, month, day) : null;
}

/** ISO strings, CLF strings and epoch numbers (s, ms or ns) → a day. */
export function anyDay(v: unknown): string | null {
  if (typeof v === "number" || (typeof v === "string" && /^\d{9,20}$/.test(v))) {
    const n = Number(v);
    const ms = n > 1e17 ? n / 1e6 : n > 1e14 ? n / 1e3 : n > 1e11 ? n : n * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : validDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return validDay(Number(s.slice(0, 4)), Number(s.slice(5, 7)), Number(s.slice(8, 10)));
  const t = s.startsWith("[") ? s.slice(1) : s;
  return /^\d{1,2}\/[A-Za-z]{3}\//.test(t) ? clfDay(t) : null;
}

/** The path of a request target: no query or fragment, at most 300 characters. */
export function cleanPath(target: string): string {
  let t = target.trim();
  if (!t || t === "-") return "(none)";
  if (!t.startsWith("/")) {
    if (/^https?:\/\//i.test(t)) {
      try {
        t = new URL(t).pathname;
      } catch {
        return "(invalid)";
      }
    } else if (t === "*") return "*";
    else return "(invalid)";
  }
  const q = t.search(/[?#]/);
  if (q >= 0) t = t.slice(0, q);
  return t.length > 300 ? `${t.slice(0, 299)}…` : t || "/";
}

/** Reads a double-quoted string starting at `i` (the opening quote). Handles \" escapes. */
function quoted(line: string, i: number): [string, number] | null {
  if (line[i] !== '"') return null;
  let j = i + 1;
  for (;;) {
    const q = line.indexOf('"', j);
    if (q < 0) return null;
    // Escaped when preceded by an odd run of backslashes. Each run is scanned once.
    let k = q - 1;
    while (k > i && line[k] === "\\") k--;
    if ((q - 1 - k) % 2 === 0) {
      const s = line.slice(i + 1, q);
      return [s.includes("\\") ? s.replace(/\\(.)/g, "$1") : s, q + 1];
    }
    j = q + 1;
  }
}

const skipSpaces = (line: string, i: number) => {
  while (i < line.length && line[i] === " ") i++;
  return i;
};
const token = (line: string, i: number): [string, number] => {
  const end = line.indexOf(" ", i);
  return end < 0 ? [line.slice(i), line.length] : [line.slice(i, end), end];
};

export interface LogRequest {
  format: LogFormat;
  day: string | null;
  path: string;
  status: number;
  ua: string;
}

const validStatus = (n: number) => Number.isInteger(n) && n >= 100 && n <= 599;

/** One common or combined log line (an optional vhost before the client address is fine). */
export function parseClfLine(line: string): LogRequest | null {
  const lb = line.indexOf("[");
  if (lb < 0) return null;
  const rb = line.indexOf("]", lb + 1);
  if (rb < 0) return null;
  const day = clfDay(line.slice(lb + 1, rb));
  let i = skipSpaces(line, rb + 1);
  const req = quoted(line, i);
  if (!req) return null;
  i = skipSpaces(line, req[1]);
  const [st, afterStatus] = token(line, i);
  const status = Number(st);
  if (!/^\d{3}$/.test(st) || !validStatus(status)) return null;
  i = skipSpaces(line, afterStatus);
  i = skipSpaces(line, token(line, i)[1]); // bytes
  const parts = req[0].split(" ");
  const target = parts.length >= 2 ? parts[1]! : parts[0]!;
  const ref = quoted(line, i);
  const ua = ref ? quoted(line, skipSpaces(line, ref[1])) : null;
  return { format: ref ? "combined" : "common", day, path: cleanPath(target), status, ua: ua ? ua[0] : "" };
}

type Json = Record<string, unknown>;
const pick = (o: Json, keys: string[]): unknown => {
  for (const k of keys) {
    const v = o[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
};
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

/** One JSON log object (nginx, Cloudflare Logpush, Google Cloud, and common variants). */
export function parseJsonLine(line: string): LogRequest | null {
  let o: Json;
  try {
    const v = JSON.parse(line) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    o = v as Json;
  } catch {
    return null;
  }
  const http = obj(o.httpRequest);
  const req = obj(o.request);
  const headers = obj(o.request_headers ?? req.headers);
  const ua = pick(o, ["http_user_agent", "user_agent", "userAgent", "ua", "ClientRequestUserAgent", "agent", "user-agent"]) ?? http.userAgent ?? headers["user-agent"] ?? req.user_agent;
  const statusRaw = pick(o, ["status", "EdgeResponseStatus", "OriginResponseStatus", "status_code", "statusCode", "response_status", "sc-status"]) ?? http.status;
  const status = Number(typeof statusRaw === "object" ? NaN : statusRaw);
  if (!validStatus(status)) return null;
  let target = pick(o, ["request_uri", "uri", "path", "ClientRequestURI", "ClientRequestPath", "url", "requestUrl", "cs-uri-stem"]) ?? http.requestUrl ?? req.uri ?? req.url;
  if (target === undefined && typeof o.request === "string") {
    const parts = o.request.split(" ");
    target = parts.length >= 2 ? parts[1] : parts[0];
  }
  const day = anyDay(pick(o, ["time_iso8601", "timestamp", "@timestamp", "time", "EdgeStartTimestamp", "time_local", "date", "datetime", "receiveTimestamp", "ts"]));
  return { format: "json", day, path: cleanPath(typeof target === "string" ? target : ""), status, ua: typeof ua === "string" ? ua : "" };
}

/** One IIS W3C line, given the columns from the latest #Fields directive. */
export function parseW3cLine(line: string, fields: string[]): LogRequest | null {
  const cols = line.split(" ");
  const get = (name: string) => {
    const i = fields.indexOf(name);
    return i >= 0 ? (cols[i] ?? "") : "";
  };
  const status = Number(get("sc-status"));
  if (!validStatus(status)) return null;
  const d = get("date");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(d) ? validDay(Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10))) : null;
  const ua = get("cs(User-Agent)").replace(/\+/g, " ");
  return { format: "w3c", day, path: cleanPath(get("cs-uri-stem")), status, ua: ua === "-" ? "" : ua };
}

const statusClass = (s: number): StatusClass | null => (s >= 200 && s < 300 ? "2xx" : s >= 300 && s < 400 ? "3xx" : s >= 400 && s < 500 ? "4xx" : s >= 500 ? "5xx" : null);
const zeroStatus = (): Record<StatusClass, number> => ({ "2xx": 0, "3xx": 0, "4xx": 0, "5xx": 0 });

interface BotAcc {
  requests: number;
  first: string | null;
  last: string | null;
  status: Record<StatusClass, number>;
  paths: Map<string, number>;
  errors: Map<string, ErrorPath>;
}

/**
 * Incremental reader: push text as it arrives (any chunk size, lines may span
 * chunks), then call end() for the totals.
 */
export function createLogReader() {
  let carry = "";
  let dropping = false;
  let w3cFields: string[] | null = null;
  let lines = 0;
  let skipped = 0;
  let requests = 0;
  let aiRequests = 0;
  let searchRequests = 0;
  let first: string | null = null;
  let last: string | null = null;
  let truncated = false;
  const formats: Record<LogFormat, number> = { combined: 0, common: 0, json: 0, w3c: 0 };
  const bots = new Map<string, BotAcc>();
  const daily = new Map<string, Map<string, number>>();
  const status = zeroStatus();
  const errorPages = new Map<string, ErrorPath & { bots: Set<string> }>();

  const handle = (raw: string) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line.trim()) return;
    if (line.startsWith("#")) {
      if (line.startsWith("#Fields:")) w3cFields = line.slice(8).trim().split(/\s+/);
      return;
    }
    lines++;
    if (line.length > LOG_LIMITS.lineChars) {
      skipped++;
      return;
    }
    const c = line.trimStart()[0];
    const r = c === "{" ? parseJsonLine(line.trim()) : w3cFields && line.indexOf("[") < 0 ? parseW3cLine(line, w3cFields) : parseClfLine(line);
    if (!r) {
      skipped++;
      return;
    }
    formats[r.format]++;
    requests++;
    if (r.day) {
      if (!first || r.day < first) first = r.day;
      if (!last || r.day > last) last = r.day;
    }
    const b = botForUserAgent(r.ua);
    if (!b) return;
    const cls = statusClass(r.status);
    let acc = bots.get(b.id);
    if (!acc) bots.set(b.id, (acc = { requests: 0, first: null, last: null, status: zeroStatus(), paths: new Map(), errors: new Map() }));
    acc.requests++;
    if (r.day) {
      if (!acc.first || r.day < acc.first) acc.first = r.day;
      if (!acc.last || r.day > acc.last) acc.last = r.day;
    }
    if (cls) acc.status[cls]++;
    if (acc.paths.has(r.path) || acc.paths.size < LOG_LIMITS.pathsPerBot) acc.paths.set(r.path, (acc.paths.get(r.path) ?? 0) + 1);
    else truncated = true;
    if (b.logs === "search") {
      searchRequests++;
      return;
    }
    aiRequests++;
    if (cls) status[cls]++;
    if (r.day) {
      let day = daily.get(r.day);
      if (!day) {
        if (daily.size < LOG_LIMITS.days) daily.set(r.day, (day = new Map()));
        else truncated = true;
      }
      if (day) day.set(b.company, (day.get(b.company) ?? 0) + 1);
    }
    if (r.status >= 400) {
      const key = `${r.status} ${r.path}`;
      const e = acc.errors.get(key);
      if (e) e.n++;
      else if (acc.errors.size < LOG_LIMITS.pathsPerBot) acc.errors.set(key, { path: r.path, status: r.status, n: 1 });
      else truncated = true;
      const g = errorPages.get(key);
      if (g) {
        g.n++;
        g.bots.add(b.name);
      } else if (errorPages.size < LOG_LIMITS.errorKeys) errorPages.set(key, { path: r.path, status: r.status, n: 1, bots: new Set([b.name]) });
      else truncated = true;
    }
  };

  const top = <T extends { n: number; path: string }>(items: Iterable<T>, k: number) =>
    [...items].sort((a, b) => b.n - a.n || a.path.localeCompare(b.path)).slice(0, k);

  return {
    push(chunk: string) {
      let text = carry + chunk;
      let start = 0;
      if (dropping) {
        const nl = text.indexOf("\n");
        if (nl < 0) {
          carry = "";
          return;
        }
        start = nl + 1;
        dropping = false;
      }
      for (;;) {
        const nl = text.indexOf("\n", start);
        if (nl < 0) break;
        handle(text.slice(start, nl));
        start = nl + 1;
      }
      text = text.slice(start);
      // A line with no end in sight: count it once and skip to the next newline.
      if (text.length > LOG_LIMITS.lineChars) {
        lines++;
        skipped++;
        dropping = true;
        carry = "";
      } else carry = text;
    },
    end(): CrawlerSummary {
      if (carry && !dropping) handle(carry);
      carry = "";
      const used = (Object.entries(formats) as [LogFormat, number][]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
      const total = used.reduce((n, [, x]) => n + x, 0);
      const format: CrawlerSummary["format"] = !used.length ? "unknown" : used.length > 1 && used[1]![1] >= total * 0.05 ? "mixed" : used[0]![0];
      const days = [...daily.keys()].sort().slice(-LOG_LIMITS.dailyKept);
      return {
        version: 1,
        format,
        lines,
        skipped,
        requests,
        aiRequests,
        searchRequests,
        firstDay: first,
        lastDay: last,
        bots: [...bots.entries()]
          .map(([id, a]) => ({
            id,
            requests: a.requests,
            firstDay: a.first,
            lastDay: a.last,
            status: a.status,
            topPaths: top([...a.paths].map(([path, n]) => ({ path, n })), LOG_LIMITS.topPaths),
            errorPaths: top(a.errors.values(), LOG_LIMITS.errorPaths)
          }))
          .sort((a, b) => b.requests - a.requests || a.id.localeCompare(b.id)),
        daily: days.map((date) => ({ date, counts: Object.fromEntries(daily.get(date)!) })),
        status,
        errorPages: top(errorPages.values(), LOG_LIMITS.errorPages).map((e) => ({ path: e.path, status: e.status, n: e.n, bots: [...e.bots].sort() })),
        truncated
      };
    }
  };
}

/** Reads a whole log held in memory. */
export function summarizeLog(text: string): CrawlerSummary {
  const r = createLogReader();
  r.push(text);
  return r.end();
}

/* ───────────────────────────── Sample log ─────────────────────────────── */

const SAMPLE_PATHS = ["/", "/services", "/about", "/pricing", "/blog/ai-search-guide", "/blog/seo-checklist", "/contact", "/case-studies", "/old-offer", "/llms.txt", "/robots.txt"];
const SAMPLE_AGENTS: [string, number][] = [
  ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot", 9],
  ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot", 6],
  ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot", 7],
  ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)", 8],
  ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)", 3],
  ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)", 5],
  ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)", 2],
  ["meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)", 3],
  ["Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)", 2],
  ["CCBot/2.0 (https://commoncrawl.org/faq/)", 1],
  ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", 12],
  ["Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)", 5],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", 60],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", 40]
];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A made-up combined-format log for trying the page: same input, same output. */
export function sampleLog(endDay: string, days = 14, perDay = 160): string {
  let seed = 7;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const weights = SAMPLE_AGENTS.reduce((n, [, w]) => n + w, 0);
  const agent = () => {
    let x = rand() * weights;
    for (const [ua, w] of SAMPLE_AGENTS) if ((x -= w) < 0) return ua;
    return SAMPLE_AGENTS[0]![0];
  };
  const end = Date.parse(`${endDay}T00:00:00Z`);
  const out: string[] = [];
  for (let d = days - 1; d >= 0; d--) {
    const day = new Date(end - d * 86_400_000);
    const stamp = `${String(day.getUTCDate()).padStart(2, "0")}/${MONTH_NAMES[day.getUTCMonth()]}/${day.getUTCFullYear()}`;
    for (let i = 0; i < perDay; i++) {
      const path = SAMPLE_PATHS[Math.floor(rand() * SAMPLE_PATHS.length)]!;
      const status = path === "/old-offer" ? 404 : rand() < 0.02 ? 503 : rand() < 0.05 ? 301 : 200;
      const time = `${String(Math.floor(rand() * 24)).padStart(2, "0")}:${String(Math.floor(rand() * 60)).padStart(2, "0")}:${String(Math.floor(rand() * 60)).padStart(2, "0")}`;
      out.push(`203.0.113.${1 + Math.floor(rand() * 250)} - - [${stamp}:${time} +0000] "GET ${path} HTTP/1.1" ${status} ${1000 + Math.floor(rand() * 40000)} "-" "${agent()}"`);
    }
  }
  return out.join("\n") + "\n";
}
