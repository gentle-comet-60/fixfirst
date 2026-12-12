import { AgentRuntime, OfflinePlanner, OpenAICompatibleRouter,
         validateManifest, validateNetwork } from "./runtime/runtime.js";
import { GUIDES, createActions } from "./site-actions.js";

const $ = id => document.getElementById(id);
const actions = createActions();
let manifest, network, runtime;

function trace(text) {
  const li = document.createElement("li");
  li.textContent = text;
  $("trace").appendChild(li);
}
function onEvent(e) {
  if (e.type === "agent_start") trace(`${"  ".repeat(e.depth)}agent ${e.agent} started`);
  if (e.type === "tool_call") trace(`tool call: ${e.tool} ${JSON.stringify(e.args)}`);
  if (e.type === "consent") trace(`write confirmation for ${e.action}: ${e.approved ? "approved" : "declined"}`);
  if (e.type === "peer_consent") trace(`peer contact ${e.origin}: ${e.approved ? "approved" : "declined"}`);
  if (e.type === "peer_loaded") trace(`peer network ${e.networkName} loaded from ${e.origin}; running locally`);
}

function confirmDialog({ title, body, args }) {
  return new Promise(resolve => {
    const dialog = $("confirm-dialog");
    $("confirm-title").textContent = title;
    $("confirm-body").textContent = body;
    $("confirm-args").textContent = args ? JSON.stringify(args, null, 2) : "";
    const done = value => { dialog.close(); resolve(value); };
    $("confirm-yes").onclick = () => done(true);
    $("confirm-no").onclick = () => done(false);
    dialog.showModal();
  });
}
const confirmWrite = ({ action, effect, args, description }) => confirmDialog({
  title: "Confirm before saving",
  body: `The agent wants to run "${action}" (${effect}): ${description} ` +
        `Nothing happens unless you approve.`,
  args });

function currentRouter() {
  const key = localStorage.getItem("fixfirst.key") || "";
  if (!key) return new OfflinePlanner();
  return new OpenAICompatibleRouter({
    baseUrl: localStorage.getItem("fixfirst.router") || "https://api.otari.ai/api/v1",
    model: localStorage.getItem("fixfirst.model") || "alibaba/qwen3.8-flash",
    apiKey: key });
}
function rebuildRuntime() {
  runtime = new AgentRuntime({ network, frontMan: manifest.networks[0].front_man,
    actions, router: currentRouter(), confirm: confirmWrite, onEvent });
  const key = localStorage.getItem("fixfirst.key");
  $("router-status").textContent = key
    ? "Using your key with the router above. It is stored only in this browser."
    : "No key saved: using the built-in offline planner.";
}

function addMessage(text, who) {
  const div = document.createElement("div");
  div.className = `msg ${who}`;
  div.textContent = text;
  $("chat").appendChild(div);
  div.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return div;
}
function renderPlan() {
  let plan = [];
  try { plan = JSON.parse(localStorage.getItem("fixfirst.plan") || "[]"); } catch {}
  $("plan").innerHTML = plan.length
    ? plan.map(p => `<article><h3>${p.title}</h3><p class="muted">About ${p.minutes} minutes · tools: ${p.tools.join(", ")}</p><ol>${p.steps.map(s => `<li>${s}</li>`).join("")}</ol></article>`).join("")
    : `<p class="muted">Nothing saved yet. Plans are stored only in this browser.</p>`;
}

async function ask(question) {
  addMessage(question, "user");
  $("trace").innerHTML = "";
  const pending = addMessage("Checking safety, cost and plan…", "site");
  try {
    const { content, invocations } = await runtime.run(question);
    pending.textContent = content;
    trace(`done: ${invocations} agent invocations`);
  } catch (err) {
    pending.textContent = `Something stopped the run: ${err.message}`;
  }
  renderPlan();
}

