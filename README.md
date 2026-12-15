# FixFirst

Repair triage as an open agentic website. Describe a broken household item and
FixFirst checks whether it is safe to repair, what parts cost versus
replacement, and builds a step-by-step plan that is saved only after you
confirm it.

Live site: https://gentle-comet-60.github.io/fixfirst/

## Proof you can run

- **100 tests pass, 0 fail.** Run `node tests/run-tests.mjs`. The second
  fifty cover cross-file consistency (manifest, network, links, declared
  actions and sample queries all agree), guide scoring ties, exact safety
  and cost wording, saved-plan shape and ordering, malformed stored plans,
  planner and router edge cases, dispatch fallbacks, the step limit, peer
  definition resolution and inheritance, and the conformance checker
  passing locally and failing cleanly on a missing target. Validators
  return errors instead of crashing on malformed peer-supplied JSON, and a
  stored plan in the wrong shape is treated as empty rather than breaking
  the plan list.
- **Refusal and guard paths are covered throughout.** Invalid manifests and
  networks are rejected field by field, private context stays filtered, a
  declined save writes nothing, a save with no working storage does not
  claim success, a swollen phone battery gets a stop answer with no home
  plan, unknown problems get no invented price, runaway calls hit the
  invocation, depth and time limits, and peer loading needs consent before
  any fetch plus an exact network name match, with the peer running isolated
  from local actions and private context.
- **Every guide is exercised.** All 8 guides are reachable by a realistic
  problem statement, their cost ranges and safety levels are checked for
  consistency, and the offline planner, model router request shape, tool
  call parsing and error handling each have direct tests.
- **The conformance checker passes** on the local files and on the live
  site. Run `node tools/check.mjs .` or
  `node tools/check.mjs https://gentle-comet-60.github.io/fixfirst/`.
- **8 repair guides across 7 categories** ground the answers, from kettles
  and bike tyres to taps, washers, lamps and zips.
- **4 agents** share the work: one front agent plus safety, parts and
  planning specialists.

## How it works

FixFirst follows the Minimum Viable Specification for a Worldwide Agentic Web
(MVP Profile 0.3). The agent network is published as data, not code, and runs
in the visitor's browser:

| File | Purpose |
| --- | --- |
| `agent-manifest.json` | Site manifest: network, front agent, router, peer policy, site actions |
| `fixfirst.network.json` | Resolved, data-only agent network (4 agents) |
| `fixfirst.hocon` | Authoring form of the same network |
| `links.json` | Peer-network link map |
| `runtime/runtime.js` | Browser runtime: validation, delegation, consent, limits, peer loading |
| `site-actions.js` | Grounded capabilities: guide search, safety check, cost estimate, plan saving |
| `tools/check.mjs` | Conformance checker for any open agentic website |
| `tests/run-tests.mjs` | Behaviour tests |

The front agent (`fixfirst_assistant`) delegates to three specialists:
`safety_checker`, `parts_estimator` and `repair_planner`. Facts come from the
site's guide library through site actions; the one write action (saving a
plan) requires visitor confirmation in a dialog that shows the action and its
arguments.

## Model settings

No account or key is needed: a built-in offline planner walks the same graph
and calls the same tools. Visitors can instead supply their own key for an
OpenAI-compatible router (the manifest publishes Otari as the default). The
key is stored only in the visitor's browser and sent only to the chosen
router, never to this site or to a peer site.

## Calling other sites

The page can load a peer site's published network by URL
(`<site-base>/<network-name>`). Consent is requested before any fetch, the
manifest must contain an exact network-name match, and the peer agents run
locally on the visitor's router settings with private context filtered
deny-by-default. Other pages can also drive FixFirst through
`window.OpenAgenticWeb` (`manifest`, `run`, `callTool`, `getState`).

## Run locally

```sh
python3 -m http.server 8080
# open http://127.0.0.1:8080/
node tests/run-tests.mjs
node tools/check.mjs .
node tools/check.mjs https://gentle-comet-60.github.io/fixfirst/
```

## License

MIT. The agent network definition is published for inspection and reuse under
the same license.
