import { test } from "node:test";
import { EVENTS, SEASONS, eventOn, RELICS } from "../shared/events.js";
import assert from "node:assert/strict";
import { makeDb, seeded, scripted } from "./d1.js";
import { world, driver, circle, line, scribble } from "./helpers.js";
import { login, register, getAuth, hashPin } from "../server/auth.js";
import { act } from "../server/game.js";
import { loadState, patchCosmetics } from "../server/state.js";
import { readFileSync } from "node:fs";
import { AUTH, SCRIBE, CHESTS, FAVOUR_PER_RARITY, GIFTS, FORGE, SHINY_VALUE_MUL, ENGRAVE, DAILY, GAMBLE } from "../shared/tuning.js";
import { forgeCost, plinkoOdds } from "../shared/economy.js";
import { TITLES, TITLE_RENAMES, PREMIUM_TITLES } from "../src/lib/data.js";
import { TRAITS } from "../shared/sigil.js";
import { coinValue, mkCoin } from "../src/lib/coin.js";
import { onRequestPost as vaultPost } from "../functions/api/vault/index.js";
import { onRequestPost as actPost } from "../functions/api/act.js";
import { STALL } from "../shared/tuning.js";

const refuses = (p, status) => assert.rejects(p, e => (assert.equal(e.status, status, e.message), true));
const post = (token, body) => new Request("http://x/api", {
  method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });

/* ─── schema ──────────────────────────────────────────────────────── */

test("migrations 009 and 011 to 029 bring the pre-rebuild schema to schema.sql exactly", async () => {
  const db = makeDb(["tests/fixtures/schema_pre009.sql", "migrations/009_grassroots.sql", "migrations/011_journal_names_wells.sql", "migrations/012_tidy_and_seal_log.sql", "migrations/013_war.sql", "migrations/014_war_picks.sql", "migrations/015_materials.sql", "migrations/016_astral_signs.sql", "migrations/017_new_ladder.sql", "migrations/018_stall.sql", "migrations/019_sign_bonus.sql", "migrations/020_tomes.sql", "migrations/021_long_night.sql", "migrations/022_magi.sql", "migrations/023_auction.sql", "migrations/024_secret_titles.sql", "migrations/025_seven_chests.sql", "migrations/026_star_touched_fifty.sql", "migrations/027_notice_board.sql", "migrations/028_luck_of_a_thousand_lifetimes.sql", "migrations/029_leaderboards.sql"]);
  const fresh = makeDb();
  const cols = (d, t) => d.raw.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name).sort();
  const tables = d => d.raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map(r => r.name);
  const indexes = d => d.raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name`).all().map(r => r.name);
  assert.deepEqual(tables(db), tables(fresh));
  assert.deepEqual(indexes(db), indexes(fresh));
  for (const t of tables(fresh)) assert.deepEqual(cols(db, t), cols(fresh, t), `${t} matches schema.sql`);
});

test("schema.sql has every table the code reads", () => {
  const db = makeDb();
  const have = new Set(db.raw.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map(r => r.name));
  for (const t of ["players", "player_state", "coins", "sessions", "friends", "scrolls", "chests", "action_log", "login_attempts", "seal_log", "war_tables", "stall_buys"]) {
    assert.ok(have.has(t), `missing table ${t}`);
  }
});

/* ─── accounts ────────────────────────────────────────────────────── */

test("register then login; a wrong PIN is refused", async () => {
  const { db } = await world("alice", 1000);
  assert.equal((await login(db, { username: "ALICE", pin: "4821", ip: "9.9.9.9", now: 2000 })).status, 200);
  assert.equal((await login(db, { username: "alice", pin: "0000", ip: "9.9.9.9", now: 2000 })).status, 401);
  assert.equal((await register(db, { username: "alice", pin: "1234", ip: "9.9.9.9", now: 2000 })).status, 409);
});

test("guessing a PIN locks the username and backs off exponentially", async () => {
  const { db } = await world("bob", 1000);
  let now = 5000, r;
  for (let i = 0; i < AUTH.userFreeFails - 1; i++) {
    r = await login(db, { username: "bob", pin: "0000", ip: "2.2.2.2", now });
    assert.equal(r.status, 401);
  }
  r = await login(db, { username: "bob", pin: "0000", ip: "2.2.2.2", now });
  assert.equal(r.status, 429);
  assert.equal(r.body.retryAfter, AUTH.userLockBaseMs / 1000);
  // even the right PIN waits, and from any address
  assert.equal((await login(db, { username: "bob", pin: "4821", ip: "3.3.3.3", now: now + 1000 })).status, 429);
  // after the lock, one more miss doubles it
  now += AUTH.userLockBaseMs + 1;
  r = await login(db, { username: "bob", pin: "0000", ip: "2.2.2.2", now });
  assert.equal(r.body.retryAfter, AUTH.userLockBaseMs * 2 / 1000);
  // and the right PIN, once the lock lapses, clears the slate
  now += AUTH.userLockBaseMs * 2 + 1;
  assert.equal((await login(db, { username: "bob", pin: "4821", ip: "2.2.2.2", now })).status, 200);
  assert.equal((await login(db, { username: "bob", pin: "0000", ip: "2.2.2.2", now })).status, 401);
});

test("one address trying many usernames is locked out", async () => {
  const { db } = await world("carol", 1000);
  let r;
  for (let i = 0; i < AUTH.ipFreeFails; i++) r = await login(db, { username: "nobody" + i, pin: "0000", ip: "6.6.6.6", now: 7000 });
  assert.equal(r.status, 429);
  assert.equal((await login(db, { username: "carol", pin: "4821", ip: "6.6.6.6", now: 7001 })).status, 429);
  assert.equal((await login(db, { username: "carol", pin: "4821", ip: "7.7.7.7", now: 7001 })).status, 200);
});

test("an old 10k-round hash is upgraded on the next good login", async () => {
  const db = makeDb();
  const hash = await hashPin("4821", "legacysalt", 10000);
  db.raw.prepare(`INSERT INTO players (username, password_hash, password_salt, created_at, last_seen_at) VALUES ('old', ?, 'legacysalt', 1, 1)`).run(hash);
  db.raw.prepare(`INSERT INTO player_state (player_id) VALUES (1)`).run();
  assert.equal((await login(db, { username: "old", pin: "4821", ip: "1.1.1.1", now: 100 })).status, 200);
  const row = db.raw.prepare(`SELECT password_hash, password_salt, pin_iter FROM players WHERE id = 1`).get();
  assert.equal(row.pin_iter, AUTH.pbkdf2Iterations);
  assert.equal(row.password_hash, await hashPin("4821", row.password_salt, AUTH.pbkdf2Iterations));
  assert.equal((await login(db, { username: "old", pin: "4821", ip: "1.1.1.1", now: 200 })).status, 200);
});

test("sessions expire when idle and at their maximum age", async () => {
  const { db, token } = await world("dave", 1000);
  const req = new Request("http://x", { headers: { Authorization: `Bearer ${token}` } });
  const env = { DB: db };
  assert.ok(await getAuth(req, env, 1000 + AUTH.sessionIdleMs - 1));
  assert.equal(await getAuth(req, env, 1000 + AUTH.sessionMaxMs + 1), null);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) n FROM sessions`).get().n, 0, "dead session is removed");

  const b = await world("erin", 1000);
  const req2 = new Request("http://x", { headers: { Authorization: `Bearer ${b.token}` } });
  assert.equal(await getAuth(req2, { DB: b.db }, 1000 + AUTH.sessionIdleMs + 1), null);
});

/* ─── seal ────────────────────────────────────────────────────────── */

test("sealing judges the strokes on the server and stores a scroll", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(7));
  const { result, state } = await go("seal", { tome: "primer", page: "salt", strokes: circle() });
  assert.ok(result.scroll.rarity >= 0 && result.scroll.rarity <= 5);
  assert.equal(state.scrolls.length, 1);
  assert.deepEqual(Object.keys(state.scrolls[0]).sort(), ["id", "rarity", "seed"], "no hint or trait leaves the server");
  assert.equal(state.stats.sealed, 1);
  assert.ok(state.xp > 0);
});

test("the client cannot name its own rarity", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(7));
  const a = await go("seal", { tome: "primer", page: "salt", strokes: circle(), rarity: 5, seed: 1, hint: "symmetric" });
  const row = db.raw.prepare(`SELECT rarity FROM scrolls`).get();
  assert.equal(row.rarity, a.result.scroll.rarity);
  // same strokes, same player: the salt has moved, so the seed has too
  const b = await go("seal", { tome: "primer", page: "salt", strokes: circle(80, 90, 30) });
  assert.notEqual(a.result.scroll.seed, b.result.scroll.seed);
});

test("sealing is refused: too soon, malformed, off the sheet, too much ink, satchel full", async () => {
  const { db, pid } = await world();
  const rand = seeded(3);
  await act(db, pid, { action: "seal", tome: "primer", page: "salt", strokes: circle() }, { now: 1e7, rand });
  await refuses(act(db, pid, { action: "seal", tome: "primer", page: "salt", strokes: circle() }, { now: 1e7 + SCRIBE.cooldownMs - 1, rand }), 429);
  const go = driver(db, pid, rand);
  await refuses(go("seal", { tome: "primer", page: "salt", strokes: [] }), 400);
  await refuses(go("seal", { tome: "primer", page: "salt", strokes: [[{ x: 1, y: 1 }]] }), 400);
  await refuses(go("seal", { tome: "primer", page: "salt", strokes: line(0, 0, 400, 10) }), 400);
  const fat = Array.from({ length: 6 }, (_, i) => line(2, 10 + i * 30, 152, 10 + i * 30)[0]);   // 900px of ink
  await refuses(go("seal", { tome: "primer", page: "salt", strokes: fat }), 400);
  for (let i = 1; i < SCRIBE.scrollCap; i++) await go("seal", { tome: "primer", page: "salt", strokes: scribble(rand) });
  await refuses(go("seal", { tome: "primer", page: "salt", strokes: scribble(rand) }), 409);
  assert.equal((await loadState(db, pid)).scrolls.length, SCRIBE.scrollCap);
});

test("a page copied again and again is never 'familiar'", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(11));
  for (let i = 0; i < 6; i++) assert.equal((await go("seal", { tome: "primer", page: "salt", strokes: circle() })).result.familiar, false);
});

test("a seal must name a page of a tome the player has", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(3));
  await refuses(go("seal", { strokes: circle() }), 400);
  await refuses(go("seal", { tome: "primer", page: "nope", strokes: circle() }), 400);
  await refuses(go("seal", { tome: "grimoire", page: "maw", strokes: circle() }), 400);
  db.raw.prepare(`UPDATE player_state SET tomes = '["primer","grimoire"]' WHERE player_id = ?`).run(pid);
  assert.ok((await go("seal", { tome: "grimoire", page: "maw", strokes: circle() })).result.scroll);
});

/* ─── offer ───────────────────────────────────────────────────────── */

function plant(db, pid, rarity, hint = null, id = "s_" + Math.random().toString(36).slice(2)) {
  db.raw.prepare(`INSERT INTO scrolls (id, player_id, rarity, seed, hint, created_at) VALUES (?, ?, ?, 1, ?, 1)`).run(id, pid, rarity, hint);
  return id;
}

test("offering consumes the scroll, fills the pot and releases a chest when it is covered", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, scripted(0));            // first roll 0 → he is holding a wooden chest
  const cost = CHESTS.cost[0];
  let chest = null, n = 0, lastLean = 0;
  while (!chest) {
    const { result } = await go("offer", { scrollId: plant(db, pid, 0) });
    n++; chest = result.chest;
    if (!chest) { assert.ok(result.lean >= lastLean, "he only leans further out"); lastLean = result.lean; }
  }
  assert.equal(n, Math.ceil(cost / FAVOUR_PER_RARITY[0]));
  assert.equal(chest.tier, 0);
  const s = await loadState(db, pid);
  assert.equal(s.scrolls.length, 0);
  assert.equal(s.chests.length, 1);
  assert.equal(s.stats.offered, n);
  assert.ok(!("favour" in s) && !("chestCost" in s) && !("chest_cost" in s), "the price never reaches the client");
});

test("a scroll cannot be offered twice, nor someone else's at all", async () => {
  const a = await world("ann");
  const id = plant(a.db, a.pid, 2);
  const go = driver(a.db, a.pid, seeded(5));
  await go("offer", { scrollId: id });
  await refuses(go("offer", { scrollId: id }), 404);
  const other = await register(a.db, { username: "thief", pin: "1111", ip: "8.8.8.8", now: 5 });
  const id2 = plant(a.db, a.pid, 5);
  await refuses(act(a.db, other.body.player.id, { action: "offer", scrollId: id2 }, { now: 9e9, rand: seeded(1) }), 404);
});

