/**
 * Libellule ECO — "Audit Présence IA (GEO/AEO)" MCP tools.
 *
 * Pure business logic, no MCP dependency. Every measurement is a real,
 * deterministic fetch of public web resources (HTML page, robots.txt,
 * llms.txt, sitemap.xml). Nothing is invented: when a resource cannot be
 * fetched, the corresponding check fails and says so in its evidence.
 *
 * No AI model is called. No claim is made about whether ChatGPT, Perplexity
 * or Gemini currently cite the site: that measurement is the human part of
 * the paid audit.
 */
import { lookup } from "node:dns/promises";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

const BOT_UA = "LibelluleECO-AuditBot/1.0 (+https://kallok-code.github.io/libellule-eco/)";
const MAX_HTML_BYTES = 600_000;
const MAX_TEXT_BYTES = 150_000;
const PAGE_TIMEOUT_MS = 12_000;
const TEXT_TIMEOUT_MS = 10_000;

export const OFFER_PAGE = "https://kallok-code.github.io/libellule-eco/";

/* ------------------------------------------------------------------ */
/* URL safety                                                          */
/* ------------------------------------------------------------------ */

function isPrivateIpLiteral(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (host.includes(":")) {
    const h = host.replace(/^\[|\]$/g, "").toLowerCase();
    if (h === "::1" || h === "::") return true;
    if (h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) return true;
    return false;
  }
  return false;
}

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h.endsWith(".home.arpa")) return true;
  if (isPrivateIpLiteral(h)) return true;
  if (!h.includes(".") && !h.includes(":")) return true;
  return false;
}

/** Validate a user-supplied URL: http(s) only, no credentials, public host only. */
export function normalizeTargetUrl(raw: string): URL {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) throw new Error("url_required");
  if (trimmed.length > 2048) throw new Error("url_too_long");
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("url_invalid");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("url_scheme_not_allowed");
  if (url.username || url.password) throw new Error("url_credentials_not_allowed");
  if (isPrivateHost(url.hostname)) throw new Error("url_host_not_public");
  if (url.port && url.port !== "80" && url.port !== "443") throw new Error("url_port_not_allowed");
  url.hash = "";
  return url;
}

async function assertResolvesPublic(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateIpLiteral(host)) throw new Error("url_host_not_public");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return;
  const results = await lookup(host, { all: true, verbatim: true }).catch(() => []);
  for (const r of results) {
    if (isPrivateIpLiteral(r.address)) throw new Error("url_host_resolves_private");
  }
}

/* ------------------------------------------------------------------ */
/* Limited HTTP fetch                                                  */
/* ------------------------------------------------------------------ */

interface FetchTextResult {
  ok: boolean;
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  error?: string;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function fetchText(
  f: FetchLike,
  start: URL,
  opts: { maxBytes: number; timeoutMs: number; accept: string },
): Promise<FetchTextResult> {
  let current = start;
  for (let hop = 0; hop <= 4; hop++) {
    let res: Response;
    try {
      res = await f(current.toString(), {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": BOT_UA, accept: opts.accept },
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
    } catch {
      return { ok: false, status: 0, finalUrl: current.toString(), contentType: "", body: "", error: "network_error" };
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return { ok: false, status: res.status, finalUrl: current.toString(), contentType: "", body: "", error: "redirect_without_location" };
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        return { ok: false, status: 0, finalUrl: current.toString(), contentType: "", body: "", error: "redirect_invalid" };
      }
      if ((next.protocol !== "http:" && next.protocol !== "https:") || isPrivateHost(next.hostname)) {
        return { ok: false, status: 0, finalUrl: current.toString(), contentType: "", body: "", error: "redirect_blocked" };
      }
      current = next;
      continue;
    }
    const contentType = res.headers.get("content-type") ?? "";
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          const remaining = opts.maxBytes - total;
          if (remaining <= 0) {
            await reader.cancel().catch(() => undefined);
            break;
          }
          const piece = value.byteLength > remaining ? value.subarray(0, remaining) : value;
          chunks.push(piece);
          total += piece.byteLength;
        }
      } else {
        const text = await res.text();
        chunks.push(new TextEncoder().encode(text.slice(0, opts.maxBytes)));
      }
    } catch {
      return { ok: false, status: 0, finalUrl: current.toString(), contentType, body: "", error: "body_read_error" };
    }
    const body = new TextDecoder("utf-8").decode(concatChunks(chunks));
    return { ok: res.status >= 200 && res.status < 300, status: res.status, finalUrl: current.toString(), contentType, body };
  }
  return { ok: false, status: 0, finalUrl: current.toString(), contentType: "", body: "", error: "too_many_redirects" };
}

