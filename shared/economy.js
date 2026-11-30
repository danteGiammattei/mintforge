/* ══════════════════════════════════════════════════════════════════════
 *  economy — the rules, as pure functions
 *  ────────────────────────────────────────────────────────────────────
 *  Everything here takes its randomness as an argument (`rand`, a
 *  function returning [0,1)), so the server can hand it real entropy,
 *  the tests a fixed sequence and the simulator a seeded stream — and
 *  all three run exactly the rules the players get.
 *
 *  The numbers are in tuning.js. This file is only their meaning.
 * ══════════════════════════════════════════════════════════════════════ */

import {
  FAVOUR_PER_RARITY, STREAK, METAL_SETS, CHESTS, COIN_METAL_BY_CHEST, COIN_RARITY,
  SHINY_CHANCE, XP, GAMBLE, GIFTS, FORGE, SCRIBE, DAILY, ENGRAVE, CABINET_SCORE, MATERIAL, ASTRAL, RESTRIKE,
} from "./tuning.js";
import { SEASONS } from "./events.js";

export const MAX_METAL = 10;
export const MAX_RARITY = 5;
export const MAX_CHEST = CHESTS.cost.length - 1;

export const levelOf = xp => Math.floor(Math.sqrt(Math.max(0, xp) / XP.perLevel)) + 1;

/* Pick an index from a list of weights with one roll. */
export function weighted(weights, roll) {
  const tot = weights.reduce((s, w) => s + w, 0);
  let r = roll * tot;
  for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r < 0) return i; }
  return weights.length - 1;
}

/* ─── the door ────────────────────────────────────────────────────── */

/* The highest tier he will hand this player yet (CHESTS.opensAt). */
export const topChestFor = chestsGiven => CHESTS.opensAt.reduce((top, at, t) => (chestsGiven >= at ? t : top), 0);

export function chestTierWeights(chestsGiven) {
  if (chestsGiven < CHESTS.alwaysWooden) return CHESTS.cost.map((_, i) => (i ? 0 : 1));
  const k = Math.min(1, Math.max(0, chestsGiven / CHESTS.trustChests)), top = topChestFor(chestsGiven);
  // the odds slide with trust; a tier not yet open has none at all
  return CHESTS.early.map((w, i) => (i > top ? 0 : w + (CHESTS.late[i] - w) * k));
}

/* A pot is { favour, tier, cost, best, chests }. cost === 0 means he has
 * not yet decided what he is holding. */
export function primePot(pot, rand) {
  if (pot.cost > 0) return pot;
  const tier = weighted(chestTierWeights(pot.chests), rand());
  return { ...pot, tier, cost: CHESTS.cost[tier] };
}

/* One scroll goes in. Returns the new pot and the tier of the chest he
 * hands over, or null. At most one chest per offering: a rich scroll's
 * overpayment stays in the pot and shortens the next wait instead. */
export function offerScroll(pot0, rarity, rand, mul = 1) {
  let pot = primePot(pot0, rand);
  pot = { ...pot, favour: pot.favour + Math.round(FAVOUR_PER_RARITY[rarity] * mul), best: Math.max(pot.best, rarity) };
  if (pot.favour < pot.cost) return { pot, chest: null };

  let tier = pot.tier;
  if (pot.best >= CHESTS.impressFrom && rand() < CHESTS.impressChance[pot.best]) tier = Math.min(topChestFor(pot.chests), tier + 1);   // never past what he would hand them yet
  pot = primePot({ favour: pot.favour - pot.cost, tier: 0, cost: 0, best: 0, chests: pot.chests + 1 }, rand);
  return { pot, chest: tier };
}

/* Which metals' sets are complete: by the journal ({ c: { "metal:rarity":
 * n } }), and by the coins held now, as "metal:rarity" strings. The
 * journal only began on 12 November 2026 and was never backfilled, so a
 * coin found before then counts by being held. */
export function setsDone(journal, held = []) {
  const c = (journal && journal.c) || {}, have = new Set(held), out = [];
  for (let m = 0; m < METAL_SETS.metals; m++) if ([0, 1, 2, 3, 4, 5].every(r => (c[`${m}:${r}`] | 0) > 0 || have.has(`${m}:${r}`))) out.push(m);
  return out;
}

