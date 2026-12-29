import { describe, it, expect } from "vitest";
import {
  analyzeHtml,
  auditPresenceIa,
  baseDirOf,
  checkAiCrawlers,
  evaluateBot,
  getAuditOffer,
  normalizeTargetUrl,
  parseRobots,
  resourceCandidates,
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

describe("sub-path hosted sites (GitHub Pages project page)", () => {
  const SITE = "https://user.github.io/site/";
  const subPathRoutes = () => ({
    [SITE]: { body: GOOD_HTML },
    "https://user.github.io/site/robots.txt": { body: GOOD_ROBOTS.replace("https://example.com/", "https://user.github.io/site/"), contentType: "text/plain" },
    "https://user.github.io/site/llms.txt": { body: "# Libellule ECO\n\n> Audit Présence IA pour PME québécoises.\n", contentType: "text/plain" },
    "https://user.github.io/site/sitemap.xml": { body: '<?xml version="1.0"?><urlset><url><loc>https://user.github.io/site/</loc></url></urlset>', contentType: "application/xml" },
  });

  it("baseDirOf returns the page directory with a trailing slash", () => {
    expect(baseDirOf(new URL("https://user.github.io/site/"))).toBe("/site/");
    expect(baseDirOf(new URL("https://user.github.io/site/index.html"))).toBe("/site/");
    expect(baseDirOf(new URL("https://user.github.io/site/a/b/page"))).toBe("/site/a/b/");
    expect(baseDirOf(new URL("https://example.com/"))).toBe("/");
  });

  it("only considers the root for robots.txt, preserving project discovery for other files", () => {
    const origin = "https://user.github.io";
    expect(resourceCandidates(origin, "/site/", "robots.txt").map(String)).toEqual([origin + "/robots.txt"]);
    for (const name of ["llms.txt", "sitemap.xml"]) {
      expect(resourceCandidates(origin, "/site/", name).map(String)).toEqual([
        origin + "/site/" + name, origin + "/" + name,
      ]);
      expect(resourceCandidates(origin, "/", name).map(String)).toEqual([origin + "/" + name]);
    }
  });

  it("ignores a nested robots.txt even on a root 404 and keeps the project files", async () => {
    const requested: string[] = [];
    const base = mockFetch(subPathRoutes());
    const fetchImpl: FetchLike = async (input, init) => {
      requested.push(String(input));
      return base(input, init);
    };
    const result = await auditPresenceIa(SITE, { fetchImpl, includeOffer: false });
    const byId = Object.fromEntries(result.checks.map((c) => [c.id, c]));
    expect(byId.robots_exists.status).toBe("fail");
    expect(byId.robots_exists.evidence).toContain("https://user.github.io/robots.txt -> 404");
    expect(byId.llms_txt.status).toBe("pass");
    expect(byId.llms_txt.evidence).toContain(SITE + "llms.txt");
    expect(byId.sitemap.status).toBe("pass");
    expect(byId.sitemap.evidence).toContain(SITE + "sitemap.xml");
    expect(result.category_scores.crawler_access).toBe(88);
    expect(result.category_scores.machine_readable).toBe(100);
    expect(result.score).toBe(94); // 85 of 90 weighted points
    const check = await checkAiCrawlers(SITE, { fetchImpl });
    expect(check.robots_url).toBe("https://user.github.io/robots.txt");
    expect(check.robots_status).toBe(404);
    expect(check.robots_exists).toBe(false);
    expect(check.sitemaps).toEqual([]);
    expect(requested).not.toContain(SITE + "robots.txt");
  });
});

describe("robots.txt authority and page targeting", () => {
  const origin = "https://example.com";
  const allow = "Allow: /";
  const deny = "Disallow: /";
  const robots = (rules: string) => ({ body: "User-agent: GPTBot\n" + rules + "\n", contentType: "text/plain" });

  it.each([
    ["A", "/", allow, null, true],
    ["B", "/guide/", deny, null, false],
    ["C", "/guide/", allow, deny, true],
    ["D", "/guide/", deny, allow, false],
    ["E", "/guide/", allow, allow, true],
    ["F", "/guide/", deny, deny, false],
    ["G", "/guide/", allow + "\nDisallow: /guide/", null, false],
    ["H", "/guide/", deny + "\nAllow: /guide/", null, true],
  ] as const)("case %s checks both tools against the root policy", async (_, path, root, nested, allowed) => {
    const url = origin + path;
    const routes = mockFetch({
      [url]: { body: GOOD_HTML },
      [origin + "/robots.txt"]: robots(root),
      ...(nested ? { [origin + "/guide/robots.txt"]: robots(nested) } : {}),
    });
    const requests: string[] = [];
    const fetchImpl: FetchLike = async (input, init) => {
      requests.push(String(input));
      return routes(input, init);
    };
    const check = await checkAiCrawlers(url, { fetchImpl });
    expect(requests).toEqual([origin + "/robots.txt"]);
    expect(check.robots_url).toBe(origin + "/robots.txt");
    expect(check.bots.find(b => b.bot === "GPTBot")).toMatchObject({
      allowed, blocked: !allowed, rule: root.split("\n").at(-1),
    });
    const audit = await auditPresenceIa(url, { fetchImpl, includeOffer: false });
    expect(requests).not.toContain(origin + "/guide/robots.txt");
    expect(audit.checks.find(c => c.id === "robots_exists")?.evidence).toContain(origin + "/robots.txt -> HTTP 200");
    expect(audit.checks.find(c => c.id === "bot_gptbot")).toMatchObject({
      status: allowed ? "pass" : "fail", points: allowed ? 7 : 0, max: 7,
    });
  });

  it("matches the full file and query, excluding the fragment, for every bot", async () => {
    const rule = "Disallow: /guide/page?preview=1$";
    for (const [suffix, allowed] of [["?preview=1", false], ["?preview=10", true], ["", true]] as const) {
      const url = origin + "/guide/page" + suffix;
      const fetchImpl = mockFetch({
        [url]: { body: GOOD_HTML },
        [origin + "/robots.txt"]: { body: "User-agent: *\n" + rule },
      });
      const check = await checkAiCrawlers(url + "#title", { fetchImpl });
      expect(check.bots).toHaveLength(10);
      for (const bot of check.bots) expect(bot).toMatchObject({ allowed, rule: allowed ? null : rule });
      const audit = await auditPresenceIa(url + "#title", { fetchImpl });
      const scored = audit.checks.filter(c => c.id.startsWith("bot_"));
      expect(scored).toHaveLength(5);
      for (const row of scored) expect(row.points).toBe(allowed ? 7 : 0);
    }
  });

  it("uses the final page origin and path even if the policy itself redirects", async () => {
    const landing = "https://docs.example.com/docs/index.html";
    const root = "https://docs.example.com/robots.txt";
    const base = mockFetch({
      [landing]: { body: GOOD_HTML },
      ["https://docs.example.com/policy.txt"]: robots("Disallow: /docs/index.html$"),
    });
    const fetchImpl: FetchLike = async (input, init) => {
      if (String(input) === origin + "/start") return Response.redirect(landing);
      if (String(input) === root) return Response.redirect("https://docs.example.com/policy.txt");
      return base(input, init);
    };
    const audit = await auditPresenceIa(origin + "/start", { fetchImpl });
    expect(audit.final_url).toBe(landing);
    expect(audit.checks.find(c => c.id === "robots_exists")?.evidence).toContain(root);
    expect(audit.checks.find(c => c.id === "bot_gptbot")).toMatchObject({ status: "fail", points: 0 });
  });
});

describe("getAuditOffer", () => {
  it("returns the CAD prices and the contact page", () => {
    const offer = getAuditOffer();
    expect(offer.contact).toBe("info.areliaduir@gmail.com");
    expect(offer.prices_cad.map((p) => p.price_cad)).toEqual([500, 2500, 99]);
    expect(offer.page).toContain("kallok-code.github.io/libellule-eco");
  });
});
