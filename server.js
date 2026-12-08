// ============================================================================
// 9/B. MODUL: server.js — Node.js HTTP + WebSocket szerver (SpaceDogs 5v5)
// - Kiszolgálja a statikus fájlokat (index.html és a 8 kliens modul).
// - Kezeli a fix "SpaceDogs" online szobát.
// - ÉBREDÉS / ALVÁS LOGIKA: Amint az első élő játékos belép, a szerver feléled és
//   elindítja a szimulációt (a többi hajót AI irányítja). Amikor az utolsó élő
//   játékos is kilép, a szoba leáll és a szerver újra alvó állapotba kerül (0% CPU).
// - Meccs vége után max 15 másodperces eredményhirdetés, majd automatikus új naprendszer.
// - Szaggatás és kidobás elleni védelem (ping/pong keep-alive, tömörített 20Hz állapotküldés).
// ============================================================================
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer, WebSocket } = require("ws");

// Betöltjük a közös játékmodulokat a globális térbe (world-gen.js vagy world.js nevet is elfogad)
require("./config-game.js");
require("./audio-fx.js");
require("./physics-collision.js");
if (fs.existsSync(path.join(__dirname, "world-gen.js"))) {
  require("./world-gen.js");
} else if (fs.existsSync(path.join(__dirname, "world.js"))) {
  require("./world.js");
}
require("./sim-engine.js");

const PORT = process.env.PORT || 8080;

// ================= STATIKUS HTTP FÁJLKISZOLGÁLÓ =================
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

const httpServer = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", room: globalThis.FIXED_ONLINE_ROOM, activePlayers: clients.size }));
    return;
  }

  let safeUrl = (req.url || "/").split("?")[0];
  if (safeUrl === "/") safeUrl = "/index.html";
  let filePath = path.join(__dirname, path.normalize(safeUrl).replace(/^(\.\.[\/\\])+/, ""));
  if (safeUrl === "/world-gen.js" && !fs.existsSync(filePath) && fs.existsSync(path.join(__dirname, "world.js"))) {
    filePath = path.join(__dirname, "world.js");
  }

  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("404 - File not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
});

// 5 perces (300s) Node.js HTTP timeout kikapcsolása hosszú WebSocket és proxy kapcsolatokhoz
httpServer.requestTimeout = 0;
httpServer.headersTimeout = 60000;
httpServer.keepAliveTimeout = 65000;

// Hibavédelem: váratlan hiba ne döntse be a szervert és ne dobja ki a játékosokat
process.on("uncaughtException", err => console.error("[SpaceDogs] UncaughtException:", err && err.message ? err.message : err));
process.on("unhandledRejection", err => console.error("[SpaceDogs] UnhandledRejection:", err && err.message ? err.message : err));
const clients = new Map(); // clientId -> { ws, id, shipId, team, input, needsWorld }
let nextClientId = 1;
let roomState = null;
let simInterval = null;
let broadcastTick = 0;
let nextProjId = 1;
let avgTickMs = 2;
let avgLagMs = 0;

let emptyRoomTimeout = null;

function getServerLoadInfo() {
  const activePlayers = getActivePlayingCount();
  const connClients = clients.size;
  const cpuPct = (avgTickMs / 25) * 100;
  const lagPct = (avgLagMs / 35) * 100;
  const playerPct = (activePlayers / 10) * 85 + Math.max(0, connClients - activePlayers) * 4;
  const loadPct = Math.round(Math.max(0, Math.min(100, Math.max(playerPct, cpuPct * 0.7 + lagPct * 0.5))));
  const level = loadPct >= 85 ? "overloaded" : (loadPct >= 50 ? "medium" : "stable");
  const sendEveryN = loadPct >= 85 ? 3 : (loadPct >= 50 ? 2 : 1); // 10Hz / 15Hz / 20Hz-30Hz dinamikus
  return { loadPct, level, sendEveryN, activePlayers, connClients };
}

