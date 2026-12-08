// ============================================================================
// 7. MODUL: net-client.js — Online WebSocket kliens (fix "SpaceDogs" szoba)
// - Előszoba (Lobby) mód: az Online menü nyitva marad, mutatja az 5v5 Kék és Piros
//   csapat pilótáit (ki Ember névvel és ki AI), a játékos beírhatja a nevét és
//   csapatot választhat, majd a START gombbal lép be a csatába.
// - Halál utáni Szellemhajó: a saját hajó szellemhajóként azonnal mozoghat a pályán,
//   miközben várja az újraéledést.
// ============================================================================
(function (root) {
  "use strict";

  if (typeof window === "undefined") return;

  let ws = null;
  let wantOnline = false;
  let joinedMatch = false;
  let reconnectTimer = null;
  let inputSendTimer = null;
  let heartbeatTimer = null;
  let lastGameOverRecorded = null;
  let reconnectAttempts = 0;
  const clientSessionId = "S" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const shipSnapBuf = []; // 5. módszer: Snapshot interpolációs puffer (~95 ms a stabil 30Hz/15Hz ütemhez)
  const INTERP_DELAY_MS = 95;

  // ================= SZERVER URL MEGHATÁROZÁSA =================
  function resolveWsUrl() {
    const inp = document.getElementById("inp-server-url");
    const custom = (inp && inp.value ? inp.value.trim() : "") || (root.settings.serverUrl || "").trim();
    if (custom) {
      if (custom.startsWith("ws://") || custom.startsWith("wss://")) return custom;
      if (custom.startsWith("https://")) return "wss://" + custom.slice(8);
      if (custom.startsWith("http://")) return "ws://" + custom.slice(7);
      return (location.protocol === "https:" ? "wss://" : "ws://") + custom;
    }
    if (location.protocol === "http:" || location.protocol === "https:") {
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${location.host}`;
    }
    return "ws://localhost:8080";
  }

  function updateOnlineStatusUI(text, color = "#9fb3c8") {
    const el = document.getElementById("online-status-desc");
    if (el) {
      el.textContent = text;
      el.style.color = color;
    }
  }

  function updateServerLoadUI(loadPct = 0, loadLevel = "stable") {
    const pct = root.clamp(Math.round(Number(loadPct) || 0), 0, 100);
    const dot = document.getElementById("server-load-dot");
    const lbl = document.getElementById("server-load-label");
    const pctEl = document.getElementById("server-load-pct");
    const warnEl = document.getElementById("server-overload-msg");
    const startBtn = document.getElementById("m-online-start");

    const isOver = pct >= 85 || loadLevel === "overloaded";
    const isMed = !isOver && (pct >= 50 || loadLevel === "medium");
    const col = isOver ? "#ff6b6b" : (isMed ? "#ffd43b" : "#51e07f");
    const txt = isOver ? "Server: Overloaded" : (isMed ? "Server: Medium load" : "Server: Stable");

    if (dot) {
      dot.style.background = col;
      dot.style.boxShadow = `0 0 8px ${col}`;
    }
    if (lbl) lbl.textContent = txt;
    if (pctEl) {
      pctEl.textContent = pct + "%";
      pctEl.style.color = col;
    }
    if (warnEl) {
      if (isOver) {
        warnEl.style.display = "block";
        warnEl.textContent = `Limited test server (${pct}% load) — it will be expanded soon. Please play Offline in the meantime!`;
      } else {
        warnEl.style.display = "none";
      }
    }
    if (startBtn) {
      startBtn.disabled = isOver;
      startBtn.style.opacity = isOver ? "0.55" : "1";
      startBtn.style.cursor = isOver ? "not-allowed" : "pointer";
    }
  }

  // ================= 5v5 CSAPATLISTA (EMBER VS AI) FRISSÍTÉSE A MENÜBEN =================
  function renderLobbyRoster(roster) {
    const blueBox = document.getElementById("roster-blue-list");
    const redBox = document.getElementById("roster-red-list");
    if (!blueBox || !redBox) return;

    const defaultSlots = [];
    for (let i = 1; i <= 5; i++) defaultSlots.push({ id: "B" + i, team: "blue", isHuman: false, name: "AI Bot", shipClass: "fighter" });
    for (let i = 1; i <= 5; i++) defaultSlots.push({ id: "R" + i, team: "red", isHuman: false, name: "AI Bot", shipClass: "fighter" });

    const list = Array.isArray(roster) && roster.length ? roster : defaultSlots;
    const myShipId = root.state && root.state.myShipId;

    const buildColHtml = team => {
      return list
        .filter(item => item.team === team)
        .map(item => {
          const clsName = (root.SHIP_CLASSES[item.shipClass] || root.SHIP_CLASSES.fighter).name;
          const isMe = joinedMatch && myShipId === item.id;
          if (item.isHuman) {
            const label = `${item.name || "Player"}${isMe ? " (You)" : ""} [Human]`;
            return `<div class="roster-slot"><span><strong>${item.id}</strong> (${clsName})</span><span class="badge-human">★ ${label}</span></div>`;
          }
          return `<div class="roster-slot"><span><strong>${item.id}</strong> (${clsName})</span><span class="badge-ai">🤖 AI</span></div>`;
        })
        .join("");
    };

    blueBox.innerHTML = buildColHtml("blue");
    redBox.innerHTML = buildColHtml("red");
  }

  // ================= SZERVER ÁLLAPOT ALKALMAZÁSA (FEKETE KÉPERNYŐ VÉDELEMMEL) =================
  function applyServerState(snap) {
    if (!snap) return;
    if (!root.state) root.generateSolarSystem({ isOnline: true });
    const st = root.state;
    st.isOnline = true;
    st.started = joinedMatch;

    if (snap.myShipId) st.myShipId = snap.myShipId;
    if (typeof snap.onlinePlayersCount === "number") st.onlinePlayersCount = snap.onlinePlayersCount;
    if (typeof snap.baseDuration === "number") st.baseDuration = snap.baseDuration;
    if (typeof snap.maxDuration === "number") st.maxDuration = snap.maxDuration;
    if (typeof snap.matchTime === "number") st.matchTime = snap.matchTime;
    if (typeof snap.targetDuration === "number") st.targetDuration = snap.targetDuration;
    if (typeof snap.nextJudgeTime === "number") st.nextJudgeTime = snap.nextJudgeTime;
    if (typeof snap.judgeNote === "string") st.judgeNote = snap.judgeNote;
    if (typeof snap.timeAlarmText === "string") st.timeAlarmText = snap.timeAlarmText;
    if (snap.teamWipeTimer) st.teamWipeTimer = snap.teamWipeTimer;
    if (snap.serverLoad) st.serverLoad = snap.serverLoad;
    if (snap.teamKills) st.teamKills = snap.teamKills;
    if (snap.teamDeaths) st.teamDeaths = snap.teamDeaths;
    if (snap.turretHoldTime) st.turretHoldTime = snap.turretHoldTime;
    if (Array.isArray(snap.history)) st.history = snap.history;

    if (snap.world) {
      if (snap.world.theme) st.theme = snap.world.theme;
      if (Array.isArray(snap.world.nebulae)) st.nebulae = snap.world.nebulae;
      if (snap.world.star) st.star = snap.world.star;
      if (Array.isArray(snap.world.planets)) st.planets = snap.world.planets;
      if (Array.isArray(snap.world.bgStars)) st.bgStars = snap.world.bgStars;
    }

    if (snap.bases && snap.bases.blue && snap.bases.red) {
      st.bases.blue = Object.assign(st.bases.blue || {}, snap.bases.blue);
      st.bases.red = Object.assign(st.bases.red || {}, snap.bases.red);
    }

    if (Array.isArray(snap.turrets)) {
      if (!Array.isArray(st.turrets) || st.turrets.length !== snap.turrets.length) {
        st.turrets = snap.turrets;
      } else {
        for (let i = 0; i < snap.turrets.length; i++) {
          Object.assign(st.turrets[i], snap.turrets[i]);
        }
      }
    }

    if (Array.isArray(snap.nodes)) {
      const oldMap = new Map((st.nodes || []).map(n => [n.id, n]));
      st.nodes = snap.nodes.map(rawSn => {
        const sn = Array.isArray(rawSn) ? {
          id: rawSn[0], type: rawSn[1], x: rawSn[2], y: rawSn[3], vx: rawSn[4], vy: rawSn[5],
          radius: rawSn[6], rot: rawSn[7], rotSpeed: rawSn[8], hp: rawSn[9], maxHp: rawSn[10], respawnTimer: rawSn[11]
        } : rawSn;
        const old = oldMap.get(sn.id);
        if (old) {
          if (old.shape && !sn.shape) sn.shape = old.shape;
          // Ha még várakozik az újratermelődésre vagy most éledt újra a pálya szélén, azonnal a külső koordinátára tesszük (nincs felvillanás a régi helyen)
          if (sn.respawnTimer > 0 || sn.waitingForBuildMat || old.respawnTimer > 0) {
            old.x = sn.x;
            old.y = sn.y;
            old.tx = sn.x;
            old.ty = sn.y;
            old.vx = sn.vx;
            old.vy = sn.vy;
            old.hp = sn.hp;
            old.respawnTimer = sn.respawnTimer;
            return old;
          }
          const err = Math.hypot((sn.x || 0) - (old.x || 0), (sn.y || 0) - (old.y || 0));
          if (err < 120) {
            old.tx = sn.x;
            old.ty = sn.y;
            old.vx = sn.vx;
            old.vy = sn.vy;
            old.hp = sn.hp;
            old.respawnTimer = 0;
            return old;
          }
        }
        if (sn.type === "asteroid" && !sn.shape) sn.shape = root.createAsteroidShape(sn.radius || 20);
        sn.tx = sn.x;
        sn.ty = sn.y;
        return sn;
      });
    }

    if (Array.isArray(snap.ships)) {
      const unpackedShips = snap.ships.map(rawSn => Array.isArray(rawSn) ? {
        id: rawSn[0], x: rawSn[1], y: rawSn[2], vx: rawSn[3], vy: rawSn[4], angle: rawSn[5],
        hp: rawSn[6], armor: rawSn[7], fuel: rawSn[8], energy: rawSn[9], cargo: rawSn[10], materials: rawSn[11],
        throttle: rawSn[12], respawnTimer: rawSn[13], idleAiControlled: !!rawSn[14]
      } : rawSn);

      const snapMap = new Map();
      for (const sn of unpackedShips) {
        snapMap.set(sn.id, {
          x: sn.x || 0,
          y: sn.y || 0,
          vx: sn.vx || 0,
          vy: sn.vy || 0,
          angle: sn.angle || 0,
          respawnTimer: sn.respawnTimer || 0
        });
      }
      shipSnapBuf.push({ localT: performance.now(), ships: snapMap });
      if (shipSnapBuf.length > 10) shipSnapBuf.shift();

      const oldShips = new Map((st.ships || []).map(s => [s.id, s]));
      st.ships = unpackedShips.map(sn => {
        const isMe = (sn.id === st.myShipId);
        sn.isPlayer = isMe;
        const old = oldShips.get(sn.id);
        if (!old) {
          sn.tx = sn.x;
          sn.ty = sn.y;
          return sn;
        }
        // 1. HALÁL UTÁNI SZELLEMHAJÓ VÉDELEM:
        // Amikor a saját hajónk meghal (vagy már szellemhajó: sn.respawnTimer > 0), SOHA ne dobjon vissza a halál helyére másodpercenként!
        // Mindig a helyi szellemhajó pozíciót, sebességet és szöget tartjuk meg, amíg újra nem éled a bázison (sn.respawnTimer <= 0).
        if (isMe && !old.idleAiControlled && (sn.respawnTimer > 0 || sn.waitingForBuildMat)) {
          const gx = old.x, gy = old.y;
          const gvx = old.respawnTimer > 0 ? old.vx : 0;
          const gvy = old.respawnTimer > 0 ? old.vy : 0;
          const gang = old.angle, gthr = old.throttle;
          Object.assign(old, sn);
          old.x = gx;
          old.y = gy;
          old.vx = gvx;
          old.vy = gvy;
          old.angle = gang;
          old.throttle = gthr;
          old.tx = gx;
          old.ty = gy;
          return old;
        }
        // 2. ÚJRAÉLEDÉS VAGY MÁS HAJÓ HALÁLA:
        // Ha most éledt újra a bázison (old.respawnTimer > 0 && sn.respawnTimer <= 0), vagy más hajó halott,
        // azonnal az új bázis-pozícióra állítjuk, hogy ne csússzon végig a képernyőn és ne villanjon fel!
        if (sn.respawnTimer > 0 || sn.waitingForBuildMat || old.respawnTimer > 0) {
          Object.assign(old, sn);
          old.tx = sn.x;
          old.ty = sn.y;
          old.visAlpha = 0;
          return old;
        }
        const errDist = Math.hypot((sn.x || 0) - (old.x || 0), (sn.y || 0) - (old.y || 0));
        // 3. SZERVER SZAGGATÁS / VISSZADOBÁLÁS ELLENI VÉDELEM (játékos és AI hajókra is!):
        const snapThreshold = isMe ? 460 : 520;
        if (errDist > snapThreshold) {
          const keepVis = old.visAlpha;
          Object.assign(old, sn);
          old.tx = sn.x;
          old.ty = sn.y;
          old.visAlpha = keepVis;
          return old;
        }
        const keepX = old.x, keepY = old.y, keepVx = old.vx, keepVy = old.vy;
        const keepAng = old.angle, keepThr = old.throttle, keepVis = old.visAlpha;
        Object.assign(old, sn);
        old.tx = sn.x;
        old.ty = sn.y;
        old.visAlpha = keepVis;
        if (isMe && !old.idleAiControlled) {
          old.x = keepX;
          old.y = keepY;
          old.vx = keepVx * 0.72 + sn.vx * 0.28;
          old.vy = keepVy * 0.72 + sn.vy * 0.28;
          old.angle = keepAng;
          old.throttle = keepThr;
        } else {
          // AI és más hajók: simított sebesség- és szög-átmenet, hogy ne villogjanak és ne szaggassanak
          old.x = keepX;
          old.y = keepY;
          old.vx = keepVx * 0.45 + sn.vx * 0.55;
          old.vy = keepVy * 0.45 + sn.vy * 0.55;
          old.tAngle = sn.angle;
          old.angle = keepAng;
        }
        return old;
      });

      // Menü nyitva tartásakor frissítjük a játékoslistát (ki Ember és ki AI)
      if (root.menuOpen) {
        renderLobbyRoster(
          st.ships.map(s => ({
            id: s.id,
            team: s.team,
            shipClass: s.shipClass,
            isHuman: !!s.controlledBy,
            name: s.pilotName || ""
          }))
        );
      }
    }

    if (Array.isArray(snap.drones)) {
      st.drones = snap.drones.map(d => Array.isArray(d) ? { team: d[0], x: d[1], y: d[2], radius: d[3], cargo: d[4], hp: d[5] } : d);
    }
    if (Array.isArray(snap.pickups)) {
      st.pickups = snap.pickups.map(p => Array.isArray(p) ? { x: p[0], y: p[1], radius: p[2], mat: p[3], pts: p[4], life: p[5] } : p);
    }
    if (Array.isArray(snap.meteors)) {
      st.meteors = snap.meteors.map(m => Array.isArray(m) ? { x: m[0], y: m[1], vx: m[2], vy: m[3], radius: m[4], color: m[5] } : m);
    }
    if (Array.isArray(snap.convoys)) st.convoys = snap.convoys;
    if (Array.isArray(snap.krakenMinions)) st.krakenMinions = snap.krakenMinions;
    if (Array.isArray(snap.wrecks)) st.wrecks = snap.wrecks;
    st.crystal = snap.crystal || null;
    if (Array.isArray(snap.projectiles)) {
      st.projectiles = snap.projectiles;
    } else {
      st.projectiles = st.projectiles || [];
      if (Array.isArray(snap.projDel) && snap.projDel.length) {
        const delSet = new Set(snap.projDel);
        st.projectiles = st.projectiles.filter(p => !delSet.has(p.id));
      }
      if (Array.isArray(snap.projUpd) && snap.projUpd.length) {
        const pMap = new Map(st.projectiles.map(p => [p.id, p]));
        for (const rawU of snap.projUpd) {
          const u = Array.isArray(rawU) ? { id: rawU[0], x: rawU[1], y: rawU[2], vx: rawU[3], vy: rawU[4] } : rawU;
          const p = pMap.get(u.id);
          if (p) { p.x = u.x; p.y = u.y; p.vx = u.vx; p.vy = u.vy; }
        }
      }
      if (Array.isArray(snap.projNew) && snap.projNew.length) {
        const existingIds = new Set(st.projectiles.map(p => p.id));
        for (const rawNp of snap.projNew) {
          const np = Array.isArray(rawNp) ? {
            id: rawNp[0], kind: rawNp[1], team: rawNp[2], x: rawNp[3], y: rawNp[4], vx: rawNp[5], vy: rawNp[6], color: rawNp[7], life: rawNp[8]
          } : rawNp;
          if (!existingIds.has(np.id) && st.projectiles.length < 360) {
            st.projectiles.push(np);
          }
        }
      }
    }
    if (Array.isArray(snap.beams)) {
      for (const b of snap.beams) {
        if (st.beams.length < 180) st.beams.push(b);
      }
    }
    if (Array.isArray(snap.shockwaves)) {
      for (const sw of snap.shockwaves) {
        if (st.shockwaves.length < 60) st.shockwaves.push(sw);
      }
    }
    if (Array.isArray(snap.flashes)) st.flashes = snap.flashes;
    if (snap.kraken) {
      if (st.kraken) {
        const kx = st.kraken.x, ky = st.kraken.y, kPhase = st.kraken.tentaclePhase || 0;
        Object.assign(st.kraken, snap.kraken);
        st.kraken.tx = snap.kraken.x;
        st.kraken.ty = snap.kraken.y;
        st.kraken.x = kx;
        st.kraken.y = ky;
        st.kraken.tentaclePhase = kPhase;
      } else {
        st.kraken = snap.kraken;
      }
    } else {
      st.kraken = null;
    }

    if (Array.isArray(snap.events)) {
      for (const ev of snap.events) {
        if (ev.kind === "tone") {
          root.playToneAt(ev.x, ev.y, ev.freq, ev.endFreq, ev.dur, ev.type, ev.gainVal, ev.force, ev.maxDist);
        } else if (ev.kind === "explosion") {
          root.playExplosionSoundAt(ev.x, ev.y, ev.big);
        } else if (ev.kind === "particles") {
          root.spawnParticles(ev.x, ev.y, ev.color, ev.count, ev.shockwave, st);
        } else if (ev.kind === "crystalCollected" && ev.shipId === st.myShipId && root.playerProfile) {
          root.playerProfile.crystals = (root.playerProfile.crystals || 0) + 1;
          if (root.saveEncryptedProfile) root.saveEncryptedProfile();
        }
      }
    }

    const ov = document.getElementById("overlay");
    if (snap.gameOver) {
      const wasOver = st.gameOver;
      st.gameOver = snap.gameOver;
      st.winnerTeam = snap.winnerTeam || (snap.gameOver.includes("BLUE") ? "blue" : "red");
      st.endReason = snap.endReason || "Match over";
      st.postMatchRemaining = typeof snap.postMatchRemaining === "number" ? snap.postMatchRemaining : 15;
      if (!wasOver && joinedMatch) {
        root.showMatchReportOverlay(st.winnerTeam, st.endReason, st);
        if (lastGameOverRecorded !== st.matchTime) {
          lastGameOverRecorded = st.matchTime;
          root.recordResult(st.winnerTeam, st);
          root.drawHistoryChart(document.getElementById("chart-last"));
        }
      }
    } else if (ov && ov.classList.contains("show") && st.gameOver) {
      // A végeredmény táblázat nyitva van: a szerveren újraindult kör ellenére itt várakozunk,
      // amíg a játékos be nem zárja (Menü / Kilépés), csak utána lép be az új körbe.
      st.postMatchRemaining = 0;
    } else {
      // Új kör indult és a táblázat már be van zárva: a játék folytatódik
      st.gameOver = null;
      st.winnerTeam = null;
      st.endReason = "";
      st.postMatchRemaining = 0;
    }

    root.syncHUD();
  }

  // ================= KLIENS OLDALI SIMÍTÁS + SZELLEMHAJÓ MOZGÁS =================
  function updateOnlineClientSmooth(dt) {
    const st = root.state;
    if (!st || !st.isOnline) return;
    root.tickAudioTimers(dt);
    const HX = root.HALF_X || 4400;
    const HY = root.HALF_Y || 2600;

    if (!st.gameOver) {
      st.matchTime = (st.matchTime || 0) + dt;
      const myShip = root.getActivePlayerShip(st);

      // Saját hajó helyi fizikája (élő hajó VAGY halál utáni szellemhajó mozgása, PC + Mobil joystick)
      if (myShip && joinedMatch && !root.menuOpen && !myShip.idleAiControlled) {
        const ctrl = root.getLocalControlInput ? root.getLocalControlInput(myShip) : null;
        if (ctrl) {
          myShip.angle = ctrl.angle;
          myShip.throttle = ctrl.throttle;
          let ax = ctrl.ax, ay = ctrl.ay;

          const isGhost = myShip.respawnTimer > 0;
          const slow = isGhost ? 1 : root.slowFactor(myShip);
          if (ax !== 0 || ay !== 0) {
            const len = Math.hypot(ax, ay);
            ax /= len;
            ay /= len;
            const thrust = (myShip.thrustBase || 280) * (myShip.throttle || 1) * slow;
            myShip.vx = (myShip.vx || 0) + ax * thrust * dt;
            myShip.vy = (myShip.vy || 0) + ay * thrust * dt;
          }
          myShip.vx = (myShip.vx || 0) * Math.pow(0.18, dt);
          myShip.vy = (myShip.vy || 0) * Math.pow(0.18, dt);
          const maxSpd = (myShip.maxSpeed || 290) * (myShip.throttle || 1) * slow;
          const spd = Math.hypot(myShip.vx, myShip.vy);
          if (spd > maxSpd && spd > 0.001) {
            myShip.vx = (myShip.vx / spd) * maxSpd;
            myShip.vy = (myShip.vy / spd) * maxSpd;
          }
          if (isGhost) {
            myShip.x = root.clamp(myShip.x + myShip.vx * dt, -HX + 30, HX - 30);
            myShip.y = root.clamp(myShip.y + myShip.vy * dt, -HY + 30, HY - 30);
            myShip.tx = myShip.x;
            myShip.ty = myShip.y;
          }
        }
      }

      const nowLocal = performance.now();
      const renderT = nowLocal - INTERP_DELAY_MS;
      let s0 = null, s1 = null;
      for (let i = 0; i < shipSnapBuf.length; i++) {
        if (shipSnapBuf[i].localT <= renderT) s0 = shipSnapBuf[i];
        if (shipSnapBuf[i].localT >= renderT) { s1 = shipSnapBuf[i]; break; }
      }
      const latestSnap = shipSnapBuf.length ? shipSnapBuf[shipSnapBuf.length - 1] : null;
      const interpAlpha = (s0 && s1 && s1.localT > s0.localT)
        ? root.clamp((renderT - s0.localT) / (s1.localT - s0.localT), 0, 1)
        : 0;

      const blend = Math.min(1, dt * 14);
      for (const s of (st.ships || [])) {
        if (s.respawnTimer > 0) continue;
        const isMe = myShip && s.id === myShip.id;
        if (isMe && !s.idleAiControlled) {
          s.x = root.clamp(s.x + (s.vx || 0) * dt, -HX + 30, HX - 30);
          s.y = root.clamp(s.y + (s.vy || 0) * dt, -HY + 30, HY - 30);
          if (typeof s.tx === "number" && typeof s.ty === "number") {
            s.tx = root.clamp(s.tx + (s.vx || 0) * dt, -HX + 30, HX - 30);
            s.ty = root.clamp(s.ty + (s.vy || 0) * dt, -HY + 30, HY - 30);
            const dx = s.tx - s.x;
            const dy = s.ty - s.y;
            const err = Math.hypot(dx, dy);
            if (err > 12) {
              const soft = Math.min(1, dt * (err > 140 ? 6.5 : 3.2));
              s.x += dx * soft;
              s.y += dy * soft;
            }
          }
        } else if (s0 && s1 && s0.ships.has(s.id) && s1.ships.has(s.id)) {
          const p0 = s0.ships.get(s.id);
          const p1 = s1.ships.get(s.id);
          if (p0.respawnTimer <= 0 && p1.respawnTimer <= 0 && Math.hypot(p1.x - p0.x, p1.y - p0.y) < 480) {
            s.x = root.clamp(p0.x + (p1.x - p0.x) * interpAlpha, -HX + 30, HX - 30);
            s.y = root.clamp(p0.y + (p1.y - p0.y) * interpAlpha, -HY + 30, HY - 30);
            const da = Math.atan2(Math.sin(p1.angle - p0.angle), Math.cos(p1.angle - p0.angle));
            s.angle = p0.angle + da * interpAlpha;
          }
        } else if (latestSnap && latestSnap.ships.has(s.id)) {
          const pL = latestSnap.ships.get(s.id);
          const extrap = root.clamp((renderT - latestSnap.localT) / 1000, 0, 0.12);
          s.x = root.clamp(pL.x + pL.vx * extrap, -HX + 30, HX - 30);
          s.y = root.clamp(pL.y + pL.vy * extrap, -HY + 30, HY - 30);
          const da = Math.atan2(Math.sin(pL.angle - (s.angle || 0)), Math.cos(pL.angle - (s.angle || 0)));
          s.angle = (s.angle || 0) + da * blend;
        } else {
          s.x = root.clamp(s.x + (s.vx || 0) * dt, -HX + 30, HX - 30);
          s.y = root.clamp(s.y + (s.vy || 0) * dt, -HY + 30, HY - 30);
        }
        s.armorHit = Math.max(0, (s.armorHit || 0) - dt);
        s.shieldHit = Math.max(0, (s.shieldHit || 0) - dt);
      }

      for (const n of (st.nodes || [])) {
        if (n.respawnTimer > 0) continue;
        n.rot = (n.rot || 0) + (n.rotSpeed || 0) * dt;
        n.x += (n.vx || 0) * dt;
        n.y += (n.vy || 0) * dt;
        if (typeof n.tx === "number" && typeof n.ty === "number") {
          n.x += (n.tx - n.x) * blend;
          n.y += (n.ty - n.y) * blend;
          n.tx += (n.vx || 0) * dt;
          n.ty += (n.vy || 0) * dt;
        }
      }

      if (st.kraken) {
        st.kraken.tentaclePhase = (st.kraken.tentaclePhase || 0) + dt * 4.2;
        st.kraken.x += (st.kraken.vx || 0) * dt;
        st.kraken.y += (st.kraken.vy || 0) * dt;
        if (typeof st.kraken.tx === "number" && typeof st.kraken.ty === "number") {
          st.kraken.x += (st.kraken.tx - st.kraken.x) * blend;
          st.kraken.y += (st.kraken.ty - st.kraken.y) * blend;
        }
      }

      for (let pi = (st.projectiles || []).length - 1; pi >= 0; pi--) {
        const p = st.projectiles[pi];
        p.x += (p.vx || 0) * dt;
        p.y += (p.vy || 0) * dt;
        if (typeof p.life === "number") {
          p.life -= dt;
          if (p.life < -0.25) st.projectiles.splice(pi, 1);
        }
      }
      for (const m of (st.meteors || [])) {
        m.x += (m.vx || 0) * dt;
        m.y += (m.vy || 0) * dt;
      }
      for (const cv of (st.convoys || [])) {
        cv.x += (cv.vx || 0) * dt;
        cv.y += (cv.vy || 0) * dt;
      }
      for (const km of (st.krakenMinions || [])) {
        km.phase = (km.phase || 0) + dt * 5;
      }
      if (root.processAutoUpgradeForPlayer) root.processAutoUpgradeForPlayer(dt);
    }

    for (let i = (st.beams || []).length - 1; i >= 0; i--) {
      st.beams[i].life -= dt;
      if (st.beams[i].life <= 0) st.beams.splice(i, 1);
    }
    for (let i = (st.particles || []).length - 1; i >= 0; i--) {
      const pt = st.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) st.particles.splice(i, 1);
    }
    for (let i = (st.shockwaves || []).length - 1; i >= 0; i--) {
      const sw = st.shockwaves[i];
      sw.life -= dt;
      sw.r += (sw.maxR - sw.r) * Math.min(1, dt * 11);
      if (sw.life <= 0) st.shockwaves.splice(i, 1);
    }
  }

  // ================= BEMENET ÉS AKCIÓK KÜLDÉSE A SZERVERNEK =================
  function sendNetAction(payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch (_) {}
  }

  let lastSentInputKey = "";
  let lastSentInputMs = 0;
  function sendPlayerInputTick() {
    const st = root.state;
    if (!st || !st.isOnline || !joinedMatch || !ws || ws.readyState !== WebSocket.OPEN || root.menuOpen) return;
    const p = root.getActivePlayerShip(st);
    if (!p || p.respawnTimer > 0) return; // Szellemhajó csak helyben mozog, nem lő a szerveren

    const ctrl = root.getLocalControlInput ? root.getLocalControlInput(p) : null;
    if (!ctrl) return;
    if (!p.idleAiControlled) {
      p.angle = ctrl.angle;
      p.throttle = ctrl.throttle;
    }

    const isActive = !(root.isPlayerIdleAi && root.isPlayerIdleAi());
    const ang = Number(ctrl.angle.toFixed(4));
    const ax = Number(ctrl.ax.toFixed(3));
    const ay = Number(ctrl.ay.toFixed(3));
    const f1 = !!ctrl.fire1;
    const f2 = !!ctrl.fire2;
    const inputKey = `${isActive ? 1 : 0}|${ang}|${ax}|${ay}|${ctrl.throttle}|${f1 ? 1 : 0}|${f2 ? 1 : 0}`;
    const nowMs = performance.now();
    if (inputKey === lastSentInputKey && nowMs - lastSentInputMs < 250) return;
    lastSentInputKey = inputKey;
    lastSentInputMs = nowMs;

    sendNetAction({
      type: "input",
      active: isActive,
      angle: ang,
      ax,
      ay,
      throttle: ctrl.throttle,
      fire1: f1,
      fire2: f2
    });
  }

  // ================= ELŐSZOBA (LOBBY) KAPCSOLÓDÁS ÉS START GOMB =================
  function openOnlineLobby() {
    wantOnline = true;
    renderLobbyRoster(null);
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendNetAction({ type: "lobby" });
      return;
    }
    connectSocket(false);
  }

  function startOnlineMatch() {
    const nameInp = document.getElementById("inp-player-name");
    const cleanName = ((nameInp && nameInp.value ? nameInp.value.trim() : "") || root.settings.playerName || "Pilot").slice(0, 16);
    root.settings.playerName = cleanName;
    if (nameInp) nameInp.value = cleanName;

    const urlInp = document.getElementById("inp-server-url");
    if (urlInp) root.settings.serverUrl = urlInp.value.trim();
    root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));

    wantOnline = true;
    joinedMatch = true;

    if (ws && ws.readyState === WebSocket.OPEN) {
      sendJoinPacket();
    } else {
      connectSocket(true);
    }
  }

  function sendJoinPacket() {
    sendNetAction({
      type: "join",
      sessionId: clientSessionId,
      room: root.FIXED_ONLINE_ROOM,
      name: root.settings.playerName || "Pilot",
      team: root.settings.onlineTeam || "auto",
      minutes: root.settings.minutes || 5
    });
    const leaveBtn = document.getElementById("m-online-leave");
    if (leaveBtn) leaveBtn.style.display = "block";
    clearInterval(inputSendTimer);
    inputSendTimer = setInterval(sendPlayerInputTick, 33);
  }

  function connectSocket(autoJoinOnOpen = false) {
    clearTimeout(reconnectTimer);
    if (ws) {
      try { ws.onclose = null; ws.close(); } catch (_) {}
      ws = null;
    }

    const url = resolveWsUrl();
    updateOnlineStatusUI(`Connecting to server ${root.FIXED_ONLINE_ROOM} (${url})...`, "#ffd43b");

    try {
      ws = new WebSocket(url);
    } catch (_) {
      updateOnlineStatusUI("WebSocket error. Retrying in 2s...", "#ff8787");
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      reconnectAttempts = 0;
      updateOnlineStatusUI(
        joinedMatch || autoJoinOnOpen
          ? `Joining battle in ${root.FIXED_ONLINE_ROOM}...`
          : `Connected: ${root.FIXED_ONLINE_ROOM}. Enter your name, pick a team, then press START!`,
        "#51e07f"
      );

      sendNetAction({ type: "lobby" });
      if (joinedMatch || autoJoinOnOpen) {
        sendJoinPacket();
      }

      clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(() => {
        sendNetAction({ type: "ping", t: Date.now() });
      }, 10000);
    };

    ws.onmessage = ev => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "lobby") {
          renderLobbyRoster(msg.roster);
          updateServerLoadUI(msg.loadPct, msg.loadLevel);
          if (!joinedMatch) {
            updateOnlineStatusUI(
              msg.loadPct >= 85
                ? `Limited test server (${msg.loadPct}% load) — it will be expanded soon. Please play Offline in the meantime!`
                : `Online lobby (${root.FIXED_ONLINE_ROOM}) — Players online: ${msg.onlinePlayersCount || 0}/10. Pick a team and press START!`,
              msg.loadPct >= 85 ? "#ff8787" : "#90d5ff"
            );
          }
        } else if (msg.type === "joinRejected") {
          joinedMatch = false;
          wantOnline = false;
          updateServerLoadUI(msg.loadPct || 100, "overloaded");
          updateOnlineStatusUI(msg.message || "Limited test server — please play Offline in the meantime!", "#ff8787");
          if (root.openMenu) root.openMenu();
        } else if (msg.type === "forceExit") {
          joinedMatch = false;
          wantOnline = false;
          if (root.state) {
            root.state.started = false;
            root.state.isOnline = false;
          }
          updateOnlineStatusUI(msg.reason || "No active human players — server sleeping.", "#ffd43b");
          if (root.openMenu) root.openMenu();
        } else if (msg.type === "welcome" || msg.type === "state") {
          if (msg.type === "welcome") shipSnapBuf.length = 0;
          applyServerState(msg);
          if (msg.type === "welcome" && joinedMatch) {
            if (root.closeMenu) root.closeMenu();
            root.ensureAudio();
          }
        }
      } catch (_) {}
    };

    ws.onerror = () => {
      updateOnlineStatusUI("Kapcsolati hiba a szerverrel.", "#ff8787");
    };

    ws.onclose = () => {
      clearInterval(inputSendTimer);
      clearInterval(heartbeatTimer);
      if (wantOnline) {
        updateOnlineStatusUI("Connection lost — reconnecting in 2s...", "#ffd43b");
        scheduleReconnect();
      }
    };
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    if (!wantOnline) return;
    reconnectAttempts++;
    const delayMs = Math.min(5000, 1000 + reconnectAttempts * 750);
    reconnectTimer = setTimeout(() => {
      if (wantOnline) connectSocket(joinedMatch);
    }, delayMs);
  }

  function disconnectOnline() {
    wantOnline = false;
    joinedMatch = false;
    clearTimeout(reconnectTimer);
    clearInterval(inputSendTimer);
    clearInterval(heartbeatTimer);
    if (ws) {
      try {
        sendNetAction({ type: "leave" });
        ws.onclose = null;
        ws.close();
      } catch (_) {}
      ws = null;
    }
    const leaveBtn = document.getElementById("m-online-leave");
    if (leaveBtn) leaveBtn.style.display = "none";
    updateOnlineStatusUI("Disconnected from the SpaceDogs server.", "#9fb3c8");
    if (root.state && root.state.isOnline) {
      root.state.isOnline = false;
      root.state.started = false;
    }
  }

  function isOnlineActive() {
    return !!(wantOnline && joinedMatch && root.state && root.state.isOnline);
  }

  Object.assign(root, {
    openOnlineLobby,
    startOnlineMatch,
    connectOnline: startOnlineMatch,
    disconnectOnline,
    sendNetAction,
    applyServerState,
    updateOnlineClientSmooth,
    renderLobbyRoster,
    isOnlineActive
  });
})(typeof window !== "undefined" ? window : globalThis);