/* A player's record, for their profile: all-time counts from their stats
 * (server/game.js bumps them; migration 030 filled in the duels, and an
 * estimate of chests opened, for what came before they were kept). */
export function profileRecord(stats = {}) {
  const n = k => Math.max(0, Number(stats[k]) || 0);
  return [
    ["SCROLLS DRAWN", n("sealed")],
    ["SCROLLS GIVEN", n("offered")],
    ["CHESTS EARNED", n("chests")],
    ["CHESTS OPENED", n("opened")],
    ["COINS BRUSHED", n("brushed")],
    ["COINS FUSED",   n("fused")],
    ["WHEEL SPINS",   n("gambles")],
    ["DUELS WON",     `${n("duelsWon")} / ${n("duels")}`],
  ];
}

/* The streak after a scroll of `rarity`, given the run so far (`streak`
 * scrolls of `tier`), and what it multiplies by. A run is of one tier. */
export function streakAfter(streak, rarity, tier) {
  if (rarity < STREAK.from) return { streak: 0, tier: null, mul: 1 };
  const n = rarity === tier ? (streak || 0) + 1 : 1;
  return { streak: n, tier: rarity, mul: n >= STREAK.at ? STREAK.mul : 1 };
}

/* His posture, 0..leanSteps. Deliberately coarse: the client is told this
 * and nothing finer, so the price cannot be read off the wire. */
export function leanOf(pot) {
  if (!pot.cost) return 0;
  return Math.max(0, Math.min(CHESTS.leanSteps, Math.floor(CHESTS.leanSteps * pot.favour / pot.cost)));
}

/* ─── the chest ───────────────────────────────────────────────────── */

export function coinRarityWeights(tier) {
  const lean = 1 + tier * COIN_RARITY.leanPerTier;
  return COIN_RARITY.base.map((w, r) => w * Math.pow(lean, r));
}

export function rollCoin(tier, rand) {
  const metalIdx = weighted(COIN_METAL_BY_CHEST[tier] || COIN_METAL_BY_CHEST[0], rand());
  const rarity   = weighted(coinRarityWeights(tier), rand());
  const shiny    = rand() < SHINY_CHANCE;
  const seed     = Math.floor(rand() * 4294967296) >>> 0;
  // rolled last, so the rolls before it are as they always were
  const material = rand() < MATERIAL.chance ? MATERIAL.byTier[metalIdx] || null : null;
  return { metalIdx, rarity, shiny, seed, material };
}

/* ─── experience ──────────────────────────────────────────────────── */

export const xpForSeal  = rarity => XP.seal.base + XP.seal.perRarity * rarity;
export const xpForOffer = rarity => XP.offer.base + XP.offer.perRarity * rarity;
export const xpForBrush = coin =>
  XP.brush.base + XP.brush.perRarity * (coin.rarity || 0) + XP.brush.perMetal * coin.metalIdx + (coin.shiny ? XP.brush.shiny : 0);

/* ─── the forge ───────────────────────────────────────────────────── */

/* What one strike costs, from the coin's sale value before any shine. */
export const restrikeCost = plainValue => Math.max(RESTRIKE.minCost, Math.ceil(plainValue * RESTRIKE.costMul));
export const forgeCost = plainValue => Math.max(FORGE.minCost, Math.round(plainValue * FORGE.costMul));

/* ─── the tavern ──────────────────────────────────────────────────────
 * Each returns what happens to the stake in terms the server can apply:
 *   lose  indices of staked coins that are destroyed
 *   make  metal tiers of the coins minted in return                   */

export function resolveToss(metal, rand) {
  const won = rand() < GAMBLE.toss.win;
  return { won, lose: [0], make: won ? [Math.min(MAX_METAL, metal + 1)] : [], outcome: won ? "up1" : "lose" };
}

const makeFor = (outcome, metal) => ({
  lose:    [],
  same:    [metal],
  up1:     [Math.min(MAX_METAL, metal + 1)],
  x2:      [metal, metal],
  up2:     [Math.min(MAX_METAL, metal + 2)],
  jackpot: [MAX_METAL],
}[outcome]);

export function resolveRoulette(metal, rand) {
  const sector = weighted(GAMBLE.roulette.map(s => s.weight), rand());
  const outcome = GAMBLE.roulette[sector].outcome;
  return { won: outcome !== "lose", lose: [0], make: makeFor(outcome, metal), outcome, sector };
}

