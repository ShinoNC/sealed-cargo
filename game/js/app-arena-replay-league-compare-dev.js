// SEALED CARGO app: Arena live duel, Replay with seed+hash, League round-robin,
// Version comparison on identical seeds, Developer page with log export/import.
import { runSealedBidDuel, exportDuelLogJson, importDuelLogJson, validateBid } from "./duel-engine-sealed-bid.js";
import { REFERENCE_BOTS, ALL_BOT_VERSIONS, makeCustomBot, botById } from "./reference-bots-and-versions.js";

const $ = id => document.getElementById(id);
const customBots = [];
try {
  for (const c of JSON.parse(localStorage.getItem("sealed-cargo-bots") || "[]"))
    customBots.push(makeCustomBot(c));
} catch { /* fresh desk */ }

let duel = null, cursor = 0, revealed = false, playing = false, playTimer = null;
let streak = 0, bestStreak = 0, predCorrect = 0, predTotal = 0, prediction = null, dispatcher = false;
let replayDuel = null, replayCursor = 0, flipLimit = 4;

// ---------- sound (synth, no files) ----------
let audioCtx = null;
function blip(freq, dur = 0.09, type = "triangle", gain = 0.12) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur);
  } catch { /* silent desk */ }
}
const sfx = {
  crack() { blip(180, .12, "square", .1); setTimeout(() => blip(720, .08, "triangle", .1), 60); },
  win() { blip(523, .12); setTimeout(() => blip(784, .16), 90); },
  pass() { blip(220, .1, "sine", .07); },
  click() { blip(440, .05, "sine", .06); },
};

// ---------- helpers ----------
function allEntries(log) { return [...log.leg1, ...log.leg2]; }
function botOptions(select, versions = false) {
  select.innerHTML = "";
  for (const b of [...(versions ? ALL_BOT_VERSIONS : REFERENCE_BOTS), ...customBots]) {
    const o = document.createElement("option");
    o.value = b.id; o.textContent = b.name; select.appendChild(o);
  }
}
function seatBots(entry) {
  // returns [botInSeat1, botInSeat2] for an entry of the current duel
  const a = botById(duel.botA, customBots), b = botById(duel.botB, customBots);
  return entry.leg === 1 ? [a, b] : [b, a];
}
function rackHtml(capacityLeft) {
  const used = 24 - capacityLeft;
  let cells = "";
  for (let i = 0; i < 24; i++) cells += `<div class="slot${i < used ? " full" : ""}"></div>`;
  return `<div class="rack">${cells}</div>`;
}
// Detailed painted bot sprites (assets/bot-<shape>.png): each reference bot has
// its own brass machine silhouette, lit amber eyes and a contact shadow.
function botSvg(bot) {
  return `<img class="botArt" src="assets/bot-${bot.shape}.png" alt="${bot.name} brass bot">`;
}
function bayHtml(bot, score, capacityLeft, seat, orderSize) {
  return `<div class="seatPin">S${seat}${seat === 1 ? " · TIE PRIORITY" : ""}</div>
    <div class="flipScore">+${score}</div>
    <div class="botName" style="color:${bot.colour}">${bot.name}</div>
    <div class="botFigure">${botSvg(bot)}</div>
    ${rackHtml(capacityLeft)}
    <div class="capLine">${capacityLeft} LEFT / 24 CAP${capacityLeft === 0 ? " · FULL" : capacityLeft < orderSize ? " · NO ROOM" : ""}</div>`;
}
function envelopeHtml(entry, seat) {
  if (!revealed) return `<div class="envelope"><div class="waxSeal">SEALED</div></div>`;
  const bid = entry.bids[seat], reason = entry.bidReasons[seat];
  const won = entry.winnerSeat === seat + 1;
  const cls = won ? (entry.razor ? "razorEnv" : "winEnv") : "";
  const stamp = won
    ? `<div class="stamp win">WIN +${entry.profit}</div>`
    : entry.tie ? `<div class="stamp lose">LOST TIE (S1)</div>`
    : reason === "VALID" ? `<div class="stamp lose">OUTBID</div>`
    : reason === "PASS" ? "" // the big NO BID already says it
    : `<div class="stamp lose">${reason}</div>`;
  const ruler = bid === null ? "" : `<div class="bidRuler" title="cost to max">
      <span class="rulerFill" style="width:${Math.max(0, Math.min(100, 100 * (bid - entry.cost) / Math.max(1, entry.max - entry.cost)))}%"></span>
      <span class="rulerMark" style="left:${Math.max(0, Math.min(100, 100 * (bid - entry.cost) / Math.max(1, entry.max - entry.cost)))}%"></span></div>
    <div class="rulerLabels"><span>COST ${entry.cost}</span><span>MAX ${entry.max}</span></div>`;
  return `<div class="envelope ${cls}"><div class="crackedSeal"></div>${stamp}<div class="bidCard">
    <div class="bidNum">${bid === null ? "NO BID" : bid}</div>
    <div class="bidWhy">${reason === "VALID" ? "VALID" : bid === null ? "" : reason}</div>${ruler}</div></div>`;
}