test("he hints only at the trait that lifted the scroll, and never at a plain one", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, () => 0);                // every chance roll succeeds
  const plain = await go("offer", { scrollId: plant(db, pid, 0, null) });
  assert.equal(plain.result.hint, null);
  const lifted = await go("offer", { scrollId: plant(db, pid, 2, "symmetric") });
  assert.equal(lifted.result.hint, TRAITS.symmetric.hint);
  const quiet = driver(db, pid, () => 0.999);         // …and sometimes he keeps it to himself
  assert.equal((await quiet("offer", { scrollId: plant(db, pid, 2, "woven") })).result.hint, null);
});

test("overpayment carries into the next chest", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, scripted(0, 0.99, 0, 0, 0));   // wooden; not impressed; next is wooden too
  const big = await go("offer", { scrollId: plant(db, pid, 4) });   // 20 favour into an 8 pot
  assert.equal(big.result.chest.tier, 0);
  const next = await go("offer", { scrollId: plant(db, pid, 0) });  // 12 carried + 1 ≥ 8
  assert.ok(next.result.chest, "the carried favour pays for the next one");
});

/* ─── gifts ───────────────────────────────────────────────────────── */

test("the first visit brings a free chest, once", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(2));
  const first = await go("visit");
  assert.equal(first.result.gift.type, "chest");
  assert.equal(first.state.chests.length, 1);
  const again = await go("visit");
  assert.equal(again.result.gift, null);
  assert.equal(again.state.chests.length, 1);
});

test("later gifts wait for their conditions", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(2));
  await go("visit");
  db.raw.prepare(`UPDATE player_state SET stats = json_set(stats, '$.offered', 10) WHERE player_id = ?`).run(pid);
  const g = await go("visit");
  assert.deepEqual([g.result.gift.type, g.result.gift.n], ["marks", 40]);
  // a title needs its level as well as its counter
  db.raw.prepare(`UPDATE player_state SET stats = json_set(stats, '$.chests', 99, '$.offered', 9) WHERE player_id = ?`).run(pid);
  assert.equal((await go("visit")).result.gift, null);
  db.raw.prepare(`UPDATE player_state SET xp = 220 * 81 WHERE player_id = ?`).run(pid);   // level 10
  const t = await go("visit");
  assert.deepEqual([t.result.gift.type, t.result.gift.id], ["title", "goldspun"]);
  assert.deepEqual(t.state.ownedTitles, ["goldspun"]);
});

test("every gift names something that exists", async () => {
  const { db, pid } = await world();
  const full = { c: Object.fromEntries(Array.from({ length: 66 }, (_, i) => [`${i % 11}:${(i / 11) | 0}`, 1])) };
  db.raw.prepare(`UPDATE player_state SET xp = 220 * 10000, journal = ?, stats = '{"visits":999,"sealed":999,"offered":999,"chests":999,"brushed":999,"gambles":999}' WHERE player_id = ?`).run(JSON.stringify(full), pid);
  const go = driver(db, pid, seeded(2));
  const got = [];
  for (let i = 0; i < GIFTS.length + 2; i++) { const r = await go("visit"); if (r.result.gift) got.push(r.result.gift.name); }
  assert.equal(got.length, GIFTS.length);
  const s = await loadState(db, pid);
  assert.equal(s.ownedFrames.length, 4);
  // every title but the ones only the stall sells or an event's chest holds
  const eventTitles = EVENTS.map(e => e.title.id);
  assert.equal(s.ownedTitles.length, PREMIUM_TITLES.length - STALL.oddities.filter(o => o.type === "title").length - eventTitles.length - PREMIUM_TITLES.filter(t => t.secret).length);
});

/* ─── chest → coin → vault → marks ────────────────────────────────── */

test("the full loop: chest opens to a dusty coin, brushing moves it to the vault, selling pays its value", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(9));
  const v = await go("visit");
  const chestId = v.state.chests[0].id;
  const o = await go("open", { chestId });
  assert.equal(o.state.chests.length, 0);
  assert.equal(o.state.coins.length, 0, "not in the vault yet");
  assert.equal(o.state.dusty.length, 1);
  await refuses(go("open", { chestId }), 404);
  const coinId = o.result.coin.id;
  await refuses(go("sell", { coinIds: [coinId] }), 409);          // dusty coins cannot be sold
  await refuses(go("gamble", { game: "toss", coinIds: [coinId] }), 409);
  const b = await go("brush", { coinId });
  assert.equal(b.state.dusty.length, 0);
  assert.equal(b.state.coins.length, 1);
  assert.equal(b.state.stats.brushed, 1);
  await refuses(go("brush", { coinId }), 404);
  const c = b.state.coins[0];
  const expect = coinValue(Object.assign(mkCoin(c.seed, 1, c.metalIdx), { shiny: c.shiny, rarity: c.rarity }));
  const s = await go("sell", { coinIds: [coinId, "c_made_up"] });
  assert.equal(s.result.marks, expect);
  assert.equal(s.state.marks, expect);
  assert.equal(s.state.coins.length, 0);
});

test("locked coins are not sold", async () => {
  const { db, pid } = await world();
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at) VALUES ('c1', ?, 5, 2, 0, 1, 0, 1)`).run(pid);
  await refuses(driver(db, pid, seeded(1))("sell", { coinIds: ["c1"] }), 409);
});

/* ─── tavern ──────────────────────────────────────────────────────── */

function coin(db, pid, id, metal, locked = 0) {
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at) VALUES (?, ?, 5, ?, 0, ?, 0, 1)`).run(id, pid, metal, locked);
}

test("coin toss: a win mints the next metal, a loss takes the coin", async () => {
  const { db, pid } = await world();
  coin(db, pid, "a", 2); coin(db, pid, "b", 2);
  const win = await driver(db, pid, scripted(0.1))("gamble", { game: "toss", coinIds: ["a"] });
  assert.equal(win.result.won, true);
  assert.equal(win.result.minted[0].metalIdx, 3);
  const loss = await driver(db, pid, scripted(0.9))("gamble", { game: "toss", coinIds: ["b"] });
  assert.equal(loss.result.won, false);
  assert.deepEqual(loss.state.coins.map(c => c.metalIdx), [3]);
  assert.equal(loss.state.stats.gambles, 2);
});

test("the crucible has left the tavern (fusing lives at the forge now)", async () => {
  const { db, pid } = await world();
  coin(db, pid, "a", 1); coin(db, pid, "b", 1); coin(db, pid, "c", 1);
  await refuses(driver(db, pid, seeded(1))("gamble", { game: "crucible", coinIds: ["a", "b", "c"] }), 400);
});

test("roulette: locked coins cannot be staked, the top metal does not overflow", async () => {
  const { db, pid } = await world();
  coin(db, pid, "locked", 3, 1); coin(db, pid, "top", 10);
  await refuses(driver(db, pid, seeded(1))("gamble", { game: "roulette", coinIds: ["locked"] }), 409);
  const r = await driver(db, pid, scripted(0.95))("gamble", { game: "roulette", coinIds: ["top"] });   // up2
  assert.equal(r.result.outcome, "up2");
  assert.equal(r.result.minted[0].metalIdx, 10);
});

/* ─── retries ─────────────────────────────────────────────────────── */

test("a retried request with the same op id is answered once", async () => {
  const { db, pid } = await world();
  const id = plant(db, pid, 1);
  const body = { action: "offer", scrollId: id, opId: "op_12345678" };
  const a = await act(db, pid, body, { now: 1e7, rand: seeded(4) });
  const b = await act(db, pid, body, { now: 1e7 + 5, rand: seeded(99) });
  assert.deepEqual(b.result, a.result);
  assert.equal(b.replayed, true);
  assert.equal((await loadState(db, pid)).stats.offered, 1);
  // a refused action can be retried under the same id
  const again = { action: "offer", scrollId: "nope", opId: "op_abcdefgh" };
  await refuses(act(db, pid, again, { now: 1e7, rand: seeded(4) }), 404);
  await refuses(act(db, pid, again, { now: 1e7, rand: seeded(4) }), 404);
});

/* ─── cheating ────────────────────────────────────────────────────── */

test("the vault endpoint refuses fabricated coins and balances", async () => {
  const { db, token, pid } = await world();
  const env = { DB: db };
  const fake = { id: "c_fake", seed: 1, metalIdx: 10, rarity: 5, shiny: true };
  for (const body of [{ add: [fake] }, { state: { marks: 999999 } }, { state: { xp: 1e9 } }, { state: { brushLevel: 4 } },
                      { state: { ownedFrames: ["astrarium"] } }, { remove: ["x"] }]) {
    const r = await vaultPost({ request: post(token, body), env });
    assert.equal(r.status, 403, JSON.stringify(body));
  }
  const s = await loadState(db, pid);
  assert.equal(s.coins.length + s.dusty.length, 0);
  assert.equal(s.marks, 0);
  assert.equal(s.xp, 0);
  assert.equal((await vaultPost({ request: post("nottoken", { state: { bio: "x" } }), env })).status, 401);
});

test("the action endpoint takes no values from the client", async () => {
  const { db, token, pid } = await world();
  const env = { DB: db };
  for (const body of [{ action: "mint", coin: {} }, { action: "addMarks", n: 5 }, { action: "__proto__" }, { action: "toString" }, {}]) {
    assert.equal((await actPost({ request: post(token, body), env })).status, 400, JSON.stringify(body));
  }
  // opening a chest you do not have yields nothing
  assert.equal((await actPost({ request: post(token, { action: "open", chestId: "k_fake", tier: 4 }), env })).status, 404);
  assert.equal((await loadState(db, pid)).dusty.length, 0);
});

test("cosmetics: only what you have earned can be worn", async () => {
  const { db, pid } = await world();
  await refuses(patchCosmetics(db, pid, { state: { frame: "astrarium" } }), 403);   // premium, not owned
  await refuses(patchCosmetics(db, pid, { state: { frame: "void" } }), 403);        // level 50
  await refuses(patchCosmetics(db, pid, { state: { selectedTitle: "Eternal Forge" } }), 403);
  await refuses(patchCosmetics(db, pid, { state: { selectedTitle: "Goldspun" } }), 403);
  await patchCosmetics(db, pid, { state: { frame: "stone", selectedTitle: "Novice Scribe", bio: "x".repeat(500), pinnedIds: ["a", null, 7] } });
  const s = await loadState(db, pid);
  assert.equal(s.bio.length, 120);
  assert.deepEqual(s.pinnedIds, ["a", null, null]);
});

/* ─── the forge ───────────────────────────────────────────────────── */

test("a strike costs marks, may shine the coin, and never harms it", async () => {
  const { db, pid } = await world();
  coin(db, pid, "a", 3);                                           // gold, common
  const plain = coinValue(Object.assign(mkCoin(5, 1, 3), { rarity: 0 }));
  const cost = forgeCost(plain);
  await refuses(driver(db, pid, seeded(1))("forge", { coinId: "a" }), 402);       // no marks yet
  db.raw.prepare(`UPDATE player_state SET marks = ? WHERE player_id = ?`).run(cost * 2 + 7, pid);

  const miss = await driver(db, pid, scripted(0.99))("forge", { coinId: "a" });
  assert.deepEqual([miss.result.shiny, miss.result.cost], [false, cost]);
  assert.equal(miss.state.marks, cost + 7);
  assert.equal(miss.state.coins[0].shiny, false);

  const hit = await driver(db, pid, scripted(0.01))("forge", { coinId: "a" });
  assert.equal(hit.result.shiny, true);
  assert.equal(hit.state.marks, 7);
  assert.equal(hit.state.coins[0].shiny, true);
  assert.deepEqual([hit.state.stats.struck, hit.state.stats.shined], [2, 1]);

  await refuses(driver(db, pid, seeded(1))("forge", { coinId: "a" }), 409);       // already shines
  assert.equal((await loadState(db, pid)).marks, 7, "a refused strike costs nothing");
  await refuses(driver(db, pid, seeded(1))("forge", { coinId: "nope" }), 404);
});

test("the forge cannot be run at a profit", () => {
  // expected gain from a strike on a coin worth V is chance × (shiny multiple − 1) × V
  assert.ok(FORGE.shinyChance * (SHINY_VALUE_MUL - 1) < FORGE.costMul);
  for (const v of [1, 50, 199, 200, 5000, 90000]) {
    assert.ok(forgeCost(v) >= FORGE.minCost);
    assert.ok(forgeCost(v) > FORGE.shinyChance * (SHINY_VALUE_MUL - 1) * v, `value ${v}`);
  }
});

/* ─── titles ──────────────────────────────────────────────────────── */