function wakeUpServerRoom(minutes = 5) {
  if (emptyRoomTimeout) {
    clearTimeout(emptyRoomTimeout);
    emptyRoomTimeout = null;
  }
  const validMin = globalThis.TIME_OPTS.includes(Number(minutes)) ? Number(minutes) : 5;
  const baseDur = validMin * 60;
  const maxDur = baseDur + 120;

  if (!roomState) {
    roomState = globalThis.generateSolarSystem({
      isOnline: true,
      isServer: true,
      baseDuration: baseDur,
      maxDuration: maxDur,
      started: true
    });
    console.log(`[SpaceDogs] Szerver FELÉLEDT! Új naprendszer generálva (${validMin} perces meccs).`);
  }

  if (!simInterval) {
    let lastTick = Date.now();
    simInterval = setInterval(() => {
      const now = Date.now();
      const elapsed = now - lastTick;
      const dt = Math.min(0.05, Math.max(0.005, elapsed / 1000));
      avgLagMs = avgLagMs * 0.9 + Math.max(0, elapsed - 33) * 0.1;
      lastTick = now;
      const t0 = Date.now();
      tickServerRoom(dt);
      avgTickMs = avgTickMs * 0.9 + (Date.now() - t0) * 0.1;
    }, 33); // ~30 Hz fizikai szimuláció + dinamikus hálózati küldés
  }
}

function getActivePlayingCount() {
  let count = 0;
  for (const c of clients.values()) {
    if (c.joined) count++;
  }
  return count;
}

function buildLobbyRoster() {
  if (!roomState || !Array.isArray(roomState.ships)) {
    const rosterClasses = ["fighter", "fighter", "cruiser", "cruiser", "battleship"];
    const def = [];
    for (let i = 0; i < 5; i++) def.push({ id: "B" + (i + 1), team: "blue", shipClass: rosterClasses[i], isHuman: false, name: "" });
    for (let i = 0; i < 5; i++) def.push({ id: "R" + (i + 1), team: "red", shipClass: rosterClasses[i], isHuman: false, name: "" });
    return def;
  }
  return roomState.ships.map(s => ({
    id: s.id,
    team: s.team,
    shipClass: s.shipClass,
    isHuman: !!s.controlledBy,
    name: s.pilotName || ""
  }));
}

function broadcastLobbyRoster() {
  const load = getServerLoadInfo();
  const pkt = JSON.stringify({
    type: "lobby",
    room: globalThis.FIXED_ONLINE_ROOM,
    onlinePlayersCount: load.activePlayers,
    loadPct: load.loadPct,
    loadLevel: load.level,
    roster: buildLobbyRoster()
  });
  for (const c of clients.values()) {
    if (c.ws.readyState === WebSocket.OPEN) {
      try { c.ws.send(pkt); } catch (_) {}
    }
  }
}

// Kényszerített alvó mód (0% CPU): leállítja a szimulációt és nullázza a szobát (költségkímélés)
function forceSleepServerRoom(reasonLog) {
  if (emptyRoomTimeout) {
    clearTimeout(emptyRoomTimeout);
    emptyRoomTimeout = null;
  }
  if (simInterval) {
    clearInterval(simInterval);
    simInterval = null;
  }
  if (roomState) {
    for (const c of clients.values()) {
      c.joined = false;
      c.shipId = null;
    }
    roomState = null;
    if (reasonLog) console.log(reasonLog);
  }
  broadcastLobbyRoster();
}

function getActiveHumanCount() {
  let count = 0;
  for (const c of clients.values()) {
    if (c.joined && !c.idleAi) count++;
  }
  return count;
}

// Ha nincs aktív ember játékos a szerveren (vagy mindenki passzív / AI veszi át), 30 másodperc múlva kilép és a szerver elalszik (0% CPU)
function sleepServerRoomIfEmpty() {
  if (getActiveHumanCount() > 0) {
    if (emptyRoomTimeout) {
      clearTimeout(emptyRoomTimeout);
      emptyRoomTimeout = null;
    }
    return;
  }
  if (roomState && !emptyRoomTimeout) {
    console.log("[SpaceDogs] Nincs aktív ember játékos — 30 mp múlva kilép a játék és a szerver elalszik (0% CPU)...");
    emptyRoomTimeout = setTimeout(() => {
      emptyRoomTimeout = null;
      if (getActiveHumanCount() === 0) {
        const exitPkt = JSON.stringify({
          type: "forceExit",
          reason: "No active human players for 30s — server entering sleep mode."
        });
        for (const c of clients.values()) {
          if (c.joined && c.ws.readyState === WebSocket.OPEN) {
            try { c.ws.send(exitPkt); } catch (_) {}
          }
        }
        forceSleepServerRoom("[SpaceDogs] 30 mp eltelt aktív ember játékos nélkül — a játék kilépett, a szerver ALVÓ állapotba lépett (0% CPU).");
      }
    }, 30000);
  }
}

