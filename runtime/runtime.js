// FixFirst browser runtime for the Open Agentic Web MVP profile (0.3).
// Original implementation written for this project. No dependencies.
// It loads a data-only agent network, validates it, and runs the graph in
// the visitor's browser with either a visitor-supplied model router or the
// built-in offline planner. Peer networks are fetched only after consent,
// run locally, and never receive the visitor's router credential.

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") return ["manifest is not an object"];
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0)
    errors.push("manifest.networks must be a non-empty array");
  for (const entry of Array.isArray(manifest.networks) ? manifest.networks : []) {
    const n = entry && typeof entry === "object" ? entry : {};
    if (!n.name) errors.push("network entry missing name");
    if (!n.front_man) errors.push(`network ${n.name || "?"} missing front_man`);
    if (!n.hocon) errors.push(`network ${n.name || "?"} missing hocon`);
  }
  if (!manifest.llm_router || !manifest.llm_router.base_url)
    errors.push("manifest.llm_router.base_url is required");
  if (!manifest.peer_policy) errors.push("manifest.peer_policy is required");
  return errors;
}

export function validateNetwork(network, frontMan) {
  const errors = [];
  if (!network || typeof network !== "object") return ["network is not an object"];
  if (!network.metadata || !network.metadata.description)
    errors.push("network.metadata.description is required");
  const tools = network.tools;
  if (!Array.isArray(tools) || tools.length === 0) {
    errors.push("network.tools must be a non-empty array");
    return errors;
  }
  const names = new Set();
  for (const entry of tools) {
    const agent = entry && typeof entry === "object" ? entry : {};
    if (!agent.name) { errors.push("agent missing name"); continue; }
    if (names.has(agent.name)) errors.push(`duplicate agent name: ${agent.name}`);
    names.add(agent.name);
    if (!agent.function || !agent.function.description)
      errors.push(`agent ${agent.name} missing function.description`);
    if (!agent.instructions) errors.push(`agent ${agent.name} missing instructions`);
    if (agent.function && agent.function.parameters &&
        agent.function.parameters.type !== "object")
      errors.push(`agent ${agent.name} parameters must be a JSON Schema object`);
  }
  if (frontMan && !names.has(frontMan))
    errors.push(`front agent not found in network: ${frontMan}`);
  for (const entry of tools) {
    const agent = entry && typeof entry === "object" ? entry : {};
    for (const ref of Array.isArray(agent.tools) ? agent.tools : []) {
      if (typeof ref === "string" && !names.has(ref) &&
          !ref.startsWith("website_") && !/^https?:\/\//.test(ref))
        errors.push(`agent ${agent.name} references unknown tool: ${ref}`);
      if (ref && typeof ref === "object" && !ref.url)
        errors.push(`agent ${agent.name} has a tool object without url`);
    }
  }
  return errors;
}

export function filterSlyData(data, allow) {
  const out = {};
  if (!data) return out;
  for (const key of allow || []) if (key in data) out[key] = data[key];
  return out;
}

// A peer network URL is <site-base>/<network-name>; the manifest lives at
// <site-base>/agent-manifest.json (MVP profile section 3.2).
export function resolvePeerUrl(peerUrl) {
  const url = new URL(peerUrl);
  if (url.protocol !== "https:" && url.hostname !== "localhost" &&
      url.hostname !== "127.0.0.1" && url.hostname !== "[::1]")
    throw new Error("Peer networks must use HTTPS (loopback excepted).");
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length === 0) throw new Error("Peer URL must end with a network name.");
  const networkName = decodeURIComponent(parts.pop());
  const base = `${url.origin}/${parts.join("/")}${parts.length ? "/" : ""}`;
  return { origin: url.origin, base, networkName,
           manifestUrl: `${base}agent-manifest.json` };
}

function fillArgs(schema, message) {
  const args = {};
  const props = (schema && schema.properties) || {};
  for (const [key, spec] of Object.entries(props)) {
    if (spec.default !== undefined) args[key] = spec.default;
    else if (spec.type === "string") args[key] = message;
    else if (spec.type === "number" || spec.type === "integer") args[key] = 1;
    else if (spec.type === "boolean") args[key] = true;
    else if (spec.type === "array") args[key] = [];
    else if (spec.type === "object") args[key] = {};
  }
  return args;
}

