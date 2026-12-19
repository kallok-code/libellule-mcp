import { describe, it, expect } from "vitest";
import {
  analyzeHtml,
  auditPresenceIa,
  checkAiCrawlers,
  evaluateBot,
  getAuditOffer,
  normalizeTargetUrl,
  parseRobots,
  type FetchLike,
} from "../src/tools.js";

function mockFetch(routes: Record<string, { status?: number; body: string; contentType?: string }>): FetchLike {
  return async (input) => {
    const url = typeof input === "string" ? input : input.toString();
    const route = routes[url];
    if (!route) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    return new Response(route.body, {
      status: route.status ?? 200,
      headers: { "content-type": route.contentType ?? "text/html; charset=utf-8" },
    });
  };
}

const GOOD_HTML = `<!doctype html>
<html lang="fr-CA">
<head>
  <title>Audit Présence IA à Saguenay — Libellule ECO</title>
  <meta name="description" content="Audit de présence IA (GEO/AEO) pour PME québécoises : 10 requêtes mesurées, rapport de 10 pages et plan de correction priorisé.">
  <link rel="canonical" href="https://example.com/">
  <meta property="og:title" content="Audit Présence IA — Libellule ECO">
  <meta property="og:description" content="10 requêtes mesurées dans les moteurs IA.">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Libellule ECO","url":"https://example.com/"}</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[]}</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","url":"https://example.com/"},{"@type":"Service","name":"Audit"}]}</script>
</head>
<body><h1>Audit Présence IA</h1></body>
</html>`;

const GOOD_ROBOTS = `User-agent: *
Allow: /
Disallow: /admin

User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /

Sitemap: https://example.com/sitemap.xml
`;

function goodRoutes(): Record<string, { status?: number; body: string; contentType?: string }> {
  return {
    "https://example.com/": { body: GOOD_HTML },
    "https://example.com/robots.txt": { body: GOOD_ROBOTS, contentType: "text/plain" },
    "https://example.com/llms.txt": {
      body: "# Libellule ECO\n\n> Audit Présence IA (GEO/AEO) pour PME québécoises.\n\n## Offres\n- Audit 500 CAD\n- Veille 99 CAD/mois\n",
      contentType: "text/plain",
    },
  };
}

describe("normalizeTargetUrl", () => {
  it("accepts a public https URL and strips the hash", () => {
    expect(normalizeTargetUrl("  https://example.com/page#top ").toString()).toBe("https://example.com/page");
  });
  it("prefixes https:// when the scheme is missing", () => {
    expect(normalizeTargetUrl("example.com").toString()).toBe("https://example.com/");
  });
  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://192.168.1.1/",
    "http://172.16.0.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "http://intranet/",
    "http://example.local/",
  ])("rejects non-public host %s", (url) => {
    expect(() => normalizeTargetUrl(url)).toThrow("url_host_not_public");
  });
  it("rejects non-http schemes and credentials", () => {
    expect(() => normalizeTargetUrl("ftp://example.com/")).toThrow("url_scheme_not_allowed");
    expect(() => normalizeTargetUrl("https://user:pass@example.com/")).toThrow("url_credentials_not_allowed");
    expect(() => normalizeTargetUrl("")).toThrow("url_required");
  });
});

describe("parseRobots / evaluateBot", () => {
  const parsed = parseRobots(GOOD_ROBOTS);
  it("collects sitemaps", () => {
    expect(parsed.sitemaps).toEqual(["https://example.com/sitemap.xml"]);
  });
  it("allows GPTBot on / through its own group", () => {
    expect(evaluateBot(parsed, "GPTBot")).toEqual({ allowed: true, rule: "Allow: /" });
  });
  it("blocks a path matched by Disallow: /admin for the wildcard group", () => {
    expect(evaluateBot(parsed, "CCBot", "/admin/login").allowed).toBe(false);
    expect(evaluateBot(parsed, "CCBot", "/").allowed).toBe(true);
  });
  it("blocks every bot when the wildcard group disallows /", () => {
    const blocked = parseRobots("User-agent: *\nDisallow: /\n");
    expect(evaluateBot(blocked, "GPTBot")).toEqual({ allowed: false, rule: "Disallow: /" });
  });
  it("prefers the specific group over the wildcard group", () => {
    const robots = parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: ClaudeBot\nAllow: /\n");
    expect(evaluateBot(robots, "ClaudeBot").allowed).toBe(true);
    expect(evaluateBot(robots, "GPTBot").allowed).toBe(false);
  });
  it("defaults to allowed when there is no robots.txt", () => {
    expect(evaluateBot(null, "GPTBot")).toEqual({ allowed: true, rule: null });
  });
});