/* ------------------------------------------------------------------ */
/* Resource location (sub-path hosted sites, e.g. GitHub Pages)        */
/* ------------------------------------------------------------------ */

/** Directory of the audited page, always ending with "/". */
export function baseDirOf(u: URL): string {
  if (u.pathname.endsWith("/")) return u.pathname;
  const last = u.pathname.lastIndexOf("/");
  return last >= 0 ? u.pathname.slice(0, last + 1) : "/";
}

/**
 * Candidate URLs for a site-level resource (robots.txt, llms.txt,
 * sitemap.xml). A site hosted under a sub-path (GitHub Pages project
 * site, /docs, /app) publishes these files next to its pages, not at
 * the origin root: the page directory comes first, the origin root is
 * kept as a documented fallback.
 */
export function resourceCandidates(origin: string, baseDir: string, name: string): URL[] {
  const out: URL[] = [];
  const seen = new Set<string>();
  const push = (path: string) => {
    const u = new URL(path, origin);
    if (seen.has(u.toString())) return;
    seen.add(u.toString());
    out.push(u);
  };
  if (baseDir && baseDir !== "/") push(`${baseDir}${name}`);
  push(`/${name}`);
  return out;
}

interface CandidatePick {
  found: boolean;
  /** Winning URL when found, otherwise the first URL tried. */
  url: URL;
  res: FetchTextResult;
  tried: { url: string; status: number; error?: string }[];
}

async function fetchFirstUsable(
  f: FetchLike,
  candidates: URL[],
  opts: { maxBytes: number; timeoutMs: number; accept: string },
  usable: (res: FetchTextResult) => boolean,
): Promise<CandidatePick> {
  const tried: { url: string; status: number; error?: string }[] = [];
  let first: { url: URL; res: FetchTextResult } | null = null;
  for (const url of candidates) {
    const res = await fetchText(f, url, opts);
    tried.push({ url: url.toString(), status: res.status, ...(res.error ? { error: res.error } : {}) });
    if (!first) first = { url, res };
    if (usable(res)) return { found: true, url, res, tried };
  }
  const fallback = first ?? {
    url: candidates[0],
    res: { ok: false, status: 0, finalUrl: candidates[0].toString(), contentType: "", body: "", error: "no_candidate" },
  };
  return { found: false, url: fallback.url, res: fallback.res, tried };
}

function describeTried(tried: { url: string; status: number; error?: string }[]): string {
  return tried.map((t) => `${t.url} -> ${t.status || t.error || "absent"}`).join(" ; ");
}

/* ------------------------------------------------------------------ */
/* robots.txt parsing (RFC 9309 style)                                 */
/* ------------------------------------------------------------------ */

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}
export interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}
export interface ParsedRobots {
  groups: RobotsGroup[];
  sitemaps: string[];
}

export function parseRobots(text: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === "user-agent") {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      if (value) current.agents.push(value.toLowerCase());
    } else if (key === "allow" || key === "disallow") {
      if (!current) continue;
      if (value === "") continue;
      current.rules.push({ allow: key === "allow", pattern: value });
    } else if (key === "sitemap") {
      if (value) sitemaps.push(value);
    }
  }
  return { groups, sitemaps };
}