// Szabad AI hajó kiosztása az érkező élő játékosnak (vagy visszacsatlakozáskor a korábbi hajója visszaadása)
function assignShipToClient(client, preferredTeam = "auto") {
  if (!roomState || !Array.isArray(roomState.ships)) return null;

  // Ha már volt hajója, felszabadítjuk
  for (const s of roomState.ships) {
    if (s.controlledBy === client.id) {
      s.controlledBy = null;
      s.pilotName = "";
    }
  }

  const nowMs = Date.now();
  let chosen = null;
  if (client.sessionId) {
    chosen = roomState.ships.find(s => s.reservedForSession === client.sessionId && (s.reservedUntil || 0) > nowMs && !s.controlledBy) || null;
  }

  const freeBlue = roomState.ships.filter(s => s.team === "blue" && !s.controlledBy);
  const freeRed = roomState.ships.filter(s => s.team === "red" && !s.controlledBy);
  const humanBlue = roomState.ships.filter(s => s.team === "blue" && !!s.controlledBy).length;
  const humanRed = roomState.ships.filter(s => s.team === "red" && !!s.controlledBy).length;

  if (!chosen) {
    if (preferredTeam === "blue" && freeBlue.length) {
      chosen = freeBlue[0];
    } else if (preferredTeam === "red" && freeRed.length) {
      chosen = freeRed[0];
    } else {
      if (humanBlue <= humanRed && freeBlue.length) chosen = freeBlue[0];
      else if (freeRed.length) chosen = freeRed[0];
      else if (freeBlue.length) chosen = freeBlue[0];
    }
  }

  if (chosen) {
    chosen.controlledBy = client.id;
    chosen.pilotName = client.name || "Pilot";
    chosen.reservedForSession = client.sessionId || null;
    chosen.reservedUntil = 0;
    client.shipId = chosen.id;
    client.team = chosen.team;
  }
  return chosen;
}

