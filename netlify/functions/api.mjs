import { getStore } from "@netlify/blobs";
import { QUESTIONS } from "./questions.mjs";

export const config = { path: "/api/*" };

const GRACE_MS = 2000;           // marginal för nätverksfördröjning efter nedräkningen
const MAX_NAME = 30;
const POINTS = [3, 2, 1];        // poäng för närmast, näst närmast och tredje närmast i varje runda

const store = () => getStore({ name: "arets-siffra", consistency: "strong" });
const env = (k) => (globalThis.Netlify?.env?.get?.(k)) ?? process.env[k];

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

const newGameId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const newId = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);

async function readState(st) {
  let s = await st.get("state", { type: "json" });
  if (!s) {
    s = { game: newGameId(), phase: "lobby", round: -1, endsAt: null, duration: 25 };
    await st.setJSON("state", s);
  }
  return s;
}

async function listKeys(st, prefix) {
  const { blobs } = await st.list({ prefix });
  return blobs.map((b) => b.key);
}

// Namn lagras i nyckeln så att en enda list-operation ger alla deltagare (färre anrop per poll).
async function players(st, game) {
  const keys = await listKeys(st, `${game}/name/`);
  const out = {};
  for (const k of keys) {
    const rest = k.slice(`${game}/name/`.length);
    const i = rest.indexOf("~");
    out[rest.slice(0, i)] = { name: decodeURIComponent(rest.slice(i + 1)) };
  }
  return out;
}

async function allResults(st, game, upTo) {
  const list = await Promise.all(Array.from({ length: upTo + 1 }, (_, r) => st.get(`${game}/result/${r}`, { type: "json" })));
  return list.filter(Boolean);
}

function leaderboard(resList, playerMap) {
  const t = {};
  for (const p of Object.keys(playerMap)) t[p] = { pid: p, name: playerMap[p].name, points: 0, wins: 0, errSum: 0, n: 0 };
  for (const res of resList) {
    res.all.forEach((g, i) => {
      if (!t[g.pid]) return;
      t[g.pid].errSum += g.rel; t[g.pid].n += 1;
      t[g.pid].points += POINTS[i] ?? 0;
      if (i === 0) t[g.pid].wins += 1;
    });
  }
  return Object.values(t)
    .map((x) => ({ pid: x.pid, name: x.name, points: x.points, wins: x.wins, avgErr: x.n ? x.errSum / x.n : null, answered: x.n }))
    .sort((a, b) => b.points - a.points || (a.avgErr ?? 9e9) - (b.avgErr ?? 9e9) || a.name.localeCompare(b.name, "sv"));
}

function publicQuestion(i) {
  const q = QUESTIONS[i];
  return q ? { cat: q.cat, q: q.q, ctx: q.ctx } : null;
}

async function computeResult(st, s) {
  const r = s.round;
  const q = QUESTIONS[r];
  const keys = await listKeys(st, `${s.game}/guess/${r}/`);
  const pm = await players(st, s.game);
  const all = [];
  await Promise.all(keys.map(async (k) => {
    const g = await st.get(k, { type: "json" });
    const pid = k.split("/").pop();
    if (g && pm[pid]) {
      const diff = Math.abs(g.value - q.answer);
      all.push({ pid, name: pm[pid].name, value: g.value, at: g.at, diff, rel: diff / q.answer });
    }
  }));
  all.sort((a, b) => a.diff - b.diff || a.at - b.at);
  const res = { round: r, answer: q.answer, label: q.label, fun: q.fun, source: q.source, count: all.length, winner: all[0]?.pid ?? null, all };
  await st.setJSON(`${s.game}/result/${r}`, res);
  const board = leaderboard(await allResults(st, s.game, r), pm);
  await st.setJSON(`${s.game}/board`, board);
  return res;
}

async function handleState(req, st) {
  const url = new URL(req.url);
  const pid = url.searchParams.get("pid");
  const s = await readState(st);
  const inRound = s.round >= 0 && s.round < QUESTIONS.length;
  const showResults = s.phase === "reveal" || s.phase === "final";
  const [pm, guessKeys, myGuess, cur, board] = await Promise.all([
    players(st, s.game),
    inRound ? listKeys(st, `${s.game}/guess/${s.round}/`) : [],
    inRound && pid ? st.get(`${s.game}/guess/${s.round}/${pid}`, { type: "json" }) : null,
    s.phase === "reveal" ? st.get(`${s.game}/result/${s.round}`, { type: "json" }) : null,
    showResults ? st.get(`${s.game}/board`, { type: "json" }) : null
  ]);
  const out = {
    game: s.game, phase: s.phase, round: s.round, total: QUESTIONS.length,
    endsAt: s.endsAt, duration: s.duration, now: Date.now(), playerCount: Object.keys(pm).length,
    me: pid && pm[pid] ? { pid, name: pm[pid].name } : null
  };
  if (s.phase === "lobby") out.names = Object.values(pm).map((p) => p.name).sort((a, b) => a.localeCompare(b, "sv"));
  if (inRound) {
    out.question = publicQuestion(s.round);
    out.answeredCount = guessKeys.length;
    if (out.me) out.myGuess = myGuess ? myGuess.value : null;
  }
  if (cur) {
    const mine = out.me ? cur.all.find((g) => g.pid === pid) : null;
    out.result = {
      answer: cur.answer, label: cur.label, fun: cur.fun, source: cur.source, count: cur.count,
      top: cur.all.slice(0, 5).map((g, i) => ({ name: g.name, value: g.value, rel: g.rel, pts: POINTS[i] ?? 0 })),
      winnerName: cur.all[0]?.name ?? null,
      mine: mine ? { value: mine.value, rel: mine.rel, rank: cur.all.indexOf(mine) + 1, pts: POINTS[cur.all.indexOf(mine)] ?? 0 } : null
    };
  }
  if (showResults) {
    // Deltagare som gått med efter senaste avslöjandet läggs till med 0 poäng.
    const lb = [...(board || [])];
    for (const p of Object.keys(pm)) if (!lb.some((x) => x.pid === p)) lb.push({ pid: p, name: pm[p].name, points: 0, wins: 0, avgErr: null, answered: 0 });
    out.leaderboard = lb.slice(0, 10).map(({ name, points, wins, avgErr, answered }) => ({ name, points, wins, avgErr, answered }));
    if (out.me) {
      const pos = lb.findIndex((x) => x.pid === pid);
      out.myPosition = pos >= 0 ? { rank: pos + 1, points: lb[pos].points, of: lb.length } : null;
    }
  }
  return json(out);
}