// ---------- arena ----------
function newDuel() {
  const a = botById($("selA").value, customBots), b = botById($("selB").value, customBots);
  duel = runSealedBidDuel(a, b, $("seedInput").value.trim() || "DOCK-419");
  cursor = 0; revealed = false; prediction = null; streak = 0; bestStreak = 0; predCorrect = 0; predTotal = 0; stopPlay();
  setPlaque("SEED", duel.seed, "HASH", duel.hash.slice(0, 8));
  renderArena();
}
function renderArena() {
  const entries = allEntries(duel);
  const entry = entries[Math.min(cursor, 59)];
  const [s1, s2] = seatBots(entry);
  // state shown: before this order if sealed, after it if revealed
  const prev = cursor === 0 ? null : entries[cursor - 1];
  const sameLegPrev = prev && prev.leg === entry.leg ? prev : null;
  const scoreBefore = sameLegPrev ? sameLegPrev.scoreAfter : [0, 0];
  const capBefore = sameLegPrev ? sameLegPrev.capacityAfter : [24, 24];
  const score = revealed ? entry.scoreAfter : scoreBefore;
  const cap = revealed ? entry.capacityAfter : capBefore;
  // running totals across legs for the flip counters
  const leg1Done = cursor >= 30 || (cursor === 29 && revealed);
  const total1 = (entry.leg === 2 ? duel.leg1[29].scoreAfter[1] : 0) + score[0];
  const total2 = (entry.leg === 2 ? duel.leg1[29].scoreAfter[0] : 0) + score[1];
  $("bayA").innerHTML = bayHtml(s1, total1, cap[0], 1, entry.size);
  $("bayB").innerHTML = bayHtml(s2, total2, cap[1], 2, entry.size);
  $("bayA").classList.toggle("winner", revealed && entry.winnerSeat === 1);
  $("bayB").classList.toggle("winner", revealed && entry.winnerSeat === 2);
  $("bayA").classList.toggle("loser", revealed && entry.winnerSeat === 2);
  $("bayB").classList.toggle("loser", revealed && entry.winnerSeat === 1);
  $("bayA").classList.toggle("full", cap[0] < entry.size);
  $("bayB").classList.toggle("full", cap[1] < entry.size);
  for (const [btn, bot] of [[$("predA"), s1], [$("predB"), s2]]) {
    btn.textContent = `${bot.name} WINS`;
    btn.dataset.bot = bot.id;
    btn.style.borderColor = bot.colour;
    btn.style.boxShadow = `0 3px 0 ${bot.colour}, 0 6px 14px rgba(0,0,0,.45)`;
    btn.disabled = revealed;
    btn.classList.toggle("picked", prediction === bot.id);
  }
  $("btnLeg2").textContent = cursor >= 30 ? "◀ LEG 1" : "LEG 2 ▶";
  $("btnLeg2").title = cursor >= 30 ? "Back to leg 1, order 1" : "Jump to leg 2 (seats swapped), order 1";
  $("orderCrate").innerHTML =
    `ORDER <b>${entry.order}/30</b> · LEG ${entry.leg}${entry.leg === 2 ? " (SEATS SWAPPED)" : ""}<br>` +
    `SIZE <b>${entry.size}</b> · MAX <b>${entry.max}</b> · COST <b>${entry.cost}</b>`;
  $("panA").innerHTML = envelopeHtml(entry, 0);
  $("panB").innerHTML = envelopeHtml(entry, 1);
  const tilt = !revealed || entry.winnerSeat === 0 ? 0 : entry.winnerSeat === 1 ? -4.5 : 4.5;
  $("beam").style.transform = `rotate(${tilt}deg)`;
  $("panA").style.transform = `translateY(${tilt < 0 ? 16 : tilt > 0 ? -16 : 0}px)`;
  $("panB").style.transform = `translateY(${tilt > 0 ? 16 : tilt < 0 ? -16 : 0}px)`;
  const bothFull = capBefore[0] < entry.size && capBefore[1] < entry.size;
  if (!revealed && bothFull) {
    $("callout").textContent = "BOTH BAYS FULL";
    $("whyLine").textContent = "No capacity left on either side — remaining orders go to NOBODY. Step or play to fast-forward.";
  } else if (!revealed) {
    $("callout").textContent = "SEALED BIDS";
    $("whyLine").textContent = dispatcher && !prediction
      ? "Dispatcher mode: predict a winner first — the seals wait for you."
      : "Both envelopes are sealed. Predict, then CRACK.";
  } else if (entry.winnerSeat === 0) {
    $("callout").textContent = "NO VALID BID";
    $("whyLine").textContent = entry.why;
  } else {
    const winner = entry.winnerSeat === 1 ? s1 : s2;
    $("callout").textContent = entry.tie ? `S1 TIE — ${winner.name} +${entry.profit}`
      : entry.razor ? `RAZOR WIN — ${winner.name} +${entry.profit}`
      : `${winner.name} WINS +${entry.profit}`;
    $("whyLine").textContent = entry.why;
  }
  if (cursor >= 59 && revealed) {
    const a = botById(duel.botA, customBots), b = botById(duel.botB, customBots);
    $("callout").textContent = duel.result === "DRAW" ? `DRAW ${duel.totalA}–${duel.totalB}`
      : `${botById(duel.result, customBots).name} TAKES THE DUEL ${duel.totalA}–${duel.totalB}`;
    $("whyLine").textContent = `${a.name} ${duel.totalA} vs ${b.name} ${duel.totalB} over 2 legs · seed ${duel.seed} · hash ${duel.hash.slice(0, 8)}`;
    $("finalTitle").textContent = duel.result === "DRAW" ? "DRAW" :
      `${botById(duel.result, customBots).name} WINS ${Math.max(duel.totalA, duel.totalB)}–${Math.min(duel.totalA, duel.totalB)}`;
    $("finalScore").textContent = `${a.name} ${duel.totalA} · ${b.name} ${duel.totalB} · seed ${duel.seed} · hash ${duel.hash.slice(0, 8)}`;
    $("finalPredict").textContent = predTotal
      ? `Your predictions: ${predCorrect}/${predTotal} correct · best streak ${bestStreak}`
      : "No predictions this duel — try DISPATCHER mode next time.";
    $("finalOverlay").hidden = false;
  } else {
    $("finalOverlay").hidden = true;
  }
  $("cursorLabel").textContent = "";
  $("streak").textContent = `STREAK ${streak}${predTotal ? ` · ${predCorrect}/${predTotal}` : ""}`;
  renderLegStrips();
}
function renderLegStrips() {
  const a = botById(duel.botA, customBots), b = botById(duel.botB, customBots);
  $("legLegend").innerHTML =
    `<span><i style="background:${a.colour}"></i>${a.name}</span>` +
    `<span><i style="background:${b.colour}"></i>${b.name}</span>` +
    `<span><i class="swNone"></i>NOBODY</span>` +
    `<span><i class="swSealed"></i>SEALED</span>`;
  let html = "";
  for (const leg of [1, 2]) {
    html += `<div class="legRow"><div class="legLabel">LEG ${leg}${leg === 2 ? " SWAP" : ""}</div><div class="legCells">`;
    duel["leg" + leg].forEach((e, i) => {
      const idx = (leg - 1) * 30 + i;
      const shown = idx < cursor || (idx === cursor && revealed);
      const col = shown && e.winnerBot ? (e.winnerBot === a.id ? a.colour : b.colour) : "";
      const state = !shown ? " sealed" : e.winnerBot ? "" : " none";
      html += `<button class="legCell${state}${idx === cursor ? " now" : ""}" style="${col ? `background:${col}` : ""}" data-idx="${idx}" title="Leg ${leg} order ${e.order}${shown && !e.winnerBot ? " · nobody" : ""}"></button>`;
    });
    html += `</div></div>`;
  }
  $("legStrips").innerHTML = html;
  for (const cell of $("legStrips").querySelectorAll(".legCell"))
    cell.onclick = () => { stopPlay(); cursor = +cell.dataset.idx; revealed = true; renderArena(); };
}
function crack() {
  if (revealed) return;
  if (dispatcher && !prediction) {
    $("whyLine").textContent = "Dispatcher mode: predict a winner first — the seals wait for you.";
    return;
  }
  revealed = true;
  const entry = allEntries(duel)[cursor];
  sfx.crack();
  if (entry.winnerSeat) setTimeout(() => sfx.win(), 140); else setTimeout(() => sfx.pass(), 140);
  if (prediction) {
    predTotal++;
    const correct = prediction === entry.winnerBot;
    if (correct) predCorrect++;
    streak = correct ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
    prediction = null;
  }
  renderArena();
}
function stepFwd() {
  if (!revealed) { crack(); return; }
  if (cursor < 59) { cursor++; revealed = false; prediction = null; renderArena(); }
}
function stepBack() {
  if (revealed) { revealed = false; renderArena(); return; }
  if (cursor > 0) { cursor--; revealed = true; renderArena(); }
}
function stopPlay() {
  playing = false;
  if (playTimer) clearInterval(playTimer);
  playTimer = null;
  $("btnPlay").textContent = "▶ PLAY";
}
function togglePlay() {
  if (playing) { stopPlay(); return; }
  playing = true;
  $("btnPlay").textContent = "⏸ PAUSE";
  const tick = () => {
    if (cursor >= 59 && revealed) { stopPlay(); return; }
    if (dispatcher && !revealed && !prediction) { stopPlay(); renderArena(); return; }
    stepFwd();
  };
  playTimer = setInterval(tick, +$("selSpeed").value / 2);
  tick();
}

