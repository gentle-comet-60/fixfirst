#!/usr/bin/env node
// Conformance checker for open agentic websites (MVP Profile 0.3).
// Usage:
//   node tools/check.mjs <site-directory>   check local files
//   node tools/check.mjs https://example.org/agents/   check a live site base
// Checks the public artifacts a caller needs: agent-manifest.json, the
// resolved network definition it points to, and links.json.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { validateManifest, validateNetwork } from "../runtime/runtime.js";

const target = process.argv[2] || ".";
const isUrl = /^https?:\/\//.test(target);
let failures = 0;
const report = (ok, label) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures++;
};
async function loadJson(name) {
  if (isUrl) {
    const url = new URL(name, target.endsWith("/") ? target : target + "/").href;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
    const cors = res.headers.get("access-control-allow-origin");
    report(!!cors, `${name} served with CORS (access-control-allow-origin: ${cors || "missing"})`);
    return res.json();
  }
  const path = join(target, name);
  if (!existsSync(path)) throw new Error(`${path} not found`);
  return JSON.parse(readFileSync(path, "utf8"));
}

try {
  const manifest = await loadJson("agent-manifest.json");
  const manifestErrors = validateManifest(manifest);
  report(manifestErrors.length === 0,
    `agent-manifest.json valid${manifestErrors.length ? ": " + manifestErrors.join("; ") : ""}`);
  report(!!manifest.llm_router?.base_url, "default router published in manifest");
  report(!!manifest.peer_policy, `peer policy published (${manifest.peer_policy?.mode || "missing"})`);
  for (const entry of manifest.networks || []) {
    const definition = entry.hocon.replace(/^\.\//, "");
    const network = isUrl && /^https?:\/\//.test(entry.hocon)
      ? await (await fetch(entry.hocon)).json()
      : await loadJson(definition);
    const errors = validateNetwork(network, entry.front_man);
    report(errors.length === 0,
      `network "${entry.name}" (${definition}) valid, front agent "${entry.front_man}"` +
      (errors.length ? ": " + errors.join("; ") : ""));
    report(network.tools.length >= 2,
      `network "${entry.name}" has ${network.tools.length} agents (delegation possible)`);
  }
  const links = await loadJson("links.json");
  report(links.version === 1 && !!links.networks, "links.json peer-link map present");
} catch (err) {
  report(false, err.message);
}
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