async function handleJoin(req, st) {
  const body = await req.json().catch(() => ({}));
  const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_NAME);
  if (name.length < 2) return json({ error: "Skriv ditt namn (minst två tecken)." }, 400);
  const s = await readState(st);
  const pid = newId();
  await st.setJSON(`${s.game}/name/${pid}~${encodeURIComponent(name)}`, { joinedAt: Date.now() });
  return json({ pid, game: s.game, name });
}

function parseNumber(v) {
  if (typeof v === "number") return v;
  const cleaned = String(v ?? "").replace(/[\s\u00a0.,']/g, "");
  if (!/^\d{1,12}$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

async function handleGuess(req, st) {
  const body = await req.json().catch(() => ({}));
  const s = await readState(st);
  if (body.game !== s.game) return json({ error: "Spelet har startats om. Ladda om sidan." }, 409);
  if (s.phase !== "question" || body.round !== s.round) return json({ error: "Rundan är inte öppen för svar." }, 409);
  if (Date.now() > s.endsAt + GRACE_MS) return json({ error: "Tiden är ute." }, 409);
  const pm = await players(st, s.game);
  if (!pm[body.pid]) return json({ error: "Okänd spelare. Gå med igen." }, 403);
  const value = parseNumber(body.value);
  if (!Number.isFinite(value) || value < 0) return json({ error: "Skriv ett heltal, till exempel 125000." }, 400);
  const key = `${s.game}/guess/${s.round}/${body.pid}`;
  if (await st.get(key, { type: "json" })) return json({ error: "Du har redan svarat i den här rundan." }, 409);
  await st.setJSON(key, { value, at: Date.now() });
  return json({ ok: true, value });
}

async function handleHost(req, st) {
  const body = await req.json().catch(() => ({}));
  const pin = env("HOST_PIN");
  if (!pin) return json({ error: "HOST_PIN är inte satt i Netlify." }, 500);
  if (String(body.pin ?? "") !== String(pin)) return json({ error: "Fel PIN." }, 403);
  const s = await readState(st);
  const dur = Math.max(10, Math.min(120, Number(body.duration) || s.duration || 25));
  switch (body.action) {
    case "check": break;
    case "start":
    case "next": {
      const next = body.action === "start" ? 0 : s.round + 1;
      if (next >= QUESTIONS.length) { s.phase = "final"; s.endsAt = null; break; }
      if (s.phase === "question") return json({ error: "Visa svaret innan du går vidare." }, 409);
      s.round = next; s.phase = "question"; s.duration = dur; s.endsAt = Date.now() + dur * 1000;
      break;
    }
    case "reveal": {
      if (s.phase !== "question") return json({ error: "Ingen runda att visa svar för." }, 409);
      await computeResult(st, s);
      s.phase = "reveal"; s.endsAt = null;
      break;
    }
    case "final": s.phase = "final"; s.endsAt = null; break;
    case "reset": {
      const fresh = { game: newGameId(), phase: "lobby", round: -1, endsAt: null, duration: s.duration || 25 };
      await st.setJSON("state", fresh);
      return json({ ok: true, state: fresh });
    }
    default: return json({ error: "Okänd åtgärd." }, 400);
  }
  await st.setJSON("state", s);
  return json({ ok: true, state: s, nextLabel: s.round + 1 < QUESTIONS.length ? "Nästa runda" : "Visa slutresultat" });
}

export default async (req) => {
  const st = store();
  const route = new URL(req.url).pathname.replace(/^\/api\//, "").replace(/\/$/, "");
  try {
    if (route === "state" && req.method === "GET") return await handleState(req, st);
    if (route === "join" && req.method === "POST") return await handleJoin(req, st);
    if (route === "guess" && req.method === "POST") return await handleGuess(req, st);
    if (route === "host" && req.method === "POST") return await handleHost(req, st);
    return json({ error: "Hittades inte." }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "Något gick fel på servern. Försök igen." }, 500);
  }
};
