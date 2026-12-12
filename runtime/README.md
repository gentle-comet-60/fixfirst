# FixFirst runtime

A small, dependency-free browser runtime for the Minimum Viable Specification
for a Worldwide Agentic Web (MVP Profile 0.3), written for this project.

It validates a published agent network, runs the graph in the visitor's
browser, dispatches site actions (confirming writes with the visitor first),
enforces invocation/depth/time limits, filters private context
(`sly_data`) deny-by-default, and loads peer networks only after consent —
running them locally on the visitor's router settings, without sending the
visitor's key to the peer site.

Two routers ship with it:

- `OfflinePlanner` — deterministic, no key and no cost; walks the same graph
  and calls the same tools.
- `OpenAICompatibleRouter` — chat-completions with tool calls, for Otari or
  any provider that allows browser requests. The key is attached only to
  requests to the chosen router origin.

See `../tests/run-tests.mjs` for behaviour tests and `../tools/check.mjs`
for the conformance checker.
