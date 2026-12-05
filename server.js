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

// ================= FIX "SpaceDogs" SZOBA ÉS ÉBREDÉS/ALVÁS KEZELÉSE =================
const clients = new Map(); // clientId -> { ws, id, shipId, team, input, needsWorld }
let nextClientId = 1;
let roomState = null;
let simInterval = null;
let broadcastTick = 0;

let emptyRoomTimeout = null;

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
      const dt = Math.min(0.05, Math.max(0.005, (now - lastTick) / 1000));
      lastTick = now;
      tickServerRoom(dt);
    }, 33); // ~30 Hz fizikai szimuláció és azonnali 30 Hz állapotküldés a szaggatásmentes játékért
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
  const pkt = JSON.stringify({
    type: "lobby",
    room: globalThis.FIXED_ONLINE_ROOM,
    onlinePlayersCount: getActivePlayingCount(),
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

// Ha nincs ember játékos a szerveren, 15 másodperc múlva megáll a játék és a szerver elalszik (költségspórolás)
function sleepServerRoomIfEmpty() {
  if (getActivePlayingCount() > 0) {
    if (emptyRoomTimeout) {
      clearTimeout(emptyRoomTimeout);
      emptyRoomTimeout = null;
    }
    return;
  }
  if (roomState && !emptyRoomTimeout) {
    console.log("[SpaceDogs] Nincs ember játékos a szerveren — 15 mp múlva megáll a játék és a szerver elalszik (költségkímélés)...");
    emptyRoomTimeout = setTimeout(() => {
      emptyRoomTimeout = null;
      if (getActivePlayingCount() === 0) {
        forceSleepServerRoom("[SpaceDogs] 15 mp eltelt ember játékos nélkül — a játék megállt, a szerver ALVÓ állapotba lépett (0% CPU).");
      }
    }, 15000);
  }
}

// Szabad AI hajó kiosztása az érkező élő játékosnak
function assignShipToClient(client, preferredTeam = "auto") {
  if (!roomState || !Array.isArray(roomState.ships)) return null;

  // Ha már volt hajója, felszabadítjuk
  for (const s of roomState.ships) {
    if (s.controlledBy === client.id) {
      s.controlledBy = null;
      s.pilotName = "";
    }
  }

  const freeBlue = roomState.ships.filter(s => s.team === "blue" && !s.controlledBy);
  const freeRed = roomState.ships.filter(s => s.team === "red" && !s.controlledBy);
  const humanBlue = roomState.ships.filter(s => s.team === "blue" && !!s.controlledBy).length;
  const humanRed = roomState.ships.filter(s => s.team === "red" && !!s.controlledBy).length;

  let chosen = null;
  if (preferredTeam === "blue" && freeBlue.length) {
    chosen = freeBlue[0];
  } else if (preferredTeam === "red" && freeRed.length) {
    chosen = freeRed[0];
  } else {
    if (humanBlue <= humanRed && freeBlue.length) chosen = freeBlue[0];
    else if (freeRed.length) chosen = freeRed[0];
    else if (freeBlue.length) chosen = freeBlue[0];
  }

  if (chosen) {
    chosen.controlledBy = client.id;
    chosen.pilotName = client.name || "Pilot";
    client.shipId = chosen.id;
    client.team = chosen.team;
  }
  return chosen;
}

// ================= SZIMULÁCIÓS LÉPTETÉS ÉS ÁLLAPOTKÜLDÉS =================
function buildStatePacket(st, includeWorld = false, myShipId = "B1", includeHistory = false) {
  const r1 = v => Math.round((v || 0) * 10) / 10;
  return {
    type: includeWorld ? "welcome" : "state",
    room: globalThis.FIXED_ONLINE_ROOM,
    myShipId,
    onlinePlayersCount: getActivePlayingCount(),
    baseDuration: st.baseDuration,
    maxDuration: st.maxDuration,
    matchTime: r1(st.matchTime),
    targetDuration: st.targetDuration,
    nextJudgeTime: st.nextJudgeTime,
    judgeNote: st.judgeNote,
    timeAlarmText: st.timeAlarmText,
    teamKills: st.teamKills,
    teamDeaths: st.teamDeaths,
    turretHoldTime: {
      blue: r1(st.turretHoldTime.blue),
      red: r1(st.turretHoldTime.red)
    },
    history: includeWorld ? st.history : (includeHistory ? st.history.slice(-40) : undefined),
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
    turrets: st.turrets,
    nodes: st.nodes.map(n => ({
      id: n.id, type: n.type,
      x: r1(n.x), y: r1(n.y), vx: r1(n.vx), vy: r1(n.vy),
      radius: r1(n.radius), rot: Number((n.rot || 0).toFixed(2)), rotSpeed: Number((n.rotSpeed || 0).toFixed(2)),
      hp: r1(n.hp), maxHp: n.maxHp, respawnTimer: r1(n.respawnTimer),
      shape: includeWorld ? n.shape : undefined
    })),
    ships: st.ships.map(s => ({
      id: s.id, team: s.team, shipClass: s.shipClass,
      controlledBy: s.controlledBy,
      pilotName: s.pilotName || "",
      w2Type: s.w2Type, switchCount: s.switchCount,
      kills: s.kills, deaths: s.deaths,
      x: r1(s.x), y: r1(s.y), vx: r1(s.vx), vy: r1(s.vy),
      angle: Number((s.angle || 0).toFixed(3)),
      radius: s.radius, mass: s.mass,
      levels: s.levels,
      maxHp: s.maxHp, hp: r1(s.hp),
      maxArmor: s.maxArmor, armor: r1(s.armor),
      maxFuel: s.maxFuel, fuel: r1(s.fuel),
      maxEnergy: s.maxEnergy, energy: r1(s.energy),
      maxSpeed: s.maxSpeed, thrustBase: s.thrustBase, throttle: s.throttle,
      maxCargo: s.maxCargo, cargo: r1(s.cargo), materials: r1(s.materials),
      baseTaxPct: s.baseTaxPct || 25,
      points: Math.round(s.points || 0),
      respawnTimer: r1(s.respawnTimer),
      waitingForBuildMat: s.waitingForBuildMat,
      abil: s.abil, abilCd: s.abilCd, slotQ: s.slotQ, slotE: s.slotE,
      fCd: r1(s.fCd), dashT: r1(s.dashT), stunT: r1(s.stunT), lightningT: r1(s.lightningT),
      cloakT: r1(s.cloakT), shieldT: r1(s.shieldT), shieldHp: r1(s.shieldHp), shieldMax: s.shieldMax,
      shieldHit: r1(s.shieldHit), armorHit: r1(s.armorHit), dmgBoostT: r1(s.dmgBoostT), dmgMult: s.dmgMult
    })),
    drones: st.drones.map(d => ({
      team: d.team, x: r1(d.x), y: r1(d.y), radius: d.radius, cargo: r1(d.cargo), hp: r1(d.hp)
    })),
    pickups: st.pickups.map(p => ({
      x: r1(p.x), y: r1(p.y), radius: p.radius, mat: p.mat, pts: p.pts, life: r1(p.life)
    })),
    meteors: (st.meteors || []).map(m => ({
      x: r1(m.x), y: r1(m.y), vx: r1(m.vx), vy: r1(m.vy), radius: r1(m.radius), color: m.color
    })),
    convoys: (st.convoys || []).map(c => ({
      type: c.type || "cargo", x: r1(c.x), y: r1(c.y), vx: r1(c.vx), vy: r1(c.vy), angle: c.angle, radius: c.radius, hp: r1(c.hp), maxHp: c.maxHp
    })),
    krakenMinions: (st.krakenMinions || []).map(km => ({
      x: r1(km.x), y: r1(km.y), radius: km.radius, hp: r1(km.hp), phase: km.phase
    })),
    wrecks: (st.wrecks || []).map(w => ({
      x: r1(w.x), y: r1(w.y), radius: w.radius, life: r1(w.life), angle: w.angle
    })),
    crystal: st.crystal ? { x: r1(st.crystal.x), y: r1(st.crystal.y), radius: st.crystal.radius, life: r1(st.crystal.life) } : null,
    projectiles: st.projectiles.map(p => ({
      kind: p.kind, team: p.team, x: r1(p.x), y: r1(p.y), vx: r1(p.vx), vy: r1(p.vy), color: p.color
    })),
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

  const inputsMap = {};
  for (const [cid, c] of clients.entries()) {
    if (c.input) inputsMap[cid] = c.input;
  }

  globalThis.stepSimulation(dt, roomState, inputsMap);

  // Ha vége az online meccsnek és lejárt a 15 mp-es eredményhirdetési idő, NEM kezd automatikusan másikat:
  // a játék megáll és a szerver alvó módba lép (0% CPU) a szerverköltség spórolása érdekében!
  if (roomState.gameOver && roomState.postMatchRemaining <= 0) {
    for (const c of clients.values()) {
      if (!c.joined || c.ws.readyState !== WebSocket.OPEN) continue;
      const pkt = buildStatePacket(roomState, false, c.shipId || "B1", true);
      try { c.ws.send(JSON.stringify(pkt)); } catch (_) {}
    }
    forceSleepServerRoom("[SpaceDogs] Online meccs vége + 15 mp lejárt — nem indul új meccs automatikusan, a szerver ALVÓ állapotba lépett (0% CPU).");
    return;
  }

  // Minden szimulációs lépésben (30 Hz) kiküldjük az állapotot a csatában lévő klienseknek
  broadcastTick++;
  const sendHistoryNow = (broadcastTick % 30 === 0);
  for (const c of clients.values()) {
    if (!c.joined || c.ws.readyState !== WebSocket.OPEN) continue;
    const includeFull = !!c.needsWorld;
    const pkt = buildStatePacket(roomState, includeFull, c.shipId || "B1", includeFull || sendHistoryNow);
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
const wss = new WebSocketServer({ server: httpServer });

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
        ws.send(JSON.stringify({
          type: "lobby",
          room: globalThis.FIXED_ONLINE_ROOM,
          onlinePlayersCount: getActivePlayingCount(),
          roster: buildLobbyRoster()
        }));
      } catch (_) {}
      return;
    }

    if (msg.type === "join") {
      client.name = (typeof msg.name === "string" && msg.name.trim()) ? msg.name.trim().slice(0, 16) : "Pilot";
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
      client.input = {
        angle: Number(msg.angle) || 0,
        ax: Number(msg.ax) || 0,
        ay: Number(msg.ay) || 0,
        throttle: Number(msg.throttle) || 1.0,
        fire1: !!msg.fire1,
        fire2: !!msg.fire2
      };
    } else if (msg.type === "setW2") {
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
    } else if (msg.type === "useAbility") {
      globalThis.useAbility(ship, msg.slot, Number(msg.aimDist) || 520, roomState, typeof msg.aimAngle === "number" ? msg.aimAngle : null);
    } else if (msg.type === "useSpecialF") {
      globalThis.useSpecialF(ship, roomState, typeof msg.aimAngle === "number" ? msg.aimAngle : null);
    }
    // Online módban "newSystem" kérés le van tiltva, új naprendszer csak meccs végén indul.
  });

  ws.on("close", () => removeClient(clientId));
  ws.on("error", () => removeClient(clientId));
});

function removeClient(clientId) {
  const c = clients.get(clientId);
  if (!c) return;
  clients.delete(clientId);
  if (roomState && Array.isArray(roomState.ships)) {
    for (const s of roomState.ships) {
      if (s.controlledBy === clientId) {
        s.controlledBy = null; // AI azonnal visszaveszi a hajót
        s.pilotName = "";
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
