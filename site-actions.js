// FixFirst site actions: the grounded capabilities the agent network can
// call. Each action declares its purpose, JSON Schema input and effect.
// Reads run immediately; the one write (saving a plan) is confirmed by the
// visitor through the runtime before the handler is invoked.

export const GUIDES = [
  { id: "kettle-no-heat", title: "Kettle stopped heating", category: "Kitchen",
    keywords: ["kettle", "not heating", "won't boil", "wont boil", "no heat"],
    difficulty: "Moderate", minutes: 35, parts: [6, 14], replacement: [25, 60],
    tools: ["screwdriver", "multimeter", "descaler"],
    safety: "caution",
    precautions: "Unplug the kettle and let it cool fully before opening the base.",
    stopIf: "the cord is damaged, you smell burning, or the element tests open-circuit — replace the kettle instead.",
    steps: ["Descale the kettle and retest; limescale trips the cut-out.",
            "Check the base contacts are clean, dry and springy.",
            "Test the thermal fuse for continuity with a multimeter.",
            "Replace the fuse or switch only with the same rated part."] },
  { id: "bike-puncture", title: "Bicycle tyre keeps going flat", category: "Bikes",
    keywords: ["bike", "bicycle", "tyre", "tire", "puncture", "flat"],
    difficulty: "Easy", minutes: 25, parts: [3, 8], replacement: [15, 30],
    tools: ["tyre levers", "pump", "patch kit", "bowl of water"],
    safety: "safe",
    precautions: "Work with the wheel off the bike and keep small parts in a tray.",
    stopIf: "the tyre sidewall is cut or the rim is cracked — replace the tyre or wheel.",
    steps: ["Remove the wheel and lever one side of the tyre off the rim.",
            "Inflate the tube slightly and find the leak in water.",
            "Check inside the tyre for the sharp object that caused it.",
            "Patch or replace the tube, refit, and inflate to the marked pressure."] },
  { id: "dripping-tap", title: "Tap drips all night", category: "Plumbing",
    keywords: ["tap", "faucet", "drip", "dripping", "leak"],
    difficulty: "Easy", minutes: 30, parts: [2, 6], replacement: [40, 120],
    tools: ["adjustable wrench", "screwdriver", "replacement washer or cartridge"],
    safety: "caution",
    precautions: "Turn off the water supply to the tap and open it to drain before dismantling.",
    stopIf: "the valve seat is corroded or the shut-off valve will not close — call a plumber.",
    steps: ["Shut off the water and plug the sink so screws cannot escape.",
            "Remove the handle and unscrew the valve body.",
            "Replace the washer or cartridge with the same size.",
            "Reassemble, restore water slowly, and check for leaks."] },
  { id: "phone-battery-swollen", title: "Phone battery looks swollen", category: "Electronics",
    keywords: ["phone", "battery", "swollen", "bulging", "puffy"],
    difficulty: "Professional only", minutes: 0, parts: [30, 80], replacement: [150, 900],
    tools: ["none — do not open it"],
    safety: "stop",
    precautions: "Stop using and charging the phone. Keep it away from heat and anything flammable.",
    stopIf: "always — a swollen lithium battery is a fire risk. Take it to a repair shop or battery recycling point; do not puncture, bend or post it.",
    steps: ["Power the phone down if it is safe to touch.",
            "Do not charge it again.",
            "Take it to a repair shop or hazardous-waste point for battery removal."] },
  { id: "washer-not-draining", title: "Washing machine will not drain", category: "Laundry",
    keywords: ["washing machine", "washer", "not draining", "won't drain", "wont drain"],
    difficulty: "Moderate", minutes: 45, parts: [0, 25], replacement: [350, 800],
    tools: ["towel", "shallow tray", "pliers"],
    safety: "caution",
    precautions: "Switch off and unplug the machine before opening the filter; expect residual water.",
    stopIf: "you find a burnt smell, damaged wiring, or the pump still hums after the filter is clear.",
    steps: ["Drain residual water through the emergency hose into a tray.",
            "Open the pump filter and remove coins, lint and debris.",
            "Check the drain hose is not kinked or blocked.",
            "Run a short drain cycle and watch for leaks."] },
  { id: "toaster-lever", title: "Toaster lever will not stay down", category: "Kitchen",
    keywords: ["toaster", "lever", "won't stay down", "wont stay down", "pops up"],
    difficulty: "Easy", minutes: 15, parts: [0, 5], replacement: [20, 50],
    tools: ["soft brush", "torch"],
    safety: "caution",
    precautions: "Unplug the toaster and let it cool. Never insert metal tools into the slots.",
    stopIf: "the cord is damaged or you see exposed wiring — replace the toaster.",
    steps: ["Empty the crumb tray and shake out loose crumbs.",
            "Brush crumbs away from the latch mechanism.",
            "Check the electromagnet faces are clean and meet squarely.",
            "Test with the toaster empty before using it for food."] },
  { id: "lamp-flicker", title: "Lamp flickers or cuts out", category: "Home",
    keywords: ["lamp", "flicker", "flickering", "light cuts out"],
    difficulty: "Easy", minutes: 10, parts: [2, 10], replacement: [15, 60],
    tools: ["spare bulb"],
    safety: "caution",
    precautions: "Switch off and unplug the lamp before touching the bulb holder.",
    stopIf: "the holder is scorched, cracked, or the cable insulation is damaged.",
    steps: ["Try a known-good bulb of the correct rating.",
            "Check the bulb is seated firmly in the holder.",
            "Inspect the switch and cable for looseness or damage.",
            "If flicker follows the bulb, recycle the old bulb."] },
  { id: "zip-stuck", title: "Jacket zip is stuck or splits open", category: "Clothing",
    keywords: ["zip", "zipper", "jacket", "coat"],
    difficulty: "Easy", minutes: 15, parts: [1, 4], replacement: [40, 150],
    tools: ["pliers", "candle wax or graphite pencil"],
    safety: "safe",
    precautions: "Work slowly so the fabric is not torn by the slider.",
    stopIf: "teeth are missing along the track — a tailor can replace the whole zip.",
    steps: ["Free any trapped fabric from the slider.",
            "Run candle wax or graphite along the teeth.",
            "Gently squeeze the slider with pliers if it splits open.",
            "Test the full travel before wearing it."] },
];