// ================= SZIMULÁCIÓS LÉPTETÉS ÉS DELTA + ESEMÉNY-ALAPÚ ÁLLAPOTKÜLDÉS =================
// Közös tick-szintű előkészítés: a hajók metaadatait, objektumokat és lövedékeket tick-enként egyszer számoljuk ki,
// nem pedig kliensenként újra, így 10 játékosnál is ~80-90%-kal kevesebb CPU és GC terhelés keletkezik.
function prepareSharedFrame(st) {
  const r1 = v => Math.round((v || 0) * 10) / 10;

  for (const p of st.projectiles) {
    if (!p._nid) {
      p._nid = nextProjId++;
      if (nextProjId > 1000000000) nextProjId = 1;
    }
  }

  const fullProjList = st.projectiles.map(p => ({
    id: p._nid, kind: p.kind, team: p.team, x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy), color: p.color, life: r1(p.life)
  }));
  const compactProjList = st.projectiles.map(p => [
    p._nid, p.kind, p.team, r1(p.x), r1(p.y), r1(p.vx), r1(p.vy), p.color, r1(p.life)
  ]);

  const tHash = st.turrets.map(t => `${t.id}:${t.owner || ""}:${Math.round(t.captureProgress || 0)}:${Math.round(t.hp || 0)}:${Math.round(t.cargo || 0)}`).join("|");

  const nodesCompact = st.nodes.map(n => [
    n.id, n.type, r1(n.x), r1(n.y), r1(n.vx), r1(n.vy),
    r1(n.radius), Number((n.rot || 0).toFixed(2)), Number((n.rotSpeed || 0).toFixed(2)),
    r1(n.hp), n.maxHp, r1(n.respawnTimer)
  ]);

  const shipsPre = st.ships.map(s => {
    const angle3 = Number((s.angle || 0).toFixed(3));
    const resp1 = s.respawnTimer > 0 ? Math.max(0.1, r1(s.respawnTimer)) : 0;
    const idleFlag = !!s.idleAiControlled;
    const dyn = {
      id: s.id,
      x: r1(s.x), y: r1(s.y), vx: r1(s.vx), vy: r1(s.vy),
      angle: angle3,
      hp: r1(s.hp), armor: r1(s.armor), fuel: r1(s.fuel), energy: r1(s.energy),
      cargo: r1(s.cargo), materials: r1(s.materials),
      throttle: s.throttle,
      respawnTimer: resp1,
      idleAiControlled: idleFlag
    };
    const dynArr = [
      s.id, dyn.x, dyn.y, dyn.vx, dyn.vy, angle3,
      dyn.hp, dyn.armor, dyn.fuel, dyn.energy, dyn.cargo, dyn.materials,
      s.throttle, resp1, idleFlag ? 1 : 0
    ];
    const meta = {
      team: s.team, shipClass: s.shipClass, controlledBy: s.controlledBy, pilotName: s.pilotName || "",
      w2Type: s.w2Type, switchCount: s.switchCount, kills: s.kills, deaths: s.deaths,
      radius: s.radius, mass: s.mass, levels: s.levels,
      maxHp: s.maxHp, maxArmor: s.maxArmor, maxFuel: s.maxFuel, maxEnergy: s.maxEnergy,
      maxSpeed: s.maxSpeed, thrustBase: s.thrustBase, maxCargo: s.maxCargo,
      baseTaxPct: s.baseTaxPct || 25, points: Math.round(s.points || 0),
      waitingForBuildMat: s.waitingForBuildMat,
      abil: s.abil, abilCd: s.abilCd, slotQ: s.slotQ, slotE: s.slotE, abilRevokeCount: s.abilRevokeCount || 0,
      fCd: r1(s.fCd), dashT: r1(s.dashT), stunT: r1(s.stunT), lightningT: r1(s.lightningT),
      carrierBubbleT: r1(s.carrierBubbleT), carrierPulseT: r1(s.carrierPulseT),
      recallCd: r1(s.recallCd), recallChannelT: r1(s.recallChannelT), portalArriveT: r1(s.portalArriveT), fogRevealT: r1(s.fogRevealT),
      cloakT: r1(s.cloakT), fogStealth: s.fogStealth, shieldT: r1(s.shieldT), shieldHp: r1(s.shieldHp), shieldMax: s.shieldMax,
      shieldHit: r1(s.shieldHit), armorHit: r1(s.armorHit), dmgBoostT: r1(s.dmgBoostT), dmgMult: s.dmgMult
    };
    return { id: s.id, dyn, dynArr, meta, metaKey: JSON.stringify(meta) };
  });

  const loadInfo = getServerLoadInfo();
  return {
    r1,
    fullProjList,
    compactProjList,
    tHash,
    nodesCompact,
    shipsPre,
    loadInfo,
    activeCount: loadInfo.activePlayers,
    drones: st.drones.map(d => [d.team, r1(d.x), r1(d.y), d.radius, r1(d.cargo), r1(d.hp)]),
    pickups: st.pickups.map(p => [r1(p.x), r1(p.y), p.radius, p.mat, p.pts, r1(p.life)]),
    meteors: (st.meteors || []).map(m => [r1(m.x), r1(m.y), r1(m.vx), r1(m.vy), r1(m.radius), m.color]),
    convoys: (st.convoys || []).map(c => ({
      type: c.type || "cargo", x: r1(c.x), y: r1(c.y), vx: r1(c.vx), vy: r1(c.vy), angle: c.angle, radius: c.radius, hp: r1(c.hp), maxHp: c.maxHp
    })),
    krakenMinions: (st.krakenMinions || []).map(km => ({
      x: r1(km.x), y: r1(km.y), radius: km.radius, hp: r1(km.hp), phase: km.phase
    })),
    wrecks: (st.wrecks || []).map(w => ({
      x: r1(w.x), y: r1(w.y), radius: w.radius, life: r1(w.life), angle: w.angle
    })),
    crystal: st.crystal ? { x: r1(st.crystal.x), y: r1(st.crystal.y), radius: st.crystal.radius, life: r1(st.crystal.life) } : null
  };
}