// ---------- replay ----------
function openReplay(log) {
  replayDuel = log || runSealedBidDuel(
    botById($("replayA").value, customBots), botById($("replayB").value, customBots),
    $("replaySeed").value.trim() || "DOCK-419");
  replayCursor = 0;
  $("replaySeedBig").textContent = replayDuel.seed;
  $("replayHashBig").textContent = replayDuel.hash.slice(0, 8);
  const a = botById(replayDuel.botA, customBots), b = botById(replayDuel.botB, customBots);
  $("replayResult").textContent = `${a.name} ${replayDuel.totalA} — ${replayDuel.totalB} ${b.name}`;
  $("replayStatus").textContent = "60 ORDERS · SAME SEED = SAME LOG";
  renderReplay();
}
function renderReplay() {
  const entries = allEntries(replayDuel);
  const e = entries[replayCursor];
  const a = botById(replayDuel.botA, customBots), b = botById(replayDuel.botB, customBots);
  const [s1, s2] = e.leg === 1 ? [a, b] : [b, a];
  const capBefore = replayCursor % 30 === 0 ? [24, 24] : entries[replayCursor - 1].capacityAfter;
  const validator = [0, 1].map(seat => {
    const check = validateBid(e.bids[seat], { size: e.size, ceiling: e.max, cost: e.cost }, capBefore[seat]);
    return `S${seat + 1} <b>${check.reason}</b>`;
  }).join(" · ");
  $("replayCard").innerHTML = `
    <h3>LEG ${e.leg} · ORDER ${e.order}/30 · ${replayCursor + 1}/60${e.leg === 2 ? " · SEATS SWAPPED" : ""}</h3>
    <p>SIZE <b>${e.size}</b> · MAX <b>${e.max}</b> · COST <b>${e.cost}</b> (3 × ${e.size})</p>
    <div class="bigBids">
      <div style="color:${s1.colour}">S1 ${s1.name}<b>${e.bids[0] ?? "NO BID"}</b>${e.bidReasons[0] === "PASS" ? "PASS" : e.bidReasons[0]}</div>
      <div style="color:${s2.colour}">S2 ${s2.name}<b>${e.bids[1] ?? "NO BID"}</b>${e.bidReasons[1] === "PASS" ? "PASS" : e.bidReasons[1]}</div>
    </div>
    <p><b>${e.winnerSeat ? `${(e.winnerSeat === 1 ? s1 : s2).name} WINS +${e.profit}` : "NOBODY TAKES IT"}</b> — ${e.why}</p>
    <p>CAP LEFT <b>S1 ${e.capacityAfter[0]} · S2 ${e.capacityAfter[1]}</b> · LEG SCORE <b>S1 ${e.scoreAfter[0]} · S2 ${e.scoreAfter[1]}</b><br>
    HASH <span class="mono">${replayDuel.hash}</span></p>
    <div class="validatorStrip"><b>VALIDATOR ✓</b><span>${validator}</span></div>`;
  $("repLabel").textContent = `ORDER ${replayCursor + 1}/60`;
  $("repScrub").value = replayCursor;
  const legBlock = leg => {
    const [la, lb] = leg === 1 ? [a, b] : [b, a];
    const unclaimed = entries.slice((leg - 1) * 30, leg * 30).filter(x => !x.winnerBot).length;
    return `<div class="repLegHead">LEG ${leg} · S1 ${la.name} vs S2 ${lb.name}${leg === 2 ? " · SWAPPED" : ""} · ${unclaimed} UNCLAIMED</div>` +
      entries.slice((leg - 1) * 30, leg * 30).map((x, j) => {
        const i = (leg - 1) * 30 + j;
        const w = x.winnerBot ? botById(x.winnerBot, customBots) : null;
        const bids = x.bids.map(v => v ?? "PASS");
        const pass = x.bids.includes(null);
        return `<button class="repCell${pass ? " pass" : ""}${w ? "" : " nobody"}${i === replayCursor ? " now" : ""}" data-i="${i}" title="Leg ${leg} order ${x.order} · size ${x.size} max ${x.max}${w ? " · " + w.name + " +" + x.profit : " · nobody"}"
          style="border-left:7px solid ${w ? w.colour : "#5c5348"};background:${w ? w.colour + "2E" : "rgba(38,24,10,.92)"}">
          <span class="repNo">#${x.order}</span><b>${pass ? bids.join(" · ") : bids.join("\u2013")}</b></button>`;
      }).join("");
  };
  $("replayList").innerHTML = legBlock(1) + legBlock(2);
  for (const c of $("replayList").querySelectorAll(".repCell"))
    c.onclick = () => { replayCursor = +c.dataset.i; renderReplay(); };
}