test("old titles read as their new names, everywhere a title is read", async () => {
  const { db, pid } = await world("oldhand");
  assert.equal((await loadState(db, pid)).selectedTitle, "Novice Scribe");
  for (const [old, now] of Object.entries(TITLE_RENAMES)) {
    db.raw.prepare(`UPDATE player_state SET selected_title = ? WHERE player_id = ?`).run(old, pid);
    assert.equal((await loadState(db, pid)).selectedTitle, now);
    assert.ok(!TITLES.includes(old), `${old} is retired`);
  }
  // no title, old or new, still speaks of the game that was removed
  const all = [...TITLES, ...PREMIUM_TITLES.map(t => t.label)].join(" ");
  assert.ok(!/dig|hunt|reaper|tarot|shovel|pick|ore\b|smith|seeker/i.test(all), all);
});

test("migration 010 rewrites stored titles and can be run twice", async () => {
  const { db, pid } = await world("mig");
  db.raw.prepare(`UPDATE player_state SET selected_title = 'Bronzesmith' WHERE player_id = ?`).run(pid);
  const sql = readFileSync(new URL("../migrations/010_retheme_titles.sql", import.meta.url), "utf8");
  db.raw.exec(sql); db.raw.exec(sql);
  assert.equal(db.raw.prepare(`SELECT selected_title t FROM player_state WHERE player_id = ?`).get(pid).t, "Sigil-Wright");
});

test("offering several scrolls at once is the same as offering them in turn", async () => {
  const a = await world("one"), b = await world("many");
  const rar = [0, 2, 1, 4, 0, 3];
  const idsA = rar.map(r => plant(a.db, a.pid, r, "closed")), idsB = rar.map(r => plant(b.db, b.pid, r, "closed"));
  const goA = driver(a.db, a.pid, seeded(77));
  let chestsA = 0;
  // a handful goes over plainest first (ties in the order given)
  const inTurn = idsA.map((id, i) => [rar[i], i, id]).sort((p, q) => p[0] - q[0] || p[1] - q[1]).map(p => p[2]);
  for (const id of inTurn) { const r = await goA("offer", { scrollId: id }); chestsA += r.result.chests.length; }
  const all = await driver(b.db, b.pid, seeded(77))("offer", { scrollIds: [...idsB, idsB[0], "s_not_mine"] });
  assert.equal(all.result.offered, rar.length);
  assert.equal(all.result.chests.length, chestsA);
  const sa = await loadState(a.db, a.pid), sb = all.state;
  const tiers = st => st.chests.map(c => c.tier).sort();     // chests from one handful share a timestamp
  assert.deepEqual([sb.xp, sb.lean, tiers(sb), sb.stats.offered], [sa.xp, sa.lean, tiers(sa), sa.stats.offered]);
  assert.equal(sb.scrolls.length, 0);
  await refuses(driver(b.db, b.pid, seeded(1))("offer", { scrollIds: [] }), 400);
});

/* ─── journal, names, wells, the daily visit ──────────────────────── */

test("the journal remembers kinds of coin after they are sold, and counts what was held before it existed", async () => {
  const { db, pid } = await world();
  coin(db, pid, "old", 4);                                         // held from before the journal: platinum, common
  const go = driver(db, pid, seeded(9));
  const v = await go("visit");
  const o = await go("open", { chestId: v.state.chests[0].id });
  const b = await go("brush", { coinId: o.result.coin.id });
  const c = o.result.coin, k = `${c.metalIdx}:${c.rarity}`;
  assert.equal(b.state.journal.c[k], 1);
  assert.equal(b.state.journal.c["4:0"], 1);
  assert.ok(b.state.journal.best > 0);
  const s = await go("sell", { coinIds: [c.id, "old"] });
  assert.equal(s.state.journal.c[k], 1, "selling does not un-find it");
  assert.equal(s.state.journal.c["4:0"], undefined, "a coin never cleaned here is only counted while held");
});

test("engraving costs marks, clearing is free, and only sensible names are cut", async () => {
  const { db, pid } = await world();
  coin(db, pid, "a", 2);
  const go = driver(db, pid, seeded(1));
  await refuses(go("engrave", { coinId: "a", name: "The Rabbit" }), 402);
  db.raw.prepare(`UPDATE player_state SET marks = ? WHERE player_id = ?`).run(ENGRAVE.cost + 5, pid);
  for (const bad of ["<b>x</b>", "x".repeat(ENGRAVE.maxLength + 1), "emoji 🐇", 7, null]) await refuses(go("engrave", { coinId: "a", name: bad }), 400);
  const r = await go("engrave", { coinId: "a", name: "  the   rabbit " });
  assert.equal(r.result.name, "THE RABBIT");
  assert.equal(r.state.coins[0].nick, "THE RABBIT");
  assert.equal(r.state.marks, 5);
  await refuses(go("engrave", { coinId: "a", name: "the rabbit" }), 409);
  const cleared = await go("engrave", { coinId: "a", name: "" });
  assert.equal(cleared.state.coins[0].nick, undefined);
  assert.equal(cleared.state.marks, 5);
  await refuses(go("engrave", { coinId: "nope", name: "x" }), 404);
});

test("a deeper inkwell is bought with marks, in order, and lets a sheet take more ink", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(3));
  const long = Array.from({ length: 4 }, (_, i) => line(4, 20 + i * 40, 150, 20 + i * 40, 30, i * 3000)[0]);   // 584px of ink
  await refuses(go("seal", { tome: "primer", page: "salt", strokes: long }), 400);
  await refuses(go("well"), 402);
  db.raw.prepare(`UPDATE player_state SET marks = ? WHERE player_id = ?`).run(SCRIBE.wells[1].cost + SCRIBE.wells[2].cost - 1, pid);
  const w = await go("well");
  assert.deepEqual([w.result.level, w.state.inkMax, w.state.marks], [1, SCRIBE.wells[1].ink, SCRIBE.wells[2].cost - 1]);
  await refuses(go("well"), 402);                                   // one mark short of the next
  assert.equal((await go("seal", { tome: "primer", page: "salt", strokes: long })).state.scrolls.length, 1);
  db.raw.prepare(`UPDATE player_state SET marks = 1e9, well_level = ? WHERE player_id = ?`).run(SCRIBE.wells.length - 1, pid);
  await refuses(go("well"), 409);
});

test("the daily visit: once per calendar day, growing over a streak, a chest on the seventh", async () => {
  const { db, pid } = await world();
  const DAY = 86400e3, H = 3600e3, BNE = 600;                       // Brisbane, UTC+10
  const local = (d, h) => d * DAY + h * H - BNE * 60e3;               // day d, h o'clock in Brisbane
  const visit = async t => (await act(db, pid, { action: "visit" }, { now: t, rand: seeded(1), tz: BNE })).result.gift;
  const D0 = 20000;
  assert.equal((await visit(local(D0, 22))).type, "chest");          // the welcome chest at 10pm is day one
  assert.equal(await visit(local(D0, 23)), null, "not twice in a day");
  const morning = await visit(local(D0 + 1, 6));                     // 6am the next morning: day two is ready
  assert.deepEqual([morning.streak, morning.n], [2, DAILY.marks[1]]);
  const got = [];
  for (let d = 2; d <= 7; d++) { const g = await visit(local(D0 + d, 12)); got.push(g.type === "chest" ? "chest" : g.n); }
  assert.deepEqual(got, [DAILY.marks[2], DAILY.marks[3], DAILY.marks[4], DAILY.marks[5], "chest", DAILY.marks[0]]);
  const back = await visit(local(D0 + 9, 9));                         // a whole day skipped: it starts again
  assert.deepEqual([back.streak, back.n], [1, DAILY.marks[0]]);
  await visit(local(D0 + 10, 23.5));                                 // a late claim…
  assert.equal(await visit(local(D0 + 11, 0.5)), null, "…then just past midnight is too soon");
  assert.ok(await visit(local(D0 + 11, 4)));
  const s = await loadState(db, pid, local(D0 + 11, 5), BNE);
  assert.deepEqual([s.dailyReady, s.streak], [false, 3]);
  assert.ok(s.dailyIn > 18 * H && s.dailyIn <= 19 * H, "ready again at midnight");
  assert.ok(!("daily" in s.stats));
});

test("an old daily record from before calendar days still counts", async () => {
  const { db, pid } = await world();
  const t = 30000 * 86400e3;
  db.raw.prepare(`UPDATE player_state SET gifts = '["welcome"]', stats = json_set(stats, '$.daily', json(?)) WHERE player_id = ?`).run(JSON.stringify({ at: t - 20 * 3600e3, streak: 3 }), pid);
  const g = (await act(db, pid, { action: "visit" }, { now: t, rand: seeded(1), tz: 0 })).result.gift;
  assert.equal(g.streak, 4);
});

test("the journal earns gifts: kinds found, and the first of a rarity", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(5));
  await go("visit");                                                // the welcome chest
  const set = j => db.raw.prepare(`UPDATE player_state SET journal = ? WHERE player_id = ?`).run(JSON.stringify({ c: j }), pid);
  set(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${i}:0`, 1])));
  assert.equal((await go("visit")).result.gift?.daily ?? null, null, "five kinds is not six");
  set(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i}:0`, 1])));
  const six = await go("visit");
  assert.deepEqual([six.result.gift.type, six.result.gift.n], ["marks", 150]);
  set(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`${i}:0`, 1])));
  const g = await go("visit");
  assert.deepEqual([g.result.gift.type, g.result.gift.tier], ["chest", 1]);
  set({ "0:0": 1, "2:3": 1 });                                      // an epic: the first-epic pouch
  const e = await go("visit");
  assert.deepEqual([e.result.gift.type, e.result.gift.n], ["marks", 150]);
});

test("plinko follows the path it reports, and its odds are the board's", async () => {
  const { db, pid } = await world();
  coin(db, pid, "a", 3); coin(db, pid, "b", 3);
  // every bounce right: the far edge, a jackpot
  const jp = await driver(db, pid, () => 0.9)("gamble", { game: "plinko", coinIds: ["a"] });
  assert.deepEqual([jp.result.path.join(""), jp.result.slot, jp.result.outcome], ["11111111", 8, "jackpot"]);
  assert.equal(jp.result.minted[0].metalIdx, 10);
  const mid = await driver(db, pid, scripted(0.1, 0.9, 0.1, 0.9, 0.1, 0.9, 0.1, 0.9))("gamble", { game: "plinko", coinIds: ["b"] });
  assert.deepEqual([mid.result.slot, mid.result.outcome, mid.result.minted.length], [4, "same", 1]);
  const odds = plinkoOdds();
  assert.equal(odds.length, GAMBLE.plinko.slots.length);
  assert.ok(Math.abs(odds.reduce((a, b) => a + b, 0) - 1) < 1e-12);
});

test("each seal leaves a row of numbers for tuning, and never the drawing", async () => {
  const { db, pid } = await world();
  await driver(db, pid, seeded(2))("seal", { tome: "primer", page: "salt", strokes: circle() });
  const row = db.raw.prepare(`SELECT * FROM seal_log`).get();
  const m = JSON.parse(row.m);
  for (const k of ["symmetry", "enclosed", "crossings", "filled", "span", "pace", "ink", "strokes"]) assert.ok(k in m, k);
  assert.ok(!/"x"|"y"|"t"/.test(row.m), "no points");
  assert.equal(row.player_id, pid);
});

test("the engraver will not cut a rude word, however it is spelt", async () => {
  const { db, pid } = await world();
  coin(db, pid, "a", 2);
  db.raw.prepare(`UPDATE player_state SET marks = 9999 WHERE player_id = ?`).run(pid);
  const go = driver(db, pid, seeded(1));
  for (const bad of ["FUCK", "f u c k", "SH1T", "big ass"]) await refuses(go("engrave", { coinId: "a", name: bad }), 400);
  for (const ok of ["PEACOCK", "ASSASSIN", "CUCUMBER", "THE RABBIT"]) assert.equal((await go("engrave", { coinId: "a", name: ok })).result.name, ok);
});

test("the daily gift says when it is ready", async () => {
  const { db, pid } = await world();
  const now = 25000 * 86400e3 + 9 * 3600e3;                          // 9am UTC
  assert.equal((await loadState(db, pid, now)).dailyReady, true, "a new player has one waiting");
  await act(db, pid, { action: "visit" }, { now, rand: seeded(1) });
  const after = await loadState(db, pid, now + 1000);
  assert.equal(after.dailyReady, false);
  assert.ok(Math.abs(after.dailyIn - 15 * 3600e3) < 2000, "until midnight");
  assert.equal((await loadState(db, pid, now + 15 * 3600e3 + 1)).dailyReady, true);
});