function buildStatePacket(st, includeWorld = false, myShipId = "B1", includeHistory = false, clientObj = null, shared = null) {
  const f = shared || prepareSharedFrame(st);
  const r1 = f.r1;
  const cache = clientObj ? (clientObj.deltaCache = clientObj.deltaCache || { ships: {}, turretsHash: "", projIds: new Set(), nodesTick: 0 }) : null;
  if (includeWorld && cache) {
    cache.ships = {};
    cache.turretsHash = "";
    cache.projIds = new Set();
  }

  let projList = undefined;
  let projNew = undefined;
  let projDel = undefined;
  let projUpd = undefined;
  if (includeWorld || !cache) {
    projList = f.fullProjList;
    if (cache) cache.projIds = new Set(st.projectiles.map(p => p._nid));
  } else {
    const curIds = new Set();
    const newArr = [];
    const updArr = [];
    for (let i = 0; i < st.projectiles.length; i++) {
      const p = st.projectiles[i];
      curIds.add(p._nid);
      if (!cache.projIds.has(p._nid)) {
        newArr.push(f.compactProjList[i]);
      } else if (p.kind === "seeker") {
        updArr.push([p._nid, r1(p.x), r1(p.y), r1(p.vx), r1(p.vy)]);
      }
    }
    const delArr = [];
    for (const oldId of cache.projIds) {
      if (!curIds.has(oldId)) delArr.push(oldId);
    }
    cache.projIds = curIds;
    if (newArr.length) projNew = newArr;
    if (delArr.length) projDel = delArr;
    if (updArr.length) projUpd = updArr;
  }

  let turretsOut = undefined;
  if (includeWorld || !cache || cache.turretsHash !== f.tHash) {
    turretsOut = st.turrets;
    if (cache) cache.turretsHash = f.tHash;
  }

  let nodesOut = undefined;
  const sendNodesNow = includeWorld || !cache || (cache.nodesTick++ % 4 === 0);
  if (sendNodesNow) {
    if (includeWorld) {
      nodesOut = st.nodes.map(n => ({
        id: n.id, type: n.type,
        x: r1(n.x), y: r1(n.y), vx: r1(n.vx), vy: r1(n.vy),
        radius: r1(n.radius), rot: Number((n.rot || 0).toFixed(2)), rotSpeed: Number((n.rotSpeed || 0).toFixed(2)),
        hp: r1(n.hp), maxHp: n.maxHp, respawnTimer: r1(n.respawnTimer),
        shape: n.shape
      }));
    } else {
      nodesOut = f.nodesCompact;
    }
  }

  const shipsOut = f.shipsPre.map(sp => {
    if (includeWorld || !cache || cache.ships[sp.id] !== sp.metaKey) {
      if (cache) cache.ships[sp.id] = sp.metaKey;
      return Object.assign({}, sp.dyn, sp.meta);
    }
    return sp.dynArr;
  });

  return {
    type: includeWorld ? "welcome" : "state",
    srvTime: Date.now(),
    room: globalThis.FIXED_ONLINE_ROOM,
    myShipId,
    onlinePlayersCount: f.activeCount,
    baseDuration: st.baseDuration,
    maxDuration: st.maxDuration,
    matchTime: r1(st.matchTime),
    targetDuration: st.targetDuration,
    nextJudgeTime: st.nextJudgeTime,
    judgeNote: st.judgeNote,
    timeAlarmText: st.timeAlarmText,
    teamWipeTimer: st.teamWipeTimer,
    teamKills: st.teamKills,
    teamDeaths: st.teamDeaths,
    turretHoldTime: {
      blue: r1(st.turretHoldTime.blue),
      red: r1(st.turretHoldTime.red)
    },
    history: includeWorld ? st.history : (includeHistory ? st.history.slice(-40) : undefined),
    serverLoad: f.loadInfo,
    gameOver: st.gameOver,
    winnerTeam: st.winnerTeam,
    endReason: st.endReason,
    postMatchRemaining: r1(st.postMatchRemaining),
    world: includeWorld ? {
      theme: st.theme,
      nebulae: st.nebulae,
      star: st.star,
      planets: st.planets,
      bgStars: st.bgStars
    } : undefined,
    bases: {
      blue: st.bases.blue,
      red: st.bases.red
    },
    turrets: turretsOut,
    nodes: nodesOut,
    ships: shipsOut,
    drones: f.drones,
    pickups: f.pickups,
    meteors: f.meteors,
    convoys: f.convoys,
    krakenMinions: f.krakenMinions,
    wrecks: f.wrecks,
    crystal: f.crystal,
    projectiles: projList,
    projNew,
    projDel,
    projUpd,
    beams: st.beams,
    shockwaves: st.shockwaves,
    flashes: st.flashes,
    kraken: st.kraken,
    events: st.netEvents || []
  };
}

