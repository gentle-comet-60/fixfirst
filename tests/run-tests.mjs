// Node tests for the FixFirst runtime, network and site actions.
// Run: node tests/run-tests.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert";
import { AgentRuntime, OfflinePlanner, validateManifest, validateNetwork,
         filterSlyData, resolvePeerUrl } from "../runtime/runtime.js";
import { createActions, findGuide } from "../site-actions.js";

let passed = 0, failed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`ok - ${name}`); }
  catch (err) { failed++; console.log(`FAIL - ${name}: ${err.message}`); }
};
const manifest = JSON.parse(readFileSync(new URL("../agent-manifest.json", import.meta.url)));
const network = JSON.parse(readFileSync(new URL("../fixfirst.network.json", import.meta.url)));
const links = JSON.parse(readFileSync(new URL("../links.json", import.meta.url)));

await test("manifest validates", () => assert.deepEqual(validateManifest(manifest), []));
await test("network validates with front agent", () =>
  assert.deepEqual(validateNetwork(network, "fixfirst_assistant"), []));
await test("links.json shape", () => { assert.equal(links.version, 1); assert.ok(links.networks.fixfirst !== undefined); });
await test("duplicate agents rejected", () => {
  const bad = structuredClone(network); bad.tools.push(bad.tools[0]);
  assert.ok(validateNetwork(bad, "fixfirst_assistant").some(e => e.includes("duplicate")));
});
await test("unknown tool reference rejected", () => {
  const bad = structuredClone(network); bad.tools[0].tools.push("nope");
  assert.ok(validateNetwork(bad, "fixfirst_assistant").some(e => e.includes("unknown")));
});
await test("missing front agent rejected", () =>
  assert.ok(validateNetwork(network, "ghost").length > 0));
await test("guide matching", () => {
  assert.equal(findGuide("my kettle stopped heating").id, "kettle-no-heat");
  assert.equal(findGuide("phone battery is swollen").safety, "stop");
  assert.equal(findGuide("quantum flux capacitor"), null);
});
await test("sly_data is deny-by-default", () => {
  assert.deepEqual(filterSlyData({ a: 1, secret: 2 }, []), {});
  assert.deepEqual(filterSlyData({ a: 1, secret: 2 }, ["a"]), { a: 1 });
});
await test("peer URL resolution", () => {
  const r = resolvePeerUrl("https://peer.example/agents/transit");
  assert.equal(r.networkName, "transit");
  assert.equal(r.manifestUrl, "https://peer.example/agents/agent-manifest.json");
  assert.throws(() => resolvePeerUrl("http://peer.example/transit"), /HTTPS/);
});

function memoryStorage() {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v),
           removeItem: k => map.delete(k) };
}

await test("offline run: kettle delegates, confirms write, saves plan", async () => {
  const storage = memoryStorage();
  const events = [];
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage }), router: new OfflinePlanner(),
    confirm: async () => true, onEvent: e => events.push(e) });
  const { content } = await runtime.run("My kettle stopped heating. Is it worth repairing?");
  assert.match(content, /Safety check/);
  assert.match(content, /Cost estimate/);
  assert.match(content, /Repair plan saved/);
  assert.ok(events.some(e => e.type === "consent" && e.approved));
  assert.equal(JSON.parse(storage.getItem("fixfirst.plan"))[0].id, "kettle-no-heat");
});
await test("offline run: declining the write saves nothing", async () => {
  const storage = memoryStorage();
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage }), router: new OfflinePlanner(),
    confirm: async () => false });
  const { content } = await runtime.run("My bike tyre keeps going flat");
  assert.match(content, /declined/);
  assert.equal(storage.getItem("fixfirst.plan"), null);
});
await test("offline run: swollen battery says stop, no home plan", async () => {
  const storage = memoryStorage();
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage }), router: new OfflinePlanner(),
    confirm: async () => true });
  const { content } = await runtime.run("My phone battery looks swollen");
  assert.match(content, /STOP/);
  assert.match(content, /professional/);
  assert.equal(storage.getItem("fixfirst.plan"), null);
});
await test("invocation limit stops runaway graphs", async () => {
  const loop = { metadata: { description: "loop" }, tools: [
    { name: "a", function: { description: "a" }, instructions: "call b", tools: ["b"] },
    { name: "b", function: { description: "b" }, instructions: "call a", tools: ["a"] } ] };
  const runtime = new AgentRuntime({ network: loop, frontMan: "a",
    router: new OfflinePlanner(), limits: { maxInvocations: 6, maxDepth: 50 } });
  await assert.rejects(() => runtime.run("go"), /limit/);
});
await test("peer load: consent, exact match, no credential sent", async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url, headers: opts?.headers });
    if (url.endsWith("agent-manifest.json"))
      return { ok: true, json: async () => manifest };
    return { ok: true, json: async () => network };
  };
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }), router: new OfflinePlanner() });
  const peer = await runtime.loadPeerNetwork("https://peer.example/fixfirst",
    { consent: async () => true, fetchImpl });
  assert.equal(peer.frontMan, "fixfirst_assistant");
  assert.ok(seen.every(s => !s.headers?.Authorization));
  await assert.rejects(
    () => runtime.loadPeerNetwork("https://peer.example/other",
      { consent: async () => true, fetchImpl }), /does not publish/);
  await assert.rejects(
    () => runtime.loadPeerNetwork("https://peer.example/fixfirst",
      { consent: async () => false, fetchImpl }), /declined/);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