// ---------- league ----------
const LEAGUE_SEEDS = ["DOCK-419", "CRUNCH-01", "MIRROR-99", "PENNY-07", "STARVE-12", "JACKPOT-42",
  "DOCK-101", "DOCK-106", "DOCK-112", "DOCK-119", "DOCK-123", "DOCK-130"];
function renderLeague() {
  const seeds = LEAGUE_SEEDS;
  const table = new Map(REFERENCE_BOTS.map(b => [b.id,
    { bot: b, w: 0, d: 0, l: 0, pts: 0, score: 0, games: 0, ordersWon: 0, capLeft: 0, legs: 0, razors: 0 }]));
  const matrix = {};
  for (const a of REFERENCE_BOTS) for (const b of REFERENCE_BOTS) {
    if (a.id >= b.id) continue;
    let aw = 0, bw = 0, dr = 0;
    for (const seed of seeds) {
      const log = runSealedBidDuel(a, b, seed); // each duel already plays both seat orders
      const ta = table.get(a.id), tb = table.get(b.id);
      ta.score += log.totalA; tb.score += log.totalB; ta.games++; tb.games++;
      for (const e of allEntries(log)) {
        if (e.winnerBot) table.get(e.winnerBot).ordersWon++;
        if (e.razor && e.winnerBot) table.get(e.winnerBot).razors++;
      }
      ta.capLeft += log.leg1[29].capacityAfter[0] + log.leg2[29].capacityAfter[1];
      tb.capLeft += log.leg1[29].capacityAfter[1] + log.leg2[29].capacityAfter[0];
      ta.legs += 2; tb.legs += 2;
      if (log.totalA > log.totalB) { ta.w++; tb.l++; ta.pts += 3; aw++; }
      else if (log.totalA < log.totalB) { tb.w++; ta.l++; tb.pts += 3; bw++; }
      else { ta.d++; tb.d++; ta.pts++; tb.pts++; dr++; }
    }
    matrix[a.id + "|" + b.id] = `${aw}-${dr}-${bw}`;
    matrix[b.id + "|" + a.id] = `${bw}-${dr}-${aw}`;
  }
  const rows = [...table.values()].sort((x, y) => y.pts - x.pts || y.score - x.score);
  $("leagueSub").textContent = `${seeds.length} SEEDS · ${rows[0].games} DUELS / BOT · RANKED BY PTS (3 A WIN) · BOTH SEAT ORDERS`;
  $("leagueTable").innerHTML = `<table><tr><th>BOT</th><th>W</th><th>D</th><th>L</th><th>LEAGUE PTS</th><th>AVG SCORE</th><th>WIN RATE</th></tr>` +
    rows.map((r, i) => `<tr><td>${i + 1}. <span style="color:${r.bot.colour}">${r.bot.name}</span></td>
      <td>${r.w}</td><td>${r.d}</td><td>${r.l}</td><td><b>${r.pts}</b></td>
      <td>${(r.score / r.games).toFixed(1)}</td>
      <td><div class="winCell"><div class="winBar"><i style="width:${Math.round(100 * r.w / r.games)}%;background:${r.bot.colour}"></i></div><b>${Math.round(100 * r.w / r.games)}%</b></div></td></tr>`).join("") +
    `</table>`;
  $("leagueCards").innerHTML = rows.map(r => `<div class="leagueCard" style="border-top:6px solid ${r.bot.colour}">
      <div class="leagueCardArt">${botSvg(r.bot)}</div>
      <div><b style="color:${r.bot.colour}">${r.bot.name}</b><br>
      <b>${r.ordersWon}</b> orders won<br>
      <b>${(r.capLeft / r.legs).toFixed(1)}</b> cap left / leg</div></div>`).join("");
  const order = rows.map(r => r.bot);
  $("leagueMatrix").innerHTML = `<button class="brassBtn" id="btnMatrix">HEAD-TO-HEAD (W-D-L) \u25b4</button><div id="matrixWrap"><table><tr><th></th>` +
    order.map(b => `<th>${b.name}</th>`).join("") + `</tr>` +
    order.map(a => `<tr><td>${a.name}</td>` + order.map(b =>
      `<td>${a.id === b.id ? "\u2014" : matrix[a.id + "|" + b.id]}</td>`).join("") + `</tr>`).join("") + `</table></div>`;
  $("btnMatrix").onclick = () => { const w = $("matrixWrap"); w.hidden = !w.hidden; };
}