async function boot() {
  manifest = await (await fetch("agent-manifest.json")).json();
  network = await (await fetch(manifest.networks[0].hocon)).json();
  rebuildRuntime();

  $("guides").innerHTML = GUIDES.map(g => `
    <button class="card" data-q="${g.title}. Is it safe and worth repairing?">
      <span class="badge ${g.safety}">${g.safety === "stop" ? "professional only" : g.safety}</span>
      <h3>${g.title}</h3>
      <p class="muted">${g.category} · ${g.difficulty}${g.minutes ? ` · ~${g.minutes} min` : ""}<br>
      Parts $${g.parts[0]}–$${g.parts[1]} vs replacement $${g.replacement[0]}–$${g.replacement[1]}</p>
    </button>`).join("");
  document.querySelectorAll(".card").forEach(card =>
    card.addEventListener("click", () => ask(card.dataset.q)));

  $("samples").innerHTML = manifest.networks[0].sample_queries
    .map(q => `<button type="button">${q}</button>`).join("");
  document.querySelectorAll("#samples button").forEach(b =>
    b.addEventListener("click", () => ask(b.textContent)));

  addMessage("Tell me what broke. I check safety first, then parts cost versus replacement, then build a plan you confirm before anything is saved.", "site");
  renderPlan();

  // Programmatic surface for other pages, extensions and agents.
  window.OpenAgenticWeb = {
    manifest,
    run: q => runtime.run(q),
    callTool: (name, args) => actions[name]?.handler(args),
    getState: () => ({ network: manifest.networks[0].name,
                       frontMan: manifest.networks[0].front_man }),
  };
}

$("ask-form").addEventListener("submit", e => {
  e.preventDefault();
  const q = $("ask-input").value.trim();
  if (q) { $("ask-input").value = ""; ask(q); }
});
$("plan-clear").addEventListener("click", () => {
  localStorage.removeItem("fixfirst.plan"); renderPlan();
});
$("router-save").addEventListener("click", () => {
  localStorage.setItem("fixfirst.router", $("router-url").value.trim());
  localStorage.setItem("fixfirst.model", $("router-model").value.trim());
  const key = $("router-key").value.trim();
  if (key) localStorage.setItem("fixfirst.key", key);
  $("router-key").value = "";
  rebuildRuntime();
});
$("router-delete").addEventListener("click", () => {
  localStorage.removeItem("fixfirst.key"); rebuildRuntime();
});
$("peer-form").addEventListener("submit", async e => {
  e.preventDefault();
  const url = $("peer-url").value.trim();
  const question = $("peer-q").value.trim() || "What can you help with?";
  $("peer-result").textContent = "Waiting for your approval…";
  try {
    const peer = await runtime.loadPeerNetwork(url, {
      consent: ({ origin, networkName }) => confirmDialog({
        title: "Contact another site?",
        body: `FixFirst will fetch the public agent files for "${networkName}" from ${origin} ` +
              `and run them in your browser. Your model key is not sent to that site.` }) });
    const { content } = await peer.run(question);
    $("peer-result").textContent = content;
  } catch (err) {
    $("peer-result").textContent = err.message;
  }
});
$("spec-run").addEventListener("click", async () => {
  const checks = [];
  const add = (ok, label) => checks.push({ ok, label });
  const m = await (await fetch("agent-manifest.json")).json();
  add(validateManifest(m).length === 0, "agent-manifest.json is public and valid (networks, front_man, hocon, router, peer policy)");
  const entry = m.networks[0];
  const net = await (await fetch(entry.hocon)).json();
  add(validateNetwork(net, entry.front_man).length === 0,
      `${entry.hocon} is a resolved, data-only network; front agent "${entry.front_man}" exists; all references resolve`);
  add(net.tools.length >= 2, `network has ${net.tools.length} agents with delegation between them`);
  const links = await (await fetch("links.json")).json();
  add(links.version === 1 && !!links.networks, "links.json peer-link map is public");
  add(!!m.llm_router.base_url, "default router published; visitor key (BYOK) configurable on this page");
  add(!!m.peer_policy, `peer policy published (${m.peer_policy.mode}); consent required before contact`);
  add(Array.isArray(m.actions?.agentTools) && m.actions.agentTools.length > 0,
      `site actions declared: ${m.actions.agentTools.join(", ")} (writes need confirmation)`);
  add(typeof window.OpenAgenticWeb?.run === "function",
      "runtime runs in this browser and exposes window.OpenAgenticWeb for other agents");
  $("spec-results").innerHTML = checks
    .map(c => `<li class="${c.ok ? "pass" : "fail"}">${c.label}</li>`).join("");
});

boot().catch(err => addMessage(`Failed to load the agent network: ${err.message}`, "site"));