// Deterministic planner used when the visitor has not supplied a model key.
// It walks the same published graph and calls the same tools, so the site
// works end to end with no account and no cost. With a key configured, the
// OpenAI-compatible router below makes these decisions instead.
export class OfflinePlanner {
  async complete({ agent, messages, tools }) {
    const userText = [...messages].reverse().find(m => m.role === "user")?.content || "";
    const called = new Set(messages.filter(m => m.role === "tool").map(m => m.name));
    const toolResults = messages.filter(m => m.role === "tool");
    const next = tools.find(t => !called.has(t.name));
    // Front agents delegate to every specialist once, then summarise.
    // Specialist agents call each of their site tools once, then summarise.
    if (next && toolResults.length < tools.length) {
      return { toolCalls: [{ name: next.name, args: fillArgs(next.parameters, userText) }] };
    }
    if (toolResults.length === 0) {
      return { content: `${agent.name}: I can help with "${userText}". ` +
        `My published instructions are: ${agent.instructions}` };
    }
    const parts = toolResults.map(m => {
      let value = m.content;
      try { const parsed = JSON.parse(m.content);
            value = parsed.summary || parsed.content || m.content; } catch {}
      return String(value);
    });
    return { content: parts.join("\n\n") };
  }
}

// OpenAI-compatible chat-completions router (works with Otari and any
// provider that allows browser requests). The key is attached only to
// requests to the selected router origin.
export class OpenAICompatibleRouter {
  constructor({ baseUrl, model, apiKey, fetchImpl }) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.model = model;
    this.apiKey = apiKey || "";
    this.fetchImpl = fetchImpl || ((...a) => fetch(...a));
  }
  async complete({ agent, messages, tools }) {
    if (!this.apiKey) throw new Error("No model key configured. Add one in Model settings, or use the offline planner.");
    const body = {
      model: this.model,
      messages: [
        { role: "system", content: agent.instructions },
        ...messages.map(m => m.role === "tool"
          ? { role: "tool", tool_call_id: m.tool_call_id || m.name, content: m.content }
          : { role: m.role, content: m.content }),
      ],
      tools: tools.length ? tools.map(t => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      })) : undefined,
    };
    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json",
                 Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Model router returned HTTP ${res.status}.`);
    const data = await res.json();
    const message = data.choices?.[0]?.message || {};
    const toolCalls = (message.tool_calls || []).map(c => ({
      name: c.function.name,
      args: safeParse(c.function.arguments),
    }));
    return toolCalls.length ? { toolCalls } : { content: message.content || "" };
  }
}
function safeParse(text) { try { return JSON.parse(text || "{}"); } catch { return {}; } }

export class AgentRuntime {
  constructor({ network, frontMan, actions = {}, router, confirm, onEvent,
                limits = {}, slyAllow = [] }) {
    const errors = validateNetwork(network, frontMan);
    if (errors.length) throw new Error(`Invalid agent network: ${errors.join("; ")}`);
    this.network = network;
    this.frontMan = frontMan;
    this.actions = actions;           // name -> {description, parameters, effect, handler}
    this.router = router || new OfflinePlanner();
    this.confirm = confirm || (async () => false);
    this.onEvent = onEvent || (() => {});
    this.limits = { maxInvocations: 24, maxDepth: 4, maxMs: 60000, ...limits };
    this.slyAllow = slyAllow;
    this.agents = new Map(network.tools.map(a => [a.name, a]));
  }

  toolSchemasFor(agent) {
    return (agent.tools || []).map(ref => {
      if (typeof ref === "string" && this.agents.has(ref)) {
        const sub = this.agents.get(ref);
        return { name: ref, description: sub.function.description,
                 parameters: sub.function.parameters ||
                   { type: "object", properties: { query: { type: "string" } },
                     required: ["query"] } };
      }
      if (typeof ref === "string" && ref.startsWith("website_")) {
        const action = this.actions[ref.slice("website_".length)];
        if (!action) return null;
        return { name: ref, description: action.description,
                 parameters: action.parameters };
      }
      return null; // external URLs are loaded through loadPeerNetwork, with consent
    }).filter(Boolean);
  }

  async run(message, slyData = {}) {
    const state = { invocations: 0, started: Date.now() };
    const result = await this.runAgent(this.frontMan, message, 0, state, slyData);
    return { content: result, invocations: state.invocations };
  }

  async runAgent(name, message, depth, state, slyData) {
    if (depth > this.limits.maxDepth)
      throw new Error(`Composition depth limit (${this.limits.maxDepth}) exceeded.`);
    if (++state.invocations > this.limits.maxInvocations)
      throw new Error(`Agent invocation limit (${this.limits.maxInvocations}) exceeded.`);
    if (Date.now() - state.started > this.limits.maxMs)
      throw new Error("Execution time limit exceeded.");
    const agent = this.agents.get(name);
    if (!agent) throw new Error(`Unknown agent: ${name}`);
    this.onEvent({ type: "agent_start", agent: name, depth });
    const tools = this.toolSchemasFor(agent);
    const messages = [{ role: "user", content: message }];
    for (let step = 0; step < 12; step++) {
      const reply = await this.router.complete({ agent, messages, tools });
      if (!reply.toolCalls || reply.toolCalls.length === 0) {
        this.onEvent({ type: "agent_done", agent: name });
        return reply.content || "";
      }
      for (const call of reply.toolCalls) {
        const result = await this.dispatch(call, depth, state, slyData);
        messages.push({ role: "tool", name: call.name,
                        content: typeof result === "string" ? result
                                 : JSON.stringify(result) });
      }
    }
    throw new Error(`Agent ${name} exceeded its step limit.`);
  }

  async dispatch(call, depth, state, slyData) {
    this.onEvent({ type: "tool_call", tool: call.name, args: call.args });
    if (this.agents.has(call.name)) {
      const query = call.args.query || call.args.message || JSON.stringify(call.args);
      const content = await this.runAgent(call.name, query, depth + 1, state,
                                          filterSlyData(slyData, this.slyAllow));
      return { summary: content };
    }
    if (call.name.startsWith("website_")) {
      const actionName = call.name.slice("website_".length);
      const action = this.actions[actionName];
      if (!action) return { summary: `Site action ${actionName} is not available.` };
      if (action.effect === "write" || action.effect === "irreversible") {
        const approved = await this.confirm({
          action: actionName, effect: action.effect, args: call.args,
          description: action.description });
        this.onEvent({ type: "consent", action: actionName, approved });
        if (!approved)
          return { summary: `The visitor declined "${actionName}", so nothing was changed.` };
      }
      try {
        const result = await action.handler(call.args);
        this.onEvent({ type: "tool_result", tool: call.name, ok: true });
        return result;
      } catch (err) {
        this.onEvent({ type: "tool_result", tool: call.name, ok: false });
        return { summary: `Tool ${actionName} failed: ${err.message}` };
      }
    }
    return { summary: `Tool ${call.name} is not available in this runtime.` };
  }

  // Load and run a peer site's published network in this browser.
  // Consent is requested before any contact; the manifest must contain an
  // exact network-name match; the peer inherits this runtime's router and
  // never receives the visitor's credential or unapproved private context.
  async loadPeerNetwork(peerUrl, { consent, fetchImpl } = {}) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const { origin, base, networkName, manifestUrl } = resolvePeerUrl(peerUrl);
    const approved = consent ? await consent({ origin, manifestUrl, networkName }) : false;
    this.onEvent({ type: "peer_consent", origin, approved });
    if (!approved) throw new Error(`Contact with ${origin} was declined. Nothing was fetched.`);
    const manifestRes = await doFetch(manifestUrl); // no credentials attached
    if (!manifestRes.ok) throw new Error(`Peer manifest returned HTTP ${manifestRes.status}.`);
    const manifest = await manifestRes.json();
    const manifestErrors = validateManifest(manifest);
    if (manifestErrors.length)
      throw new Error(`Invalid peer manifest: ${manifestErrors.join("; ")}`);
    const entry = manifest.networks.find(n => n.name === networkName);
    if (!entry) throw new Error(`Peer site does not publish a network named "${networkName}".`);
    const definitionUrl = new URL(entry.hocon, base).href;
    const defRes = await doFetch(definitionUrl);
    if (!defRes.ok) throw new Error(`Peer network definition returned HTTP ${defRes.status}.`);
    const network = await defRes.json();
    const errors = validateNetwork(network, entry.front_man);
    if (errors.length) throw new Error(`Invalid peer network: ${errors.join("; ")}`);
    this.onEvent({ type: "peer_loaded", origin, networkName });
    return new AgentRuntime({
      network, frontMan: entry.front_man, actions: {},
      router: this.router, confirm: this.confirm, onEvent: this.onEvent,
      limits: this.limits, slyAllow: [] });
  }
}