// ---------- compare ----------
function renderCompare(keepLimit = false) {
  if (!keepLimit) flipLimit = 4;
  const x = botById($("cmpX").value, customBots), y = botById($("cmpY").value, customBots);
  const base = b => b.name.replace(/ v2$/, "");
  const opponents = REFERENCE_BOTS.filter(b => base(b) !== base(x) && base(b) !== base(y)).slice(0, 3);
  const seeds = LEAGUE_SEEDS;
  const run = bot => {
    let w = 0, d = 0, l = 0, score = 0; const perOrder = []; const vsOpp = {};
    for (const opp of opponents) for (const seed of seeds) {
      const log = runSealedBidDuel(bot, opp, seed);
      score += log.totalA;
      vsOpp[opp.id] = vsOpp[opp.id] || { w: 0, d: 0, l: 0 };
      if (log.totalA > log.totalB) { w++; vsOpp[opp.id].w++; }
      else if (log.totalA < log.totalB) { l++; vsOpp[opp.id].l++; }
      else { d++; vsOpp[opp.id].d++; }
      for (const e of allEntries(log)) {
        const mySeat = e.leg === 1 ? 0 : 1; // version bot is bot A, seats swap in leg 2
        perOrder.push({ key: `${opp.id}|${seed}|${e.leg}|${e.order}`, opp, seed, e,
          mine: e.winnerBot === bot.id, oppMine: e.winnerBot === opp.id, myBid: e.bids[mySeat], oppBid: e.bids[1 - mySeat],
          myReason: e.bidReasons[mySeat], oppReason: e.bidReasons[1 - mySeat], capLeft: e.capacityAfter[mySeat] });
      }
    }
    return { w, d, l, score, games: opponents.length * seeds.length, perOrder, vsOpp };
  };
  const rx = run(x), ry = run(y);
  $("cmpSub").textContent = `${rx.games} DUELS EACH · ${opponents.length} OPPONENTS · ${seeds.length} SEEDS`;
  const card = (bot, r) => `<div class="cmpCard"><h3 style="color:${bot.colour}">${bot.name}</h3>
    <div class="huge">${r.w}W ${r.d}D ${r.l}L</div>
    <p>avg score <b>${(r.score / r.games).toFixed(1)}</b> \u00b7 win rate <b>${Math.round(100 * r.w / r.games)}%</b></p>
</div>`;
  const dWin = Math.round(100 * ry.w / ry.games) - Math.round(100 * rx.w / rx.games);
  const dScore = ((ry.score - rx.score) / rx.games).toFixed(1);
  $("cmpCards").innerHTML = card(x, rx) +
    `<div id="cmpDelta"><div>${dWin >= 0 ? "+" : ""}${dWin} pts WIN RATE</div><div>${dScore >= 0 ? "+" : ""}${dScore} AVG SCORE</div><div style="font-size:.55em">Y − X</div></div>` +
    card(y, ry);
  const yMap = new Map(ry.perOrder.map(p => [p.key, p]));
  const flips = rx.perOrder.filter(p => yMap.get(p.key) && yMap.get(p.key).mine !== p.mine)
    .sort((p, q) => (yMap.get(q.key).mine ? 1 : 0) - (yMap.get(p.key).mine ? 1 : 0)); // Y gains first
  $("cmpFlips").innerHTML = flips.length
    ? `<table><tr><th>OPPONENT</th><th>ORDER</th><th>BID X</th><th>BID Y</th><th>OPP vs X</th><th>OPP vs Y</th><th>X</th><th>Y</th></tr>` +
      flips.slice(0, flipLimit).map(p => {
        const q = yMap.get(p.key);
        return `<tr class="flipRow" data-opp="${p.opp.id}" data-seed="${p.seed}" data-idx="${(p.e.leg - 1) * 30 + p.e.order - 1}" title="Inspect in Replay"><td>${p.opp.name}</td><td>L${p.e.leg} #${p.e.order} · ${p.e.size}/${p.e.max}</td>
          <td>${p.myBid ?? (p.myReason === "PASS" ? "NO BID" : p.myReason)}</td><td>${q.myBid ?? (q.myReason === "PASS" ? "NO BID" : q.myReason)}</td><td>${p.oppBid ?? (p.oppReason === "PASS" ? "NO BID" : p.oppReason)}</td><td>${q.oppBid ?? (q.oppReason === "PASS" ? "NO BID" : q.oppReason)}</td>
          <td>${p.mine ? "WON +" + p.e.profit : p.oppMine ? "LOST" : "NONE"}</td>
          <td>${q.mine ? "WON +" + q.e.profit : q.oppMine ? "LOST" : "NONE"}</td></tr>`;
      }).join("") + `</table><p class="screenSub flipSummary">${flips.length} / ${rx.perOrder.length} ORDERS FLIPPED · CLICK A ROW = REPLAY</p>`
    : `<p class="screenSub">No order flipped \u2014 the two versions play identically on these seeds.</p>`;
  const moreBtn = $("btnMoreFlips");
  moreBtn.hidden = flips.length <= flipLimit;
  moreBtn.textContent = `SHOW MORE (${Math.min(flipLimit, flips.length)}/${flips.length})`;
  moreBtn.onclick = () => { flipLimit += 12; renderCompare(true); };
  for (const row of $("cmpFlips").querySelectorAll(".flipRow"))
    row.onclick = () => {
      openReplay(runSealedBidDuel(y, botById(row.dataset.opp, customBots), row.dataset.seed));
      replayCursor = +row.dataset.idx; renderReplay(); showScreen("replay");
    };
  $("cmpDev").innerHTML = `<div class="devStrip slim"><span><b>DEV TAB</b> · <span class="mono devCode">decide(state) \u2192 bid | null</span> · no-code builder · duel-log JSON, hash verified \u2713</span></div>`;
}