function patternToRegex(pattern: string): RegExp {
  const anchoredEnd = pattern.endsWith("$");
  const core = anchoredEnd ? pattern.slice(0, -1) : pattern;
  const escaped = core
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}${anchoredEnd ? "$" : ".*"}`);
}

export interface BotVerdict {
  allowed: boolean;
  /** null when no robots.txt rule matched (default allow). */
  rule: string | null;
}

export function evaluateBot(robots: ParsedRobots | null, botId: string, path = "/"): BotVerdict {
  if (!robots) return { allowed: true, rule: null };
  const bot = botId.toLowerCase();
  const specific = robots.groups.filter((g) => g.agents.some((a) => a === bot));
  const fallback = robots.groups.filter((g) => g.agents.includes("*"));
  const groups = specific.length > 0 ? specific : fallback;
  let best: { allow: boolean; length: number; pattern: string } | null = null;
  for (const g of groups) {
    for (const rule of g.rules) {
      if (!patternToRegex(rule.pattern).test(path)) continue;
      const length = rule.pattern.length;
      if (!best || length > best.length || (length === best.length && rule.allow && !best.allow)) {
        best = { allow: rule.allow, length, pattern: rule.pattern };
      }
    }
  }
  if (!best) return { allowed: true, rule: null };
  return { allowed: best.allow, rule: `${best.allow ? "Allow" : "Disallow"}: ${best.pattern}` };
}

/* ------------------------------------------------------------------ */
/* AI crawler catalogue                                                */
/* ------------------------------------------------------------------ */

export interface BotInfo {
  id: string;
  purpose: string;
  scored: boolean;
}

export const AI_BOTS: BotInfo[] = [
  { id: "GPTBot", purpose: "OpenAI — collecte pour l'entraînement", scored: true },
  { id: "OAI-SearchBot", purpose: "OpenAI — index de recherche ChatGPT", scored: true },
  { id: "ClaudeBot", purpose: "Anthropic — entraînement et index", scored: true },
  { id: "PerplexityBot", purpose: "Perplexity — index de réponses", scored: true },
  { id: "Google-Extended", purpose: "Google — usage des contenus pour Gemini / AI Overviews", scored: true },
  { id: "ChatGPT-User", purpose: "OpenAI — navigation demandée par l'utilisateur", scored: false },
  { id: "Claude-User", purpose: "Anthropic — navigation demandée par l'utilisateur", scored: false },
  { id: "CCBot", purpose: "Common Crawl — corpus ouvert", scored: false },
  { id: "Applebot-Extended", purpose: "Apple — entraînement des modèles", scored: false },
  { id: "Meta-ExternalAgent", purpose: "Meta — agents externes", scored: false },
];

/* ------------------------------------------------------------------ */
/* HTML analysis (regex based, no DOM, no JavaScript execution)        */
/* ------------------------------------------------------------------ */

export interface HtmlFacts {
  title: string;
  metaDescription: string;
  canonical: string;
  h1Count: number;
  htmlLang: string;
  ogTitle: string;
  ogDescription: string;
  jsonLdBlocks: number;
  jsonLdValid: number;
  jsonLdTypes: string[];
  hasViewport: boolean;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_all, n) => String.fromCodePoint(Number(n)));
}

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

function collectJsonLdTypes(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, out);
    return;
  }
  if (node && typeof node === "object") {
    const obj = node as Record<string, unknown>;
    const t = obj["@type"];
    if (typeof t === "string") out.add(t.toLowerCase());
    else if (Array.isArray(t)) {
      for (const x of t) if (typeof x === "string") out.add(x.toLowerCase());
    }
    for (const value of Object.values(obj)) collectJsonLdTypes(value, out);
  }
}

export function analyzeHtml(html: string): HtmlFacts {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";

  const metas: Record<string, string> = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = parseAttrs(tag);
    const key = (attrs.name ?? attrs.property ?? "").toLowerCase();
    if (key && attrs.content !== undefined) metas[key] = attrs.content;
  }

  let canonical = "";
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attrs = parseAttrs(tag);
    if ((attrs.rel ?? "").toLowerCase().split(/\s+/).includes("canonical") && attrs.href) {
      canonical = attrs.href;
      break;
    }
  }

  const htmlTag = (html.match(/<html\b[^>]*>/i) ?? [""])[0];
  const htmlLang = (parseAttrs(htmlTag).lang ?? "").trim();

  const h1Count = (html.match(/<h1\b/gi) ?? []).length;

  let jsonLdBlocks = 0;
  let jsonLdValid = 0;
  const types = new Set<string>();
  const ldRe = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = ldRe.exec(html))) {
    jsonLdBlocks += 1;
    try {
      const parsed: unknown = JSON.parse(ldMatch[1].trim());
      jsonLdValid += 1;
      collectJsonLdTypes(parsed, types);
    } catch {
      /* invalid block counted, never guessed */
    }
  }

  return {
    title,
    metaDescription: (metas["description"] ?? "").trim(),
    canonical: canonical.trim(),
    h1Count,
    htmlLang,
    ogTitle: (metas["og:title"] ?? "").trim(),
    ogDescription: (metas["og:description"] ?? "").trim(),
    jsonLdBlocks,
    jsonLdValid,
    jsonLdTypes: [...types].sort(),
    hasViewport: Boolean(metas["viewport"]),
  };
}

/* ------------------------------------------------------------------ */
/* Audit                                                               */
/* ------------------------------------------------------------------ */

export type CheckCategory = "crawler_access" | "structured_data" | "machine_readable" | "on_page";

export interface CheckItem {
  id: string;
  category: CheckCategory;
  label: string;
  status: "pass" | "fail";
  points: number;
  max: number;
  evidence: string;
}

export interface OfferInfo {
  name: string;
  page: string;
  contact: string;
  one_audit_cad: number;
  pack_of_5_cad: number;
  monthly_watch_cad: number;
  what_is_included: string[];
}

export interface AuditResult {
  [key: string]: unknown;
  url: string;
  final_url: string;
  audited_at: string;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  passed: number;
  total: number;
  category_scores: Record<CheckCategory, number>;
  checks: CheckItem[];
  summary_fr: string;
  next_steps: string[];
  offer?: OfferInfo;
  limits: string;
}

export const LIMITS_FR =
  "Analyse statique d'une seule page (l'accueil fourni) : HTML, robots.txt, llms.txt et sitemap.xml uniquement. " +
  "Aucune exécution JavaScript, aucun rendu, aucun appel à un modèle IA. " +
  "Le score mesure la PRÉPARATION technique d'un site à être lu et cité par les moteurs IA (GEO/AEO) ; " +
  "il ne mesure pas si ChatGPT, Perplexity ou Gemini citent réellement le site — cette mesure (10 requêtes) fait partie de l'audit humain.";

export function offerInfo(): OfferInfo {
  return {
    name: "Audit Présence IA (GEO/AEO) — Libellule ECO",
    page: OFFER_PAGE,
    contact: "info.areliaduir@gmail.com",
    one_audit_cad: 500,
    pack_of_5_cad: 2500,
    monthly_watch_cad: 99,
    what_is_included: [
      "Audit de 10 requêtes réelles dans les moteurs IA (position mesurée, captures)",
      "Rapport de 10 pages : constats, preuves, plan de correction priorisé",
      "Version marque blanche pour agences (livrée en HTML à votre logo et à votre nom)",
      "Veille mensuelle optionnelle : 10 requêtes re-mesurées chaque mois + rapport PDF (99 $ CAD/mois)",
    ],
  };
}

function categoryScore(checks: CheckItem[], category: CheckCategory): number {
  const scoped = checks.filter((c) => c.category === category);
  const max = scoped.reduce((s, c) => s + c.max, 0);
  if (max === 0) return 0;
  const earned = scoped.filter((c) => c.status === "pass").reduce((s, c) => s + c.max, 0);
  return Math.round((earned / max) * 100);
}

function gradeFor(score: number): "A" | "B" | "C" | "D" | "F" {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}

const NEXT_STEP_BY_CHECK: Record<string, string> = {
  robots_exists: "Publier un robots.txt à la racine du site (même minimal) pour déclarer vos règles d'accès.",
  bot_gptbot: "Autoriser GPTBot dans robots.txt (ou retirer la règle qui le bloque) si vous voulez être lisible par OpenAI.",
  bot_oai_searchbot: "Autoriser OAI-SearchBot dans robots.txt : c'est lui qui alimente les réponses ChatGPT avec recherche.",
  bot_claudebot: "Autoriser ClaudeBot dans robots.txt pour être indexé par Anthropic.",
  bot_perplexitybot: "Autoriser PerplexityBot dans robots.txt pour apparaître dans les réponses Perplexity.",
  bot_google_extended: "Autoriser Google-Extended dans robots.txt pour les résumés IA de Google (AI Overviews / Gemini).",
  jsonld_present: "Ajouter au moins un bloc JSON-LD (schema.org) dans le <head> de la page d'accueil.",
  jsonld_valid: "Corriger le JSON-LD invalide : chaque bloc doit être un JSON strict (guillemets doubles, pas de virgule finale).",
  schema_organization: "Déclarer une entité Organization ou LocalBusiness en JSON-LD (nom, url, logo, sameAs, adresse).",
  schema_faq: "Ajouter un JSON-LD FAQPage avec 3 à 6 questions/réponses réelles : c'est le format le plus cité par les IA.",
  schema_article_or_product: "Ajouter un JSON-LD Article/Service/Product décrivant votre offre principale.",
  schema_website_or_breadcrumb: "Ajouter un JSON-LD WebSite (avec SearchAction) ou BreadcrumbList pour structurer le site.",
  llms_txt: "Publier un fichier /llms.txt : résumé structuré du site et des offres, en Markdown, pour les modèles de langage.",
  sitemap: "Déclarer un sitemap (Sitemap: dans robots.txt ou /sitemap.xml) pour exposer toutes les pages utiles.",
  title: "Rédiger un <title> clair de 15 à 65 caractères avec l'offre et le lieu.",
  meta_description: "Rédiger une méta description de 50 à 160 caractères qui résume l'offre et le public.",
  canonical: "Ajouter une URL canonique (<link rel=\"canonical\">) vers la page de référence.",
  h1_single: "Utiliser un seul <h1> descriptif par page.",
  html_lang: "Déclarer l'attribut lang sur <html> (ex. lang=\"fr-CA\").",
  open_graph: "Ajouter og:title et og:description pour le partage et les aperçus.",
};

export async function auditPresenceIa(
  rawUrl: string,
  opts?: { fetchImpl?: FetchLike; includeOffer?: boolean; skipDnsCheck?: boolean },
): Promise<AuditResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const includeOffer = opts?.includeOffer !== false;
  const target = normalizeTargetUrl(rawUrl);
  if (!opts?.fetchImpl && !opts?.skipDnsCheck) await assertResolvesPublic(target);

  const page = await fetchText(fetchImpl, target, { maxBytes: MAX_HTML_BYTES, timeoutMs: PAGE_TIMEOUT_MS, accept: "text/html,application/xhtml+xml" });
  if (page.status === 0 || !page.ok) {
    throw new Error(`page_fetch_failed:${page.status}:${page.error ?? "http_error"}`);
  }
  const finalUrl = new URL(page.finalUrl);
  const origin = finalUrl.origin;
  const baseDir = baseDirOf(finalUrl);
  const facts = analyzeHtml(page.body);

  const robotsPick = await fetchFirstUsable(
    fetchImpl,
    resourceCandidates(origin, baseDir, "robots.txt"),
    { maxBytes: MAX_TEXT_BYTES, timeoutMs: TEXT_TIMEOUT_MS, accept: "text/plain" },
    (r) => r.ok && r.status === 200 && r.body.trim().length > 0,
  );
  const robotsUrl = robotsPick.url;
  const robotsRes = robotsPick.res;
  const robotsExists = robotsPick.found;
  const robots = robotsExists ? parseRobots(robotsRes.body) : null;
  const robotsScopeNote = robotsExists && robotsPick.tried.length > 1
    ? ` (trouvé sous le chemin du site; ${robotsPick.tried[0].url} -> ${robotsPick.tried[0].status || robotsPick.tried[0].error || "absent"})`
    : "";

  const llmsPick = await fetchFirstUsable(
    fetchImpl,
    resourceCandidates(origin, baseDir, "llms.txt"),
    { maxBytes: MAX_TEXT_BYTES, timeoutMs: TEXT_TIMEOUT_MS, accept: "text/plain,text/markdown" },
    (r) => r.ok && r.status === 200 && r.body.trim().length > 20,
  );
  const llmsUrl = llmsPick.url;
  const llmsRes = llmsPick.res;
  const llmsExists = llmsPick.found;
  const llmsScopeNote = llmsExists && llmsPick.tried.length > 1
    ? ` (trouvé sous le chemin du site; ${llmsPick.tried[0].url} -> ${llmsPick.tried[0].status || llmsPick.tried[0].error || "absent"})`
    : "";

  let sitemapDeclared = robots?.sitemaps.length ? robots.sitemaps : [];
  let sitemapFailure = "aucun sitemap dans robots.txt et /sitemap.xml absent ou invalide";
  if (sitemapDeclared.length === 0) {
    const sitemapPick = await fetchFirstUsable(
      fetchImpl,
      resourceCandidates(origin, baseDir, "sitemap.xml"),
      { maxBytes: 80_000, timeoutMs: TEXT_TIMEOUT_MS, accept: "application/xml,text/xml,text/plain" },
      (r) => r.ok && /<urlset|<sitemapindex/i.test(r.body),
    );
    if (sitemapPick.found) sitemapDeclared = [sitemapPick.url.toString()];
    else sitemapFailure = `aucun sitemap dans robots.txt; ${describeTried(sitemapPick.tried)} : absent ou invalide`;
  }

  const checks: CheckItem[] = [];
  const add = (id: string, category: CheckCategory, label: string, pass: boolean, max: number, evidence: string) => {
    checks.push({ id, category, label, status: pass ? "pass" : "fail", points: pass ? max : 0, max, evidence });
  };

  add("robots_exists", "crawler_access", "robots.txt publié", robotsExists, 5,
    robotsExists
      ? `${robotsUrl.toString()} -> HTTP 200 (${robotsRes.body.length} octets)${robotsScopeNote}`
      : `${describeTried(robotsPick.tried)} : aucun robots.txt, accès permis par défaut`);

  for (const bot of AI_BOTS.filter((b) => b.scored)) {
    const verdict = robotsExists ? evaluateBot(robots, bot.id) : { allowed: true, rule: null };
    const id = `bot_${bot.id.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
    add(id, "crawler_access", `${bot.id} autorisé (${bot.purpose})`, verdict.allowed, 7,
      robotsExists
        ? verdict.allowed
          ? `${bot.id}: autorisé${verdict.rule ? ` (${verdict.rule})` : " (aucune règle spécifique)"}`
          : `${bot.id}: BLOQUÉ par ${verdict.rule}`
        : `${bot.id}: permis (aucun robots.txt)`);
  }

  const typesPresent = (wanted: string[]) => wanted.some((w) => facts.jsonLdTypes.includes(w));
  add("jsonld_present", "structured_data", "Données structurées JSON-LD présentes", facts.jsonLdBlocks > 0, 5,
    facts.jsonLdBlocks > 0 ? `${facts.jsonLdBlocks} bloc(s) JSON-LD détecté(s)` : "aucun <script type=\"application/ld+json\"> dans le HTML reçu");
  add("jsonld_valid", "structured_data", "JSON-LD valide (JSON strict)", facts.jsonLdBlocks > 0 && facts.jsonLdValid === facts.jsonLdBlocks, 5,
    facts.jsonLdBlocks === 0 ? "aucun bloc à valider" : `${facts.jsonLdValid}/${facts.jsonLdBlocks} bloc(s) parsés sans erreur`);
  add("schema_organization", "structured_data", "Schema Organization ou LocalBusiness", typesPresent(["organization", "localbusiness", "corporation", "person"]), 6,
    facts.jsonLdTypes.length ? `types détectés: ${facts.jsonLdTypes.join(", ")}` : "aucun type schema.org détecté");
  add("schema_faq", "structured_data", "Schema FAQPage (questions citables)", typesPresent(["faqpage", "qapage"]), 5,
    typesPresent(["faqpage", "qapage"]) ? "FAQPage présent" : "aucun FAQPage détecté");
  add("schema_article_or_product", "structured_data", "Schema Article, Service ou Product", typesPresent(["article", "blogposting", "service", "product", "offer"]), 2,
    typesPresent(["article", "blogposting", "service", "product", "offer"]) ? "présent" : "absent");
  add("schema_website_or_breadcrumb", "structured_data", "Schema WebSite ou BreadcrumbList", typesPresent(["website", "breadcrumblist"]), 2,
    typesPresent(["website", "breadcrumblist"]) ? "présent" : "absent");

  add("llms_txt", "machine_readable", "Fichier /llms.txt publié", llmsExists, 6,
    llmsExists
      ? `${llmsUrl.toString()} -> HTTP 200 (${llmsRes.body.length} octets)${llmsScopeNote}`
      : `${describeTried(llmsPick.tried)}`);
  add("sitemap", "machine_readable", "Sitemap déclaré ou accessible", sitemapDeclared.length > 0, 5,
    sitemapDeclared.length > 0 ? `sitemap: ${sitemapDeclared.slice(0, 3).join(", ")}` : sitemapFailure);

  const titleLen = facts.title.length;
  add("title", "on_page", "Balise <title> présente (15-65 caractères)", titleLen >= 15 && titleLen <= 65, 3,
    titleLen ? `title (${titleLen} car.): "${facts.title.slice(0, 120)}"` : "aucune balise <title>");
  const descLen = facts.metaDescription.length;
  add("meta_description", "on_page", "Méta description présente (50-160 caractères)", descLen >= 50 && descLen <= 160, 3,
    descLen ? `description (${descLen} car.): "${facts.metaDescription.slice(0, 140)}"` : "aucune méta description");
  add("canonical", "on_page", "URL canonique déclarée", facts.canonical.length > 0, 2,
    facts.canonical ? `canonical: ${facts.canonical.slice(0, 160)}` : "aucun <link rel=\"canonical\">");
  add("h1_single", "on_page", "Un seul <h1>", facts.h1Count === 1, 3,
    `${facts.h1Count} <h1> détecté(s)`);
  add("html_lang", "on_page", "Attribut lang sur <html>", facts.htmlLang.length > 0, 1,
    facts.htmlLang ? `lang="${facts.htmlLang}"` : "attribut lang absent");
  add("open_graph", "on_page", "Open Graph (og:title et og:description)", facts.ogTitle.length > 0 && facts.ogDescription.length > 0, 2,
    facts.ogTitle || facts.ogDescription ? `og:title="${facts.ogTitle.slice(0, 80)}" og:description="${facts.ogDescription.slice(0, 100)}"` : "aucune balise og:title / og:description");

  const total = checks.reduce((s, c) => s + c.max, 0);
  const earned = checks.filter((c) => c.status === "pass").reduce((s, c) => s + c.max, 0);
  const passed = checks.filter((c) => c.status === "pass").length;
  const score = total > 0 ? Math.round((earned / total) * 100) : 0;
  const failures = checks.filter((c) => c.status === "fail");

  const summaryFr =
    `Préparation GEO/AEO de ${page.finalUrl} : ${score}/100 (note ${gradeFor(score)}), ${passed}/${checks.length} contrôles réussis. ` +
    (failures.length === 0
      ? "Tous les contrôles automatisés passent."
      : `À corriger en priorité : ${failures.sort((a, b) => b.max - a.max).slice(0, 3).map((c) => c.label).join(" ; ")}.`) +
    " Ce score mesure la préparation technique, pas la citation réelle dans les moteurs IA.";

  const nextSteps = failures
    .sort((a, b) => b.max - a.max)
    .map((c) => NEXT_STEP_BY_CHECK[c.id])
    .filter((s): s is string => Boolean(s))
    .slice(0, 6);

  const result: AuditResult = {
    url: target.toString(),
    final_url: page.finalUrl,
    audited_at: new Date().toISOString(),
    score,
    grade: gradeFor(score),
    passed,
    total: checks.length,
    category_scores: {
      crawler_access: categoryScore(checks, "crawler_access"),
      structured_data: categoryScore(checks, "structured_data"),
      machine_readable: categoryScore(checks, "machine_readable"),
      on_page: categoryScore(checks, "on_page"),
    },
    checks,
    summary_fr: summaryFr,
    next_steps: nextSteps,
    limits: LIMITS_FR,
  };
  if (includeOffer) result.offer = offerInfo();
  return result;
}

