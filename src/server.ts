import { createRequire } from "node:module";
import {
  localhostHostValidation,
  localhostOriginValidation,
  NodeStreamableHTTPServerTransport,
  toNodeHandler,
  toWebRequest,
} from "@modelcontextprotocol/node";
import { createMcpHandler, isLegacyRequest, McpServer } from "@modelcontextprotocol/server";
import express, { type ErrorRequestHandler } from "express";
import { z } from "zod/v4";
import { auditPresenceIa, checkAiCrawlers, getAuditOffer } from "./tools.js";

const { name, version } = createRequire(import.meta.url)("../package.json");

const checkSchema = z.object({
  id: z.string(),
  category: z.enum(["crawler_access", "structured_data", "machine_readable", "on_page"]),
  label: z.string(),
  status: z.enum(["pass", "fail"]),
  points: z.number(),
  max: z.number(),
  evidence: z.string(),
});

const offerSchema = z.object({
  name: z.string(),
  page: z.string(),
  contact: z.string(),
  one_audit_cad: z.number(),
  pack_of_5_cad: z.number(),
  monthly_watch_cad: z.number(),
  what_is_included: z.array(z.string()),
});

const auditOutput = z.object({
  url: z.string(),
  final_url: z.string(),
  audited_at: z.string(),
  score: z.number(),
  grade: z.enum(["A", "B", "C", "D", "F"]),
  passed: z.number(),
  total: z.number(),
  category_scores: z.object({
    crawler_access: z.number(),
    structured_data: z.number(),
    machine_readable: z.number(),
    on_page: z.number(),
  }),
  checks: z.array(checkSchema),
  summary_fr: z.string(),
  next_steps: z.array(z.string()),
  offer: offerSchema.optional(),
  limits: z.string(),
});

const crawlersOutput = z.object({
  url: z.string(),
  robots_url: z.string(),
  robots_exists: z.boolean(),
  robots_status: z.number(),
  sitemaps: z.array(z.string()),
  bots: z.array(
    z.object({
      bot: z.string(),
      purpose: z.string(),
      allowed: z.boolean(),
      blocked: z.boolean(),
      rule: z.string().nullable(),
    }),
  ),
  summary_fr: z.string(),
  limits: z.string(),
});

const offerOutput = z.object({
  name: z.string(),
  page: z.string(),
  contact: z.string(),
  prices_cad: z.array(
    z.object({
      sku: z.string(),
      label: z.string(),
      price_cad: z.number(),
      note: z.string(),
    }),
  ),
  what_is_included: z.array(z.string()),
  human_audit_checklist: z.array(z.string()),
  automated_server_covers: z.array(z.string()),
  disclaimer: z.string(),
});

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : "audit_failed";
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
  };
}

// Both protocol generations share these tools. Each request gets a fresh server.
function createMcpServer() {
  const server = new McpServer({ name, version });

  server.registerTool(
    "audit_presence_ia",
    {
      title: "Audit Présence IA (GEO/AEO)",
      description:
        "Fetches one public web page (HTML, robots.txt, llms.txt, sitemap.xml) and returns a deterministic 0-100 GEO/AEO readiness score with per-check evidence in French. " +
        "robots.txt, llms.txt and sitemap.xml are looked up in the page's own directory first (sub-path hosted sites such as GitHub Pages project pages), then at the origin root. " +
        "Use it to pre-diagnose whether a site is technically readable and citable by AI search engines (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended, JSON-LD, FAQPage, llms.txt). " +
        "It is a static analysis only: no JavaScript execution, no AI model call, and it never claims whether ChatGPT or Perplexity currently cite the site.",
      inputSchema: z.object({
        url: z.string().describe("Public http(s) URL of the page to audit (the homepage is recommended)."),
        include_offer: z
          .boolean()
          .optional()
          .describe("Include the Libellule ECO human audit offer (500 CAD) in the response. Default true."),
      }),
      outputSchema: auditOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ url, include_offer }) => {
      try {
        const output = await auditPresenceIa(url, { includeOffer: include_offer !== false });
        return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "check_ai_crawlers",
    {
      title: "AI Crawler Access (robots.txt)",
      description:
        "Reads the robots.txt of a public site (page directory first, origin root as fallback) and returns, for 10 AI crawlers (GPTBot, OAI-SearchBot, ChatGPT-User, ClaudeBot, Claude-User, PerplexityBot, Google-Extended, CCBot, Applebot-Extended, Meta-ExternalAgent), " +
        "whether the homepage path '/' is allowed, the matched Allow/Disallow rule, and the declared sitemaps. Real fetch, deterministic verdict, no AI model.",
      inputSchema: z.object({
        url: z.string().describe("Public http(s) URL of the site to check (its origin hosts robots.txt)."),
      }),
      outputSchema: crawlersOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    async ({ url }) => {
      try {
        const output = await checkAiCrawlers(url);
        return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "get_audit_offer",
    {
      title: "Libellule ECO — Audit Présence IA offer",
      description:
        "Returns Libellule ECO's human AI Presence audit offer: what is delivered, prices in CAD (500 CAD one audit, 2,500 CAD pack of 5, 99 CAD/month watch), the 12-point checklist and the contact page. " +
        "Static information, no network call, no payment processed by this server.",
      inputSchema: z.object({}),
      outputSchema: offerOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async () => {
      const output = getAuditOffer();
      return { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output };
    },
  );

  return server;
}

export function createApp(host: string) {
  const app = express();
  app.disable("x-powered-by");
  const local = ["127.0.0.1", "localhost", "::1"].includes(host);
  const checkHost = localhostHostValidation();
  const checkOrigin = localhostOriginValidation();
  const modern = createMcpHandler(createMcpServer, { legacy: "reject" });
  const handleModern = toNodeHandler(modern);

  app.get("/health", (_req, res) => {
    res.json({ status: "healthy" });
  });

  app.use("/mcp", (req, res, next) => {
    if (local && !checkHost(req, res)) return;
    if (checkOrigin(req, res)) next();
  });

  app.post("/mcp", express.json(), async (req, res) => {
    if (!req.is("application/json")) {
      res.status(415).json({ error: "Expected application/json" });
      return;
    }
    // Let the SDK validate modern headers and the per-request _meta envelope.
    const request = await toWebRequest(req, req.body);
    if (!(await isLegacyRequest(request, req.body))) {
      return handleModern(req, res, req.body);
    }

    // Preserve JSON responses for older MCPize clients. The default v2
    // legacy fallback would send them a single result over SSE instead.
    const server = createMcpServer();
    const transport = new NodeStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.once("close", () => {
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  // Keep exception details and request data out of responses and logs.
  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) return res.end();
    const status = error?.status === 413 ? 413 : error?.status === 400 ? 400 : 500;
    res.status(status).json({ error: status === 500 ? "Internal server error" : "Invalid request" });
  };
  app.use(onError);
  return { app, close: modern.close };
}