test("player search uses the username index", () => {
  const db = makeDb();
  const plan = db.raw.prepare(`EXPLAIN QUERY PLAN SELECT id FROM players WHERE username LIKE ?1 COLLATE NOCASE`).all("ale%").map(r => r.detail).join(" ");
  assert.match(plan, /USING (COVERING )?INDEX/);
});

test("cabinet score: rarity counts most, six coins, grades in order", async () => {
  const { cabinetScore, cabinetPoints } = await import("../shared/economy.js");
  const commonAstral = { metalIdx: 10, rarity: 0, shiny: false };
  const mythicCopper = { metalIdx: 0, rarity: 5, shiny: false };
  assert.ok(cabinetPoints(mythicCopper) > 6 * cabinetPoints(commonAstral));
  assert.equal(cabinetPoints({ ...mythicCopper, shiny: true }), 2 * cabinetPoints(mythicCopper));
  assert.equal(cabinetScore([]).grade, "AN EMPTY SHELF");
  const seven = Array(7).fill(mythicCopper);
  assert.equal(cabinetScore(seven).score, 6 * 3750);
  assert.equal(cabinetScore([null, mythicCopper]).score, 3750);
  const top = cabinetScore(Array(6).fill({ metalIdx: 10, rarity: 5, shiny: true }));
  assert.equal(top.next, null);
  assert.equal(top.grade, "A MYTHIC HOARD");
});

test("migration 017 moves the ladder once, twins and journals and war coins with it", async () => {
  const { readFileSync } = await import("node:fs");
  const { db: d, pid } = await world();
  d.raw.exec(`DELETE FROM migration_marks`);                     // as if 017 never ran
  const put = (id, m, mat) => d.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, material) VALUES (?, ?, 1, ?, 0, 0, 1, 0, 0, ?)`).run(id, pid, m, mat);
  put("c_void", 6, null); put("c_eld", 7, null); put("c_ast", 8, null); put("c_plat", 4, null); put("c_ice", 2, "ice"); put("c_lava", 5, "lava");
  d.raw.prepare(`UPDATE player_state SET journal = ? WHERE player_id = ?`).run(JSON.stringify({ c: { "6:1": 2, "8:5": 1, "3:0": 4 }, m: { ice: 1 }, shiny: 0, best: 9 }), pid);
  const sql = readFileSync("migrations/017_new_ladder.sql", "utf8");
  d.raw.exec(sql); d.raw.exec(sql);                                // twice, on purpose
  const m = id => ({ ...d.raw.prepare(`SELECT metal_idx, material FROM coins WHERE id = ?`).get(id) });
  assert.deepEqual([m("c_void").metal_idx, m("c_eld").metal_idx, m("c_ast").metal_idx, m("c_plat").metal_idx], [8, 9, 10, 4]);
  assert.deepEqual(m("c_ice"), { metal_idx: 4, material: null });
  assert.deepEqual(m("c_lava"), { metal_idx: 6, material: null });
  const j = JSON.parse(d.raw.prepare(`SELECT journal FROM player_state WHERE player_id = ?`).get(pid).journal);
  assert.deepEqual(j.c, { "8:1": 2, "10:5": 1, "3:0": 4 });
  assert.equal(j.m, undefined); assert.equal(j.best, 9);
});

test("astral signs: never two of one, all twelve closes the sky, old coins get signs", async () => {
  const { placeAstral } = await import("../shared/economy.js");
  const { ASTRAL } = await import("../shared/tuning.js");
  const R = seeded(8);
  const held = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(placeAstral({ metalIdx: 10 }, held, R).sign, 11, "the one sign left");
  held.add(11);
  const full = placeAstral({ metalIdx: 10 }, held, R);
  assert.equal(full.metalIdx, ASTRAL.instead); assert.equal(full.sign, null);
  assert.equal(placeAstral({ metalIdx: 3 }, new Set(), R).sign, null, "only astral coins carry signs");

  // fourteen astral coins from before the signs: twelve get distinct signs, two stay bare
  const { db, pid } = await world();
  for (let i = 0; i < 14; i++)
    await db.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES (?1, ?2, ?3, 10, 0, 0, 0, ?4, 0)`)
      .bind(`c_a${i}`, pid, 500 + i * 37, i).run();
  const st = await driver(db, pid, seeded(1))("visit", {}).then(r => r.state).catch(async () => (await import("../server/state.js")).loadState(db, pid));
  const signs = st.coins.filter(c => c.metalIdx === 10).map(c => c.sign).filter(s => s != null);
  assert.equal(signs.length, 12); assert.equal(new Set(signs).size, 12);
  // and the database itself refuses a second Cancer
  const cancer = st.coins.find(c => c.sign === 3);
  await assert.rejects(db.prepare(`UPDATE coins SET sign = 3 WHERE player_id = ?1 AND sign IS NULL AND metal_idx = 10`).bind(pid).run());
  assert.ok(cancer);
});

test("war: nobody can win a star sign they already hold", async () => {
  const { warMove } = await import("../server/war.js");
  const db = makeDb();
  const { register } = await import("../server/auth.js");
  const a = (await register(db, { username: "stargazer", pin: "4821", ip: "1.1.1.1", now: 1e9 })).body.player.id;
  const b = (await register(db, { username: "astronomer", pin: "4821", ip: "1.1.1.2", now: 1e9 })).body.player.id;
  await db.prepare(`INSERT INTO friends (player_id, friend_id, created_at) VALUES (?1, ?2, 0)`).bind(a, b).run();
  const put = (pid, id, sign) => db.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, sign) VALUES (?1, ?2, 77, 10, 0, 0, 2, 0, 0, ?3)`).bind(id, pid, sign).run();
  await put(a, "c_cancer", 3); await put(b, "c_cancer2", 3); await put(a, "c_leo", 4);
  await assert.rejects(warMove(db, a, { op: "invite", friend: "astronomer", coinId: "c_cancer" }, { now: 1e9 + 1 }), /already holds Cancer/);
  const { result: { tableId } } = await warMove(db, a, { op: "invite", friend: "astronomer", coinId: "c_leo" }, { now: 1e9 + 1 });
  await assert.rejects(warMove(db, b, { op: "join", tableId, coinId: "c_cancer2" }, { now: 1e9 + 2, rand: seeded(1) }), /already hold Cancer/);
});

/* ─── the Long Night ──────────────────────────────────────────────── */

test("events: the Long Night runs Dec 1 to Jan 5 on the player's own calendar", () => {
  const day = iso => Math.floor(Date.parse(iso + "T00:00:00Z") / 86400e3);
  assert.equal(eventOn(day("2026-11-30")), null);
  assert.equal(eventOn(day("2026-12-01"))?.id, "longnight26");
  assert.equal(eventOn(day("2027-01-05"))?.id, "longnight26");
  assert.equal(eventOn(day("2027-01-06")), null);
});

test("during the Long Night some of his chests are frost: a frost coin, worth half again, and it keeps its frost", async () => {
  const { db, pid } = await world();
  const at = Date.parse("2026-12-10T10:00:00Z");
  const go = driver(db, pid, seeded(5), at);
  // a pot that pays at once, with a legendary scroll in it
  let frost = null;
  for (let i = 0; i < 40 && !frost; i++) {
    db.raw.prepare(`UPDATE player_state SET favour = 1000, chest_cost = 10, chest_tier = 0, pot_best = 4 WHERE player_id = ?`).run(pid);
    db.raw.prepare(`INSERT INTO scrolls (id, player_id, rarity, seed, created_at) VALUES (?, ?, 4, 1, ?)`).run("s_" + i, pid, at);
    const r = await go("offer", { scrollId: "s_" + i });
    frost = r.result.chest?.season ? r.result.chest : null;
  }
  assert.ok(frost, "a frost chest came through");
  assert.equal(frost.season, "frost26");
  assert.equal(db.raw.prepare(`SELECT grade FROM chests WHERE id = ?`).get(frost.id).grade, 4);
  const o = await go("open", { chestId: frost.id });
  assert.equal(o.result.coin.season, "frost26");
  const b = await go("brush", { coinId: o.result.coin.id });
  const coin = b.state.coins.find(c => c.id === o.result.coin.id);
  assert.equal(coin.season, "frost26");
  assert.equal(JSON.parse(db.raw.prepare(`SELECT journal FROM player_state WHERE player_id = ?`).get(pid).journal).s[`frost26:${coin.metalIdx}`], 1);
  // sold, it fetches half again what the same coin without frost would
  const { hydrate } = await import("../src/lib/coinview.js");
  const { coinValue } = await import("../src/lib/coin.js");
  const plain = coinValue(hydrate({ ...coin, season: null })), frosted = coinValue(hydrate(coin));
  assert.ok(Math.abs(frosted - plain * SEASONS.frost26.valueMul) <= 1, `${frosted} vs ${plain}`);
  const s = await go("sell", { coinIds: [coin.id] });
  assert.equal(s.result.marks, frosted);
});

test("out of season, no frost chest ever comes", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(6), Date.parse("2026-11-20T10:00:00Z"));
  for (let i = 0; i < 30; i++) {
    db.raw.prepare(`UPDATE player_state SET favour = 1000, chest_cost = 10, chest_tier = 0 WHERE player_id = ?`).run(pid);
    db.raw.prepare(`INSERT INTO scrolls (id, player_id, rarity, seed, created_at) VALUES (?, ?, 2, 1, ?)`).run("s_" + i, pid, 0);
    const r = await go("offer", { scrollId: "s_" + i });
    assert.ok(!r.result.chest?.season);
  }
});

test("a profile effect can be worn only once owned", async () => {
  const { db, pid } = await world();
  const { patchCosmetics } = await import("../server/state.js");
  await assert.rejects(patchCosmetics(db, pid, { state: { profileFx: "frostfall" } }));
  db.raw.prepare(`UPDATE player_state SET owned_fx = '["frostfall"]' WHERE player_id = ?`).run(pid);
  await patchCosmetics(db, pid, { state: { profileFx: "frostfall" } });
  assert.equal((await loadState(db, pid)).profileFx, "frostfall");
  await patchCosmetics(db, pid, { state: { profileFx: null } });
  assert.equal((await loadState(db, pid)).profileFx, null);
});

test("the Magi's gifts: a present's rare named coin, mythic, kept out of the kinds, paid for once each and once for the set", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(11), Date.parse("2026-12-10T10:00:00Z"));
  const was = RELICS.magi.chance;
  RELICS.magi.chance = 1;                                     // every present holds one, for the test
  try {
    const found = new Set();
    let marks0 = (await loadState(db, pid)).marks, n = 0;
    for (; found.size < 3 && n < 40; n++) {
      db.raw.prepare(`INSERT INTO chests (id, player_id, tier, created_at, season, grade) VALUES (?, ?, 1, ?, 'frost26', 2)`).run("k_m" + n, pid, n);
      const o = await go("open", { chestId: "k_m" + n });
      const c = o.result.coin;
      assert.ok(/^magi:[012]$/.test(c.relic), JSON.stringify(c));
      assert.equal(c.rarity, 5);
      assert.ok(!c.season, "a named coin wears no frost");
      const b = await go("brush", { coinId: c.id });
      const first = !found.has(c.relic);
      found.add(c.relic);
      const s = b.state.marks != null ? b.state : await loadState(db, pid);
      const bonus = b.state.relicBonus || [];
      assert.equal(bonus.filter(b => b.relic).length, first ? 1 : 0, "each pays once, the first time");
      if (found.size === 3 && first) assert.ok(bonus.some(b => b.set === "magi" && b.marks === RELICS.magi.setBonus), "the set pays when whole");
      assert.equal(s.marks - marks0, bonus.reduce((t, b) => t + b.marks, 0));
      marks0 = s.marks;
    }
    assert.equal(found.size, 3);
    const s = await loadState(db, pid);
    assert.equal(Object.keys(s.journal.r).length, 3);
    assert.ok(!Object.keys(s.journal.c).some(k => k === "3:5" && !s.coins.some(c => c.metalIdx === 3 && c.rarity === 5 && !c.relic)), "not counted among the kinds");
    assert.ok(!(await loadState(db, pid)).relicBonus, "nothing paid twice");
    // the tavern and war will not take one
    const one = s.coins.find(c => c.relic);
    await assert.rejects(go("gamble", { game: "toss", coinIds: [one.id] }));
    await assert.rejects(go("restrike", { coinId: one.id }));
    await assert.rejects(go("sell", { coinIds: [one.id] }));            // and it is not for sale
    assert.ok((await loadState(db, pid)).coins.some(c => c.id === one.id));
  } finally { RELICS.magi.chance = was; }
});

test("the cabinet frame worn: a grade's number, or none for the cabinet's own; nonsense ignored", async () => {
  const { db, pid } = await world();
  await patchCosmetics(db, pid, { state: { cabFrame: 2 } });
  assert.equal((await loadState(db, pid)).cabFrame, 2);
  await patchCosmetics(db, pid, { state: { cabFrame: 99 } });
  assert.equal((await loadState(db, pid)).cabFrame, 2);
  await patchCosmetics(db, pid, { state: { cabFrame: null } });
  assert.equal((await loadState(db, pid)).cabFrame, null);
});

/* ─── the auction house ─────────────────────────────────────────────── */
import { settleDue } from "../server/auction.js";
import { AUCTION } from "../shared/tuning.js";
import { pageOf } from "../shared/tomes.js";
async function auctionWorld() {
  const { db, pid: sam } = await world("sam", 1000);
  const ids = { sam };
  for (const n of ["bea", "cal"]) ids[n] = (await register(db, { username: n, pin: "4821", ip: "1.1.1." + n.length, now: 1000 })).body.player.id;
  db.raw.prepare(`UPDATE player_state SET xp = 100000, marks = 5000`).run();
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, nickname) VALUES ('c_sale', ?, 4242, 5, 1, 0, 3, 1, 0, 'OLD BET')`).run(sam);
  const T0 = Date.parse("2026-12-03T10:00:00Z");
  const as = (pid, action, body, now = T0) => act(db, pid, { action, ...body }, { now });
  const marks = pid => db.raw.prepare(`SELECT marks FROM player_state WHERE player_id = ?`).get(pid).marks;
  return { db, ...ids, T0, as, marks };
}