// Challenge contracts: evaluated live against your workshop bot (or the default
// KESTREL spec) with the real engine, so the checklist is never hard-coded.
function renderContracts() {
  const candidate = customBots[customBots.length - 1] ||
    makeCustomBot({ name: "KESTREL", margin: 2, reserve: 4, passChance: 0.05 });
  const sprint = botById("sprint-v1"), marge = botById("marge-v1"), taktik = botById("taktik-v1");
  const duelVs = (opp, seed) => runSealedBidDuel(candidate, opp, seed);
  const crunch = duelVs(sprint, "CRUNCH-01");
  const margeDuel = duelVs(marge, "DOCK-419");
  const capLeft = margeDuel.leg1[29].capacityAfter[0] + margeDuel.leg2[29].capacityAfter[1];
  const mirror = duelVs(taktik, "MIRROR-99");
  let razorWin = false;
  for (const seed of LEAGUE_SEEDS) {
    const log = duelVs(sprint, seed);
    if (Math.abs(log.totalA - log.totalB) === 1 && log.totalA > log.totalB) razorWin = true;
  }
  const rows = [
    [`Beat SPRINT on CRUNCH-01 (${candidate.name} ${crunch.totalA}\u2013${crunch.totalB})`, crunch.totalA > crunch.totalB],
    [`Beat MARGE on DOCK-419 without wasting capacity (${margeDuel.totalA}\u2013${margeDuel.totalB}, cap left ${capLeft})`,
      margeDuel.totalA > margeDuel.totalB && capLeft <= 6],
    [`Win a duel by 1 point vs SPRINT (12 seeds)`, razorWin],
    [`Beat TAKTIK on MIRROR-99, tie priority (${mirror.totalA}\u2013${mirror.totalB})`, mirror.totalA > mirror.totalB],
  ];
  $("contracts").innerHTML = rows.map(([label, ok]) =>
    `<li>${ok ? "\u2713" : "\u25cb"} ${label}</li>`).join("") +
    `<li class="contractNote">Checked live for ${candidate.name} \u2014 tune the sliders, add the bot, re-open DEV.</li>`;
}

