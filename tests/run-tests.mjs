// Node tests for the FixFirst runtime, network and site actions.
// Run: node tests/run-tests.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert";
import { AgentRuntime, OfflinePlanner, OpenAICompatibleRouter, validateManifest,
         validateNetwork, filterSlyData, resolvePeerUrl } from "../runtime/runtime.js";
import { GUIDES, createActions, findGuide } from "../site-actions.js";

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

// --- Expanded coverage: validation, guides, actions, runtime, router, peers ---

await test("manifest: non-object and empty networks rejected", () => {
  assert.deepEqual(validateManifest(null), ["manifest is not an object"]);
  const bad = structuredClone(manifest); bad.networks = [];
  assert.ok(validateManifest(bad).some(e => e.includes("non-empty")));
});
await test("manifest: network entry missing name, front agent and definition", () => {
  const bad = structuredClone(manifest); bad.networks = [{}];
  const errors = validateManifest(bad);
  assert.ok(errors.some(e => e.includes("missing name")));
  assert.ok(errors.some(e => e.includes("missing front_man")));
  assert.ok(errors.some(e => e.includes("missing hocon")));
});
await test("manifest: missing router and peer policy rejected", () => {
  const bad = structuredClone(manifest);
  delete bad.llm_router; delete bad.peer_policy;
  const errors = validateManifest(bad);
  assert.ok(errors.some(e => e.includes("llm_router")));
  assert.ok(errors.some(e => e.includes("peer_policy")));
});
await test("network: non-object, missing metadata and empty tools rejected", () => {
  assert.deepEqual(validateNetwork(null, "x"), ["network is not an object"]);
  const noMeta = structuredClone(network); delete noMeta.metadata;
  assert.ok(validateNetwork(noMeta, "fixfirst_assistant")
    .some(e => e.includes("metadata.description")));
  const empty = structuredClone(network); empty.tools = [];
  assert.ok(validateNetwork(empty, "fixfirst_assistant")
    .some(e => e.includes("non-empty")));
});
await test("network: agent missing description, instructions or object parameters", () => {
  const bad = structuredClone(network);
  delete bad.tools[1].function.description;
  delete bad.tools[2].instructions;
  bad.tools[3].function.parameters = { type: "array" };
  const errors = validateNetwork(bad, "fixfirst_assistant");
  assert.ok(errors.some(e => e.includes("safety_checker missing function.description")));
  assert.ok(errors.some(e => e.includes("parts_estimator missing instructions")));
  assert.ok(errors.some(e => e.includes("repair_planner parameters")));
});
await test("network: website, https and url-object tool refs allowed, bare object rejected", () => {
  const ok = structuredClone(network);
  ok.tools[1].tools.push("website_custom_check", "https://peer.example/transit",
                         { url: "https://peer.example/other" });
  assert.deepEqual(validateNetwork(ok, "fixfirst_assistant"), []);
  const bad = structuredClone(network);
  bad.tools[1].tools.push({});
  assert.ok(validateNetwork(bad, "fixfirst_assistant")
    .some(e => e.includes("tool object without url")));
});
await test("peer URL: loopback http allowed for local development", () => {
  assert.equal(resolvePeerUrl("http://localhost:8080/fixfirst").networkName, "fixfirst");
  assert.equal(resolvePeerUrl("http://127.0.0.1:8080/fixfirst").origin,
               "http://127.0.0.1:8080");
});
await test("peer URL: nested base and encoded name resolve, root path rejected", () => {
  const r = resolvePeerUrl("https://peer.example/agents/my%20network/");
  assert.equal(r.networkName, "my network");
  assert.equal(r.manifestUrl, "https://peer.example/agents/agent-manifest.json");
  assert.throws(() => resolvePeerUrl("https://peer.example/"), /network name/);
});
await test("every guide is reachable by a distinctive problem statement", () => {
  const queries = {
    "kettle-no-heat": "kettle won't boil",
    "bike-puncture": "bicycle puncture, tyre flat again",
    "dripping-tap": "bathroom faucet dripping",
    "phone-battery-swollen": "phone battery is bulging",
    "washer-not-draining": "washing machine won't drain",
    "toaster-lever": "toaster lever pops up straight away",
    "lamp-flicker": "lamp flickering in the evening",
    "zip-stuck": "jacket zipper splits open",
  };
  assert.equal(Object.keys(queries).length, GUIDES.length);
  for (const [id, q] of Object.entries(queries))
    assert.equal(findGuide(q)?.id, id, q);
});
await test("guide matching is case-insensitive and empty queries match nothing", () => {
  assert.equal(findGuide("MY KETTLE HAS NO HEAT").id, "kettle-no-heat");
  assert.equal(findGuide(""), null);
  assert.equal(findGuide(null), null);
  assert.equal(findGuide(undefined), null);
});
await test("guide data integrity: unique ids, ordered ranges, complete fields", () => {
  assert.equal(new Set(GUIDES.map(g => g.id)).size, GUIDES.length);
  for (const g of GUIDES) {
    assert.ok(g.parts[0] <= g.parts[1], g.id);
    assert.ok(g.replacement[0] <= g.replacement[1], g.id);
    assert.ok(["safe", "caution", "stop"].includes(g.safety), g.id);
    assert.ok(g.steps.length >= 3 && g.tools.length >= 1, g.id);
    assert.ok(g.precautions && g.stopIf && g.keywords.length >= 3, g.id);
    if (g.safety === "stop") assert.equal(g.minutes, 0, g.id);
    else assert.ok(g.minutes > 0, g.id);
  }
});
await test("search_guides: no match gives examples instead of inventing a guide", async () => {
  const actions = createActions({ storage: memoryStorage() });
  const r = await actions.search_guides.handler({ query: "hovercraft skirt torn" });
  assert.match(r.summary, /No matching guide/);
  assert.match(r.summary, /kettle/);
  assert.equal(r.guide, undefined);
});
await test("safety_check: no match is treated as unknown, isolate first", async () => {
  const actions = createActions({ storage: memoryStorage() });
  const r = await actions.safety_check.handler({ query: "hovercraft skirt torn" });
  assert.match(r.summary, /unknown/);
  assert.match(r.summary, /unplug or isolate/);
});
await test("estimate_cost: stop guide puts professional help before price", async () => {
  const actions = createActions({ storage: memoryStorage() });
  const r = await actions.estimate_cost.handler({ query: "phone battery swollen" });
  assert.match(r.summary, /needs a professional/);
  assert.match(r.summary, /\$30/);
  assert.doesNotMatch(r.summary, /clearly cheaper/);
});
await test("estimate_cost: no match gives no grounded estimate", async () => {
  const actions = createActions({ storage: memoryStorage() });
  const r = await actions.estimate_cost.handler({ query: "hovercraft skirt torn" });
  assert.match(r.summary, /no grounded estimate/);
  assert.doesNotMatch(r.summary, /\$/);
});
await test("saving the same plan twice keeps one entry and lists it once", async () => {
  const storage = memoryStorage();
  const actions = createActions({ storage });
  await actions.add_to_repair_plan.handler({ query: "dripping tap" });
  await actions.add_to_repair_plan.handler({ query: "tap leak" });
  assert.equal(JSON.parse(storage.getItem("fixfirst.plan")).length, 1);
  const listed = await actions.get_repair_plan.handler({});
  assert.equal(listed.summary, "Saved plans: Tap drips all night.");
});
await test("corrupt stored plan is treated as empty and replaced on save", async () => {
  const storage = memoryStorage();
  storage.setItem("fixfirst.plan", "{not json");
  const actions = createActions({ storage });
  assert.match((await actions.get_repair_plan.handler({})).summary, /No repair plans/);
  await actions.add_to_repair_plan.handler({ query: "kettle no heat" });
  assert.equal(JSON.parse(storage.getItem("fixfirst.plan"))[0].id, "kettle-no-heat");
});
await test("plan save does not claim success when storage is unavailable", async () => {
  const noStore = createActions({});
  const r1 = await noStore.add_to_repair_plan.handler({ query: "kettle no heat" });
  assert.match(r1.summary, /not saved/i);
  const throwing = createActions({ storage: {
    getItem: () => null,
    setItem: () => { throw new Error("quota exceeded"); },
    removeItem: () => {},
  } });
  const r2 = await throwing.add_to_repair_plan.handler({ query: "kettle no heat" });
  assert.match(r2.summary, /not saved/i);
  assert.doesNotMatch(r2.summary, /Repair plan saved/);
});
await test("runtime constructor rejects an invalid network up front", () => {
  assert.throws(
    () => new AgentRuntime({ network: { metadata: { description: "x" }, tools: [] },
                             frontMan: "a" }),
    /Invalid agent network/);
});
await test("depth limit stops a deep delegation chain", async () => {
  const chain = { metadata: { description: "chain" }, tools: [
    { name: "a", function: { description: "a" }, instructions: "call b", tools: ["b"] },
    { name: "b", function: { description: "b" }, instructions: "call c", tools: ["c"] },
    { name: "c", function: { description: "c" }, instructions: "done", tools: [] } ] };
  const runtime = new AgentRuntime({ network: chain, frontMan: "a",
    router: new OfflinePlanner(), limits: { maxDepth: 1, maxInvocations: 50 } });
  await assert.rejects(() => runtime.run("go"), /depth limit/);
});
await test("time limit stops a run that exceeds its budget", async () => {
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }),
    router: new OfflinePlanner(), limits: { maxMs: -1 } });
  await assert.rejects(() => runtime.run("kettle"), /time limit/);
});
await test("unknown and missing tools return an unavailable summary, not a crash", async () => {
  let calls = 0;
  const router = { complete: async ({ messages }) => {
    calls++;
    if (calls === 1) return { toolCalls: [
      { name: "nope", args: {} }, { name: "website_missing", args: {} } ] };
    return { content: messages.filter(m => m.role === "tool")
                              .map(m => m.content).join(" | ") };
  } };
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }), router });
  const { content } = await runtime.run("kettle");
  assert.match(content, /Tool nope is not available/);
  assert.match(content, /Site action missing is not available/);
});
await test("irreversible action needs consent and a decline never runs the handler", async () => {
  let ran = false;
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: { wipe: { description: "wipe", parameters: { type: "object", properties: {} },
                       effect: "irreversible",
                       handler: async () => { ran = true; return { summary: "wiped" }; } } },
    confirm: async () => false });
  const r = await runtime.dispatch({ name: "website_wipe", args: {} }, 0,
                                   { invocations: 0, started: Date.now() }, {});
  assert.equal(ran, false);
  assert.match(r.summary, /declined/);
});
await test("read actions run without asking for consent", async () => {
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }),
    confirm: async () => { throw new Error("must not be asked"); } });
  const r = await runtime.dispatch(
    { name: "website_safety_check", args: { query: "bike tyre flat" } }, 0,
    { invocations: 0, started: Date.now() }, {});
  assert.match(r.summary, /Safe to attempt at home/);
});
await test("a throwing handler becomes a failure summary with an event", async () => {
  const events = [];
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: { boom: { description: "boom", parameters: { type: "object", properties: {} },
                       effect: "read",
                       handler: async () => { throw new Error("kaput"); } } },
    onEvent: e => events.push(e) });
  const r = await runtime.dispatch({ name: "website_boom", args: {} }, 0,
                                   { invocations: 0, started: Date.now() }, {});
  assert.match(r.summary, /Tool boom failed: kaput/);
  assert.ok(events.some(e => e.type === "tool_result" && e.ok === false));
});
await test("offline planner fills tool arguments from schema types and defaults", async () => {
  const planner = new OfflinePlanner();
  const reply = await planner.complete({
    agent: { name: "a", instructions: "i" },
    messages: [{ role: "user", content: "fix my tap" }],
    tools: [{ name: "t", parameters: { type: "object", properties: {
      fixed: { type: "string", default: "preset" },
      query: { type: "string" }, count: { type: "integer" },
      flag: { type: "boolean" }, items: { type: "array" },
      opts: { type: "object" } } } }],
  });
  assert.deepEqual(reply.toolCalls[0].args, {
    fixed: "preset", query: "fix my tap", count: 1, flag: true,
    items: [], opts: {} });
});
await test("model router without a key fails before any fetch", async () => {
  let fetched = false;
  const router = new OpenAICompatibleRouter({
    baseUrl: "https://router.example/v1", model: "m", apiKey: "",
    fetchImpl: async () => { fetched = true; } });
  await assert.rejects(
    () => router.complete({ agent: { instructions: "i" }, messages: [], tools: [] }),
    /No model key/);
  assert.equal(fetched, false);
});
await test("model router sends auth only to its origin and surfaces HTTP errors", async () => {
  const seen = [];
  const router = new OpenAICompatibleRouter({
    baseUrl: "https://router.example/v1/", model: "m1", apiKey: "test-key",
    fetchImpl: async (url, opts) => { seen.push({ url, opts });
                                      return { ok: false, status: 429 }; } });
  await assert.rejects(
    () => router.complete({ agent: { instructions: "be brief" },
      messages: [{ role: "user", content: "hi" }],
      tools: [{ name: "t", description: "d",
                parameters: { type: "object", properties: {} } }] }),
    /HTTP 429/);
  assert.equal(seen[0].url, "https://router.example/v1/chat/completions");
  assert.equal(seen[0].opts.headers.Authorization, "Bearer test-key");
  const body = JSON.parse(seen[0].opts.body);
  assert.equal(body.model, "m1");
  assert.equal(body.messages[0].role, "system");
  assert.equal(body.tools[0].function.name, "t");
});
await test("model router parses tool calls and tolerates invalid argument JSON", async () => {
  const router = new OpenAICompatibleRouter({
    baseUrl: "https://router.example/v1", model: "m", apiKey: "k",
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: {
      tool_calls: [
        { function: { name: "safety_checker", arguments: "{\"query\":\"tap\"}" } },
        { function: { name: "parts_estimator", arguments: "not json" } },
      ] } }] }) }) });
  const reply = await router.complete({ agent: { instructions: "i" },
                                        messages: [], tools: [] });
  assert.deepEqual(reply.toolCalls, [
    { name: "safety_checker", args: { query: "tap" } },
    { name: "parts_estimator", args: {} } ]);
});
await test("model router returns content and maps tool messages with call ids", async () => {
  let body;
  const router = new OpenAICompatibleRouter({
    baseUrl: "https://router.example/v1", model: "m", apiKey: "k",
    fetchImpl: async (url, opts) => { body = JSON.parse(opts.body);
      return { ok: true, json: async () => ({ choices: [{ message:
        { content: "final answer" } }] }) }; } });
  const reply = await router.complete({ agent: { instructions: "i" },
    messages: [{ role: "tool", name: "t", tool_call_id: "call-1", content: "result" }],
    tools: [] });
  assert.equal(reply.content, "final answer");
  assert.deepEqual(body.messages[1],
    { role: "tool", tool_call_id: "call-1", content: "result" });
  assert.equal(body.tools, undefined);
});
await test("peer load without a consent callback fetches nothing", async () => {
  let fetches = 0;
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }),
    router: new OfflinePlanner() });
  await assert.rejects(
    () => runtime.loadPeerNetwork("https://peer.example/fixfirst",
      { fetchImpl: async () => { fetches++; } }),
    /declined/);
  assert.equal(fetches, 0);
});
await test("peer manifest HTTP error and invalid manifest are rejected", async () => {
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }),
    router: new OfflinePlanner() });
  await assert.rejects(
    () => runtime.loadPeerNetwork("https://peer.example/fixfirst",
      { consent: async () => true,
        fetchImpl: async () => ({ ok: false, status: 404 }) }),
    /manifest returned HTTP 404/);
  let fetches = 0;
  await assert.rejects(
    () => runtime.loadPeerNetwork("https://peer.example/fixfirst",
      { consent: async () => true,
        fetchImpl: async () => { fetches++;
          return { ok: true, json: async () => ({}) }; } }),
    /Invalid peer manifest/);
  assert.equal(fetches, 1); // definition is never requested
});
await test("peer definition HTTP error and invalid network are rejected", async () => {
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }),
    router: new OfflinePlanner() });
  const manifestOnly = second => async url => url.endsWith("agent-manifest.json")
    ? { ok: true, json: async () => manifest } : second;
  await assert.rejects(
    () => runtime.loadPeerNetwork("https://peer.example/fixfirst",
      { consent: async () => true,
        fetchImpl: manifestOnly({ ok: false, status: 500 }) }),
    /definition returned HTTP 500/);
  await assert.rejects(
    () => runtime.loadPeerNetwork("https://peer.example/fixfirst",
      { consent: async () => true,
        fetchImpl: manifestOnly({ ok: true,
          json: async () => ({ metadata: { description: "x" }, tools: [] }) }) }),
    /Invalid peer network/);
});
await test("peer consent names the origin and the peer runs isolated", async () => {
  const router = new OfflinePlanner();
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage: memoryStorage() }), router,
    slyAllow: ["region"] });
  let consentArgs;
  const peer = await runtime.loadPeerNetwork("https://peer.example/agents/fixfirst",
    { consent: async args => { consentArgs = args; return true; },
      fetchImpl: async url => url.endsWith("agent-manifest.json")
        ? { ok: true, json: async () => manifest }
        : { ok: true, json: async () => network } });
  assert.deepEqual(consentArgs, {
    origin: "https://peer.example",
    manifestUrl: "https://peer.example/agents/agent-manifest.json",
    networkName: "fixfirst" });
  assert.deepEqual(peer.actions, {});
  assert.deepEqual(peer.slyAllow, []);
  assert.equal(peer.router, router);
});
await test("offline run: unknown problem saves nothing and invents no price", async () => {
  const storage = memoryStorage();
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage }), router: new OfflinePlanner(),
    confirm: async () => true });
  const { content } = await runtime.run("My hovercraft skirt is torn");
  assert.match(content, /unknown/);
  assert.match(content, /no grounded estimate/);
  assert.equal(storage.getItem("fixfirst.plan"), null);
});
await test("offline run: tap delegates safety, parts, planner in order", async () => {
  const storage = memoryStorage();
  const events = [];
  const runtime = new AgentRuntime({ network, frontMan: "fixfirst_assistant",
    actions: createActions({ storage }), router: new OfflinePlanner(),
    confirm: async () => true, onEvent: e => events.push(e) });
  const { content, invocations } = await runtime.run("The bathroom tap drips all night");
  assert.deepEqual(events.filter(e => e.type === "agent_start").map(e => e.agent),
    ["fixfirst_assistant", "safety_checker", "parts_estimator", "repair_planner"]);
  assert.equal(invocations, 4);
  assert.match(content, /Repair plan saved/);
  assert.equal(JSON.parse(storage.getItem("fixfirst.plan"))[0].id, "dripping-tap");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