test("auction: gated at level 5; sets and locked coins can't be listed", async () => {
  const { db, sam, as } = await auctionWorld();
  db.raw.prepare(`UPDATE player_state SET xp = 0 WHERE player_id = ?`).run(sam);
  await assert.rejects(as(sam, "auctions", {}), /level 5/);
  db.raw.prepare(`UPDATE player_state SET xp = 100000 WHERE player_id = ?`).run(sam);
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, relic) VALUES ('c_mg', ?, 1, 3, 0, 0, 5, 1, 0, 'magi:0')`).run(sam);
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, sign) VALUES ('c_as', ?, 2, 12, 0, 0, 2, 1, 0, 4)`).run(sam);
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES ('c_lk', ?, 3, 2, 0, 1, 1, 1, 0)`).run(sam);
  for (const coinId of ["c_mg", "c_as"]) await assert.rejects(as(sam, "list", { coinId, price: 10, minutes: 60 }), /set/);
  await assert.rejects(as(sam, "list", { coinId: "c_lk", price: 10, minutes: 60 }), /Unlock/);
  await assert.rejects(as(sam, "list", { coinId: "c_sale", price: 0, minutes: 60 }));
  await assert.rejects(as(sam, "list", { coinId: "c_sale", price: 10, minutes: 5 }));
  await assert.rejects(as(sam, "list", { coinId: "c_sale", price: 10, minutes: 8 * 1440 }));
});

test("auction: a listing leaves the vault; bids are held and handed back when beaten; the winner gets the coin, the seller 90%", async () => {
  const { db, sam, bea, cal, T0, as, marks } = await auctionWorld();
  const l = (await as(sam, "list", { coinId: "c_sale", price: 1, minutes: 60 })).result;
  assert.ok(!(await loadState(db, sam, T0)).coins.some(c => c.id === "c_sale"), "out of the vault while it is up");
  const feed = (await as(bea, "auctions", {})).result.list;
  const mine = feed.find(a => a.id === l.auctionId);
  assert.equal(mine.coin.nick, "OLD BET"); assert.equal(mine.seller, "sam"); assert.equal(mine.next, 1);
  assert.equal(feed.filter(a => a.house).length, AUCTION.house.perDay, "the goblin has his two up");

  await assert.rejects(as(sam, "bid", { auctionId: l.auctionId, amount: 5 }), /own/);
  await as(bea, "bid", { auctionId: l.auctionId, amount: 100 });
  assert.equal(marks(bea), 4900);
  await assert.rejects(as(bea, "bid", { auctionId: l.auctionId, amount: 200 }), /Yours/);
  await assert.rejects(as(cal, "bid", { auctionId: l.auctionId, amount: 104 }), /At least 105/);
  await assert.rejects(as(cal, "bid", { auctionId: l.auctionId, amount: 6000 }), /Not enough/);
  await as(cal, "bid", { auctionId: l.auctionId, amount: 1000 });
  assert.equal(marks(cal), 4000);
  assert.equal(marks(bea), 5000, "beaten, and handed back");
  const bn = (await loadState(db, bea, T0)).auctionNotes;
  assert.equal(bn[0].kind, "outbid"); assert.equal(bn[0].amount, 1000);
  assert.ok(!(await loadState(db, bea, T0)).auctionNotes, "told once");

  // a bid in the last minute pushes the end out
  const late = T0 + 59 * 60_000;
  const r = (await as(bea, "bid", { auctionId: l.auctionId, amount: 2000 }, late)).result;
  assert.equal(r.endsAt, late + AUCTION.snipe);
  assert.equal(marks(cal), 5000);

  // the clock runs out: settled by whoever loads next
  const after = r.endsAt + 1;
  const s = await loadState(db, bea, after);
  const won = s.coins.find(c => c.id === "c_sale");
  assert.ok(won && won.shiny && won.nick === "OLD BET" && !won.locked, "the coin, as it was, in the winner's vault");
  assert.equal(s.auctionNotes[0].kind, "won");
  assert.equal(s.journal.c["5:3"], 1, "counted in the winner's journal");
  assert.equal(marks(bea), 3000);
  const ss = await loadState(db, sam, after);
  assert.equal(ss.marks, 5000 + 1800, "the bid less the house's tenth");
  assert.equal(ss.auctionNotes[0].kind, "sold"); assert.equal(ss.auctionNotes[0].amount, 1800);
  assert.equal(await settleDue(db, after + 10), 0, "settled once");
  assert.equal(marks(sam), 6800);
});

test("auction: unsold goes home; a listing can be withdrawn only while nobody has bid", async () => {
  const { db, sam, bea, T0, as } = await auctionWorld();
  const l = (await as(sam, "list", { coinId: "c_sale", price: 50, minutes: 10 })).result;
  await settleDue(db, T0 + 11 * 60_000);
  const s = await loadState(db, sam, T0 + 11 * 60_000);
  assert.ok(s.coins.some(c => c.id === "c_sale"));
  assert.equal(s.auctionNotes[0].kind, "unsold");
  const l2 = (await as(sam, "list", { coinId: "c_sale", price: 50, minutes: 60 }, T0 + 12 * 60_000)).result;
  await as(sam, "withdraw", { auctionId: l2.auctionId }, T0 + 13 * 60_000);
  assert.ok((await loadState(db, sam, T0 + 13 * 60_000)).coins.some(c => c.id === "c_sale"));
  const l3 = (await as(sam, "list", { coinId: "c_sale", price: 50, minutes: 60 }, T0 + 14 * 60_000)).result;
  await as(bea, "bid", { auctionId: l3.auctionId, amount: 50 }, T0 + 15 * 60_000);
  await assert.rejects(as(sam, "withdraw", { auctionId: l3.auctionId }, T0 + 16 * 60_000), /bid/);
  assert.ok(l.auctionId !== l3.auctionId);
});

test("auction: the goblin's coins: the same two all day, and what they fetch leaves the game", async () => {
  const { db, bea, cal, T0, as, marks } = await auctionWorld();
  await as(bea, "auctions", {});
  await as(cal, "auctions", {}, T0 + 3600e3);
  const house = db.raw.prepare(`SELECT * FROM auctions WHERE seller_id IS NULL`).all();
  assert.equal(house.length, AUCTION.house.perDay);
  const before = db.raw.prepare(`SELECT SUM(marks) AS m FROM player_state`).get().m;
  await as(bea, "bid", { auctionId: house[0].id, amount: house[0].start_price });
  await settleDue(db, house[0].ends_at + 1);
  const s = await loadState(db, bea, house[0].ends_at + 1);
  assert.ok(s.coins.some(c => c.id === JSON.parse(house[0].coin).id));
  assert.equal(db.raw.prepare(`SELECT SUM(marks) AS m FROM player_state`).get().m, before - house[0].start_price);
  assert.equal(marks(cal), 5000);
});

test("auction: two bids on the same last price: one stands, the other changes nothing", async () => {
  const { sam, bea, cal, as, marks } = await auctionWorld();
  const l = (await as(sam, "list", { coinId: "c_sale", price: 10, minutes: 60 })).result;
  const res = await Promise.allSettled([as(bea, "bid", { auctionId: l.auctionId, amount: 10 }), as(cal, "bid", { auctionId: l.auctionId, amount: 10 })]);
  assert.equal(res.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(marks(bea) + marks(cal), 10000 - 10, "only the standing bid is held");
});

test("the first book: by the 8th chest a player with only the primer finds THE HEDGE BOOK, once", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, () => 0.999, Date.parse("2026-11-20T10:00:00Z"));   // no luck at all
  const chest = n => db.raw.prepare(`INSERT INTO chests (id, player_id, tier, created_at) VALUES (?, ?, 0, ?)`).run("k_f" + n, pid, n);
  db.raw.prepare(`UPDATE player_state SET chests_given = 7 WHERE player_id = ?`).run(pid);
  chest(1);
  assert.ok(!(await go("open", { chestId: "k_f1" })).result.tome, "not before the 8th");
  db.raw.prepare(`UPDATE player_state SET chests_given = 8 WHERE player_id = ?`).run(pid);
  chest(2);
  assert.equal((await go("open", { chestId: "k_f2" })).result.tome, "hedge");
  assert.ok((await loadState(db, pid)).tomes.includes("hedge"));
  chest(3);
  assert.ok(!(await go("open", { chestId: "k_f3" })).result.tome, "and only the once");
});

test("a streak: from the third scroll of one tier (rare or better) in a row, favour x1.5; another tier ends it", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, () => 0.5, Date.parse("2026-11-20T10:00:00Z"));
  db.raw.prepare(`UPDATE player_state SET favour = 0, chest_tier = 4, chest_cost = 100000 WHERE player_id = ?`).run(pid);
  const give = async rarity => {
    db.raw.prepare(`INSERT INTO scrolls (id, player_id, rarity, seed, created_at) VALUES (?, ?, ?, 7, 1)`).run("s_" + give.n, pid, rarity);
    const r = (await go("offer", { scrollId: "s_" + give.n++ })).result;
    return { ...r, favour: db.raw.prepare(`SELECT favour FROM player_state WHERE player_id = ?`).get(pid).favour };
  };
  give.n = 0;
  let r = await give(2); assert.equal(r.streak, 1); assert.equal(r.favour, 4);
  r = await give(2); assert.equal(r.streak, 2); assert.equal(r.favour, 8);
  r = await give(2); assert.equal(r.streak, 3); assert.equal(r.streakMul, 1.5); assert.equal(r.streakTier, 2); assert.equal(r.favour, 14, "4 x1.5");
  r = await give(2); assert.equal(r.favour, 20, "and again");
  assert.equal((await loadState(db, pid)).offerStreak, 4);
  r = await give(3); assert.equal(r.streak, 1); assert.equal(r.streakTier, 3); assert.equal(r.streakMul, 1); assert.equal(r.favour, 29, "an epic starts its own run: plain 9");
  r = await give(3); r = await give(3); assert.equal(r.streak, 3); assert.equal(r.streakMul, 1.5);
  r = await give(1); assert.equal(r.streak, 0); assert.equal(r.streakMul, 1, "below rare: broken");
});

test("a handful keeps its fine scrolls together: plainest first, so each tier's run is unbroken", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, () => 0.5, Date.parse("2026-11-20T10:00:00Z"));
  db.raw.prepare(`UPDATE player_state SET favour = 0, chest_tier = 4, chest_cost = 100000 WHERE player_id = ?`).run(pid);
  const rar = [2, 0, 3, 0, 2, 4, 1, 2];
  const ids = rar.map((r, i) => { const id = "s_h" + i; db.raw.prepare(`INSERT INTO scrolls (id, player_id, rarity, seed, created_at) VALUES (?, ?, ?, 7, 1)`).run(id, pid, r); return id; });
  const r = (await go("offer", { scrollIds: ids })).result;
  // in order: 0 0 1 then 2 2 2 (the third rare pays half again), then an epic and a legendary, each a run of one
  assert.deepEqual([r.offered, r.streak, r.streakPeak, r.streakPeakTier, r.boosted, r.streakMul], [8, 1, 3, 2, 1, 1.5]);
  const plain = 1 + 1 + 2 + 4 + 4 + 9 + 20, boosted = Math.round(4 * 1.5);
  assert.equal(db.raw.prepare(`SELECT favour FROM player_state WHERE player_id = ?`).get(pid).favour, plain + boosted);
  const s = await loadState(db, pid);
  assert.deepEqual([s.scrolls.length, s.offerStreak, s.stats.offered], [0, 1, 8]);
});

test("a handful whose pot moved under it reads again, and never pays twice", async () => {
  const { db, pid } = await world();
  const id = "s_race";
  db.raw.prepare(`INSERT INTO scrolls (id, player_id, rarity, seed, created_at) VALUES (?, ?, 2, 7, 1)`).run(id, pid);
  // a stale read: the scroll is gone by the time the batch runs
  const real = db.batch.bind(db);
  let once = true;
  db.batch = async stmts => { if (once) { once = false; db.raw.prepare(`DELETE FROM scrolls WHERE id = ?`).run(id); } return real(stmts); };
  const before = db.raw.prepare(`SELECT favour FROM player_state WHERE player_id = ?`).get(pid).favour;
  await refuses(driver(db, pid, () => 0.5)("offer", { scrollIds: [id] }), 404);
  assert.equal(db.raw.prepare(`SELECT favour FROM player_state WHERE player_id = ?`).get(pid).favour, before);
});

test("a secret title for a perfect copy: 100% likeness earns The Faultless Hand, once", async () => {
  const { db, pid } = await world();
  const go = driver(db, pid, seeded(3), Date.parse("2026-11-20T10:00:00Z"));
  const page = pageOf("primer", "salt", ["primer"]);
  // the page itself, traced exactly, on the sheet
  let t = 0;
  const trace = page.strokes.map(st => st.flatMap((p, i) => {
    const prev = st[Math.max(0, i - 1)], n = i ? Math.max(1, Math.ceil(Math.hypot(p[0] - prev[0], p[1] - prev[1]) * 30)) : 1;
    return Array.from({ length: n }, (_, k) => { t += 30; const f = (k + 1) / n; return { x: 20 + (prev[0] + (p[0] - prev[0]) * f) * 115, y: 30 + (prev[1] + (p[1] - prev[1]) * f) * 115, t }; });
  }));
  const shaky = trace.map(st => st.map(q => ({ x: q.x, y: 30 + (q.y - 30) * 0.8, t: q.t })));   // squashed a little
  const a = await go("seal", { tome: "primer", page: "salt", strokes: shaky });
  assert.ok(a.result.likeness < 1 && !a.result.title, "a near miss earns nothing");
  const b = await go("seal", { tome: "primer", page: "salt", strokes: trace });
  assert.equal(b.result.likeness, 1);
  assert.equal(b.result.title, "faultless");
  assert.ok((await loadState(db, pid)).ownedTitles.includes("faultless"));
  const c = await go("seal", { tome: "primer", page: "salt", strokes: trace });
  assert.ok(!c.result.title, "only the once");
  assert.equal((await loadState(db, pid)).ownedTitles.filter(x => x === "faultless").length, 1);
});

test("Star-Touched: an astral coin among your first fifty coins ever; not for accounts older than the journal", async () => {
  const { SECRET } = await import("../shared/tuning.js");
  const astralChest = async (db, pid, n) => {
    db.raw.prepare(`INSERT INTO chests (id, player_id, tier, created_at) VALUES (?, ?, 6, ?)`).run("k_st" + n, pid, n);   // void: the only chest with stars
    const go = driver(db, pid, () => 0.99999, Date.parse("2026-11-20T10:00:00Z"));
    return (await go("open", { chestId: "k_st" + n })).result;
  };
  // a new account: its first coin a star
  const fresh = await world("nova");
  fresh.db.raw.prepare(`UPDATE players SET created_at = ? WHERE id = ?`).run(SECRET.journalSince + 1, fresh.pid);
  const r = await astralChest(fresh.db, fresh.pid, 1);
  assert.equal(r.coin.metalIdx, 10, "the roll gave a star");
  assert.equal(r.secretTitle?.id, "first_star");
  assert.ok((await loadState(fresh.db, fresh.pid)).ownedTitles.includes("first_star"));
  assert.ok(!(await astralChest(fresh.db, fresh.pid, 2)).secretTitle, "once");
  // fifty-one coins already seen: too late (forty-nine: still in time)
  const late = await world("late");
  late.db.raw.prepare(`UPDATE players SET created_at = ? WHERE id = ?`).run(SECRET.journalSince + 1, late.pid);
  late.db.raw.prepare(`UPDATE player_state SET journal = '{"c":{"2:1":51}}' WHERE player_id = ?`).run(late.pid);
  const ontime = await world("ontime");
  ontime.db.raw.prepare(`UPDATE players SET created_at = ? WHERE id = ?`).run(SECRET.journalSince + 1, ontime.pid);
  ontime.db.raw.prepare(`UPDATE player_state SET journal = '{"c":{"2:1":49}}' WHERE player_id = ?`).run(ontime.pid);
  assert.equal((await astralChest(ontime.db, ontime.pid, 1)).secretTitle?.id, "first_star");
  assert.ok(!(await astralChest(late.db, late.pid, 1)).secretTitle);
  // an account from before the journal can't be judged
  const old = await world("elder", 1000);
  assert.ok(!(await astralChest(old.db, old.pid, 1)).secretTitle);
});

test("migration 024: the secret titles for what was done before they existed", async () => {
  const { db, pid } = await world("ret");
  const { readFileSync } = await import("node:fs");
  const ids = { ret: pid };
  for (const n of ["sol", "gil", "bob"]) ids[n] = (await register(db, { username: n, pin: "4821", ip: "2.2.2." + n.length, now: 1000 })).body.player.id;
  const born = 1794441600000 + 5;
  db.raw.prepare(`UPDATE players SET created_at = ?`).run(born);
  db.raw.prepare(`UPDATE players SET created_at = 1000 WHERE id = ?`).run(ids.bob);      // before the journal
  const coin = (p, id, metal, sign, at) => db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, sign) VALUES (?, ?, 1, ?, 0, 0, 1, ?, 0, ?)`).run(id, p, metal, at, sign);
  // ret: a perfect copy on record, and a star as its 3rd coin, nothing sold
  db.raw.prepare(`INSERT INTO seal_log (player_id, created_at, rarity, traits, bumped, familiar, well_level, m) VALUES (?, 1, 2, '', '', 0, 0, '{"like":1}')`).run(ids.ret);
  db.raw.prepare(`INSERT INTO seal_log (player_id, created_at, rarity, traits, bumped, familiar, well_level, m) VALUES (?, 1, 2, '', '', 0, 0, '{"like":0.99}')`).run(ids.sol);
  ["a", "b"].forEach((x, i) => coin(ids.ret, "c_r" + x, 2, null, 10 + i)); coin(ids.ret, "c_rs", 10, 4, 20);
  db.raw.prepare(`UPDATE player_state SET journal = '{"c":{"2:1":2,"10:1":1}}' WHERE player_id = ?`).run(ids.ret);
  // sol: a star 3rd among what it holds, but it has sold 9 coins: can't be sure, so no
  ["a", "b"].forEach((x, i) => coin(ids.sol, "c_s" + x, 2, null, 10 + i)); coin(ids.sol, "c_ss", 10, 4, 20);
  db.raw.prepare(`UPDATE player_state SET journal = '{"c":{"2:1":11,"10:1":1}}' WHERE player_id = ?`).run(ids.sol);
  // gil: a star as its 12th coin
  for (let i = 0; i < 11; i++) coin(ids.gil, "c_g" + i, 2, null, 10 + i); coin(ids.gil, "c_gs", 10, 4, 99);
  db.raw.prepare(`UPDATE player_state SET journal = '{"c":{"2:1":11,"10:1":1}}' WHERE player_id = ?`).run(ids.gil);
  // bob: a star first, but the account is older than the journal
  coin(ids.bob, "c_bs", 10, 4, 5);
  const run = () => db.raw.exec(readFileSync("migrations/024_secret_titles.sql", "utf8"));
  run(); run();                                                         // twice: nobody gets one twice
  const titles = p => JSON.parse(db.raw.prepare(`SELECT owned_titles FROM player_state WHERE player_id = ?`).get(p).owned_titles || "[]");
  assert.deepEqual(titles(ids.ret).sort(), ["faultless", "first_star"]);
  assert.deepEqual(titles(ids.sol), []);
  assert.deepEqual(titles(ids.gil), []);
  assert.deepEqual(titles(ids.bob), []);
});