// ---------- screens ----------
function setPlaque(leftLabel, leftValue, rightLabel, rightValue) {
  $("seedPlaque").innerHTML =
    `<span>${leftLabel} <b>${leftValue}</b></span><span aria-hidden="true">\u00b7</span><span>${rightLabel} <b>${rightValue}</b></span>`;
}
function showScreen(name) {
  if (name === "arena" || name === "replay")
    setPlaque("SEED", duel.seed, "HASH", duel.hash.slice(0, 8));
  else if (name === "league") setPlaque("LEAGUE", "12 SEEDS", "DUELS / BOT", "36");
  else if (name === "compare") setPlaque("SEEDS", "12", "OPPS", "3");
  else if (name === "dev") setPlaque("BOT API", "decide(state)", "LOG", "JSON + HASH");
  for (const s of document.querySelectorAll(".screen")) s.classList.toggle("active", s.id === "screen-" + name);
  for (const t of document.querySelectorAll("#tabs .tab")) t.classList.toggle("active", t.dataset.screen === name);
  $("titleOverlay").classList.add("hidden");
  if (name === "league") renderLeague();
  if (name === "compare") renderCompare();
  if (name === "replay" && !replayDuel) openReplay();
  if (name === "dev") renderContracts();
  sfx.click();
}
for (const t of document.querySelectorAll("#tabs .tab")) t.onclick = () => showScreen(t.dataset.screen);
for (const j of document.querySelectorAll(".jump")) j.onclick = () => showScreen(j.dataset.screen);
$("btnEnter").onclick = () => { $("titleOverlay").classList.add("hidden"); sfx.win(); };

// ---------- wiring ----------
for (const id of ["selA", "selB", "replayA", "replayB"]) botOptions($(id));
botOptions($("cmpX"), true); botOptions($("cmpY"), true);
$("selA").value = "sprint-v1"; $("selB").value = "taktik-v1";
$("replayA").value = "sprint-v1"; $("replayB").value = "taktik-v1";
$("cmpX").value = "taktik-v1"; $("cmpY").value = "taktik-v2";
$("btnNewDuel").onclick = newDuel;
$("selA").onchange = newDuel; $("selB").onchange = newDuel;
$("btnRandomSeed").onclick = () => {
  $("seedInput").value = "DOCK-" + Math.floor(100 + Math.random() * 900);
  newDuel();
};
$("btnCrack").onclick = crack;
$("btnFwd").onclick = () => { stopPlay(); stepFwd(); };
$("btnBack").onclick = () => { stopPlay(); stepBack(); };
$("btnStart").onclick = () => { stopPlay(); cursor = 0; revealed = false; renderArena(); };
$("btnLeg2").onclick = () => { stopPlay(); cursor = cursor >= 30 ? 0 : 30; revealed = false; prediction = null; renderArena(); };
$("btnPivot").onclick = () => {
  stopPlay();
  const entries = allEntries(duel);
  for (let i = cursor + 1; i < 60; i++)
    if (entries[i].razor || entries[i].tie) { cursor = i; revealed = !dispatcher; prediction = null; renderArena(); return; }
  cursor = 59; revealed = true; renderArena();
};
$("btnPlay").onclick = togglePlay;
$("selSpeed").onchange = () => { if (playing) { stopPlay(); togglePlay(); } };
for (const btn of [$("predA"), $("predB")]) btn.onclick = () => {
  if (revealed) return;
  prediction = btn.dataset.bot;
  renderArena();
  $("whyLine").textContent = `You predict ${btn.textContent.replace(" WINS", "")} takes this order. CRACK!`;
};
$("btnDispatcher").onclick = () => {
  dispatcher = !dispatcher;
  $("btnDispatcher").textContent = dispatcher ? "DISPATCHER ON" : "DISPATCHER";
  $("btnDispatcher").setAttribute("aria-pressed", String(dispatcher));
  $("btnDispatcher").classList.toggle("strong", dispatcher);
  if (dispatcher) stopPlay();
  renderArena();
};
$("btnFinalNew").onclick = () => { $("finalOverlay").hidden = true; newDuel(); };
$("btnFinalClose").onclick = () => { $("finalOverlay").hidden = true; };
$("btnFinalReplay").onclick = () => {
  $("finalOverlay").hidden = true;
  openReplay(duel); showScreen("replay");
};
$("btnOpenReplay").onclick = () => openReplay();
$("btnReplayExport").onclick = () => {
  $("logText").value = exportDuelLogJson(replayDuel);
  $("logMsg").textContent = `Exported seed ${replayDuel.seed}, hash ${replayDuel.hash} — verify on import.`;
  showScreen("dev");
};
$("repBack").onclick = () => { replayCursor = Math.max(0, replayCursor - 1); renderReplay(); };
$("repFwd").onclick = () => { replayCursor = Math.min(59, replayCursor + 1); renderReplay(); };
$("repScrub").oninput = e => { replayCursor = +e.target.value; renderReplay(); };
$("btnCompare").onclick = renderCompare;
$("cmpX").onchange = renderCompare; $("cmpY").onchange = renderCompare;