/* The path is the board: one left-or-right per row, and the slot is how
 * many rights. The client replays the path it is given. */
export function resolvePlinko(metal, rand) {
  const path = Array.from({ length: GAMBLE.plinko.rows }, () => (rand() < 0.5 ? 0 : 1));
  const slot = path.reduce((a, b) => a + b, 0);
  const outcome = GAMBLE.plinko.slots[slot];
  return { won: outcome !== "lose", lose: [0], make: makeFor(outcome, metal), outcome, slot, path };
}

/* Each slot's chance: C(rows, k) / 2^rows. */
export function plinkoOdds() {
  const n = GAMBLE.plinko.rows, out = [];
  let c = 1;
  for (let k = 0; k <= n; k++) { out.push(c / 2 ** n); c = c * (n - k) / (k + 1); }
  return out;
}

/* ─── gifts ───────────────────────────────────────────────────────────
 * The first gift not yet given whose every condition is met. */
export function nextGift(stats, level, given, journal = {}) {
  const have = new Set(given), j = journalCounts(journal);
  for (const g of GIFTS) {
    if (have.has(g.id)) continue;
    let ok = true;
    for (const [k, min] of Object.entries(g.when)) {
      const v = k === "level" ? level : k === "kinds" ? j.kinds : k === "found" ? j.found : (stats[k] || 0);
      if (v < min) { ok = false; break; }
    }
    if (ok) return g;
  }
  return null;
}

/* How far the journal has got: kinds found, and the rarest rarity found
 * (-1 for none). `journal` is the stored { c: { "metal:rarity": n } }. */
export function journalCounts(journal) {
  let kinds = 0, found = -1;
  for (const [k, n] of Object.entries(journal?.c || {})) {
    if (!(n > 0)) continue;
    kinds++;
    found = Math.max(found, Number(k.split(":")[1]) || 0);
  }
  return { kinds, found };
}
export const LEDGER_MARKS = GIFTS.filter(g => g.when.kinds).map(g => g.when.kinds).sort((a, b) => a - b);

/* ─── the desk ────────────────────────────────────────────────────── */
export const wellOf = level => SCRIBE.wells[Math.max(0, Math.min(SCRIBE.wells.length - 1, level | 0))];
export const inkFor = level => wellOf(level).ink;

/* ─── the daily visit ─────────────────────────────────────────────────
 * Days are the player's calendar days: `tz` is their offset east of UTC
 * in minutes (Brisbane is +600), sent by their device. daily is
 * { at, day, tz, streak } as stored; an older { at, streak } still works. */
export const clampTz = tz => (Number.isFinite(+tz) ? Math.max(-840, Math.min(840, Math.round(+tz))) : 0);
export const localDay = (t, tz) => Math.floor((t + clampTz(tz) * 60e3) / 86400e3);
const lastDayOf = (daily, tz) => (daily?.day ?? (daily?.at ? localDay(daily.at, daily.tz ?? tz) : -Infinity));

export function dailyGift(daily, now, tz = 0) {
  const at = daily?.at || 0, day = localDay(now, tz), last = lastDayOf(daily, tz);
  if (at && (day <= last || now - at < DAILY.minGapMs)) return null;
  const streak = at && day === last + 1 ? (daily.streak || 0) + 1 : 1;
  const reward = streak % DAILY.chestEvery === 0
    ? { type: "chest", tier: DAILY.chestTier }
    : { type: "marks", n: DAILY.marks[Math.min(DAILY.marks.length - 1, (streak - 1) % DAILY.chestEvery)] };
  return { reward, daily: { at: now, day, tz: clampTz(tz), streak } };
}
/* The streak as it stands: still alive today or tomorrow, else gone. */
export function dailyStreak(daily, now, tz = 0) {
  return daily?.at && localDay(now, tz) <= lastDayOf(daily, tz) + 1 ? daily.streak || 0 : 0;
}
/* How long until the next one can be had. */
export function dailyWait(daily, now, tz = 0) {
  if (!daily?.at || dailyGift(daily, now, tz)) return 0;
  const midnight = (localDay(now, tz) + 1) * 86400e3 - clampTz(tz) * 60e3;
  return Math.max(midnight - now, daily.at + DAILY.minGapMs - now);
}