function tickServerRoom(dt) {
  if (!roomState) return;
  globalThis.state = roomState;

  const nowMs = Date.now();
  const inputsMap = {};
  for (const [cid, c] of clients.entries()) {
    if (c.joined && c.shipId) {
      const isIdle = !!c.manualAi || (nowMs - (c.lastActiveAt || nowMs)) >= 15000;
      c.idleAi = isIdle;
      const sh = roomState.ships.find(s => s.id === c.shipId);
      if (sh) sh.idleAiControlled = isIdle;
    }
    if (c.input) inputsMap[cid] = c.input;
  }
  sleepServerRoomIfEmpty();

  try {
    globalThis.stepSimulation(dt, roomState, inputsMap);
  } catch (err) {
    console.error("[SpaceDogs] stepSimulation hiba:", err && err.message ? err.message : err);
  }

  // Ha vége az online meccsnek és lejárt a 15 mp-es eredményhirdetési idő, NEM kezd automatikusan másikat:
  // értesítjük a klienseket és a szerver alvó módba lép (0% CPU).
  if (roomState.gameOver && roomState.postMatchRemaining <= 0) {
    const sharedEnd = prepareSharedFrame(roomState);
    const exitPkt = JSON.stringify({
      type: "forceExit",
      reason: "Match ended — server entering sleep mode."
    });
    for (const c of clients.values()) {
      if (!c.joined || c.ws.readyState !== WebSocket.OPEN) continue;
      const pkt = buildStatePacket(roomState, false, c.shipId || "B1", true, c, sharedEnd);
      try {
        c.ws.send(JSON.stringify(pkt));
        c.ws.send(exitPkt);
      } catch (_) {}
    }
    forceSleepServerRoom("[SpaceDogs] Online meccs vége + 15 mp lejárt — nem indul új meccs automatikusan, a szerver ALVÓ állapotba lépett (0% CPU).");
    return;
  }

  // Egyenletes tick-szinkronizált állapotküldés (nincs 33ms vs 48ms ütemcsúszás / szaggatás)
  broadcastTick++;
  const load = getServerLoadInfo();
  if (broadcastTick % load.sendEveryN !== 0) return;

  const sendHistoryNow = (broadcastTick % 30 === 0);
  const shared = prepareSharedFrame(roomState);

  for (const c of clients.values()) {
    if (!c.joined || c.ws.readyState !== WebSocket.OPEN) continue;
    const includeFull = !!c.needsWorld;
    // Backpressure védelem: ha egy lassú kliens puffere telik, nem torlódnak fel a régi csomagok
    if (!includeFull && c.ws.bufferedAmount > 65536) continue;
    const pkt = buildStatePacket(roomState, includeFull, c.shipId || "B1", includeFull || sendHistoryNow, c, shared);
    if (!includeFull) {
      if (Array.isArray(pkt.beams) && pkt.beams.length === 0) delete pkt.beams;
      if (Array.isArray(pkt.shockwaves) && pkt.shockwaves.length === 0) delete pkt.shockwaves;
      if (Array.isArray(pkt.flashes) && pkt.flashes.length === 0) delete pkt.flashes;
      if (Array.isArray(pkt.events) && pkt.events.length === 0) delete pkt.events;
    }
    c.needsWorld = false;
    try {
      c.ws.send(JSON.stringify(pkt));
    } catch (_) {}
  }
  if (sendHistoryNow) broadcastLobbyRoster();
  roomState.netEvents = [];
  roomState.beams = [];
  roomState.shockwaves = [];
}