// dev: custom bot + log export/import
const syncCustomLabels = () => {
  $("customMarginVal").textContent = $("customMargin").value;
  $("customReserveVal").textContent = $("customReserve").value;
  $("customPassVal").textContent = Math.round($("customPass").value * 100) + "%";
};
for (const id of ["customMargin", "customReserve", "customPass"]) $(id).oninput = syncCustomLabels;
syncCustomLabels();
$("btnCustomBot").onclick = () => {
  const spec = {
    name: $("customName").value.trim() || "KESTREL",
    margin: +$("customMargin").value, reserve: +$("customReserve").value,
    passChance: +$("customPass").value,
  };
  const bot = makeCustomBot(spec);
  const existing = customBots.findIndex(b => b.id === bot.id);
  if (existing >= 0) customBots[existing] = bot; else customBots.push(bot);
  try {
    const saved = JSON.parse(localStorage.getItem("sealed-cargo-bots") || "[]")
      .filter(c => makeCustomBot(c).id !== bot.id);
    saved.push(spec);
    localStorage.setItem("sealed-cargo-bots", JSON.stringify(saved));
  } catch { /* storage unavailable */ }
  for (const id of ["selA", "selB", "replayA", "replayB"]) botOptions($(id));
  botOptions($("cmpX"), true); botOptions($("cmpY"), true);
  $("selB").value = bot.id;
  $("customMsg").textContent = existing >= 0
    ? `${bot.name} updated (same name replaces the old build) — it is Bot B in the Arena, streak reset.`
    : `${bot.name} added — it is now Bot B in the Arena, streak reset.`;
  newDuel(); sfx.win();
};
$("btnExportLog").onclick = () => {
  $("logText").value = exportDuelLogJson(duel);
  $("logMsg").textContent = `Exported seed ${duel.seed}, hash ${duel.hash}. Copy it anywhere; import verifies the hash.`;
};
$("btnImportLog").onclick = () => {
  try {
    const log = importDuelLogJson($("logText").value);
    const known = id => [...ALL_BOT_VERSIONS, ...customBots].find(b => b.id === id);
    const ka = known(log.botA), kb = known(log.botB);
    if (ka && kb) {
      const rerun = runSealedBidDuel(ka, kb, log.seed);
      if (rerun.hash !== log.hash)
        throw new Error(`log does not reproduce from seed ${log.seed} with ${log.botA} vs ${log.botB} (recomputed ${rerun.hash.slice(0, 8)})`);
    }
    $("logMsg").textContent = `Hash verified ✓${ka && kb ? " and re-run from seed matches" : ""} · seed ${log.seed}, ${log.botA} ${log.totalA}–${log.totalB} ${log.botB}. Opened in Replay.`;
    openReplay(log);
    showScreen("replay");
  } catch (err) {
    $("logMsg").textContent = "Import failed: " + err.message;
  }
};
document.addEventListener("keydown", e => {
  if (!$("screen-arena").classList.contains("active")) return;
  if (e.code === "Space") { e.preventDefault(); togglePlay(); }
  if (e.code === "ArrowRight") stepFwd();
  if (e.code === "ArrowLeft") stepBack();
});

// screenshot / deep-link states: ?shot=arena|replay|league|compare|dev&seed=...
const params = new URLSearchParams(location.search);
if (params.get("seed")) { $("seedInput").value = params.get("seed"); $("replaySeed").value = params.get("seed"); }
newDuel();
const shot = params.get("shot");
if (shot) {
  $("titleOverlay").classList.add("hidden");
  if (shot === "arena") {
    // mid-duel cover: leg 1, order 14, cracked
    cursor = 50; revealed = true; renderArena(); // leg 2, order 21: 16-16 tie
  } else if (shot === "replay") {
    showScreen("replay"); replayCursor = 50; renderReplay();
  } else if (["league", "compare", "dev"].includes(shot)) {
    showScreen(shot);
  }
}