/* ─── names ───────────────────────────────────────────────────────────
 * What may be engraved: letters, digits, spaces, apostrophes, hyphens.
 * Returns the cleaned name, "" to clear, or null if it will not do. */
export function cleanName(raw) {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) return "";
  if (name.length > ENGRAVE.maxLength || !/^[A-Za-z0-9 '-]+$/.test(name)) return null;
  return name.toUpperCase();
}

/* Words the engraver will not cut. Checked after undoing the usual
 * disguises (4 for A, spaces between letters). STEMS match anywhere in
 * the name; WORDS only as a whole word, so "PEACOCK" and "ASSASSIN"
 * pass. Deliberately short: it is a backstop, not a moderation system. */
const STEMS = ["FUCK", "CUNT", "NIGG", "FAGG", "RETARD", "WHORE", "RAPIST", "NAZI", "HITLER", "PEDO", "PAEDO", "SHIT", "BITCH", "WANK", "DILDO", "PENIS", "VAGINA", "CUM", "SPERM"];
const WORDS = ["ASS", "ARSE", "COCK", "DICK", "TIT", "TITS", "FAG", "SLUT", "KIKE", "SPIC", "CHINK", "COON", "TWAT", "PRICK", "PUSSY", "BOOB", "BOOBS", "RAPE", "SEX", "KKK", "NIGA"];
const UNLEET = { 0: "O", 1: "I", 3: "E", 4: "A", 5: "S", 7: "T", 8: "B", 9: "G" };
const FALSE_HITS = ["CUMBER", "SCUM", "CIRCUM", "CUMUL", "DOCUMENT", "ACCUM", "CUMIN", "SHITAKE"];
export function nameAllowed(name) {
  const clean = String(name).toUpperCase().replace(/[0-9]/g, d => UNLEET[d] || d).replace(/['-]/g, "");
  const joined = clean.replace(/ /g, "");
  let scan = joined;
  for (const ok of FALSE_HITS) scan = scan.split(ok).join("_");
  if (STEMS.some(w => scan.includes(w))) return false;
  const words = clean.split(" ").filter(Boolean);
  // single letters spaced out ("F U C K") are read as one word
  const spaced = words.every(w => w.length === 1) ? [joined] : [];
  return ![...words, ...spaced, joined].some(w => WORDS.includes(w));
}

/* ─── the cabinet's score ─────────────────────────────────────────── */

/* One coin's points; `coin` is { metalIdx, rarity, shiny, season }. */
export function cabinetPoints(coin) {
  const S = CABINET_SCORE, r = Math.max(0, Math.min(MAX_RARITY, coin?.rarity ?? 0));
  const season = SEASONS[coin?.season]?.cabinetMul || 1;
  return Math.round(S.rarity[r] * (1 + S.perMetal * (coin?.metalIdx || 0)) * (coin?.shiny ? S.shiny : 1) * season);
}

/* The cabinet's score (its first six coins; gaps count nothing), its
 * grade, and the score the next grade needs (null at the top). */
export function cabinetScore(coins) {
  const S = CABINET_SCORE;
  const score = (coins || []).slice(0, S.slots).reduce((s, c) => s + (c ? cabinetPoints(c) : 0), 0);
  let g = 0;
  while (g + 1 < S.grades.length && score >= S.grades[g + 1][0]) g++;
  return { score, grade: S.grades[g][1], rank: g, from: S.grades[g][0], next: S.grades[g + 1]?.[0] ?? null };
}

/* ─── astral signs ────────────────────────────────────────────────── */

/* A coin about to be made, given the signs its owner already holds: an
 * astral coin takes a sign they lack, or, if they hold all twelve, it
 * comes as the tier below. Anything else passes untouched. */
export function placeAstral(coin, held, rand) {
  if (coin.metalIdx !== ASTRAL.metal) return { ...coin, sign: null };
  const free = ASTRAL.signs.map((_, i) => i).filter(i => !held.has(i));
  if (!free.length) return { ...coin, metalIdx: ASTRAL.instead, sign: null, material: MATERIAL.byTier[ASTRAL.instead] && coin.material ? coin.material : null };
  return { ...coin, sign: free[Math.floor(rand() * free.length)] };
}
