// Run against your local server. Discovery and tool listing avoid billable calls.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { name } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const url = `http://127.0.0.1:${process.env.PORT || 8080}`;
const modern = "2026-07-28";
const legacy = "2025-03-26";
const clientInfo = { name: "smoke-test", version: "1.0" };
let id = 0;

async function rpc(method, version, params = {}) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (version === modern) {
    headers["MCP-Protocol-Version"] = modern;
    headers["Mcp-Method"] = method;
    params._meta = {
      "io.modelcontextprotocol/protocolVersion": modern,
      "io.modelcontextprotocol/clientInfo": clientInfo,
      "io.modelcontextprotocol/clientCapabilities": {},
    };
  }
  const res = await fetch(url + "/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(res.status, 200, `${method} failed with HTTP ${res.status}`);
  const body = await res.json();
  assert.equal(body.id, id);
  assert.ok(body.result, `${method} returned an error`);
  assert.equal(res.headers.has("X-MCPize-Charge"), false);
  return body.result;
}

assert.equal((await fetch(url + "/health", { signal: AbortSignal.timeout(5000) })).status, 200);
const init = await rpc("initialize", legacy, { protocolVersion: legacy, capabilities: {}, clientInfo });
assert.equal(init.protocolVersion, legacy);
assert.equal(init.serverInfo.name, name);
const discovery = await rpc("server/discover", modern);
assert.ok(discovery.supportedVersions.includes(modern));
const previous = (await rpc("tools/list", legacy)).tools.map((t) => t.name).sort();
assert.ok(previous.length > 0);
const current = (await rpc("tools/list", modern)).tools.map((t) => t.name).sort();
assert.deepEqual(current, previous);
console.log(`Health, initialize and server/discover passed. Both clients found ${current.length} tools.`);
