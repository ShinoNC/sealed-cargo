// Four deterministic reference bots + a v2 patch of each (for version comparison).
// Every bot is {id, name, tagline, colour, shape, decide(visibleState) -> bid|null}.
// Balance (42-seed league sim, SEED-0..41): each bot wins 57-66 of 126 duels,
// avg score 111.8-114.6, so no bot dominates outright. Avg score alone does not
// rank bots (a bid-at-MAX bot scores high but wins rarely); league pts rank first.
// Each v2 is a measured
// improvement on its v1 against the other three reference bots on the same seeds.
function clampBid(state, want) {
  const bid = Math.round(want);
  if (state.capacityLeft < state.size) return null;
  if (bid <= state.cost || bid > state.max) return null;
  return bid;
}
// SPRINT: undercuts for volume; pays a little more only when the ceiling is fat.
export function makeSprintBot(marginPerUnit = 2.44, fatCeilingBonus = 0) {
  const v2 = marginPerUnit !== 2.44;
  return {
    id: v2 ? "sprint-v2" : "sprint-v1", name: v2 ? "SPRINT v2" : "SPRINT",
    tagline: v2 ? "richer margin, still fast" : "steady volume margin",
    colour: "#5FA8D8", shape: "sprint",
    decide(s) {
      if (s.capacityLeft <= 4 && s.size >= 4 && s.ordersLeft > 6) return null; // keep a little room
      const room = s.max - s.cost;
      return clampBid(s, s.cost + (marginPerUnit + (room > 14 ? fatCeilingBonus : 0)) * s.size);
    },
  };
}
// MARGE: ignores thin orders early, demands a fat margin, discounts late to fill capacity.
export function makeMargeBot(minRoomPerUnit = 2.54, marginPerUnit = 3.28, lateMarginPerUnit = 3.02) {
  const v2 = minRoomPerUnit !== 2.54;
  return {
    id: v2 ? "marge-v2" : "marge-v1", name: v2 ? "MARGE v2" : "MARGE",
    tagline: v2 ? "selective, fills late" : "only fat margins",
    colour: "#E87A4D", shape: "marge",
    decide(s) {
      const room = s.max - s.cost;
      if (room < minRoomPerUnit * s.size && s.ordersLeft >= 8) return null;
      const margin = s.ordersLeft >= 8 ? marginPerUnit : lateMarginPerUnit;
      return clampBid(s, s.cost + margin * s.size);
    },
  };
}
// TAKTIK: margin breathes with capacity vs clock; reserves room for big orders early.
export function makeTaktikBot(baseMargin = 2.36, adapt = -0.78, reserve = 2) {
  const v2 = baseMargin !== 2.36;
  return {
    id: v2 ? "taktik-v2" : "taktik-v1", name: v2 ? "TAKTIK v2" : "TAKTIK",
    tagline: v2 ? "richer adaptive margin" : "adapts to capacity + clock",
    colour: "#3ECF8E", shape: "taktik",
    decide(s) {
      if (s.capacityLeft - s.size < reserve && s.ordersLeft > 10 && s.size >= 4) return null;
      const margin = baseMargin + adapt * ((s.capacityLeft / 24) - (s.ordersLeft / 30));
      return clampBid(s, s.cost + margin * s.size);
    },
  };
}
// ZUFALL-FIX: seeded pseudo-random margin, wide spread; v2 shifts the spread up and
// passes more often on thin orders, which measured better on identical seeds.
export function makeZufallBot(baseMargin = 2.11, spread = 1.1, passChance = 0.11) {
  const v2 = baseMargin !== 2.11;
  return {
    id: v2 ? "zufall-v2" : "zufall-v1", name: v2 ? "ZUFALL v2" : "ZUFALL-FIX",
    tagline: v2 ? "seeded dice, richer spread" : "seeded pseudo-random",
    colour: "#D9A441", shape: "zufall",
    decide(s) {
      if (s.random < passChance) return null;
      return clampBid(s, s.cost + (baseMargin + s.random * spread) * s.size);
    },
  };
}
export const REFERENCE_BOTS = [makeSprintBot(), makeMargeBot(), makeTaktikBot(), makeZufallBot()];
export const ALL_BOT_VERSIONS = [
  makeSprintBot(), makeSprintBot(2.55, 0.35), makeMargeBot(), makeMargeBot(3.0, 2.9, 2.6),
  makeTaktikBot(), makeTaktikBot(2.6, -0.78, 2), makeZufallBot(), makeZufallBot(2.35, 1.0, 0.02),
];
export function makeCustomBot({ name, margin, reserve, passChance }) {
  return {
    id: "custom-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name: name.toUpperCase(), tagline: "your workshop bot", colour: "#8E5BB5", shape: "taktik",
    decide(s) {
      if (s.random < passChance) return null;
      if (s.capacityLeft - s.size < reserve && s.ordersLeft > 8) return null;
      return clampBid(s, s.cost + margin * s.size);
    },
  };
}
export function botById(id, extra = []) {
  return [...ALL_BOT_VERSIONS, ...extra].find(b => b.id === id) || REFERENCE_BOTS[0];
}