test("metal sets: every rarity of a metal ever found pays its bonus once", async () => {
  const { db, pid } = await world();
  const { METAL_SETS } = await import("../shared/tuning.js");
  const j = c => db.raw.prepare(`UPDATE player_state SET journal = json_set(journal, '$.c', json(?)) WHERE player_id = ?`).run(JSON.stringify(c), pid);
  const m0 = (await loadState(db, pid)).marks;
  j({ "3:0": 1, "3:1": 2, "3:2": 1, "3:3": 1, "3:4": 1 });                     // gold, all but mythic
  assert.ok(!(await loadState(db, pid)).setBonus);
  j({ "3:0": 1, "3:1": 2, "3:2": 1, "3:3": 1, "3:4": 1, "3:5": 1, "0:0": 4 });
  const s = await loadState(db, pid);
  assert.deepEqual(s.setBonus, [{ metal: 3, marks: METAL_SETS.bonus[3] }]);
  assert.equal(s.marks, m0 + METAL_SETS.bonus[3]);
  const again = await loadState(db, pid);
  assert.ok(!again.setBonus, "once");
  assert.equal(again.marks, m0 + METAL_SETS.bonus[3]);
});

test("fuse: three of one metal and rarity become one a rarity finer, for a tenth of their worth", async () => {
  const { db, pid } = await world();
  const { fuseFee } = await import("../server/game.js");
  const go = driver(db, pid, seeded(5), Date.parse("2026-11-20T10:00:00Z"));
  db.raw.prepare(`UPDATE player_state SET marks = 100000 WHERE player_id = ?`).run(pid);
  const coin = (id, metal, rarity, extra = {}) => db.raw.prepare(
    `INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, sign, relic) VALUES (?, ?, ?, ?, 0, ?, ?, 1, ?, ?, ?)`
  ).run(id, pid, 100 + id.length, metal, extra.locked ? 1 : 0, rarity, extra.dusty ? 1 : 0, extra.sign ?? null, extra.relic ?? null);
  ["a", "b", "c"].forEach(x => coin("c_g" + x, 3, 2));
  const rows = db.raw.prepare(`SELECT * FROM coins WHERE id LIKE 'c_g%'`).all();
  const fee = fuseFee(rows);
  const r = (await go("fuse", { coinIds: ["c_ga", "c_gb", "c_gc"] })).result;
  assert.equal(r.coin.metalIdx, 3); assert.equal(r.coin.rarity, 3); assert.equal(r.fee, fee);
  const s = await loadState(db, pid);
  assert.ok(!s.coins.some(c => c.id.startsWith("c_g")), "the three are gone");
  assert.ok(s.coins.some(c => c.id === r.coin.id && c.rarity === 3));
  assert.equal(s.marks, 100000 - fee);
  assert.equal(s.journal.c["3:3"], 1, "counted, so it helps a set");

  // what won't go in
  coin("c_m1", 3, 2); coin("c_m2", 3, 2); coin("c_x", 4, 2); coin("c_y", 3, 1);
  await assert.rejects(go("fuse", { coinIds: ["c_m1", "c_m2"] }), /Three/);
  await assert.rejects(go("fuse", { coinIds: ["c_m1", "c_m2", "c_x"] }), /one metal/);
  await assert.rejects(go("fuse", { coinIds: ["c_m1", "c_m2", "c_y"] }), /one metal/);
  coin("c_l", 3, 2, { locked: true }); await assert.rejects(go("fuse", { coinIds: ["c_m1", "c_m2", "c_l"] }), /Unlock/);
  coin("c_d", 3, 2, { dusty: true }); await assert.rejects(go("fuse", { coinIds: ["c_m1", "c_m2", "c_d"] }), /Brush/);
  ["1", "2", "3"].forEach(x => coin("c_a" + x, 10, 2, { sign: +x })); await assert.rejects(go("fuse", { coinIds: ["c_a1", "c_a2", "c_a3"] }), /collectable/);
  ["1", "2", "3"].forEach(x => coin("c_t" + x, 9, 5)); await assert.rejects(go("fuse", { coinIds: ["c_t1", "c_t2", "c_t3"] }), /mythic/);
  db.raw.prepare(`UPDATE player_state SET marks = 1 WHERE player_id = ?`).run(pid);
  coin("c_m3", 3, 2); await assert.rejects(go("fuse", { coinIds: ["c_m1", "c_m2", "c_m3"] }), /marks/);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM coins WHERE id IN ('c_m1','c_m2','c_m3')`).get().n, 3, "a refusal takes nothing");
});

test("fuse: two at once on the same coins: one stands, the other takes nothing", async () => {
  const { db, pid } = await world();
  db.raw.prepare(`UPDATE player_state SET marks = 100000 WHERE player_id = ?`).run(pid);
  for (const x of ["a", "b", "c"]) db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES (?, ?, 9, 2, 0, 0, 1, 1, 0)`).run("c_r" + x, pid);
  const ctx = n => ({ now: Date.parse("2026-11-20T10:00:00Z") + n, rand: seeded(n) });
  const res = await Promise.allSettled([1, 2].map(n => act(db, pid, { action: "fuse", coinIds: ["c_ra", "c_rb", "c_rc"] }, ctx(n))));
  assert.equal(res.filter(r => r.status === "fulfilled").length, 1);
  const s = await loadState(db, pid);
  assert.equal(s.coins.filter(c => c.rarity === 2 && c.metalIdx === 2).length, 1);
});