/* ------------------------------------------------------------------ */
/* check_ai_crawlers                                                   */
/* ------------------------------------------------------------------ */

export interface BotRow {
  bot: string;
  purpose: string;
  allowed: boolean;
  blocked: boolean;
  rule: string | null;
}

export interface CrawlersResult {
  [key: string]: unknown;
  url: string;
  robots_url: string;
  robots_exists: boolean;
  robots_status: number;
  sitemaps: string[];
  bots: BotRow[];
  summary_fr: string;
  limits: string;
}

export async function checkAiCrawlers(
  rawUrl: string,
  opts?: { fetchImpl?: FetchLike; skipDnsCheck?: boolean },
): Promise<CrawlersResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const target = normalizeTargetUrl(rawUrl);
  if (!opts?.fetchImpl && !opts?.skipDnsCheck) await assertResolvesPublic(target);
  const pick = await fetchFirstUsable(
    fetchImpl,
    resourceCandidates(target.origin, baseDirOf(target), "robots.txt"),
    { maxBytes: MAX_TEXT_BYTES, timeoutMs: TEXT_TIMEOUT_MS, accept: "text/plain" },
    (r) => r.ok && r.status === 200 && r.body.trim().length > 0,
  );
  const robotsUrl = pick.url;
  const res = pick.res;
  const exists = pick.found;
  const parsed = exists ? parseRobots(res.body) : null;

  const bots: BotRow[] = AI_BOTS.map((bot) => {
    const verdict = parsed ? evaluateBot(parsed, bot.id) : { allowed: true, rule: null };
    return { bot: bot.id, purpose: bot.purpose, allowed: verdict.allowed, blocked: !verdict.allowed, rule: verdict.rule };
  });
  const blocked = bots.filter((b) => b.blocked).map((b) => b.bot);

  return {
    url: target.toString(),
    robots_url: robotsUrl.toString(),
    robots_exists: exists,
    robots_status: res.status,
    sitemaps: parsed?.sitemaps ?? [],
    bots,
    summary_fr: exists
      ? `robots.txt lu (${res.body.length} octets). ${blocked.length === 0 ? "Aucun robot IA bloqué." : `Robots IA bloqués: ${blocked.join(", ")}.`}`
      : `Aucun robots.txt lisible (HTTP ${res.status || res.error}) : tous les robots IA sont permis par défaut.`,
    limits: "Lecture directe de /robots.txt (règles User-agent, Allow, Disallow, Sitemap). Les directives non standard (Crawl-delay, Content-Signal) sont rendues dans le fichier mais ne changent pas le verdict d'accès.",
  };
}