describe("analyzeHtml", () => {
  it("extracts metadata, headings and JSON-LD types", () => {
    const facts = analyzeHtml(GOOD_HTML);
    expect(facts.title).toContain("Audit Présence IA");
    expect(facts.metaDescription.length).toBeGreaterThan(50);
    expect(facts.canonical).toBe("https://example.com/");
    expect(facts.h1Count).toBe(1);
    expect(facts.htmlLang).toBe("fr-CA");
    expect(facts.jsonLdBlocks).toBe(3);
    expect(facts.jsonLdValid).toBe(3);
    expect(facts.jsonLdTypes).toEqual(expect.arrayContaining(["organization", "faqpage", "website", "service"]));
  });
  it("counts invalid JSON-LD without guessing its types", () => {
    const facts = analyzeHtml(`<html><head><script type="application/ld+json">{not json}</script></head><body><h1>A</h1><h1>B</h1></body></html>`);
    expect(facts.jsonLdBlocks).toBe(1);
    expect(facts.jsonLdValid).toBe(0);
    expect(facts.jsonLdTypes).toEqual([]);
    expect(facts.h1Count).toBe(2);
  });
});

describe("auditPresenceIa", () => {
  it("scores a fully prepared page 100/A", async () => {
    const result = await auditPresenceIa("https://example.com/", { fetchImpl: mockFetch(goodRoutes()) });
    expect(result.score).toBe(100);
    expect(result.grade).toBe("A");
    expect(result.passed).toBe(result.total);
    expect(result.checks.every((c) => c.status === "pass")).toBe(true);
    expect(result.offer?.one_audit_cad).toBe(500);
    expect(result.limits).toContain("Analyse statique");
  });
  it("fails the checks on a bare page with no robots.txt, and says why", async () => {
    const routes = {
      "https://bare.example/": { body: "<html><body><p>Bonjour</p></body></html>" },
    };
    const result = await auditPresenceIa("https://bare.example/", { fetchImpl: mockFetch(routes), includeOffer: false });
    expect(result.score).toBeLessThan(40);
    expect(result.grade).toBe("F");
    expect(result.offer).toBeUndefined();
    const byId = Object.fromEntries(result.checks.map((c) => [c.id, c]));
    expect(byId.robots_exists.status).toBe("fail");
    expect(byId.llms_txt.status).toBe("fail");
    expect(byId.bot_gptbot.status).toBe("pass"); // no robots.txt = allowed by default
    expect(byId.bot_gptbot.evidence).toContain("aucun robots.txt");
    expect(byId.jsonld_present.status).toBe("fail");
    expect(byId.title.status).toBe("fail");
    expect(result.next_steps.length).toBeGreaterThan(0);
  });
  it("reports bots blocked by robots.txt as failures", async () => {
    const routes = {
      "https://blocked.example/": { body: GOOD_HTML },
      "https://blocked.example/robots.txt": {
        body: "User-agent: *\nDisallow: /\n",
        contentType: "text/plain",
      },
    };
    const result = await auditPresenceIa("https://blocked.example/", { fetchImpl: mockFetch(routes) });
    const byId = Object.fromEntries(result.checks.map((c) => [c.id, c]));
    expect(byId.bot_gptbot.status).toBe("fail");
    expect(byId.bot_gptbot.evidence).toContain("BLOQUÉ");
    expect(result.summary_fr).toContain("préparation technique");
  });
  it("throws page_fetch_failed when the page cannot be fetched", async () => {
    await expect(auditPresenceIa("https://down.example/", { fetchImpl: mockFetch({}) })).rejects.toThrow("page_fetch_failed");
  });
  it("rejects a private host before any fetch", async () => {
    let called = false;
    const f: FetchLike = async () => {
      called = true;
      return new Response("", { status: 200 });
    };
    await expect(auditPresenceIa("http://127.0.0.1/", { fetchImpl: f })).rejects.toThrow("url_host_not_public");
    expect(called).toBe(false);
  });
});

describe("checkAiCrawlers", () => {
  it("returns one row per AI crawler with the matched rule", async () => {
    const result = await checkAiCrawlers("https://example.com/", { fetchImpl: mockFetch(goodRoutes()) });
    expect(result.robots_exists).toBe(true);
    expect(result.bots.length).toBe(10);
    expect(result.bots.find((b) => b.bot === "GPTBot")).toMatchObject({ allowed: true, blocked: false, rule: "Allow: /" });
    expect(result.summary_fr).toContain("Aucun robot IA bloqué");
  });
  it("says robots.txt is missing when it is a 404", async () => {
    const result = await checkAiCrawlers("https://example.com/", { fetchImpl: mockFetch({}) });
    expect(result.robots_exists).toBe(false);
    expect(result.robots_status).toBe(404);
    expect(result.bots.every((b) => b.allowed)).toBe(true);
  });
});

describe("getAuditOffer", () => {
  it("returns the CAD prices and the contact page", () => {
    const offer = getAuditOffer();
    expect(offer.contact).toBe("echo.libellule@gmail.com");
    expect(offer.prices_cad.map((p) => p.price_cad)).toEqual([500, 2500, 99]);
    expect(offer.page).toContain("kallok-code.github.io/libellule-eco");
  });
});