// ================= WEBSOCKET SZERVER ÉS KAPCSOLATKEZELÉS =================
const wss = new WebSocketServer({ server: httpServer, perMessageDeflate: false, maxPayload: 64 * 1024 });

wss.on("connection", ws => {
  const clientId = "P" + (nextClientId++);
  const client = {
    id: clientId,
    ws,
    name: "Pilot",
    joined: false,
    shipId: null,
    team: "blue",
    input: null,
    needsWorld: true,
    isAlive: true
  };
  clients.set(clientId, client);

  ws.on("pong", () => { client.isAlive = true; });

  ws.on("message", raw => {
    client.isAlive = true;
    let msg = null;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "ping") {
      try { ws.send(JSON.stringify({ type: "pong", t: msg.t })); } catch (_) {}
      return;
    }

    if (msg.type === "lobby") {
      try {
        const load = getServerLoadInfo();
        ws.send(JSON.stringify({
          type: "lobby",
          room: globalThis.FIXED_ONLINE_ROOM,
          onlinePlayersCount: load.activePlayers,
          loadPct: load.loadPct,
          loadLevel: load.level,
          roster: buildLobbyRoster()
        }));
      } catch (_) {}
      return;
    }

    if (msg.type === "join") {
      const load = getServerLoadInfo();
      if (!client.joined && load.loadPct >= 85) {
        try {
          ws.send(JSON.stringify({
            type: "joinRejected",
            reason: "overloaded",
            loadPct: load.loadPct,
            loadLevel: "overloaded",
            message: `Limited test server (${load.loadPct}% load) — it will be expanded soon. Please play Offline in the meantime!`
          }));
        } catch (_) {}
        return;
      }
      client.name = (typeof msg.name === "string" && msg.name.trim()) ? msg.name.trim().slice(0, 16) : "Pilot";
      client.sessionId = typeof msg.sessionId === "string" ? msg.sessionId.slice(0, 32) : client.id;
      client.joined = true;
      const mins = globalThis.TIME_OPTS.includes(Number(msg.minutes)) ? Number(msg.minutes) : 5;
      const wasSleeping = !roomState;
      wakeUpServerRoom(mins);
      if (!wasSleeping && roomState && roomState.matchTime < 3 && !roomState.gameOver) {
        roomState.baseDuration = mins * 60;
        roomState.maxDuration = roomState.baseDuration + 120;
        roomState.targetDuration = roomState.baseDuration;
        roomState.nextJudgeTime = roomState.baseDuration;
        roomState.judgeNote = `Judge: verdict at ${globalThis.fmtClock(roomState.baseDuration)} (total score)`;
      }
      assignShipToClient(client, msg.team || "auto");
      client.lastActiveAt = Date.now();
      client.idleAi = false;
      client.needsWorld = true;
      const welcomePkt = buildStatePacket(roomState, true, client.shipId || "B1", true);
      try { ws.send(JSON.stringify(welcomePkt)); } catch (_) {}
      broadcastLobbyRoster();
      console.log(`[SpaceDogs] Játékos belépett a csatába (${client.id} [${client.name}] -> Hajó: ${client.shipId}). Aktív játékosok: ${getActivePlayingCount()}`);
      return;
    }

    if (msg.type === "leave") {
      removeClient(clientId);
      return;
    }

    if (!roomState) return;
    const ship = roomState.ships.find(s => s.id === client.shipId);
    if (!ship) return;

    if (msg.type === "input") {
      const nextAngle = Number(msg.angle) || 0;
      const ax = Number(msg.ax) || 0;
      const ay = Number(msg.ay) || 0;
      const fire1 = !!msg.fire1;
      const fire2 = !!msg.fire2;
      const prevAngle = client.input ? client.input.angle : nextAngle;
      const prevThr = client.input ? client.input.throttle : 1.0;
      const nextThr = Number(msg.throttle) || 1.0;
      if (msg.active || Math.abs(ax) > 0.01 || Math.abs(ay) > 0.01 || fire1 || fire2 || Math.abs(nextAngle - prevAngle) > 0.02 || Math.abs(nextThr - prevThr) > 0.01) {
        client.lastActiveAt = Date.now();
        client.idleAi = false;
      }
      client.input = {
        angle: nextAngle,
        ax,
        ay,
        throttle: nextThr,
        fire1,
        fire2
      };
    } else if (msg.type === "setManualAi") {
      client.manualAi = !!msg.enabled;
      client.idleAi = !!msg.enabled;
      client.lastActiveAt = Date.now();
    } else {
      client.lastActiveAt = Date.now();
      client.idleAi = false;
      if (msg.type === "setW2") {
        globalThis.setSecondaryWeapon(ship, msg.w2Type);
      } else if (msg.type === "setBaseTax") {
        globalThis.setShipBaseTaxPct(ship, msg.pct);
      } else if (msg.type === "switchClass") {
        globalThis.switchShipClass(ship, msg.targetClass, roomState);
      } else if (msg.type === "buyShipUpg") {
        globalThis.buyShipUpgrade(msg.key, ship, roomState);
      } else if (msg.type === "buyBaseUpg") {
        const ownBase = roomState.bases[ship.team];
        globalThis.buyBaseUpgrade(msg.key, ownBase, ship, roomState);
      } else if (msg.type === "buyAbility") {
        globalThis.buyAbility(msg.key, ship, msg.slot || null, roomState);
      } else if (msg.type === "revokeAbility") {
        globalThis.revokeAbility(msg.slot, ship, roomState);
      } else if (msg.type === "useAbility") {
        globalThis.useAbility(ship, msg.slot, Number(msg.aimDist) || 520, roomState, typeof msg.aimAngle === "number" ? msg.aimAngle : null);
      } else if (msg.type === "useSpecialF") {
        globalThis.useSpecialF(ship, roomState, typeof msg.aimAngle === "number" ? msg.aimAngle : null);
      } else if (msg.type === "homeRecall") {
        globalThis.startHomeRecall(ship, roomState);
      }
    }
    // Online módban "newSystem" kérés le van tiltva, új naprendszer csak meccs végén indul.
  });

  ws.on("close", () => removeClient(clientId));
  ws.on("error", () => removeClient(clientId));
});