test("fuse with a coin to keep: the three go, the fourth comes out a rarity finer, itself", async () => {
  const { db, pid } = await world();
  const { fuseFee } = await import("../server/game.js");
  const go = driver(db, pid, seeded(5), Date.parse("2026-11-20T10:00:00Z"));
  db.raw.prepare(`UPDATE player_state SET marks = 100000 WHERE player_id = ?`).run(pid);
  const coin = (id, metal, rarity, extra = {}) => db.raw.prepare(
    `INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, nickname) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
  ).run(id, pid, 300 + id.length, metal, extra.shiny ? 1 : 0, extra.locked ? 1 : 0, rarity, extra.nick ?? null);
  ["a", "b", "c"].forEach(x => coin("c_f" + x, 3, 2));
  coin("c_keep", 3, 2, { shiny: true, locked: true, nick: "OLD FAITHFUL" });
  const fee = fuseFee(db.raw.prepare(`SELECT * FROM coins WHERE id LIKE 'c_f%'`).all());
  const r = (await go("fuse", { coinIds: ["c_fa", "c_fb", "c_fc"], targetId: "c_keep" })).result;
  assert.deepEqual([r.coin.id, r.coin.rarity, r.kept, r.fee], ["c_keep", 3, true, fee]);
  const k = db.raw.prepare(`SELECT * FROM coins WHERE id = 'c_keep'`).get();
  assert.deepEqual([k.rarity, k.seed, k.shiny, k.locked, k.nickname], [3, 306, 1, 1, "OLD FAITHFUL"], "its face, shine, lock and name kept");
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM coins WHERE id LIKE 'c_f%'`).get().n, 0, "the three are gone");
  const s = await loadState(db, pid);
  assert.equal(s.journal.c["3:3"], 1);
  assert.equal(s.marks, 100000 - fee);

  // a target must match, can't be one of the three, and must be there
  ["d", "e", "g"].forEach(x => coin("c_f" + x, 3, 2)); coin("c_other", 4, 2); coin("c_low", 3, 1);
  const three = ["c_fd", "c_fe", "c_fg"];
  await assert.rejects(go("fuse", { coinIds: three, targetId: "c_other" }), /must match/);
  await assert.rejects(go("fuse", { coinIds: three, targetId: "c_low" }), /must match/);
  await assert.rejects(go("fuse", { coinIds: three, targetId: "c_fd" }), /kept/);
  await assert.rejects(go("fuse", { coinIds: three, targetId: "c_nope" }), /gone/);
  assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM coins WHERE id IN ('c_fd','c_fe','c_fg')`).get().n, 3, "a refusal takes nothing");
});

test("seven chests: each holds only its own band of metals", async () => {
  const { rollCoin } = await import("../shared/economy.js");
  const { COIN_METAL_BY_CHEST } = await import("../shared/tuning.js");
  const r = seeded(42);
  COIN_METAL_BY_CHEST.forEach((band, tier) => {
    const allowed = new Set(band.map((w, m) => (w > 0 ? m : -1)).filter(m => m >= 0));
    for (let i = 0; i < 400; i++) assert.ok(allowed.has(rollCoin(tier, r).metalIdx), `tier ${tier}`);
  });
  assert.deepEqual([...new Set(Array.from({ length: 400 }, () => rollCoin(0, r).metalIdx))].sort(), [0, 1], "wooden: copper and bronze, nothing else");
});

test("seven chests: a tier can't come before its gate, by the odds or by trading up", async () => {
  const { chestTierWeights, topChestFor, offerScroll } = await import("../shared/economy.js");
  const { CHESTS } = await import("../shared/tuning.js");
  for (let n = 0; n < 60; n++) {
    const w = chestTierWeights(n), top = topChestFor(n);
    w.forEach((x, t) => { if (t > top) assert.equal(x, 0, `tier ${t} at ${n} chests`); });
    assert.equal(CHESTS.opensAt[top] <= n, true);
  }
  assert.equal(topChestFor(0), 0); assert.equal(topChestFor(12), 3); assert.equal(topChestFor(45), 6);
  // a mythic scroll trades up, but never past the gate: 6 chests in, gilded at most
  const r = seeded(9);
  for (let i = 0; i < 300; i++) {
    const { chest } = offerScroll({ favour: 0, tier: 2, cost: 1, best: 0, chests: 6 }, 5, r);
    assert.ok(chest !== null && chest <= 2, `got ${chest}`);
  }
});

test("migration 025: chests and decided pots move to the chest they were", async () => {
  const { db, pid } = await world();
  const { readFileSync } = await import("node:fs");
  db.raw.exec(`DELETE FROM chests`);
  [0, 1, 2, 3, 4].forEach(t => db.raw.prepare(`INSERT INTO chests (id, player_id, tier, created_at) VALUES (?, ?, ?, 1)`).run("k_m" + t, pid, t));
  db.raw.prepare(`UPDATE player_state SET chest_tier = 3, chest_cost = 120 WHERE player_id = ?`).run(pid);
  db.raw.exec(readFileSync("migrations/025_seven_chests.sql", "utf8"));
  const tiers = db.raw.prepare(`SELECT id, tier FROM chests ORDER BY id`).all().map(r => r.tier);
  assert.deepEqual(tiers, [0, 1, 2, 4, 6], "obsidian to 4, void to 6");
  const ps = db.raw.prepare(`SELECT chest_tier, chest_cost FROM player_state WHERE player_id = ?`).get(pid);
  assert.deepEqual([ps.chest_tier, ps.chest_cost], [4, 110]);
});

test("migration 026: Star-Touched for a star among the first fifty, where certain", async () => {
  const { db, pid } = await world("fifty");
  const { readFileSync } = await import("node:fs");
  db.raw.prepare(`UPDATE players SET created_at = ? WHERE id = ?`).run(1794441600000 + 5, pid);
  for (let i = 0; i < 30; i++) db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES (?, ?, 1, 2, 0, 0, 1, ?, 0)`).run("c_f" + i, pid, 10 + i);
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty, sign) VALUES ('c_fs', ?, 1, 10, 0, 0, 1, 99, 0, 3)`).run(pid);
  db.raw.prepare(`UPDATE player_state SET journal = '{"c":{"2:1":40,"10:1":1}}' WHERE player_id = ?`).run(pid);   // 10 gone: 31 + 10 = 41
  const run = () => db.raw.exec(readFileSync("migrations/026_star_touched_fifty.sql", "utf8"));
  run(); run();
  assert.deepEqual(JSON.parse(db.raw.prepare(`SELECT owned_titles FROM player_state WHERE player_id = ?`).get(pid).owned_titles), ["first_star"]);
});

test("metal sets: coins held count too (the journal began late and was never backfilled)", async () => {
  const { db, pid } = await world();
  const { METAL_SETS } = await import("../shared/tuning.js");
  db.raw.prepare(`UPDATE player_state SET journal = json_set(journal, '$.c', json('{"4:0":1,"4:1":1}')) WHERE player_id = ?`).run(pid);
  [2, 3, 4, 5].forEach(r => db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES (?, ?, 1, 4, 0, 0, ?, 1, 0)`).run("c_ice" + r, pid, r));
  const m0 = db.raw.prepare(`SELECT marks FROM player_state WHERE player_id = ?`).get(pid).marks;
  const s = await loadState(db, pid);
  assert.deepEqual(s.setBonus, [{ metal: 4, marks: METAL_SETS.bonus[4] }]);
  assert.equal(s.marks, m0 + METAL_SETS.bonus[4]);
  // a dusty coin is not yet found
  db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES ('c_d5', ?, 1, 2, 0, 0, 5, 1, 1)`).run(pid);
  [0, 1, 2, 3, 4].forEach(r => db.raw.prepare(`INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES (?, ?, 1, 2, 0, 0, ?, 1, 0)`).run("c_sv" + r, pid, r));
  assert.ok(!(await loadState(db, pid)).setBonus);
});

/* ─── the notice board ─────────────────────────────────────────────── */
async function boardWorld() {
  const { db, pid: amy } = await world("amy", 1000);
  const ids = { amy };
  for (const n of ["ben", "cat", "dan"]) ids[n] = (await register(db, { username: n, pin: "4821", ip: "3.3.3." + n.length, now: 1000 })).body.player.id;
  db.raw.prepare(`UPDATE player_state SET xp = 100000`).run();
  const T = Date.parse("2026-12-03T10:00:00Z");
  const as = (pid, action, body = {}, now = T) => act(db, pid, { action, ...body }, { now });
  return { db, ...ids, T, as };
}

test("board: post, see, replace, take down; gated, worded, no links", async () => {
  const { db, amy, ben, T, as } = await boardWorld();
  db.raw.prepare(`UPDATE player_state SET xp = 0 WHERE player_id = ?`).run(ben);
  await assert.rejects(as(ben, "post", { kind: "notice", text: "hi" }), /level 5/);
  db.raw.prepare(`UPDATE player_state SET xp = 100000 WHERE player_id = ?`).run(ben);
  await assert.rejects(as(amy, "post", { kind: "shout", text: "hi" }), /Wanted/);
  await assert.rejects(as(amy, "post", { kind: "wanted", metal: 3, text: "gold" }), /metal and a rarity/);
  await assert.rejects(as(amy, "post", { kind: "wanted", metal: 99, rarity: 1, text: "x" }), /Which coin/);
  await assert.rejects(as(amy, "post", { kind: "notice", text: "   " }), /Say something/);
  await assert.rejects(as(amy, "post", { kind: "notice", text: "x".repeat(121) }), /120/);
  await assert.rejects(as(amy, "post", { kind: "notice", text: "trade me at discord.gg/abc" }), /links/);
  await as(amy, "post", { kind: "wanted", metal: 3, rarity: 4, text: "<b>legendary gold</b>, paying well" });
  const seen = (await as(ben, "board")).result.list;
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].by, seen[0].kind, seen[0].metal, seen[0].rarity, seen[0].mine], ["amy", "wanted", 3, 4, false]);
  assert.equal(seen[0].text, "<b>legendary gold</b>, paying well", "kept as plain text");
  await assert.rejects(as(amy, "post", { kind: "notice", text: "again" }, T + 60_000), /ten minutes/);
  await as(amy, "post", { kind: "offering", text: "spare ice coins" }, T + 11 * 60_000);
  const after = (await as(amy, "board", {}, T + 11 * 60_000)).result.list;
  assert.equal(after.length, 1, "one each: the new one replaced the old");
  assert.equal(after[0].kind, "offering"); assert.equal(after[0].mine, true);
  await as(amy, "unpost", {}, T + 12 * 60_000);
  assert.equal((await as(ben, "board", {}, T + 12 * 60_000)).result.list.length, 0);
  // three days, then gone
  await as(ben, "post", { kind: "notice", text: "hello all" }, T);
  assert.equal((await as(amy, "board", {}, T + 3 * 86400e3 + 1)).result.list.length, 0);
});

test("board: three reports from different players take a notice down (but its author still sees it)", async () => {
  const { amy, ben, cat, dan, as } = await boardWorld();
  const { id } = (await as(amy, "post", { kind: "notice", text: "rude words" })).result;
  await assert.rejects(as(amy, "report", { noticeId: id }), /yours/);
  await as(ben, "report", { noticeId: id }); await as(ben, "report", { noticeId: id });   // twice counts once
  await as(cat, "report", { noticeId: id });
  assert.equal((await as(dan, "board")).result.list.length, 1, "two reports: still up");
  await as(dan, "report", { noticeId: id });
  assert.equal((await as(ben, "board")).result.list.length, 0, "three: down");
  assert.equal((await as(amy, "board")).result.list.length, 1, "its author still sees it");
});

test("migration 028: Luck of a Thousand Lifetimes for DanteDaddy alone, told once", async () => {
  const { db, pid } = await world("DanteDaddy");
  const other = (await register(db, { username: "someone", pin: "4821", ip: "4.4.4.4", now: 1000 })).body.player.id;
  const { readFileSync } = await import("node:fs");
  const run = () => db.raw.exec(readFileSync("migrations/028_luck_of_a_thousand_lifetimes.sql", "utf8"));
  run(); run();
  const s = await loadState(db, pid);
  assert.deepEqual(s.ownedTitles.filter(t => t === "thousand_lifetimes"), ["thousand_lifetimes"], "theirs, once");
  assert.equal(s.houseGift.title, "thousand_lifetimes");
  assert.match(s.houseGift.line, /GODS HAVE SMILED/);
  assert.ok(!(await loadState(db, pid)).houseGift, "told once");
  run();
  assert.ok(!(await loadState(db, pid)).houseGift, "and not again after a rerun");
  assert.ok(!(await loadState(db, other)).ownedTitles.includes("thousand_lifetimes"), "nobody else");
});

/* ─── leaderboards ────────────────────────────────────────────────── */
import { crownDue, vaultValue, ranks } from "../server/ranks.js";
import { seasonOf, seasonEnd, endedSeasons, crownOf, crownByLabel } from "../shared/ranks.js";

test("ranks: seasons are calendar quarters, and nothing before Q4 2026 is ever crowned", () => {
  assert.equal(seasonOf(Date.parse("2026-11-26T05:00:00Z")), "2026Q4");
  assert.equal(seasonEnd("2026Q4"), Date.parse("2027-01-01T00:00:00Z"));
  assert.deepEqual(endedSeasons(Date.parse("2026-12-31T23:59:59Z")), []);
  assert.deepEqual(endedSeasons(Date.parse("2027-04-02T00:00:00Z")), ["2026Q4", "2027Q1"]);
  const c = crownOf("crown:OC:2026Q4");
  assert.equal(c.label, "Rank #1 Oceania · Q4 2026");
  assert.equal(crownOf("crown:G:2027Q1").label, "Richest Vault · Q1 2027");
  assert.equal(crownByLabel("Rank #1 Oceania · Q4 2026").id, "crown:OC:2026Q4");
  assert.equal(crownByLabel("Rank #1 North America · Q4 2026").id, "crown:NA:2026Q4");
  assert.equal(crownByLabel("Richest Vault · Q1 2027").id, "crown:G:2027Q1");
  assert.equal(crownOf("crown:XX:2026Q4"), null);
});

test("ranks: a region is kept from the first load, and the vault's worth follows its coins", async () => {
  const { db, pid } = await world("roamer");
  const plantCoin = (id, metal, rarity, dusty = 0) => db.raw.prepare(
    `INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES (?, ?, 77, ?, 0, 0, ?, 1, ?)`).run(id, pid, metal, rarity, dusty);
  plantCoin("c_v1", 4, 2); plantCoin("c_v2", 6, 3); plantCoin("c_v3", 9, 4, 1);
  let s = await loadState(db, pid, Date.now(), 0, "ZZ");
  assert.equal(s.region, null, "an unknown continent is not kept");
  s = await loadState(db, pid, Date.now(), 0, "OC");
  s = await loadState(db, pid, Date.now(), 0, "EU");
  assert.equal(db.raw.prepare(`SELECT region FROM players WHERE id = ?`).get(pid).region, "OC", "kept from the first sighting");
  const rows = db.raw.prepare(`SELECT * FROM coins WHERE player_id = ?`).all(pid);
  const worth = vaultValue(rows);
  assert.equal(worth, rows.filter(r => !r.dusty).reduce((n, r) => n + coinValue(Object.assign(mkCoin(r.seed, 1, r.metal_idx), { rarity: r.rarity })), 0), "the dusty one doesn't count");
  assert.equal(s.vaultValue, worth);
  assert.equal(db.raw.prepare(`SELECT vault_value v FROM player_state WHERE player_id = ?`).get(pid).v, worth);
  await driver(db, pid, seeded(1))("sell", { coinIds: ["c_v2"] });
  assert.ok(db.raw.prepare(`SELECT vault_value v FROM player_state WHERE player_id = ?`).get(pid).v < worth, "selling lowers it");
});

test("ranks: the world's board and a region's, and where you stand", async () => {
  const db = makeDb();
  const mk = async (name, region, value) => {
    const r = await register(db, { username: name, pin: "4821", ip: "1.1.1." + name.length, now: 1000 });
    const id = r.body.player.id;
    db.raw.prepare(`UPDATE players SET region = ? WHERE id = ?`).run(region, id);
    db.raw.prepare(`UPDATE player_state SET vault_value = ? WHERE player_id = ?`).run(value, id);
    return id;
  };
  const me = await mk("kiwi", "OC", 500);
  await mk("aussie", "OC", 900); await mk("brit", "EU", 2000); await mk("nobody", "EU", 0); await mk("yank", "NA", 700);
  // the board itself (through act, the state load after it would re-count these hand-set values from coins)
  const go = b => ranks(db, me, b ? { board: b } : {}, { now: Date.parse("2026-11-26T05:00:00Z") }).then(result => ({ result }));
  const w = (await go()).result;
  assert.deepEqual(w.rows.map(r => r.username), ["brit", "aussie", "yank", "kiwi"], "nobody with nothing is left off");
  assert.deepEqual([w.board, w.me.rank, w.me.value, w.region, w.season, w.endsAt], ["G", 4, 500, "OC", "2026Q4", Date.parse("2027-01-01T00:00:00Z")]);
  const oc = (await go("OC")).result;
  assert.deepEqual([oc.rows.map(r => r.username), oc.me.rank], [["aussie", "kiwi"], 2]);
  const eu = (await go("EU")).result;
  assert.deepEqual([eu.rows.map(r => r.username), eu.me.rank], [["brit"], null], "not your region: no rank on it");
  await refuses(go("XX"), 400);
});

test("ranks: when a season ends, each board's first is crowned once, from their coins as they are", async () => {
  const db = makeDb();
  const mk = async (name, region) => {
    const r = await register(db, { username: name, pin: "4821", ip: "2.2.2." + name.length, now: 1000 });
    db.raw.prepare(`UPDATE players SET region = ? WHERE id = ?`).run(region, r.body.player.id);
    return r.body.player.id;
  };
  const coin = (pid, id, metal, rarity) => db.raw.prepare(
    `INSERT INTO coins (id, player_id, seed, metal_idx, shiny, locked, rarity, acquired_at, dusty) VALUES (?, ?, 5, ?, 0, 0, ?, 1, 0)`).run(id, pid, metal, rarity);
  const kiwi = await mk("kiwi", "OC"), aussie = await mk("aussie", "OC"), brit = await mk("brit", "EU");
  coin(kiwi, "c_k1", 9, 4); coin(aussie, "c_a1", 5, 2); coin(brit, "c_b1", 8, 3);
  for (const p of [kiwi, aussie, brit]) await loadState(db, p);
  // a stale value: the aussie's row says rich, but the coins say otherwise
  db.raw.prepare(`UPDATE player_state SET vault_value = 99999999 WHERE player_id = ?`).run(aussie);

  assert.equal(await crownDue(db, Date.parse("2026-12-31T23:59:00Z")), 0, "not yet");
  const at = Date.parse("2027-01-01T00:01:00Z");
  assert.equal(await crownDue(db, at), 3, "the world, Oceania and Europe");
  assert.equal(await crownDue(db, at + 60e3), 0, "and only once");
  const owned = p => JSON.parse(db.raw.prepare(`SELECT owned_titles t FROM player_state WHERE player_id = ?`).get(p).t || "[]");
  assert.deepEqual(owned(kiwi).sort(), ["crown:G:2026Q4", "crown:OC:2026Q4"], "re-counted: the kiwi is richest");
  assert.deepEqual(owned(brit), ["crown:EU:2026Q4"]);
  assert.deepEqual(owned(aussie), []);
  const s = await loadState(db, kiwi);
  assert.deepEqual(s.crowned.map(c => c.title).sort(), ["crown:G:2026Q4", "crown:OC:2026Q4"]);
  assert.match(s.crowned.find(c => c.title === "crown:OC:2026Q4").line, /RICHEST VAULT IN OCEANIA AT THE END OF Q4 2026/);
  assert.equal((await loadState(db, kiwi)).crowned, undefined, "told once");
  // and it can be worn
  await patchCosmetics(db, kiwi, { state: { selectedTitle: "Rank #1 Oceania · Q4 2026" } });
  await assert.rejects(patchCosmetics(db, aussie, { state: { selectedTitle: "Rank #1 Oceania · Q4 2026" } }), /not yours/);
  const board = (await act(db, kiwi, { action: "ranks", board: "OC" }, { now: at })).result;
  assert.deepEqual(board.crowns.map(c => [c.season, c.username]), [["2026Q4", "kiwi"]]);
});

test("the Long Night's presents may hold one of its banners, never one already owned", async () => {
  const { eventChestHolds, eventById } = await import("../shared/events.js");
  const ev = eventById("longnight26");
  const owned = { tomes: [], titles: [], effects: [], frames: ["xmas_star", "xmas_square", "xmas_chimneys"] };
  assert.equal(eventChestHolds(ev, 3, 5, owned, () => 0).banner, "xmas_rooftops", "the one left");
  assert.equal(eventChestHolds(ev, 3, 5, { ...owned, frames: [...owned.frames, "xmas_rooftops"] }, () => 0).banner, null, "all four owned");
  assert.equal(eventChestHolds(ev, 3, 0, owned, () => 0.5).banner, null, "a plain scroll's present, mostly not");
});

test("the Lantern Days: its own season, set, book, title, effect and banners, all of them defined", async () => {
  const { eventChestHolds, eventById, eventAhead, PROFILE_FX } = await import("../shared/events.js");
  const { TOME_BY_ID } = await import("../shared/tomes.js");
  const ev = eventById("lunar27");
  assert.equal(SEASONS[ev.season].look, "lunar");
  assert.equal(SEASONS[ev.season].valueMul, 1.5);
  assert.equal(RELICS[ev.relics].event, "lunar27");
  assert.equal(RELICS[ev.relics].coins.length, 3);
  assert.ok(TOME_BY_ID[ev.tome.id], "its book exists");
  assert.ok(PROFILE_FX[ev.effect.id], "its effect exists");
  const data = readFileSync(new URL("../src/lib/data.js", import.meta.url), "utf8");
  for (const id of ev.banners.ids) assert.match(data, new RegExp(`\\b${id}:`), `${id} is a banner`);
  assert.match(data, /id:"lunar27"/, "its title exists");
  // its envelopes may hold its own banners, never the Long Night's
  const owned = { tomes: [], titles: [], effects: [], frames: [] };
  assert.ok(ev.banners.ids.includes(eventChestHolds(ev, 3, 5, owned, () => 0).banner));
  // it does not overlap the Long Night, and before it begins it is the one ahead
  const day = iso => Math.floor(Date.parse(iso + "T00:00:00Z") / 86400e3);
  assert.equal(eventOn(day("2027-01-20")), null);
  assert.equal(eventOn(day("2027-02-05")).id, "lunar27");
  assert.equal(eventOn(day("2027-02-21")), null);
  const ahead = eventAhead(day("2027-01-20"));
  assert.equal(ahead.ev.id, "lunar27"); assert.equal(ahead.live, false); assert.equal(ahead.days, 16);
  assert.equal(eventAhead(day("2027-02-20")).days, 1, "its last day");
});

test("the record: opening a chest is counted, and the profile's record reads the counts", async () => {
  const { profileRecord } = await import("../shared/economy.js");
  const { db, pid } = await world();
  const go = driver(db, pid, () => 0.5, Date.parse("2026-11-20T10:00:00Z"));
  db.raw.prepare(`INSERT INTO chests (id, player_id, tier, created_at) VALUES ('k_rec1', ?, 1, 1), ('k_rec2', ?, 1, 1)`).run(pid, pid);
  await go("open", { chestId: "k_rec1" }); await go("open", { chestId: "k_rec2" });
  const s = await loadState(db, pid);
  assert.equal(s.stats.opened, 2);
  const rec = Object.fromEntries(profileRecord({ ...s.stats, duels: 3, duelsWon: 2 }));
  assert.equal(rec["CHESTS OPENED"], 2);
  assert.equal(rec["DUELS WON"], "2 / 3");
  assert.equal(profileRecord()[0][1], 0, "nothing counted yet reads 0");
});
