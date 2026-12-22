// Sealed-bid duel engine: 30 orders, 24 capacity, cost 3/unit, lowest valid bid wins,
// fixed S1 seat priority on ties, sequence played twice with seats swapped. Pure + deterministic.
export function hashSeedString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function mulberry32(seedNumber) {
  let a = seedNumber >>> 0;
  return function nextRandom() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function generateOrderSequence(seed) {
  const rng = mulberry32(hashSeedString("orders:" + seed));
  const orders = [];
  for (let i = 0; i < 30; i++) {
    const size = 1 + Math.floor(rng() * 5);
    const ceiling = Math.max(8, Math.min(28, 7 + size * 2 + Math.floor(rng() * 15))); // 8..28, larger orders tend to pay more
    orders.push({ index: i + 1, size, ceiling, cost: 3 * size });
  }
  return orders;
}
export function validateBid(bid, order, capacityLeft) {
  if (capacityLeft < order.size) return { valid: false, reason: "NO CAP" };
  if (bid === null || bid === undefined) return { valid: false, reason: "PASS" };
  if (!Number.isInteger(bid)) return { valid: false, reason: "INVALID" };
  if (bid <= order.cost) return { valid: false, reason: "BELOW COST" };
  if (bid > order.ceiling) return { valid: false, reason: "OVER MAX" };
  return { valid: true, reason: "VALID" };
}
// Bot interface: bot.decide(visibleState) -> integer bid | null (pass).
// visibleState: {size, max, cost, capacityLeft, ordersLeft, seat, seatPriority, random, scoreSelf, scoreFoe}
export function playOneLeg(orders, seat1Bot, seat2Bot, seed, leg) {
  const cap = [24, 24], score = [0, 0], entries = [];
  const bots = [seat1Bot, seat2Bot];
  for (const order of orders) {
    const bids = [], checks = [];
    for (let seat = 0; seat < 2; seat++) {
      const rng = mulberry32(hashSeedString(`${seed}|${leg}|${order.index}|${bots[seat].id}`));
      const state = {
        size: order.size, max: order.ceiling, cost: order.cost,
        capacityLeft: cap[seat], ordersLeft: 30 - order.index,
        seat: seat + 1, seatPriority: seat === 0, random: rng(),
        scoreSelf: score[seat], scoreFoe: score[1 - seat],
      };
      let bid = null;
      try { bid = bots[seat].decide(state); } catch { bid = null; }
      bids.push(bid);
      checks.push(validateBid(bid, order, cap[seat]));
    }
    let winner = -1, why = "";
    const [a, b] = bids, [ca, cb] = checks;
    if (ca.valid && cb.valid) {
      if (a < b) { winner = 0; why = `${a} < ${b}: lowest valid bid wins`; }
      else if (b < a) { winner = 1; why = `${b} < ${a}: lowest valid bid wins`; }
      else { winner = 0; why = `${a} = ${b}: tie, S1 seat priority wins`; }
    } else if (ca.valid) { winner = 0; why = `only S1 bid is valid (${cb.reason})`; }
    else if (cb.valid) { winner = 1; why = `only S2 bid is valid (${ca.reason})`; }
    else why = `no valid bid (${ca.reason} / ${cb.reason}): order goes to nobody`;
    let profit = 0;
    if (winner >= 0) {
      profit = bids[winner] - order.cost;
      cap[winner] -= order.size;
      score[winner] += profit;
    }
    entries.push({
      leg, order: order.index, size: order.size, max: order.ceiling, cost: order.cost,
      bids, bidReasons: [ca.reason, cb.reason], winnerSeat: winner + 1,
      winnerBot: winner >= 0 ? bots[winner].id : null, profit, why,
      capacityAfter: [...cap], scoreAfter: [...score],
      razor: ca.valid && cb.valid && Math.abs(a - b) === 1,
      tie: ca.valid && cb.valid && a === b,
    });
  }
  return { entries, score, capacityLeft: cap };
}
export function runSealedBidDuel(botA, botB, seed) {
  const orders = generateOrderSequence(seed);
  const leg1 = playOneLeg(orders, botA, botB, seed, 1);
  const leg2 = playOneLeg(orders, botB, botA, seed, 2); // seats swapped
  const totalA = leg1.score[0] + leg2.score[1];
  const totalB = leg1.score[1] + leg2.score[0];
  const log = {
    format: "sealed-cargo-duel/1", seed: String(seed),
    botA: botA.id, botB: botB.id, seatPriority: "S1",
    orders, leg1: leg1.entries, leg2: leg2.entries,
    totalA, totalB,
    result: totalA > totalB ? botA.id : totalB > totalA ? botB.id : "DRAW",
  };
  log.hash = duelLogHash(log);
  return log;
}
export function duelLogHash(log) {
  const core = JSON.stringify([log.seed, log.botA, log.botB, log.orders,
    log.leg1.map(e => [e.bids, e.winnerSeat, e.profit]),
    log.leg2.map(e => [e.bids, e.winnerSeat, e.profit]), log.totalA, log.totalB]);
  let h1 = hashSeedString(core), h2 = hashSeedString(core + "#2");
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).toUpperCase();
}
export function exportDuelLogJson(log) { return JSON.stringify(log, null, 2); }
export function importDuelLogJson(text) {
  const log = JSON.parse(text);
  if (log.format !== "sealed-cargo-duel/1") throw new Error("not a sealed-cargo duel log");
  if (!Array.isArray(log.leg1) || log.leg1.length !== 30 || !Array.isArray(log.leg2) || log.leg2.length !== 30)
    throw new Error("log must hold 30 orders x 2 legs");
  const recomputed = duelLogHash(log);
  if (recomputed !== log.hash) throw new Error(`hash mismatch: log ${log.hash} vs recomputed ${recomputed}`);
  return log;
}