/* ------------------------------------------------------------------ */
/* get_audit_offer                                                     */
/* ------------------------------------------------------------------ */

export interface OfferResult {
  [key: string]: unknown;
  name: string;
  page: string;
  contact: string;
  prices_cad: { sku: string; label: string; price_cad: number; note: string }[];
  what_is_included: string[];
  human_audit_checklist: string[];
  automated_server_covers: string[];
  disclaimer: string;
}

export function getAuditOffer(): OfferResult {
  return {
    name: "Audit Présence IA (GEO/AEO) — Libellule ECO",
    page: OFFER_PAGE,
    contact: "info.areliaduir@gmail.com",
    prices_cad: [
      { sku: "audit-1", label: "Audit Présence IA — 1 audit", price_cad: 500, note: "Rapport 10 pages, 10 requêtes mesurées, plan de correction. Version marque blanche pour agences." },
      { sku: "audit-5", label: "Pack agences — 5 audits", price_cad: 2500, note: "5 audits livrés à votre logo et à votre nom." },
      { sku: "veille-1", label: "Veille Part de Modèle — par mois", price_cad: 99, note: "10 requêtes re-mesurées chaque mois + rapport PDF." },
    ],
    what_is_included: offerInfo().what_is_included,
    human_audit_checklist: [
      "Accès des robots IA (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended)",
      "Données structurées JSON-LD (Organization / LocalBusiness)",
      "FAQPage citable",
      "llms.txt et sitemap",
      "Titre, méta description, canonique, H1, lang, Open Graph",
      "Contenu citable : chiffres datés, sources, réponses directes",
      "Mesure réelle de citation dans 10 requêtes (ChatGPT, Perplexity, Gemini, Google AI Overviews)",
      "Plan de correction priorisé et re-mesure après correction",
    ],
    automated_server_covers: [
      "audit_presence_ia — vérifie les points techniques 1 à 6 et retourne un score /100 avec preuves",
      "check_ai_crawlers — détaille les règles robots.txt de 10 robots IA",
    ],
    disclaimer:
      "Ce serveur MCP est un pré-diagnostic technique gratuit et automatique. L'audit humain payant (500 $ CAD) ajoute la mesure réelle des citations dans les moteurs IA, la rédaction du rapport et le plan de correction. Aucun paiement n'est traité par ce serveur.",
  };
}