function removeClient(clientId) {
  const c = clients.get(clientId);
  if (!c) return;
  c.deltaCache = null;
  c.input = null;
  clients.delete(clientId);
  if (roomState && Array.isArray(roomState.ships)) {
    for (const s of roomState.ships) {
      if (s.controlledBy === clientId) {
        s.controlledBy = null; // AI azonnal visszaveszi a hajót
        s.pilotName = "";
        if (c.sessionId) {
          s.reservedForSession = c.sessionId;
          s.reservedUntil = Date.now() + 20000; // 20 mp védelem visszacsatlakozáshoz
        }
      }
    }
  }
  console.log(`[SpaceDogs] Játékos kilépett (${clientId}). Maradék élő játékos: ${getActivePlayingCount()}`);
  broadcastLobbyRoster();
  sleepServerRoomIfEmpty();
}

// Szaggatás és beragadt kapcsolatok elleni védelem (keep-alive ellenőrzés 20 másodpercenként)
setInterval(() => {
  for (const [cid, c] of clients.entries()) {
    if (!c.isAlive) {
      try { c.ws.terminate(); } catch (_) {}
      removeClient(cid);
      continue;
    }
    c.isAlive = false;
    try { c.ws.ping(); } catch (_) {}
  }
}, 20000);

httpServer.listen(PORT, () => {
  console.log(`============================================================`);
  console.log(` Space Dogs 5v5 Szerver fut a http://localhost:${PORT} címen`);
  console.log(` Fix online szoba: ${globalThis.FIXED_ONLINE_ROOM} (Alvó módban, első játékosra vár)`);
  console.log(`============================================================`);
});