export function findGuide(query) {
  const text = String(query || "").toLowerCase();
  let best = null, bestScore = 0;
  for (const guide of GUIDES) {
    let score = 0;
    for (const kw of guide.keywords) if (text.includes(kw)) score += kw.length;
    if (score > bestScore) { best = guide; bestScore = score; }
  }
  return bestScore > 0 ? best : null;
}

const querySchema = { type: "object",
  properties: { query: { type: "string", description: "The repair problem in the visitor's words." } },
  required: ["query"] };

export function createActions({ storage } = {}) {
  const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
  const readPlan = () => {
    try {
      const parsed = JSON.parse(store?.getItem("fixfirst.plan") || "[]");
      // Anything that is not a list of saved plans (older format, hand-edited
      // or corrupt storage) is treated as no plans rather than crashing.
      return Array.isArray(parsed)
        ? parsed.filter(p => p && typeof p === "object" &&
                             typeof p.id === "string" && typeof p.title === "string")
        : [];
    } catch { return []; }
  };
  const writePlan = plan => store?.setItem("fixfirst.plan", JSON.stringify(plan));

  return {
    search_guides: {
      description: "Search the FixFirst guide library for a matching repair guide.",
      parameters: querySchema, effect: "read",
      handler: async ({ query }) => {
        const guide = findGuide(query);
        if (!guide) return { summary: "No matching guide in the library yet. Try naming the item, for example kettle, bike, tap, toaster, lamp, zip, washing machine or phone battery." };
        return { guide: guide.id, summary: `Matching guide: ${guide.title} (${guide.category}). Difficulty: ${guide.difficulty}. Tools needed: ${guide.tools.join(", ")}.` };
      } },
    safety_check: {
      description: "Check the safety level, precautions and stop conditions for a repair.",
      parameters: querySchema, effect: "read",
      handler: async ({ query }) => {
        const guide = findGuide(query);
        if (!guide) return { summary: "Safety: no guide matched, so treat this as unknown — unplug or isolate the item and get advice before opening it." };
        const label = { safe: "Safe to attempt at home", caution: "Attempt with caution", stop: "STOP — do not attempt this repair" }[guide.safety];
        return { safety: guide.safety,
          summary: `Safety check — ${label}. ${guide.precautions} Stop if ${guide.stopIf}` };
      } },
    estimate_cost: {
      description: "Estimate parts cost, time and difficulty, compared with replacement cost.",
      parameters: querySchema, effect: "read",
      handler: async ({ query }) => {
        const guide = findGuide(query);
        if (!guide) return { summary: "Cost: no guide matched, so no grounded estimate is available." };
        const verdict = guide.safety === "stop"
          ? "Cost is secondary here: this needs a professional."
          : guide.parts[1] < guide.replacement[0] / 2
            ? "Repair is clearly cheaper than replacement."
            : "Repair and replacement are close; condition of the rest of the item decides.";
        return { summary: `Cost estimate — parts $${guide.parts[0]}–$${guide.parts[1]}, about ${guide.minutes} minutes, difficulty: ${guide.difficulty}. A replacement typically costs $${guide.replacement[0]}–$${guide.replacement[1]}. ${verdict}` };
      } },
    add_to_repair_plan: {
      description: "Save the matching guide's step-by-step plan to the visitor's repair plan list. This is a write and needs visitor confirmation.",
      parameters: querySchema, effect: "write",
      handler: async ({ query }) => {
        const guide = findGuide(query);
        if (!guide) return { summary: "Nothing was saved: no guide matched the problem." };
        if (guide.safety === "stop")
          return { summary: `Plan not saved as a home repair: ${guide.title} needs a professional. ${guide.steps.join(" ")}` };
        const plan = readPlan();
        if (!plan.some(p => p.id === guide.id)) {
          if (!store)
            return { summary: `Plan not saved: storage is unavailable on this device, so "${guide.title}" could not be kept.` };
          plan.push({ id: guide.id, title: guide.title, minutes: guide.minutes,
                      tools: guide.tools, steps: guide.steps, savedAt: new Date().toISOString() });
          try { writePlan(plan); }
          catch {
            return { summary: `Plan not saved: storage on this device refused the write, so "${guide.title}" could not be kept.` };
          }
        }
        const steps = guide.steps.map((s, i) => `${i + 1}. ${s}`).join("\n");
        return { summary: `Repair plan saved — ${guide.title} (about ${guide.minutes} minutes; tools: ${guide.tools.join(", ")}):\n${steps}` };
      } },
    get_repair_plan: {
      description: "List the repair plans the visitor has saved on this device.",
      parameters: { type: "object", properties: {} }, effect: "read",
      handler: async () => {
        const plan = readPlan();
        return { summary: plan.length
          ? `Saved plans: ${plan.map(p => p.title).join("; ")}.`
          : "No repair plans saved yet." };
      } },
  };
}
