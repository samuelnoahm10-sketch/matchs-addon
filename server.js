// Addon Stremio simple : affiche les matchs (ESPN) dans Nuvio. Node 18+ requis.
const http = require("http");
const sharp = require("sharp");
const PORT = process.env.PORT || 7000;

const LEAGUES = {
  "eng.1": "Premier League",
  "esp.1": "LaLiga",
  "fra.1": "Ligue 1",
  "uefa.champions": "Ligue des champions",
  "ita.1": "Serie A",
  "ger.1": "Bundesliga",
};

const manifest = {
  id: "community.matchs.perso",
  version: "1.0.0",
  name: "Matchs",
  description: "Matchs de foot en direct, du jour et à venir",
  resources: ["catalog", "meta", "stream"],
  types: ["tv"],
  idPrefixes: ["match:"],
  catalogs: [
    { type: "tv", id: "live", name: "En direct maintenant" },
    { type: "tv", id: "today", name: "Aujourd'hui" },
    { type: "tv", id: "upcoming", name: "À venir" },
    ...Object.entries(LEAGUES).map(([id, name]) => ({ type: "tv", id, name })),
  ],
};

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");

let cache = { time: 0, events: [] };
let lastInfo = {};

async function fetchDay(league, leagueName, day) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${day}`;
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const data = await r.json();
  const out = [];
  for (const e of data.events || []) {
    const comp = e.competitions[0];
    const home = comp.competitors.find((c) => c.homeAway === "home");
    const away = comp.competitors.find((c) => c.homeAway === "away");
    out.push({
      id: `match:${league}:${e.id}`,
      league,
      leagueName,
      date: new Date(e.date),
      state: e.status.type.state, // pre | in | post
      home: home.team.displayName,
      away: away.team.displayName,
      logoHome: home.team.logo,
      logoAway: away.team.logo,
    });
  }
  return out;
}

async function loadEvents() {
  const age = Date.now() - cache.time;
  if (cache.events.length && age < 5 * 60 * 1000) return cache.events;
  if (!cache.events.length && age < 30 * 1000) return cache.events;

  const days = [];
  for (let i = 0; i < 7; i++) days.push(ymd(new Date(Date.now() + i * 86400000)));

  const info = {};
  const map = new Map();
  const tasks = [];
  for (const [league, leagueName] of Object.entries(LEAGUES)) {
    info[league] = 0;
    for (const day of days) {
      tasks.push(
        fetchDay(league, leagueName, day)
          .then((list) => { for (const e of list) map.set(e.id, e); info[league] += list.length; })
          .catch((err) => { info[league] = "erreur: " + err.message; })
      );
    }
  }
  await Promise.all(tasks);

  const events = [...map.values()].sort((a, b) => a.date - b.date);
  lastInfo = { heure: new Date().toISOString(), jours: days, total: events.length, ligues: info };
  cache = { time: Date.now(), events };
  return events;
}

function toMeta(e, base) {
  const heure = e.date.toLocaleString("fr-FR", {
    weekday: "short", day: "numeric", month: "short",
    hour: "2-digit", minute: "2-digit", timeZone: "Indian/Mauritius",
  });
  return {
    id: e.id,
    type: "tv",
    name: `${e.home} vs ${e.away}${e.state === "in" ? " 🔴 LIVE" : ""}`,
    poster: `${base}/poster/${encodeURIComponent(e.id)}.png?s=${e.state}`,
    posterShape: "poster",
    description: `${e.leagueName} • ${heure}`,
  };
}

function filterCatalog(events, id) {
  const today = ymd(new Date());
  if (id === "live") return events.filter((e) => e.state === "in");
  if (id === "today") return events.filter((e) => ymd(e.date) === today && e.state !== "post");
  if (id === "upcoming") return events.filter((e) => e.state === "pre");
  return events.filter((e) => e.league === id && e.state !== "post");
}

// ---------- Affiches ----------
const posterCache = new Map();
const esc = (t) => String(t).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c]));

async function logoData(url) {
  try {
    const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
    const png = await sharp(buf).resize(200, 200, { fit: "inside" }).png().toBuffer();
    return "data:image/png;base64," + png.toString("base64");
  } catch {
    return "";
  }
}

async function makePoster(e) {
  const key = e.id + e.state;
  if (posterCache.has(key)) return posterCache.get(key);
  const [h, a] = await Promise.all([logoData(e.logoHome), logoData(e.logoAway)]);
  const heure = e.date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Indian/Mauritius" });
  const jour = e.date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Indian/Mauritius" });
  const live = e.state === "in";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0b1b3a"/><stop offset="1" stop-color="#050a18"/></linearGradient></defs>
  <rect width="600" height="900" fill="url(#g)"/>
  <text x="300" y="90" font-family="sans-serif" font-size="34" font-weight="bold" fill="#9fb4d9" text-anchor="middle">${esc(e.leagueName)}</text>
  ${live ? '<rect x="230" y="130" width="140" height="48" rx="24" fill="#e11d48"/><text x="300" y="165" font-family="sans-serif" font-size="28" font-weight="bold" fill="#fff" text-anchor="middle">LIVE</text>' : ""}
  ${h ? `<image href="${h}" x="200" y="230" width="200" height="200"/>` : ""}
  <text x="300" y="490" font-family="sans-serif" font-size="30" font-weight="bold" fill="#fff" text-anchor="middle">${esc(e.home)}</text>
  <text x="300" y="550" font-family="sans-serif" font-size="36" fill="#f59e0b" text-anchor="middle">VS</text>
  ${a ? `<image href="${a}" x="200" y="580" width="200" height="200"/>` : ""}
  <text x="300" y="820" font-family="sans-serif" font-size="30" font-weight="bold" fill="#fff" text-anchor="middle">${esc(e.away)}</text>
  <text x="300" y="870" font-family="sans-serif" font-size="26" fill="#9fb4d9" text-anchor="middle">${esc(jour)} • ${heure}</text>
</svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  if (posterCache.size > 200) posterCache.clear();
  posterCache.set(key, png);
  return png;
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Content-Type", "application/json");
  const path = decodeURIComponent(req.url.split("?")[0]);
  const send = (obj) => res.end(JSON.stringify(obj));
  const proto = req.headers["x-forwarded-proto"] || "http";
  const base = `${proto}://${req.headers.host}`;

  try {
    if (path === "/manifest.json") return send(manifest);
    if (path === "/debug") { await loadEvents(); return send(lastInfo); }

    let m = path.match(/^\/catalog\/tv\/([^/]+?)(?:\/.*)?\.json$/);
    if (m) {
      const events = await loadEvents();
      return send({ metas: filterCatalog(events, m[1]).map((e) => toMeta(e, base)) });
    }

    m = path.match(/^\/meta\/tv\/(.+)\.json$/);
    if (m) {
      const events = await loadEvents();
      const e = events.find((x) => x.id === m[1]);
      return send({ meta: e ? toMeta(e, base) : null });
    }

    m = path.match(/^\/poster\/(.+)\.png$/);
    if (m) {
      const events = await loadEvents();
      const e = events.find((x) => x.id === m[1]);
      if (!e) { res.statusCode = 404; return res.end(); }
      const png = await makePoster(e);
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=300");
      return res.end(png);
    }

    if (/^\/stream\//.test(path)) return send({ streams: [] }); // étape 2 : chaînes TV

    res.statusCode = 404;
    send({ error: "introuvable" });
  } catch (err) {
    res.statusCode = 500;
    send({ error: err.message });
  }
});

server.listen(PORT, () => console.log(`Addon prêt sur le port ${PORT}`));
