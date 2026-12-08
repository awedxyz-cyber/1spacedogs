// ============================================================================
// 8. MODUL: render-ui.js — Rajzolás (draw), HUD (syncHUD), minimap és eredménydiagramok
// Fekete képernyő elleni védőellenőrzésekkel minden rajzoló és HUD lépés előtt.
// ============================================================================
(function (root) {
  "use strict";

  if (typeof window === "undefined" || typeof document === "undefined") return;

  const canvas = document.getElementById("game");
  const ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  const mmCanvas = document.getElementById("minimap");
  const mmCtx = mmCanvas && mmCanvas.getContext ? mmCanvas.getContext("2d") : null;
  const miniSmallCanvas = document.getElementById("mini-map-small");
  const miniSmallCtx = miniSmallCanvas && miniSmallCanvas.getContext ? miniSmallCanvas.getContext("2d") : null;
  const chartScoreCanvas = document.getElementById("chart-score");
  const chartScoreCtx = chartScoreCanvas && chartScoreCanvas.getContext ? chartScoreCanvas.getContext("2d") : null;
  const chartBasesCanvas = document.getElementById("chart-bases");
  const chartBasesCtx = chartBasesCanvas && chartBasesCanvas.getContext ? chartBasesCanvas.getContext("2d") : null;

  function resize() {
    if (!canvas) return;
    const vv = window.visualViewport;
    const w = Math.max(300, Math.round(vv ? vv.width : window.innerWidth));
    const h = Math.max(200, Math.round(vv ? vv.height : window.innerHeight));
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
  }
  window.addEventListener("resize", resize);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", resize);
  }
  resize();

  // ================= KAMERA ZOOM ÉS FRAKCIÓ LÁTÓTÁVOLSÁG (800–1100, HÁBORÚ KÖDE) =================
  function getCameraZoom() {
    const custom = root.settings && Number(root.settings.cameraZoom);
    if (custom && custom >= 0.5 && custom <= 1.35) return custom;
    const isMob = !!(root.touchControls && root.touchControls.enabled) || window.innerWidth < 900;
    return isMob ? 0.72 : 0.95;
  }

  // Megadja a saját frakció (csapat) összes látó egységét és azok látótávolságát (800..1100)
  function getFriendlyWatchers(st, myTeam) {
    const watchers = [];
    if (!st) return watchers;
    const ownBase = st.bases && st.bases[myTeam];
    if (ownBase && ownBase.hp > 0) {
      watchers.push({ x: ownBase.x, y: ownBase.y, range: (root.VISION_RANGES && root.VISION_RANGES.base) || 1100 });
    }
    for (const t of (st.turrets || [])) {
      if (t && t.owner === myTeam) {
        watchers.push({ x: t.x, y: t.y, range: (root.VISION_RANGES && root.VISION_RANGES.turret) || 880 });
      }
    }
    for (const s of (st.ships || [])) {
      if (!s || s.team !== myTeam) continue;
      // Saját szellemhajónk is lát a saját vadász-sugarán belül, az élő csapattársak pedig az osztályuk (800/920/1050) szerint
      if (s.respawnTimer > 0 && !s.isPlayer) continue;
      const r = (root.VISION_RANGES && root.VISION_RANGES[s.shipClass]) || 800;
      watchers.push({ x: s.x, y: s.y, range: r });
    }
    return watchers;
  }

  // Ellenőrzi, hogy egy (x,y) pont bármelyik szövetséges egység látótávolságán belül van-e
  // Visszaadja a láthatósági faktort (0 = ködben rejtett, 0..1 = köd szélén áttűnő, 1 = tisztán látható)
  function getPointVisibilityForTeam(x, y, watchers) {
    let bestVis = 0;
    for (let i = 0; i < watchers.length; i++) {
      const w = watchers[i];
      const d = Math.hypot(x - w.x, y - w.y);
      if (d <= w.range) return 1;
      const fadeBand = 160;
      if (d < w.range + fadeBand) {
        const v = 1 - (d - w.range) / fadeBand;
        if (v > bestVis) bestVis = v;
      }
    }
    return bestVis;
  }

  // ================= NÉZETMÓD (NORMAL / MOBMINI / MINI / OFF) =================
  root.uiMode = (root.settings && root.settings.uiMode) || "normal";
  function setUiMode(mode) {
    root.uiMode = mode;
    if (root.settings) {
      root.settings.uiMode = mode;
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
    }
    document.body.classList.toggle("ui-off", mode === "off");
    document.body.classList.toggle("ui-mini", mode === "mini");
    document.body.classList.toggle("ui-mobmini", mode === "mobmini");
    const bOff = document.getElementById("btn-mode-off");
    const bMini = document.getElementById("btn-mode-mini");
    const bMobMini = document.getElementById("btn-mode-mobmini");
    const bNorm = document.getElementById("btn-mode-normal");
    if (bOff) bOff.classList.toggle("active-mode", mode === "off");
    if (bMini) bMini.classList.toggle("active-mode", mode === "mini");
    if (bMobMini) bMobMini.classList.toggle("active-mode", mode === "mobmini");
    if (bNorm) bNorm.classList.toggle("active-mode", mode === "normal");
  }

  // ================= FEJLESZTÉSI ÉS KÉPESSÉG FÜLEK FELÉPÍTÉSE =================
  const upgListShipEl = document.getElementById("upg-list-ship");
  const upgListBaseEl = document.getElementById("upg-list-base");
  const abilListEl = document.getElementById("upg-list-abil");
  const shipUpgBtns = {};
  const baseUpgBtns = {};
  const abilRows = {};

  function initUpgradePanels() {
    if (upgListShipEl) {
      upgListShipEl.innerHTML = "";
      root.SHIP_UPGRADE_DEFS.forEach(u => {
        const row = document.createElement("div");
        row.className = "upg-item";
        const info = document.createElement("span");
        info.id = "ship-upg-info-" + u.key;
        const btn = document.createElement("button");
        btn.textContent = "Upgrade";
        btn.style.touchAction = "none";
        let lastTap = 0;
        const doBuy = (e) => {
          if (e) { e.preventDefault(); e.stopPropagation(); }
          const now = Date.now();
          if (now - lastTap < 160) return;
          lastTap = now;
          root.buyShipUpgrade(u.key, root.getActivePlayerShip());
        };
        btn.addEventListener("pointerdown", doBuy);
        btn.onclick = doBuy;
        shipUpgBtns[u.key] = btn;
        row.append(info, btn);
        upgListShipEl.appendChild(row);
      });
    }

    if (upgListBaseEl) {
      root.BASE_UPGRADE_DEFS.forEach(u => {
        const row = document.createElement("div");
        row.className = "upg-item";
        const info = document.createElement("span");
        info.id = "base-upg-info-" + u.key;
        const btn = document.createElement("button");
        btn.textContent = "Upgrade";
        btn.style.touchAction = "none";
        let lastTapB = 0;
        const doBuyBase = (e) => {
          if (e) { e.preventDefault(); e.stopPropagation(); }
          const now = Date.now();
          if (now - lastTapB < 160) return;
          lastTapB = now;
          const st = root.state;
          const p = root.getActivePlayerShip(st);
          if (!st || !st.bases || !p) return;
          root.buyBaseUpgrade(u.key, st.bases[p.team || "blue"], p);
        };
        btn.addEventListener("pointerdown", doBuyBase);
        btn.onclick = doBuyBase;
        baseUpgBtns[u.key] = btn;
        row.append(info, btn);
        upgListBaseEl.appendChild(row);
      });
    }

    if (abilListEl) {
      abilListEl.innerHTML = "";
      const hint = document.createElement("div");
      hint.style.cssText = "font-size:9px;color:#9fb3c8;margin-bottom:2px;";
      hint.textContent = "Max 2 abilities: pick the Q or E key. A taken key is dimmed; if both are taken, the ↻ button replaces the existing one. Cost: material/points/energy.";
      abilListEl.appendChild(hint);
      root.ABIL_KEYS.forEach(k => {
        const row = document.createElement("div");
        row.className = "upg-item";
        row.title = root.ABIL[k].desc;
        const info = document.createElement("span");
        const box = document.createElement("div");
        box.style.cssText = "display:flex;gap:3px;";
        const buy = document.createElement("button");
        buy.onclick = () => root.buyAbility(k, root.getActivePlayerShip());
        const bq = document.createElement("button");
        bq.textContent = "Q";
        bq.onclick = () => root.buyAbility(k, root.getActivePlayerShip(), "Q");
        const be = document.createElement("button");
        be.textContent = "E";
        be.onclick = () => root.buyAbility(k, root.getActivePlayerShip(), "E");
        const rev = document.createElement("button");
        rev.textContent = "✕";
        rev.title = "Revoke ability";
        rev.style.cssText = "background:#8a1f28;border-color:#ff6b6b;color:#fff;display:none;";
        rev.onclick = () => {
          const pl = root.getActivePlayerShip();
          if (!pl) return;
          const sl = pl.slotQ === k ? "Q" : (pl.slotE === k ? "E" : null);
          if (sl && root.revokeAbility && root.revokeAbility(sl, pl)) refreshAbilUI(pl);
        };
        box.append(buy, bq, be, rev);
        row.append(info, box);
        abilListEl.appendChild(row);
        abilRows[k] = { info, buy, bq, be, rev };
      });
    }
  }
  initUpgradePanels();

  function refreshAbilUI(p) {
    if (!p || !p.abil || !p.abilCd) return;
    const freeQ = !p.slotQ, freeE = !p.slotE, full = !freeQ && !freeE;
    const revCost = root.getAbilityRevokeCost ? root.getAbilityRevokeCost(p) : { mat: 25, pts: 15 };
    const canRevoke = p.materials >= revCost.mat && p.points >= revCost.pts && p.respawnTimer <= 0;
    for (const k of root.ABIL_KEYS) {
      const r = abilRows[k];
      if (!r) continue;
      const L = p.abil[k] || 0;
      const cd = p.abilCd[k] || 0;
      const c = root.abilCost(L);
      const afford = p.materials >= c.mat && p.points >= c.pts && p.energy >= c.en;
      const costTxt = c.mat + "/" + c.pts + "/" + c.en;
      if (L > 0) {
        r.info.textContent = root.ABIL[k].name + " L" + L + (cd > 0 ? " (" + Math.ceil(cd) + "s)" : "");
        r.buy.style.display = "";
        if (L >= root.ABIL_MAX) {
          r.buy.textContent = "MAX";
          r.buy.disabled = true;
        } else {
          r.buy.textContent = "Upg. " + costTxt;
          r.buy.disabled = !afford;
        }
        const isQ = p.slotQ === k;
        r.bq.style.display = isQ ? "" : "none";
        r.be.style.display = isQ ? "none" : "";
        r.bq.textContent = "Q";
        r.be.textContent = "E";
        r.bq.disabled = r.be.disabled = true;
        r.bq.classList.toggle("active-tab", isQ);
        r.be.classList.toggle("active-tab", !isQ);
        if (r.rev) {
          r.rev.style.display = "";
          r.rev.textContent = `✕ ${revCost.mat}/${revCost.pts}`;
          r.rev.title = `Revoke (${revCost.mat} mat, ${revCost.pts} pts)`;
          r.rev.disabled = !canRevoke;
        }
      } else {
        r.info.textContent = root.ABIL[k].name + " [" + costTxt + "]";
        r.buy.style.display = "none";
        r.bq.style.display = r.be.style.display = "";
        r.bq.classList.remove("active-tab");
        r.be.classList.remove("active-tab");
        r.bq.textContent = full ? "↻Q" : "Q";
        r.be.textContent = full ? "↻E" : "E";
        r.bq.disabled = !afford || (!freeQ && !full);
        r.be.disabled = !afford || (!freeE && !full);
        if (r.rev) r.rev.style.display = "none";
      }
    }
    const fmt = (key, sl) => {
      if (!key || !root.ABIL[key]) return sl + ": —";
      const cd = p.abilCd[key] || 0;
      return sl + ": " + root.ABIL[key].name + " L" + (p.abil[key] || 1) + (cd > 0 ? " " + Math.ceil(cd) + "s" : " ✔");
    };
    const el = document.getElementById("abil-hud");
    if (el) el.textContent = fmt(p.slotQ, "Q") + " | " + fmt(p.slotE, "E");
  }

  // ================= DIAGRAMOK ÉS MECCS VÉGE JELENTÉS =================
  function drawHistoryChart(cv) {
    if (!cv || !cv.getContext) return;
    const c = cv.getContext("2d");
    if (!c) return;
    const W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);
    c.fillStyle = "rgba(6,10,20,0.85)";
    c.fillRect(0, 0, W, H);
    const list = root.loadHist();
    c.textAlign = "center";
    c.font = "11px sans-serif";
    if (!list.length) {
      c.fillStyle = "#8fa8c8";
      c.fillText("No game played yet", W / 2, H / 2);
      return;
    }
    const L = 34, R = 8, T0 = 24, B = 24, n = list.length;
    const maxV = Math.max(50, ...list.map(g => Math.max(g.bScore, g.rScore, 0)));
    const gh = H - T0 - B, slot = (W - L - R) / n, bw = Math.min(18, slot * 0.34);
    c.strokeStyle = "rgba(255,255,255,0.08)";
    c.fillStyle = "#8fa8c8";
    c.textAlign = "right";
    c.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = T0 + gh - (gh * i / 4);
      c.beginPath();
      c.moveTo(L, y);
      c.lineTo(W - R, y);
      c.stroke();
      c.fillText(String(Math.round(maxV * i / 4)), L - 4, y + 3);
    }
    list.forEach((g, i) => {
      const x0 = L + i * slot + slot / 2;
      const hb = gh * Math.max(0, g.bScore) / maxV;
      const hr = gh * Math.max(0, g.rScore) / maxV;
      c.fillStyle = "#339af0";
      c.fillRect(x0 - bw - 1, T0 + gh - hb, bw, hb);
      c.fillStyle = "#fa5252";
      c.fillRect(x0 + 1, T0 + gh - hr, bw, hr);
      c.textAlign = "center";
      c.font = "bold 11px sans-serif";
      c.fillStyle = g.win ? "#51e07f" : "#ff6b6b";
      c.fillText(g.win ? "W" : "L", x0, T0 + gh - Math.max(hb, hr) - 4);
      c.font = "10px sans-serif";
      c.fillStyle = "#8fa8c8";
      c.fillText(String(i + 1), x0, H - 9);
    });
    c.textAlign = "left";
    c.font = "10px sans-serif";
    c.fillStyle = "#339af0";
    c.fillRect(L, 6, 9, 9);
    c.fillStyle = "#cfe3ff";
    c.fillText("Blue total", L + 13, 14);
    c.fillStyle = "#fa5252";
    c.fillRect(L + 100, 6, 9, 9);
    c.fillStyle = "#cfe3ff";
    c.fillText("Red total", L + 113, 14);
  }

  function drawReportCharts(customState = null) {
    const st = customState || root.state;
    if (!st) return;
    const hist = st.history || [];
    if (chartScoreCtx && chartScoreCanvas) {
      const w = chartScoreCanvas.width, h = chartScoreCanvas.height;
      chartScoreCtx.clearRect(0, 0, w, h);
      const maxVal = Math.max(100, ...hist.map(p => Math.max(p.bScore || 0, p.rScore || 0)));
      const pad = 22;

      const plotLine = (getter, color) => {
        if (hist.length < 2) return;
        chartScoreCtx.beginPath();
        hist.forEach((pt, idx) => {
          const x = pad + (idx / (hist.length - 1)) * (w - pad * 2);
          const y = h - pad - (getter(pt) / maxVal) * (h - pad * 2);
          if (idx === 0) chartScoreCtx.moveTo(x, y);
          else chartScoreCtx.lineTo(x, y);
        });
        chartScoreCtx.strokeStyle = color;
        chartScoreCtx.lineWidth = 2.5;
        chartScoreCtx.stroke();
      };

      plotLine(pt => pt.bScore || 0, "#4dabf7");
      plotLine(pt => pt.rScore || 0, "#ff6b6b");
    }

    if (chartBasesCtx && chartBasesCanvas) {
      const w = chartBasesCanvas.width, h = chartBasesCanvas.height;
      chartBasesCtx.clearRect(0, 0, w, h);
      const bComp = root.computeTeamCompositeScore("blue", st);
      const rComp = root.computeTeamCompositeScore("red", st);

      const bars = [
        { label: "Blue Base %", val: bComp.basePct, max: 100, color: "#339af0" },
        { label: "Red Base %", val: rComp.basePct, max: 100, color: "#fa5252" },
        { label: "Blue Kills", val: st.teamKills.blue, max: Math.max(5, st.teamKills.blue + st.teamKills.red), color: "#74c0fc" },
        { label: "Red Kills", val: st.teamKills.red, max: Math.max(5, st.teamKills.blue + st.teamKills.red), color: "#ffa8a8" }
      ];
      const barW = 58, gap = 26, startX = 28, baseY = h - 26, maxBarH = h - 52;

      bars.forEach((b, i) => {
        const bh = (b.val / Math.max(1, b.max)) * maxBarH;
        const x = startX + i * (barW + gap);
        chartBasesCtx.fillStyle = b.color;
        chartBasesCtx.fillRect(x, baseY - bh, barW, bh);
        chartBasesCtx.fillStyle = "#e6eefc";
        chartBasesCtx.font = "10px sans-serif";
        chartBasesCtx.textAlign = "center";
        chartBasesCtx.fillText(String(b.val), x + barW / 2, baseY - bh - 5);
        chartBasesCtx.fillText(b.label, x + barW / 2, h - 10);
      });
    }
  }

  // ================= EGYMÁSHOZ VISZONYÍTOTT 1–10. HELYEZETT ÉRTÉKELÉS (1 MVP, 2 A, 2 B, 3 C, 2 D) =================
  const RANK_CATEGORIES = [
    { grade: "MVP — S (1. Legjobb)", col: "#ffd43b" },
    { grade: "A (2. Veteran)",       col: "#51e07f" },
    { grade: "A (3. Veteran)",       col: "#51e07f" },
    { grade: "B (4. Strong)",          col: "#74c0fc" },
    { grade: "B (5. Good)",            col: "#74c0fc" },
    { grade: "C (6. Fair)",       col: "#cfe3ff" },
    { grade: "C (7. Average)",       col: "#cfe3ff" },
    { grade: "C (8. Reserve)",      col: "#adb5bd" },
    { grade: "D (9. Gyenge)",        col: "#ffa8a8" },
    { grade: "D (10. Weakest)",  col: "#ff6b6b" }
  ];

  function computeShipSortMetric(s) {
    // Elsődlegesen a megszerzett pontszám dönt (fentről lefelé csökkenő), azonos pontnál az ölés és kevesebb halál
    return (Number(s.points) || 0) * 1000 + (Number(s.kills) || 0) * 25 - (Number(s.deaths) || 0) * 8;
  }

  function rankAllShips(ships) {
    const sorted = (ships || [])
      .filter(Boolean)
      .slice()
      .sort((a, b) => computeShipSortMetric(b) - computeShipSortMetric(a));

    return sorted.map((s, idx) => {
      const cat = RANK_CATEGORIES[Math.min(idx, RANK_CATEGORIES.length - 1)];
      return {
        ship: s,
        rank: idx + 1,
        grade: cat.grade,
        col: cat.col
      };
    });
  }

  function buildRankedShipsTableHtml(ships, myShipId, isOnline) {
    const ranked = rankAllShips(ships);
    const rowsHtml = ranked.map(item => {
      const s = item.ship;
      const isMe = s.id === myShipId;
      const isHuman = isOnline ? !!s.controlledBy : !!s.isPlayer;
      const teamBadge = s.team === "blue"
        ? `<span style="color:#74c0fc; font-weight:700;">BLUE</span>`
        : `<span style="color:#ff8787; font-weight:700;">PIROS</span>`;
      const pilotLabel = isHuman
        ? `★ ${(s.pilotName && s.pilotName.trim()) || (isMe ? (root.settings.playerName || "You") : "Player")} [Human]`
        : `🤖 ${s.id} [AI]`;
      const clsName = (root.SHIP_CLASSES[s.shipClass] || root.SHIP_CLASSES.fighter).name;

      return `<tr class="${isMe ? "me-row" : ""}">
        <td style="text-align:center; font-weight:700; color:${item.col};">#${item.rank}</td>
        <td>${teamBadge} <strong>${s.id}</strong></td>
        <td>${pilotLabel}${isMe ? " (Te)" : ""}</td>
        <td>${clsName}</td>
        <td style="text-align:right; color:#ffd43b; font-weight:700;">${Math.floor(s.points || 0)}</td>
        <td style="text-align:center; color:#51e07f; font-weight:700;">${s.kills || 0}</td>
        <td style="text-align:center; color:#ff8787;">${s.deaths || 0}</td>
        <td style="color:${item.col}; font-weight:700;">${item.grade}</td>
      </tr>`;
    }).join("");

    return `<table class="score-tbl">
      <thead>
        <tr>
          <th style="text-align:center;">Hely</th>
          <th>Team & Ship</th>
          <th>Pilot (Human / AI)</th>
          <th>Class</th>
          <th style="text-align:right;">Pont (Sorrend)</th>
          <th style="text-align:center;">Kills</th>
          <th style="text-align:center;">Deaths</th>
          <th>Rank (1 MVP → Weakest)</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>`;
  }

  function showMatchReportOverlay(winnerTeam, reasonText, customState = null) {
    const st = customState || root.state;
    if (!st || !st.ships || !st.bases) return;
    const player = root.getActivePlayerShip(st) || st.ships[0];
    if (!player) return;

    const mins = ((st.matchTime || 0) / 60).toFixed(2);
    const titleTxt = winnerTeam === "blue" ? "BLUE TEAM WINS!" : "RED TEAM WINS!";
    const endTitle = document.getElementById("end-title");
    const endSub = document.getElementById("end-sub");
    if (endTitle) endTitle.textContent = titleTxt;
    if (endSub) {
      endSub.textContent =
        `${reasonText || ""} | Play time: ${root.fmtClock(st.matchTime)} (${mins} min) | Own ship (${player.id}) — Points: ${Math.floor(player.points || 0)} | Kills: ${player.kills || 0} | Deaths: ${player.deaths || 0}`;
    }

    const bComp = root.computeTeamCompositeScore("blue", st);
    const rComp = root.computeTeamCompositeScore("red", st);
    const clsName = (root.SHIP_CLASSES[player.shipClass] || root.SHIP_CLASSES.fighter).name;
    const ranked = rankAllShips(st.ships);
    const myRankObj = ranked.find(r => r.ship.id === player.id) || { rank: 1, grade: "B", col: "#74c0fc" };

    const repStats = document.getElementById("report-stats");
    if (repStats) {
      repStats.innerHTML = `
        <div class="report-box">
          <strong style="color:#74c0fc;">Blue Team Total: ${bComp.total}</strong><br>
          Kill / Death ratio: ${st.teamKills.blue}/${st.teamDeaths.blue} (K/D: ${bComp.kdRatio})<br>
          Turret hold time: ${bComp.holdTime} s<br>
          Main base status: ${bComp.basePct}% | Team total points: ${Math.floor(bComp.teamPts)}
        </div>
        <div class="report-box">
          <strong style="color:#ff8787;">Red Team Total: ${rComp.total}</strong><br>
          Kill / Death ratio: ${st.teamKills.red}/${st.teamDeaths.red} (K/D: ${rComp.kdRatio})<br>
          Turret hold time: ${rComp.holdTime} s<br>
          Main base status: ${rComp.basePct}% | Team total points: ${Math.floor(rComp.teamPts)}
        </div>
        <div class="report-box">
          <strong style="color:#ffd43b;">Your Performance (${player.id} — You)</strong><br>
          Play time: <strong>${root.fmtClock(st.matchTime)} (${mins} min)</strong> | Class: <strong>${clsName}</strong><br>
          Kills: <strong>${player.kills || 0}</strong> | Deaths: <strong>${player.deaths || 0}</strong> | Points: <strong>${Math.floor(player.points || 0)}</strong><br>
          Rank: <strong style="color:${myRankObj.col};">#${myRankObj.rank}/10 — ${myRankObj.grade}</strong>
        </div>
      `;
    }

    const shipsTblEl = document.getElementById("report-ships-table");
    if (shipsTblEl) {
      shipsTblEl.innerHTML = buildRankedShipsTableHtml(st.ships, player.id, !!st.isOnline);
    }

    drawReportCharts(st);
    const ov = document.getElementById("overlay");
    if (ov) ov.classList.add("show");
  }

  // ================= FELSŐ KÉK–PIROS CSÍK-MÉRLEG (SZÍNÁTMENET + MOZGÓ PONT) =================
  let smoothBalanceNeedle = 0; // -1 (Kék fölény balra) .. +1 (Piros fölény jobbra)

  function drawTopBalanceGauge(st) {
    const cv = document.getElementById("balance-canvas");
    if (!cv || !cv.getContext) return;
    const c = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);

    const bC = root.computeTeamCompositeScore("blue", st);
    const rC = root.computeTeamCompositeScore("red", st);
    const bVal = Math.max(1, bC.total);
    const rVal = Math.max(1, rC.total);
    const sum = bVal + rVal;
    const bluePct = Math.round((bVal / sum) * 100);
    const redPct = 100 - bluePct;

    // Célirány: -1 = teljesen Kék (balra), +1 = teljesen Piros (jobbra)
    const rawTilt = root.clamp((rVal - bVal) / Math.max(80, sum * 0.45), -1, 1);
    smoothBalanceNeedle += (rawTilt - smoothBalanceNeedle) * 0.16;

    const padX = 2;
    const barY = 0;
    const barW = W - padX * 2;
    const barH = H;

    // Kék -> Piros színátmenetes vízszintes csík a képernyő tetejéhez tapadva, felirat nélkül
    const grad = c.createLinearGradient(padX, 0, padX + barW, 0);
    grad.addColorStop(0, "#1c7ed6");
    grad.addColorStop(0.45, "#4dabf7");
    grad.addColorStop(0.5, "#dbe4ff");
    grad.addColorStop(0.55, "#ff6b6b");
    grad.addColorStop(1, "#c92a2a");

    c.fillStyle = grad;
    c.beginPath();
    if (c.roundRect) c.roundRect(padX, barY, barW, barH, 3);
    else c.rect(padX, barY, barW, barH);
    c.fill();

    // Középső 50% jelző vonal
    const midX = W / 2;
    c.beginPath();
    c.moveTo(midX, 0);
    c.lineTo(midX, H);
    c.strokeStyle = "rgba(255, 255, 255, 0.75)";
    c.lineWidth = 1.5;
    c.stroke();

    // Mozgó pont a csíkon (balra Kék, jobbra Piros)
    const dotX = root.clamp(midX + smoothBalanceNeedle * (barW * 0.48), padX + 4, padX + barW - 4);
    const dotY = H / 2;

    c.beginPath();
    c.arc(dotX, dotY, 4, 0, Math.PI * 2);
    c.fillStyle = "#ffd43b";
    c.fill();
    c.lineWidth = 1.5;
    c.strokeStyle = "#ffffff";
    c.stroke();
  }

  function drawSpecialFRingWidget(canvasId, labelId, p) {
    const cv = document.getElementById(canvasId);
    const lbl = document.getElementById(labelId);
    if (!cv || !cv.getContext || !p) return;
    const c = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    const cx = W / 2, cy = H / 2, r = Math.floor(Math.min(W, H) * 0.40);
    c.clearRect(0, 0, W, H);

    const cd = p.fCd || 0;
    const maxCd = root.getShipSpecialFCd ? root.getShipSpecialFCd(p) : 25;
    const progress = root.clamp(1 - cd / Math.max(1, maxCd), 0, 1);
    const ready = cd <= 0.01;

    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fillStyle = ready ? "rgba(25, 70, 85, 0.88)" : "rgba(14, 22, 38, 0.85)";
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = "rgba(102, 217, 232, 0.22)";
    c.stroke();

    c.beginPath();
    c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
    c.strokeStyle = ready ? "#66d9e8" : "#ffd43b";
    c.lineWidth = 4.5;
    c.lineCap = "round";
    c.stroke();

    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "bold 12px sans-serif";
    c.fillStyle = ready ? "#66d9e8" : "#ffd43b";
    c.fillText("F", cx, cy - 6);
    c.font = "bold 9.5px sans-serif";
    c.fillStyle = ready ? "#51e07f" : "#ffd43b";
    c.fillText(ready ? "READY" : Math.ceil(cd) + "s", cx, cy + 7);

    if (lbl) {
      const fNames = { fighter: "Boost", cruiser: "Bolt", battleship: "Drone", tank: "Stun" };
      lbl.textContent = `F: ${fNames[p.shipClass] || "Special"} L${p.fLevel || 1}`;
      lbl.style.color = ready ? "#66d9e8" : "#cfe3ff";
    }
  }

  function drawAbilityRingWidget(canvasId, labelId, slotKey, p) {
    const cv = document.getElementById(canvasId);
    const lbl = document.getElementById(labelId);
    if (!cv || !cv.getContext || !p) return;
    const c = cv.getContext("2d");
    const W = cv.width, H = cv.height;
    const cx = W / 2, cy = H / 2, r = Math.floor(Math.min(W, H) * 0.40);
    c.clearRect(0, 0, W, H);

    const abilKey = slotKey === "Q" ? p.slotQ : p.slotE;
    const abilDef = abilKey ? root.ABIL[abilKey] : null;
    const L = (abilKey && p.abil && p.abil[abilKey]) || 0;
    const cd = (abilKey && p.abilCd && p.abilCd[abilKey]) || 0;
    const maxCd = (abilDef && L > 0) ? Math.max(8, abilDef.cd(L)) : 1;
    const progress = (!abilDef || L <= 0) ? 0 : root.clamp(1 - cd / maxCd, 0, 1);
    const ready = !!(abilDef && L > 0 && cd <= 0.01);

    // Háttér kör
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fillStyle = ready ? "rgba(25, 65, 95, 0.85)" : "rgba(14, 22, 38, 0.85)";
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = "rgba(120, 170, 255, 0.18)";
    c.stroke();

    // Töltöttségi ív
    if (abilDef && L > 0) {
      c.beginPath();
      c.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      c.strokeStyle = ready ? "#51e07f" : "#ffd43b";
      c.lineWidth = 4.5;
      c.lineCap = "round";
      c.stroke();
    }

    // Középső szöveg (Q / E + mp vagy KÉSZ)
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "bold 12px sans-serif";
    c.fillStyle = ready ? "#51e07f" : (abilDef ? "#ffd43b" : "#8fa8c8");
    c.fillText(slotKey, cx, cy - 6);

    c.font = "bold 9.5px sans-serif";
    c.fillStyle = "#e6eefc";
    if (!abilDef || L <= 0) {
      c.fillStyle = "#6c7a89";
      c.fillText("—", cx, cy + 7);
    } else if (ready) {
      c.fillStyle = "#51e07f";
      c.fillText("READY", cx, cy + 7);
    } else {
      c.fillStyle = "#ffd43b";
      c.fillText(Math.ceil(cd) + "s", cx, cy + 7);
    }

    if (lbl) {
      lbl.textContent = (abilDef && L > 0) ? `${abilDef.name} L${L}` : `${slotKey}: Empty`;
      lbl.style.color = ready ? "#51e07f" : "#cfe3ff";
    }
  }

  // ================= MOBIL ÉRINTŐKÉPERNYŐS JOYSTICKOK RAJZOLÁSA =================
  // Jobb joystick 3 koncentrikus zónája (nagyobb középső célzó körrel!):
  // - 0.00 .. 0.56: 1. nagy belső kör (Csak célzás, még nem lő)
  // - 0.56 .. 0.82: 2. középső gyűrű (Célzás + W1 elsődleges fegyver)
  // - 0.82 .. 1.00: 3. külső gyűrű (Célzás + W1 + W2 másodlagos fegyver is)
  const AIM_ZONE_W1 = 0.56;
  const AIM_ZONE_W2 = 0.82;

  function drawTouchJoysticks() {
    if (!root.touchControls || !root.touchControls.enabled) return;

    // 1. BAL JOYSTICK (Mozgás + Gázkar)
    const lCv = document.getElementById("joy-left-canvas");
    if (lCv && lCv.getContext) {
      const c = lCv.getContext("2d");
      const W = lCv.width, H = lCv.height;
      const cx = W / 2, cy = H / 2, maxR = Math.floor(Math.min(W, H) * 0.40);
      c.clearRect(0, 0, W, H);

      // Külső gyűrű
      c.beginPath();
      c.arc(cx, cy, maxR, 0, Math.PI * 2);
      c.fillStyle = "rgba(12, 22, 42, 0.75)";
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = root.touchControls.left.active ? "#74c0fc" : "rgba(120, 170, 255, 0.35)";
      c.stroke();

      // Belső iránykereszt és 50%-os gyűrű
      c.beginPath();
      c.arc(cx, cy, maxR * 0.5, 0, Math.PI * 2);
      c.strokeStyle = "rgba(120, 170, 255, 0.16)";
      c.lineWidth = 1;
      c.stroke();

      c.beginPath();
      c.moveTo(cx - maxR + 8, cy); c.lineTo(cx + maxR - 8, cy);
      c.moveTo(cx, cy - maxR + 8); c.lineTo(cx, cy + maxR - 8);
      c.strokeStyle = "rgba(120, 170, 255, 0.14)";
      c.stroke();

      const kx = cx + (root.touchControls.left.nx || 0) * maxR;
      const ky = cy + (root.touchControls.left.ny || 0) * maxR;

      // Összekötő szár
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(kx, ky);
      c.strokeStyle = "rgba(116, 192, 252, 0.55)";
      c.lineWidth = 4;
      c.lineCap = "round";
      c.stroke();

      // Mozgó gomb (thumb)
      c.beginPath();
      c.arc(kx, ky, 20, 0, Math.PI * 2);
      const g = c.createRadialGradient(kx - 4, ky - 4, 2, kx, ky, 20);
      g.addColorStop(0, "#a5d8ff");
      g.addColorStop(1, "#1d4e89");
      c.fillStyle = g;
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = "#ffffff";
      c.stroke();

      const lLbl = document.getElementById("joy-left-lbl");
      if (lLbl) {
        const pct = Math.round((root.touchControls.left.dist || 0) * 100);
        lLbl.textContent = root.touchControls.left.active
          ? `Move: ${pct}% throttle`
          : "Move + Throttle";
      }
    }

    // 2. JOBB JOYSTICK (3 koncentrikus kör: 1. Célzás, 2. W1 lövés, 3. W1+W2 lövés)
    const rCv = document.getElementById("joy-right-canvas");
    if (rCv && rCv.getContext) {
      const c = rCv.getContext("2d");
      const W = rCv.width, H = rCv.height;
      const cx = W / 2, cy = H / 2, maxR = Math.floor(Math.min(W, H) * 0.41);
      c.clearRect(0, 0, W, H);

      const dist = root.touchControls.right.dist || 0;
      const active = !!root.touchControls.right.active;
      // Állítható gyűrűméretek (UI szerkesztő), alapérték a fix konstans
      const zW1 = Number(root.AIM_ZONE_W1) || AIM_ZONE_W1;
      const zW2 = Number(root.AIM_ZONE_W2) || AIM_ZONE_W2;
      const inW2 = active && dist >= zW2;
      const inW1 = active && dist >= zW1;

      // 3. Külső kör: W1 + W2 (Másodlagos fegyver is lő)
      c.beginPath();
      c.arc(cx, cy, maxR, 0, Math.PI * 2);
      c.fillStyle = inW2 ? "rgba(220, 55, 70, 0.36)" : "rgba(40, 18, 32, 0.65)";
      c.fill();
      c.lineWidth = inW2 ? 3 : 2;
      c.strokeStyle = inW2 ? "#ff6b6b" : "rgba(255, 107, 107, 0.45)";
      c.stroke();

      // 2. Középső kör: W1 (Elsődleges fegyver lő)
      const rW2 = maxR * zW2;
      c.beginPath();
      c.arc(cx, cy, rW2, 0, Math.PI * 2);
      c.fillStyle = (inW1 && !inW2) ? "rgba(245, 159, 0, 0.34)" : "rgba(35, 30, 18, 0.72)";
      c.fill();
      c.lineWidth = (inW1 && !inW2) ? 2.5 : 1.5;
      c.strokeStyle = inW1 ? "#ffd43b" : "rgba(255, 212, 59, 0.45)";
      c.stroke();

      // 1. Belső kör: Csak célzás
      const rW1 = maxR * zW1;
      c.beginPath();
      c.arc(cx, cy, rW1, 0, Math.PI * 2);
      c.fillStyle = (active && !inW1) ? "rgba(51, 154, 240, 0.35)" : "rgba(14, 26, 48, 0.85)";
      c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = "#74c0fc";
      c.stroke();

      // Zóna feliratok a körökben
      c.textAlign = "center";
      c.font = "bold 8.5px sans-serif";
      c.fillStyle = "rgba(255, 168, 168, 0.85)";
      c.fillText("W1 + W2", cx, cy - rW2 - 6);
      c.fillStyle = "rgba(255, 224, 102, 0.85)";
      c.fillText("W1 FIRE", cx, cy - rW1 - 6);
      c.fillStyle = "rgba(165, 216, 255, 0.85)";
      c.fillText("AIM", cx, cy + 3);

      const kx = cx + (root.touchControls.right.nx || 0) * maxR;
      const ky = cy + (root.touchControls.right.ny || 0) * maxR;

      // Célzó irányvonal
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(kx, ky);
      c.strokeStyle = inW2 ? "#ff6b6b" : (inW1 ? "#ffd43b" : "#74c0fc");
      c.lineWidth = 3.5;
      c.lineCap = "round";
      c.stroke();

      // Jobb joystick gomb (szín a zóna szerint változik)
      c.beginPath();
      c.arc(kx, ky, 16, 0, Math.PI * 2);
      c.fillStyle = inW2 ? "#fa5252" : (inW1 ? "#f59f00" : "#339af0");
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = "#ffffff";
      c.stroke();

      const rLbl = document.getElementById("joy-right-lbl");
      if (rLbl) {
        if (!active) {
          rLbl.textContent = "1: Aim | 2: W1 | 3: W1+W2";
          rLbl.style.color = "#a5d8ff";
        } else if (inW2) {
          rLbl.textContent = "🔥 AIM + W1 + W2 FIRE!";
          rLbl.style.color = "#ff8787";
        } else if (inW1) {
          rLbl.textContent = "⚡ AIM + W1 FIRE";
          rLbl.style.color = "#ffd43b";
        } else {
          rLbl.textContent = "🎯 AIM ONLY";
          rLbl.style.color = "#74c0fc";
        }
      }
    }
  }

  // ================= HUD SZINKRONIZÁCIÓ (FEKETE KÉPERNYŐ VÉDELEMMEL) =================
  function syncHUD() {
    const st = root.state;
    // Kötelező védelem: ellenőrizzük a state, player, star, bases meglétét
    if (!st || !st.ships || !st.ships.length || !st.star || !st.bases || !st.bases.blue || !st.bases.red) return;
    const p = root.getActivePlayerShip(st);
    if (!p) return;

    drawTopBalanceGauge(st);
    const blueIconsEl = document.getElementById("blue-ships-icons");
    const redIconsEl = document.getElementById("red-ships-icons");
    if (blueIconsEl && redIconsEl && Array.isArray(st.ships)) {
      const renderTeamPips = (team) => {
        const list = st.ships.filter(s => s && s.team === team);
        let html = "";
        for (let i = 0; i < 5; i++) {
          const s = list[i];
          const dead = !s || (s.respawnTimer || 0) > 0;
          html += `<span class="ship-pip ${team}${dead ? " dead" : ""}">▲</span>`;
        }
        return html;
      };
      blueIconsEl.innerHTML = renderTeamPips("blue");
      redIconsEl.innerHTML = renderTeamPips("red");
    }
    drawAbilityRingWidget("qe-canvas-q", "qe-lbl-q", "Q", p);
    drawAbilityRingWidget("qe-canvas-e", "qe-lbl-e", "E", p);
    drawSpecialFRingWidget("qe-canvas-f", "qe-lbl-f", p);
    drawTouchJoysticks();

    const taxSlider = document.getElementById("inp-base-tax");
    const taxValEl = document.getElementById("v-tax-pct");
    const curTax = root.clamp(Number(p.baseTaxPct) || (root.settings && root.settings.baseTaxPct) || 25, 10, 100);
    if (taxSlider && document.activeElement !== taxSlider) taxSlider.value = String(curTax);
    if (taxValEl) taxValEl.textContent = curTax + "%";

    const clsName = (root.SHIP_CLASSES[p.shipClass] || root.SHIP_CLASSES.fighter).name;
    refreshAbilUI(p);

    const teamLabel = p.team === "red" ? "RED" : "BLUE";
    const myName = (p.pilotName && p.pilotName.trim()) || (root.settings && root.settings.playerName) || "Te";
    const ghostSuffix = p.respawnTimer > 0 ? ` — GHOST SHIP (${Math.ceil(p.respawnTimer)}s)` : "";
    const titleEl = document.getElementById("hud-ship-title");
    if (titleEl) {
      titleEl.textContent = `${teamLabel} ${p.id} (${myName} — ${clsName})${ghostSuffix}`;
      titleEl.style.color = p.team === "red" ? "#ff8787" : "#7cc4ff";
    }

    const pct = (a, b) => Math.max(0, Math.min(100, ((a || 0) / Math.max(1, b || 1)) * 100)) + "%";
    document.getElementById("b-hp").style.width = pct(p.hp, p.maxHp);
    document.getElementById("t-hp").textContent = Math.ceil(p.hp) + "/" + p.maxHp;
    document.getElementById("b-ar").style.width = pct(p.armor, p.maxArmor);
    document.getElementById("t-ar").textContent = Math.ceil(p.armor) + "/" + p.maxArmor;
    document.getElementById("b-fu").style.width = pct(p.fuel, p.maxFuel);
    document.getElementById("t-fu").textContent = Math.ceil(p.fuel) + "/" + p.maxFuel;
    document.getElementById("b-ca").style.width = pct(p.cargo, p.maxCargo);
    document.getElementById("t-ca").textContent = Math.floor(p.cargo) + "/" + p.maxCargo;
    document.getElementById("b-en").style.width = pct(p.energy, p.maxEnergy);
    document.getElementById("t-en").textContent = Math.ceil(p.energy) + "/" + p.maxEnergy;

    const ef = root.getEnergyFireFactor(p);
    {
      const fe = root.fuelEmpty(p), ee = p.energy <= 0.5, sw = document.getElementById("slow-warn");
      if (sw) {
        sw.style.display = (fe || ee) ? "block" : "none";
        sw.textContent = fe ? "OUT OF FUEL — engine slowed (refuel near a planet or base)" : "OUT OF ENERGY — weaker, slower fire";
      }
    }
    document.getElementById("low-en-warn").style.display = ef.low ? "block" : "none";

    document.getElementById("v-pts").textContent = Math.floor(p.points || 0);
    document.getElementById("v-cargo").textContent = `${Math.floor(p.cargo || 0)}/${p.maxCargo}`;
    document.getElementById("cargo-full-warn").style.display = p.cargo >= p.maxCargo ? "block" : "none";
    document.getElementById("v-thr").textContent = Math.round((p.throttle || 1) * 100) + "%";

    document.getElementById("v-my-kills").textContent = p.kills || 0;
    document.getElementById("v-my-deaths").textContent = p.deaths || 0;
    document.getElementById("v-bkills").textContent = (st.teamKills && st.teamKills.blue) || 0;
    document.getElementById("v-rkills").textContent = (st.teamKills && st.teamKills.red) || 0;
    document.getElementById("v-bdeaths").textContent = (st.teamDeaths && st.teamDeaths.blue) || 0;
    document.getElementById("v-rdeaths").textContent = (st.teamDeaths && st.teamDeaths.red) || 0;

    const maxDur = st.maxDuration || root.MAX_MATCH_DURATION || 300;
    document.getElementById("timer-box").textContent =
      `${root.fmtClock(st.matchTime)} / ${root.fmtClock(st.targetDuration)}`;
    document.getElementById("judge-box").textContent = st.judgeNote || "";

    const netBox = document.getElementById("net-status-box");
    if (netBox) {
      if (st.isOnline) {
        netBox.style.display = "block";
        netBox.textContent = `Online (${root.FIXED_ONLINE_ROOM}) — Ship: ${p.id} | Live players: ${st.onlinePlayersCount || 1}/10`;
      } else {
        netBox.style.display = "none";
      }
    }

    // Online módban nem lehet új naprendszert kérni (gomb elrejtése/tiltása)
    const btnNewSys = document.getElementById("btn-new-sys");
    if (btnNewSys) {
      btnNewSys.style.display = st.isOnline ? "none" : "";
      btnNewSys.disabled = !!st.isOnline;
    }
    const btnRestart = document.getElementById("btn-restart");
    if (btnRestart) {
      btnRestart.style.display = st.isOnline ? "none" : "";
      btnRestart.disabled = !!st.isOnline;
    }

    const alarmEl = document.getElementById("time-alarm-box");
    if (st.timeAlarmText) {
      alarmEl.style.display = "block";
      alarmEl.textContent = st.timeAlarmText;
    } else {
      alarmEl.style.display = "none";
    }

    document.getElementById("btn-w2-twin").classList.toggle("active-w2", (p.w2Type || "twin") === "twin");
    document.getElementById("btn-w2-seeker").classList.toggle("active-w2", p.w2Type === "seeker");
    document.getElementById("btn-w2-beam").classList.toggle("active-w2", p.w2Type === "beam");
    const btnSpark = document.getElementById("btn-w2-spark");
    if (btnSpark) btnSpark.classList.toggle("active-w2", p.w2Type === "spark");

    const bb = st.bases.blue, rb = st.bases.red;
    const ownBase = st.bases[p.team || "blue"] || bb;

    const mbTitle = document.getElementById("mb-title");
    if (mbTitle) {
      mbTitle.textContent = `${teamLabel} ${p.id} (${clsName}) • ${Math.floor(p.points || 0)}p`;
      mbTitle.style.color = p.team === "red" ? "#ff8787" : "#7cc4ff";
    }
    document.getElementById("mb-hp").style.width = pct(p.hp, p.maxHp);
    document.getElementById("mb-ar").style.width = pct(p.armor, p.maxArmor);
    document.getElementById("mb-fu").style.width = pct(p.fuel, p.maxFuel);
    document.getElementById("mb-en").style.width = pct(p.energy, p.maxEnergy);
    document.getElementById("mb-ca").style.width = pct(p.cargo, p.maxCargo);
    document.getElementById("mb-bbase").style.width = pct(bb.hp, bb.maxHp);
    document.getElementById("mb-rbase").style.width = pct(rb.hp, rb.maxHp);

    const atBase = p.respawnTimer <= 0 && root.dist(p, ownBase) <= ownBase.radius + 140;

    // Ha a játékos előre kijelölt egy hajótípust (pl. a Teljes UI-ban vagy bázistól távol),
    // és most a bázison van + van elég anyag/pont/energia, automatikusan átvált rá!
    if (root.settings && root.settings.queuedClass) {
      const qCls = root.settings.queuedClass;
      if (p.shipClass === qCls) {
        root.settings.queuedClass = "";
      } else if (atBase) {
        const qCost = root.getShipSwitchCost(p, qCls);
        if (p.materials >= qCost.mat && p.points >= qCost.pts && p.energy >= qCost.en) {
          root.switchShipClass(p, qCls, st);
          root.settings.queuedClass = "";
          root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        }
      }
    }

    const qClsNow = (root.settings && root.settings.queuedClass) || "";
    document.getElementById("class-switch-hint").textContent = atBase
      ? "Ship type switch (available at Base):"
      : (qClsNow && root.SHIP_CLASSES[qClsNow]
          ? `Selected: ${root.SHIP_CLASSES[qClsNow].name} (switches at base)`
          : `Ship type (click to select):`);

    for (const [clsKey, btnId, iconTxt] of [["fighter", "btn-sw-fighter", "🚀"], ["cruiser", "btn-sw-cruiser", "🛸"], ["battleship", "btn-sw-battleship", "🛰"], ["tank", "btn-sw-tank", "🛡"], ["carrier", "btn-sw-carrier", "🚚"]]) {
      const btn = document.getElementById(btnId);
      if (!btn) continue;
      const c = root.getShipSwitchCost(p, clsKey);
      const same = p.shipClass === clsKey;
      const isQueued = !same && qClsNow === clsKey;
      btn.textContent = `${iconTxt} ${root.SHIP_CLASSES[clsKey].name}${same ? " [Active]" : (isQueued ? " [Selected ★]" : "")} — ${c.mat}a/${c.pts}p/${c.en}e`;
      btn.disabled = same;
      btn.style.borderColor = isQueued ? "#ffd43b" : "";
    }

    document.getElementById("v-bases").textContent =
      `B:${Math.ceil((bb.hp / Math.max(1, bb.maxHp)) * 100)}% | R:${Math.ceil((rb.hp / Math.max(1, rb.maxHp)) * 100)}%`;

    const bt = (st.turrets || []).filter(t => t.owner === "blue").length;
    const rt = (st.turrets || []).filter(t => t.owner === "red").length;
    document.getElementById("v-turrets").textContent = `Turrets: ${bt}-${rt}`;

    const bKills = (st.teamKills && st.teamKills.blue) || 0;
    const rKills = (st.teamKills && st.teamKills.red) || 0;
    const baseBkEl = document.getElementById("v-base-bkills");
    const baseRkEl = document.getElementById("v-base-rkills");
    if (baseBkEl) baseBkEl.textContent = bKills;
    if (baseRkEl) baseRkEl.textContent = rKills;

    const baseMatEl = document.getElementById("v-base-mat");
    if (baseMatEl && ownBase) {
      baseMatEl.textContent = `📦 ${Math.floor(ownBase.materials || 0)}/${Math.floor(ownBase.maxStorage || 0)}`;
    }
    const hudSrvDot = document.getElementById("hud-server-dot");
    const hudSrvPct = document.getElementById("hud-server-pct");
    if (hudSrvDot) {
      if (st.isOnline && st.serverLoad) {
        const pct = root.clamp(Math.round(Number(st.serverLoad.loadPct) || 0), 0, 100);
        const col = pct >= 85 ? "#ff6b6b" : (pct >= 50 ? "#ffd43b" : "#51e07f");
        hudSrvDot.style.display = "inline-block";
        hudSrvDot.style.background = col;
        hudSrvDot.style.boxShadow = `0 0 6px ${col}`;
        hudSrvDot.title = `Server load: ${pct}%`;
        if (hudSrvPct) {
          hudSrvPct.style.display = "inline";
          hudSrvPct.textContent = pct + "%";
          hudSrvPct.style.color = col;
        }
      } else {
        hudSrvDot.style.display = "none";
        if (hudSrvPct) hudSrvPct.style.display = "none";
      }
    }

    const ownDroneCount = (st.drones || []).filter(d => d.team === ownBase.team).length;
    document.getElementById("base-status-pill").textContent =
      `${ownBase.team === "red" ? "Red" : "Blue"} Base — Material: ${Math.floor(ownBase.materials)}/${ownBase.maxStorage} | Build mat.: ${Math.floor(ownBase.buildMaterials)} | Fuel: ${Math.floor(ownBase.fuel)}/${ownBase.maxFuel} | Energy: ${Math.floor(ownBase.energy)}/${ownBase.maxEnergy} | Drones: ${ownDroneCount}/5`;

    const alertBox = document.getElementById("alert-box");
    const alertTxt = document.getElementById("alert-text");
    const alerts = [];
    if (st.kraken) alerts.push("GIANT KRAKEN MONSTER!");
    if (ownBase.underAttackTimer > 0) alerts.push("BASE UNDER ATTACK!");
    if (ownBase.noMatAlertTimer > 0 || ownBase.materials < 10) alerts.push("BASE NEEDS MATERIAL!");
    if (p.waitingForBuildMat && p.respawnTimer > 0) alerts.push("WAITING FOR BUILD MATERIAL...");
    const showLongestPreview = !!root.uiEditMode;
    const alertMsg = showLongestPreview
      ? "ALERT: GIANT KRAKEN MONSTER! | BASE UNDER ATTACK! | BASE NEEDS MATERIAL! | WAITING FOR BUILD MATERIAL..."
      : (alerts.length > 0 ? "ALERT: " + alerts.join(" | ") : "");
    if (alertBox && alertTxt) {
      if (alertMsg) {
        alertBox.style.display = "block";
        if (alertTxt.textContent !== alertMsg) {
          alertTxt.textContent = alertMsg;
        }
        alertBox.classList.remove("marquee");
        alertTxt.style.transform = "";
        const needsMarquee = alertTxt.scrollHeight > alertBox.clientHeight + 2 || alertTxt.scrollWidth > alertBox.clientWidth + 2;
        if (needsMarquee) {
          alertBox.classList.add("marquee");
          const boxW = Math.max(40, alertBox.clientWidth - 8);
          const txtW = Math.max(40, alertTxt.scrollWidth);
          const totalDist = boxW + txtW;
          const speedPx = 46;
          const offset = ((performance.now() * 0.001 * speedPx) % totalDist);
          alertTxt.style.transform = `translateX(${Math.round(boxW - offset)}px)`;
        }
      } else {
        alertBox.style.display = "none";
      }
    }
    if (root.clampAllUiPanels && Math.random() < 0.08) root.clampAllUiPanels();

    // Fejlesztő gomb színátmenet: piros (0%) -> sárga (50-99%) -> zöld (100% megvehető)
    function applyUpgradeBtnColor(btn, availMat, availPts, availEn, cost, blocked) {
      if (!btn) return;
      if (blocked) {
        btn.style.background = "linear-gradient(135deg, #5a2026, #3d161a)";
        btn.style.borderColor = "#ff6b6b";
        return;
      }
      const rMat = cost.mat > 0 ? Math.min(1, availMat / cost.mat) : 1;
      const rPts = cost.pts > 0 ? Math.min(1, availPts / cost.pts) : 1;
      const rEn  = cost.en  > 0 ? Math.min(1, availEn  / cost.en)  : 1;
      const ratio = Math.min(rMat, rPts, rEn);
      if (ratio >= 1) {
        btn.style.background = "linear-gradient(135deg, #1b7a43, #2ba859)";
        btn.style.borderColor = "#51e07f";
      } else {
        // 0..1 -> hue 0 (piros) .. 50 (sárga)
        const hue = Math.round(ratio * 50);
        btn.style.background = `linear-gradient(135deg, hsla(${hue}, 78%, 34%, 0.92), hsla(${Math.min(55, hue + 8)}, 78%, 24%, 0.92))`;
        btn.style.borderColor = `hsl(${hue}, 90%, 60%)`;
      }
    }

    for (const u of root.SHIP_UPGRADE_DEFS) {
      const lvl = (p.levels && p.levels[u.key]) || 1;
      const c = root.getShipUpgradeCost(p, u.key);
      const infoEl = document.getElementById("ship-upg-info-" + u.key);
      if (infoEl) infoEl.textContent = `${u.label} (Lv.${lvl}) — ${c.mat}a / ${c.pts}p / ${c.en}e`;
      if (shipUpgBtns[u.key]) {
        shipUpgBtns[u.key].disabled = p.materials < c.mat || p.points < c.pts || p.energy < c.en || p.respawnTimer > 0;
        applyUpgradeBtnColor(shipUpgBtns[u.key], p.materials, p.points, p.energy, c, p.respawnTimer > 0);
      }
    }

    for (const u of root.BASE_UPGRADE_DEFS) {
      const lvl = (ownBase.levels && ownBase.levels[u.key]) || 1;
      const c = root.getBaseUpgradeCost(ownBase, u.key);
      const infoEl = document.getElementById("base-upg-info-" + u.key);
      if (infoEl) infoEl.textContent = `${u.label} (Lv.${lvl}) — ${c.mat}a / ${c.pts}p / ${c.en}e`;
      if (baseUpgBtns[u.key]) {
        baseUpgBtns[u.key].disabled = (ownBase.materials + p.materials) < c.mat || (ownBase.points + p.points) < c.pts || ownBase.energy < c.en;
        applyUpgradeBtnColor(baseUpgBtns[u.key], ownBase.materials + p.materials, ownBase.points + p.points, ownBase.energy, c, false);
      }
    }

    // Ha nyitva van a teljes képernyős áttetsző vezérlőpult, azt is szinkronizáljuk
    syncFullHubUI(st, p, ownBase, atBase);

    // Játék közbeni automatikus fejlesztés kijelző (piros -> sárga -> zöld, Y/X nélkül)
    const toast = document.getElementById("auto-plan-toast");
    const toastTxt = document.getElementById("auto-plan-txt");
    const abs = root.autoBuyState;
    if (toast && toastTxt && abs && abs.label) {
      toast.style.display = "flex";
      const col = abs.ready ? "#51e07f" : (abs.ratio >= 0.5 ? "#ffd43b" : "#ff6b6b");
      toast.style.borderColor = col;
      toastTxt.style.color = col;
      toastTxt.textContent = abs.ready
        ? `Buying: ${abs.label} (${Math.ceil(abs.countdown)}s)`
        : `Next: ${abs.label} (${Math.round(abs.ratio * 100)}%)`;
    } else if (toast) {
      toast.style.display = "none";
    }
    if (root.refreshAutoCycleBtn) root.refreshAutoCycleBtn();
    const homeBtn = document.getElementById("btn-home-recall");
    if (homeBtn) {
      const hTxt = homeBtn.querySelector(".dock-txt");
      if ((p.recallChannelT || 0) > 0) {
        homeBtn.style.borderColor = "#51e07f";
        if (hTxt) hTxt.textContent = Math.ceil(p.recallChannelT) + "s";
      } else if ((p.recallCd || 0) > 0) {
        homeBtn.style.borderColor = "#ff8787";
        if (hTxt) hTxt.textContent = Math.ceil(p.recallCd) + "s";
      } else {
        homeBtn.style.borderColor = "#74c0fc";
        if (hTxt) hTxt.textContent = "Home";
      }
    }
    const asstEl = document.getElementById("assistant-box");
    if (asstEl) {
      if (abs && abs.tip) {
        asstEl.style.display = "block";
        asstEl.textContent = "🤖 " + abs.tip;
      } else if (p.idleAiControlled || (root.isPlayerIdleAi && root.isPlayerIdleAi())) {
        asstEl.style.display = "block";
        asstEl.textContent = "🤖 AI Autopilot active (press any key / move mouse)";
      } else {
        asstEl.style.display = "none";
      }
    }

    // A meccs végi eredménytáblázat nyitva marad; online módban nem indul új meccs automatikusan, 15 mp után a szerver elalszik (költségspórolás)
    const cdEl = document.getElementById("end-countdown");
    if (cdEl) {
      if (st.gameOver) {
        cdEl.textContent = st.isOnline
          ? (st.postMatchRemaining > 0
              ? `Match ended — server saves resources and goes to sleep in ${Math.ceil(st.postMatchRemaining)} s (no auto-restart).`
              : `Match ended — server is now in sleep mode (0% CPU). Press Menu / Exit to return to lobby.`)
          : `The table stays open — choose Again, Menu or Exit.`;
      } else {
        cdEl.textContent = "";
      }
    }
  }

  // ================= MINIMAP RAJZOLÁS (NAGY OBJEKTUMOK + SAJÁT FRAKCIÓ + LÁTÓTÁVON BELÜLI ELLENSÉG) =================
  function renderMinimapBase(targetCanvas, targetCtx) {
    const st = root.state;
    if (!targetCanvas || !targetCtx || !st || !st.star || !st.bases || !st.bases.blue || !st.bases.red) return;
    targetCtx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    const scale = targetCanvas.width / root.WORLD_SIZE;
    const toMm = v => (v + root.HALF) * scale;

    const myShip = root.getActivePlayerShip(st) || st.ships[0];
    const myTeam = (myShip && myShip.team) || "blue";
    const watchers = getFriendlyWatchers(st, myTeam);

    // Saját látókörök halvány kirajzolása a térképen
    targetCtx.fillStyle = "rgba(116, 192, 252, 0.06)";
    for (const w of watchers) {
      targetCtx.beginPath();
      targetCtx.arc(toMm(w.x), toMm(w.y), w.range * scale, 0, Math.PI * 2);
      targetCtx.fill();
    }

    // Nagy égitestek: Csillag (Nap) és Bolygók mindig látszanak a térképen
    targetCtx.fillStyle = st.star.color;
    targetCtx.beginPath();
    targetCtx.arc(toMm(st.star.x), toMm(st.star.y), 3.8, 0, Math.PI * 2);
    targetCtx.fill();

    for (const pl of (st.planets || [])) {
      targetCtx.fillStyle = pl.color || "#63e6be";
      targetCtx.beginPath();
      targetCtx.arc(toMm(pl.x), toMm(pl.y), 2.2, 0, Math.PI * 2);
      targetCtx.fill();
    }

    // Főbázisok és Tornyok (nagy objektumok) mindig látszanak
    for (const key of ["blue", "red"]) {
      const b = st.bases[key];
      targetCtx.fillStyle = key === "blue" ? "#4dabf7" : "#ff6b6b";
      targetCtx.fillRect(toMm(b.x) - 3.5, toMm(b.y) - 3.5, 7, 7);
    }
    for (const t of (st.turrets || [])) {
      targetCtx.fillStyle = t.owner === "blue" ? "#74c0fc" : (t.owner === "red" ? "#ffa8a8" : "#adb5bd");
      targetCtx.beginPath();
      targetCtx.arc(toMm(t.x), toMm(t.y), 2.5, 0, Math.PI * 2);
      targetCtx.fill();
    }

    // Kraken: csak akkor látszik a térképen, ha a frakciód látótávolságán belül van
    if (st.kraken && getPointVisibilityForTeam(st.kraken.x, st.kraken.y, watchers) > 0.05) {
      targetCtx.fillStyle = "#da77f2";
      targetCtx.beginPath();
      targetCtx.arc(toMm(st.kraken.x), toMm(st.kraken.y), 4.2, 0, Math.PI * 2);
      targetCtx.fill();
    }
    // Ritka Kristály a térképen (mindig látszik, hogy mindkét csapat versenyezhessen érte!)
    if (st.crystal) {
      targetCtx.fillStyle = "#66d9e8";
      targetCtx.beginPath();
      targetCtx.arc(toMm(st.crystal.x), toMm(st.crystal.y), 3.6, 0, Math.PI * 2);
      targetCtx.fill();
    }

    // Drónok: saját csapat mindig, ellenséges csak látótávon belül
    for (const dr of (st.drones || [])) {
      if (dr.team !== myTeam && getPointVisibilityForTeam(dr.x, dr.y, watchers) <= 0.05) continue;
      targetCtx.fillStyle = dr.team === "blue" ? "#a5d8ff" : "#ffc9c9";
      targetCtx.fillRect(toMm(dr.x) - 1, toMm(dr.y) - 1, 2, 2);
    }

    // Hajók: saját frakció mindig látszik (a saját hajó lassan villog!), az ellenség CSAK látótávon belül!
    const blinkPhase = 0.5 + 0.5 * Math.sin(performance.now() * 0.0045);
    for (const s of (st.ships || [])) {
      const isMe = myShip && s.id === myShip.id;
      if (s.respawnTimer > 0 && !isMe) continue;
      if (s.team !== myTeam) {
        if (s.cloakT > 0 || (s.fogStealth || 0) >= 0.7) continue;
        if (getPointVisibilityForTeam(s.x, s.y, watchers) <= 0.05) continue;
      }
      if (isMe) {
        targetCtx.save();
        targetCtx.globalAlpha = s.respawnTimer > 0 ? 0.45 : (0.2 + 0.8 * blinkPhase);
        targetCtx.fillStyle = blinkPhase > 0.5 ? "#ffffff" : "#ffd43b";
        targetCtx.beginPath();
        targetCtx.arc(toMm(s.x), toMm(s.y), 2.8, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.restore();
      } else {
        targetCtx.fillStyle = s.team === "blue" ? "#339af0" : "#fa5252";
        targetCtx.fillRect(toMm(s.x) - 2, toMm(s.y) - 2, 4, 4);
      }
    }
  }

  function renderMinimapTarget(c, cx) {
    renderMinimapBase(c, cx);
    const st = root.state;
    const myShip = root.getActivePlayerShip(st);
    if (!st || !cx || !c || !st.flashes || !myShip) return;
    const sc = c.width / root.WORLD_SIZE;
    for (const f of st.flashes) {
      if (f.team !== myShip.team) continue;
      const a = root.clamp(f.t / f.max, 0, 1);
      const pulse = ((f.max - f.t) % 0.6) / 0.6;
      const mx = (f.x + root.HALF) * sc;
      const my = (f.y + root.HALF) * sc;
      cx.beginPath();
      cx.arc(mx, my, 3 + pulse * 14, 0, Math.PI * 2);
      cx.strokeStyle = "rgba(255,230,80," + (1 - pulse) * (0.4 + 0.6 * a) + ")";
      cx.lineWidth = 2;
      cx.stroke();
      cx.beginPath();
      cx.arc(mx, my, 3, 0, Math.PI * 2);
      cx.fillStyle = (Math.floor(f.t * 6) % 2) ? "#fff3bf" : "#ffd43b";
      cx.fill();
    }
  }

  let lastDrawTs = performance.now();
  let avgFrameMs = 16.7;

  // ================= FŐ RAJZOLÓ FÜGGVÉNY (FEKETE KÉPERNYŐ VÉDELEMMEL) =================
  function draw() {
    if (!ctx || !canvas) return;
    if (canvas.width < 10 || canvas.height < 10) resize();

    const nowDraw = performance.now();
    const frameDelta = Math.min(100, Math.max(1, nowDraw - lastDrawTs));
    lastDrawTs = nowDraw;
    avgFrameMs = avgFrameMs * 0.92 + frameDelta * 0.08;
    const lowFpsMode = avgFrameMs > 26;

    const st = root.state;
    const bgColor = (st && st.theme && st.theme.bg) ? st.theme.bg : "#060816";
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Fekete képernyő elleni védőellenőrzés minden fő objektumra
    if (!st || !Array.isArray(st.ships) || !st.ships.length || !st.star || !st.bases || !st.bases.blue || !st.bases.red) {
      return;
    }

    const player = root.getActivePlayerShip(st) || st.ships[0];
    if (!player || !Number.isFinite(player.x) || !Number.isFinite(player.y)) return;

    const zoom = getCameraZoom();
    const myTeam = player.team || "blue";
    const watchers = getFriendlyWatchers(st, myTeam);
    const myVisionRange = (root.VISION_RANGES && root.VISION_RANGES[player.shipClass]) || 800;

    const HALF = root.HALF || 2200;
    const WORLD_SIZE = root.WORLD_SIZE || 4400;

    ctx.save();
    // Kamera transzformáció nagyítással (zoom): a játékos mindig a képernyő közepén van
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-player.x, -player.y);
    const T = performance.now() / 1000;
    ctx.globalCompositeOperation = "source-over";

    // 2 rétegű űrköd a szereplők szintje alatt (eltérő 3D parallax magasságban)
    for (let ni = 0; ni < (st.nebulae || []).length; ni++) {
      if (lowFpsMode && ni % 2 === 1) continue;
      const nb = st.nebulae[ni];
      if (!nb || !Number.isFinite(nb.x) || !Number.isFinite(nb.y)) continue;
      const pFactor = nb.layer === 0 ? 0.55 : 0.28;
      const nx = nb.x + player.x * pFactor;
      const ny = nb.y + player.y * pFactor;
      const grad = ctx.createRadialGradient(nx, ny, nb.radius * 0.1, nx, ny, nb.radius);
      grad.addColorStop(0, nb.color);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(nx, ny, nb.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Vízszintesen ovális pályahatár
    const HX = root.HALF_X || 4400;
    const HY = root.HALF_Y || 2600;
    ctx.strokeStyle = "rgba(120, 170, 255," + (0.24 + 0.1 * Math.sin(T * 2)) + ")";
    ctx.lineWidth = 5;
    ctx.setLineDash([34, 24]);
    ctx.beginPath();
    ctx.ellipse(0, 0, HX, HY, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3 rétegű 3D parallax háttércsillagok (mozgáskor eltérő sebességgel csúsznak)
    for (const starPt of (st.bgStars || [])) {
      const pShift = starPt.layer === 0 ? 0.65 : (starPt.layer === 1 ? 0.40 : 0.15);
      const sx = starPt.x + player.x * pShift;
      const sy = starPt.y + player.y * pShift;
      const twinkle = 0.72 + 0.28 * Math.sin(T * 1.9 + starPt.x * 0.37 + starPt.y * 0.23);
      const a = root.clamp((starPt.alpha || 0.85) * twinkle, 0.25, 1.0);
      const col = starPt.color || "#e8f4ff";
      ctx.globalAlpha = a;
      ctx.fillStyle = col;
      ctx.fillRect(sx, sy, starPt.size, starPt.size);
      if (starPt.size > 2.3) {
        ctx.globalAlpha = a * 0.38;
        ctx.beginPath();
        ctx.arc(sx + starPt.size * 0.5, sy + starPt.size * 0.5, starPt.size * 1.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    // Központi Csillag (Nap)
    const S = st.star;
    const sunAura = ctx.createRadialGradient(S.x, S.y, S.radius * 0.8, S.x, S.y, S.radius + 230);
    sunAura.addColorStop(0, "rgba(255, 212, 59, 0.25)");
    sunAura.addColorStop(0.6, "rgba(151, 117, 250, 0.12)");
    sunAura.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = sunAura;
    ctx.beginPath();
    ctx.arc(S.x, S.y, S.radius + 230, 0, Math.PI * 2);
    ctx.fill();

    {
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < 14; i++) {
        const a = T * 0.08 + i * (Math.PI * 2 / 14);
        const len = S.radius * (1.5 + 0.35 * Math.sin(T * 1.3 + i * 2.1));
        ctx.beginPath();
        ctx.moveTo(S.x + Math.cos(a - 0.07) * S.radius, S.y + Math.sin(a - 0.07) * S.radius);
        ctx.lineTo(S.x + Math.cos(a) * len, S.y + Math.sin(a) * len);
        ctx.lineTo(S.x + Math.cos(a + 0.07) * S.radius, S.y + Math.sin(a + 0.07) * S.radius);
        ctx.fillStyle = "rgba(255,190,60,0.16)";
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.beginPath();
      ctx.arc(S.x, S.y, S.radius, 0, Math.PI * 2);
      ctx.fillStyle = S.color;
      ctx.fill();
      const sg = ctx.createRadialGradient(S.x - S.radius * 0.3, S.y - S.radius * 0.3, S.radius * 0.1, S.x, S.y, S.radius);
      sg.addColorStop(0, "rgba(255,255,230,0.95)");
      sg.addColorStop(0.55, "rgba(255,200,70,0.35)");
      sg.addColorStop(1, "rgba(255,90,0,0.55)");
      ctx.fillStyle = sg;
      ctx.fill();
    }

    // Bolygók
    for (const pl of (st.planets || [])) {
      const fuelZone = ctx.createRadialGradient(pl.x, pl.y, pl.radius, pl.x, pl.y, pl.radius + 150);
      fuelZone.addColorStop(0, "rgba(245, 159, 0, 0.16)");
      fuelZone.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = fuelZone;
      ctx.beginPath();
      ctx.arc(pl.x, pl.y, pl.radius + 150, 0, Math.PI * 2);
      ctx.fill();

      const atm = ctx.createRadialGradient(pl.x, pl.y, pl.radius * 0.95, pl.x, pl.y, pl.radius * 1.28);
      atm.addColorStop(0, "rgba(160,210,255,0.35)");
      atm.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = atm;
      ctx.beginPath();
      ctx.arc(pl.x, pl.y, pl.radius * 1.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.save();
      ctx.beginPath();
      ctx.arc(pl.x, pl.y, pl.radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = pl.color;
      ctx.fillRect(pl.x - pl.radius, pl.y - pl.radius, pl.radius * 2, pl.radius * 2);
      ctx.strokeStyle = "rgba(255,255,255,0.10)";
      ctx.lineWidth = pl.radius * 0.09;
      for (let i = -3; i <= 3; i++) {
        ctx.beginPath();
        ctx.moveTo(pl.x - pl.radius, pl.y + i * pl.radius * 0.28 + Math.sin(T * 0.3 + i) * 3);
        ctx.lineTo(pl.x + pl.radius, pl.y + i * pl.radius * 0.28 - Math.sin(T * 0.3 + i) * 3);
        ctx.stroke();
      }
      const la = Math.atan2(S.y - pl.y, S.x - pl.x);
      const sh = ctx.createRadialGradient(pl.x + Math.cos(la) * pl.radius * 0.5, pl.y + Math.sin(la) * pl.radius * 0.5, pl.radius * 0.1, pl.x, pl.y, pl.radius * 1.25);
      sh.addColorStop(0, "rgba(255,255,255,0.30)");
      sh.addColorStop(0.5, "rgba(0,0,0,0.05)");
      sh.addColorStop(1, "rgba(0,0,0,0.7)");
      ctx.fillStyle = sh;
      ctx.fillRect(pl.x - pl.radius, pl.y - pl.radius, pl.radius * 2, pl.radius * 2);
      ctx.restore();
      ctx.beginPath();
      ctx.arc(pl.x, pl.y, pl.radius, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "rgba(255, 224, 102, 0.35)";
      ctx.stroke();
    }

    // Főbázisok (Kék és Piros)
    for (const key of ["blue", "red"]) {
      const b = st.bases[key];
      if (!b) continue;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius + 130, 0, Math.PI * 2);
      ctx.strokeStyle = key === "blue" ? "rgba(77,171,247,0.18)" : "rgba(255,107,107,0.18)";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(b.x, b.y, 470, 0, Math.PI * 2);
      ctx.strokeStyle = key === "blue" ? "rgba(77,171,247,0.06)" : "rgba(255,107,107,0.06)";
      ctx.lineWidth = 1;
      ctx.stroke();

      {
        const bl = key === "blue";
        const gl = ctx.createRadialGradient(b.x, b.y, b.radius * 0.8, b.x, b.y, b.radius * 2.1);
        gl.addColorStop(0, bl ? "rgba(77,171,247,0.28)" : "rgba(255,90,90,0.28)");
        gl.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = gl;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.radius * 2.1, 0, Math.PI * 2);
        ctx.fill();
        const hg = ctx.createRadialGradient(b.x - b.radius * 0.35, b.y - b.radius * 0.35, b.radius * 0.1, b.x, b.y, b.radius);
        hg.addColorStop(0, bl ? "#4a8fd6" : "#c4474d");
        hg.addColorStop(1, bl ? "#0f2f55" : "#4d1316");
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
        ctx.fillStyle = hg;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = bl ? "#74c0fc" : "#ff8787";
        ctx.stroke();
        ctx.lineWidth = 4;
        ctx.strokeStyle = bl ? "rgba(144,213,255,0.55)" : "rgba(255,170,170,0.55)";
        for (let i = 0; i < 4; i++) {
          const a0 = T * 0.6 + i * Math.PI / 2;
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.radius * 0.72, a0, a0 + 0.9);
          ctx.stroke();
        }
        const cg = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.radius * 0.3);
        const pu = 0.6 + 0.4 * Math.sin(T * 3);
        cg.addColorStop(0, "rgba(255,255,255," + pu + ")");
        cg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.radius * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }

      const bw = 90;
      ctx.fillStyle = "#111";
      ctx.fillRect(b.x - bw / 2, b.y - b.radius - 22, bw, 6);
      ctx.fillStyle = key === "blue" ? "#38d977" : "#ff6b6b";
      ctx.fillRect(b.x - bw / 2, b.y - b.radius - 22, bw * Math.max(0, b.hp / Math.max(1, b.maxHp)), 6);

      ctx.fillStyle = "#111";
      ctx.fillRect(b.x - bw / 2, b.y - b.radius - 14, bw, 5);
      ctx.fillStyle = "#74c0fc";
      ctx.fillRect(b.x - bw / 2, b.y - b.radius - 14, bw * Math.max(0, b.armor / Math.max(1, b.maxArmor)), 5);
    }

    // Tornyok
    for (const t of (st.turrets || [])) {
      ctx.beginPath();
      ctx.arc(t.x, t.y, 135, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255,255,255,0.08)";
      ctx.lineWidth = 1;
      ctx.stroke();

      {
        const oc = t.owner === "blue" ? "77,171,247" : (t.owner === "red" ? "255,100,100" : "180,190,200");
        const tgl = ctx.createRadialGradient(t.x, t.y, t.radius * 0.6, t.x, t.y, t.radius * 2.2);
        tgl.addColorStop(0, "rgba(" + oc + "," + (0.22 + 0.1 * Math.sin(T * 3 + t.x)) + ")");
        tgl.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = tgl;
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.radius * 2.2, 0, Math.PI * 2);
        ctx.fill();
        let aim = T * 0.8 + t.x, bd = 190;
        for (const sh2 of st.ships) {
          if (sh2.respawnTimer > 0 || (t.owner && sh2.team === t.owner)) continue;
          const dd = Math.hypot(sh2.x - t.x, sh2.y - t.y);
          if (dd < bd) { bd = dd; aim = Math.atan2(sh2.y - t.y, sh2.x - t.x); }
        }
        ctx.save();
        ctx.translate(t.x, t.y);
        ctx.rotate(aim);
        ctx.fillStyle = "#adb5bd";
        ctx.fillRect(0, -3, t.radius + 9, 6);
        ctx.restore();
        const tg2 = ctx.createRadialGradient(t.x - t.radius * 0.3, t.y - t.radius * 0.3, 1, t.x, t.y, t.radius);
        tg2.addColorStop(0, t.owner === "blue" ? "#5aa0e6" : (t.owner === "red" ? "#d9585e" : "#7a838c"));
        tg2.addColorStop(1, t.owner === "blue" ? "#17406e" : (t.owner === "red" ? "#5e1a1e" : "#23282d"));
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.radius, 0, Math.PI * 2);
        ctx.fillStyle = tg2;
        ctx.fill();
        if (t.owner && (t.cargo || 0) > 0) {
          const cw = 32;
          ctx.fillStyle = "rgba(0,0,0,0.65)";
          ctx.fillRect(t.x - cw / 2, t.y + t.radius + 6, cw, 3.5);
          ctx.fillStyle = "#ffd43b";
          ctx.fillRect(t.x - cw / 2, t.y + t.radius + 6, cw * Math.min(1, (t.cargo || 0) / Math.max(1, t.maxCargo || 120)), 3.5);
        }
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#ced4da";
        ctx.stroke();
      }

      const cp = (t.captureProgress || 0) / 100;
      ctx.fillStyle = "#111";
      ctx.fillRect(t.x - 24, t.y - t.radius - 14, 48, 5);
      if (cp >= 0) {
        ctx.fillStyle = "#4dabf7";
        ctx.fillRect(t.x, t.y - t.radius - 14, 24 * cp, 5);
      } else {
        ctx.fillStyle = "#ff6b6b";
        ctx.fillRect(t.x + 24 * cp, t.y - t.radius - 14, 24 * Math.abs(cp), 5);
      }
    }

    // Kraken óriásszörny (sötétebb, részletesebb, szem nélküli, külön mozgó karokkal)
    const krakenVis = st.kraken ? getPointVisibilityForTeam(st.kraken.x, st.kraken.y, watchers) : 0;
    if (st.kraken && krakenVis > 0.01) {
      const k = st.kraken;
      ctx.save();
      ctx.globalAlpha = krakenVis;
      ctx.translate(k.x, k.y);
      for (let i = 0; i < 10; i++) {
        // Minden kar külön fázissal és sebességgel mozog
        const phase = (k.tentaclePhase || 0) * (0.85 + (i % 3) * 0.28) + i * 1.37;
        const baseAng = (i / 10) * Math.PI * 2 + Math.sin(phase) * 0.24;
        const reach = k.radius + 32 + Math.sin(phase * 1.4) * 14;
        const midAng = baseAng + Math.cos(phase * 1.1) * 0.35;
        ctx.beginPath();
        ctx.moveTo(Math.cos(baseAng) * (k.radius * 0.5), Math.sin(baseAng) * (k.radius * 0.5));
        ctx.quadraticCurveTo(Math.cos(midAng) * (reach * 0.6), Math.sin(midAng) * (reach * 0.6), Math.cos(baseAng) * reach, Math.sin(baseAng) * reach);
        ctx.strokeStyle = i % 2 === 0 ? "#2d0c3a" : "#4b165c";
        ctx.lineWidth = 7;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.strokeStyle = "rgba(180, 90, 220, 0.28)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, k.radius, 0, Math.PI * 2);
      const kg = ctx.createRadialGradient(-k.radius * 0.2, -k.radius * 0.2, 2, 0, 0, k.radius);
      kg.addColorStop(0, "#3b104a");
      kg.addColorStop(0.6, "#1a0624");
      kg.addColorStop(1, "#09020d");
      ctx.fillStyle = kg;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#5f2378";
      ctx.stroke();
      // Sötét pulzáló belső gyűrű (szemek nélkül)
      ctx.beginPath();
      ctx.arc(0, 0, k.radius * (0.42 + 0.08 * Math.sin(T * 4)), 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(155, 60, 195, 0.45)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      const kw = 70;
      ctx.fillStyle = "#111";
      ctx.fillRect(k.x - kw / 2, k.y - k.radius - 28, kw, 6);
      ctx.fillStyle = "#9c36b5";
      ctx.fillRect(k.x - kw / 2, k.y - k.radius - 28, kw * Math.max(0, (k.hp || 0) / Math.max(1, k.maxHp || 1)), 6);
      ctx.globalAlpha = 1;
    }

    // Kis Kraken szörnyek (1-3 db)
    for (const km of (st.krakenMinions || [])) {
      if (!km || km.hp <= 0) continue;
      const kmVis = getPointVisibilityForTeam(km.x, km.y, watchers);
      if (kmVis <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = kmVis;
      ctx.translate(km.x, km.y);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + Math.sin((km.phase || 0) + i * 1.4) * 0.3;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * (km.radius + 9), Math.sin(a) * (km.radius + 9));
        ctx.strokeStyle = "#3b104a";
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, km.radius, 0, Math.PI * 2);
      ctx.fillStyle = "#1d0726";
      ctx.fill();
      ctx.strokeStyle = "#7048e8";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // Elpusztult hajóroncsok (bányászható, lassan szétesik és felrobban)
    for (const w of (st.wrecks || [])) {
      if (!w) continue;
      const wVis = getPointVisibilityForTeam(w.x, w.y, watchers);
      if (wVis <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = wVis * root.clamp((w.life || 1) / 3, 0.35, 1);
      ctx.translate(w.x, w.y);
      ctx.rotate(w.angle || 0);
      ctx.fillStyle = "#495057";
      ctx.strokeStyle = (w.life || 10) < 3.5 ? "#ff6b6b" : "#63e6be";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-w.radius, -w.radius * 0.5);
      ctx.lineTo(w.radius * 0.6, -w.radius * 0.8);
      ctx.lineTo(w.radius, w.radius * 0.4);
      ctx.lineTo(-w.radius * 0.4, w.radius * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Konvojok (összetett, szimmetrikus + enyhén aszimmetrikus kockákból és téglalapokból felépített hajótest)
    for (const cv of (st.convoys || [])) {
      if (!cv || cv.hp <= 0) continue;
      const cvVis = getPointVisibilityForTeam(cv.x, cv.y, watchers);
      if (cvVis <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = cvVis;
      ctx.translate(cv.x, cv.y);
      ctx.rotate(cv.angle || 0);
      const R = cv.radius || 18;
      const baseCol = cv.type === "tanker" ? "#ff922b" : (cv.type === "miner" ? "#63e6be" : "#fcc419");
      ctx.fillStyle = "#343a40";
      ctx.strokeStyle = "#fff3bf";
      ctx.lineWidth = 1.4;
      // Fő téglalap törzs
      ctx.fillRect(-R, -R * 0.42, R * 2.0, R * 0.84);
      ctx.strokeRect(-R, -R * 0.42, R * 2.0, R * 0.84);
      // Szimmetrikus oldalsó konténerblokkok (kockák/téglalapok)
      ctx.fillStyle = baseCol;
      ctx.fillRect(-R * 0.6, -R * 0.82, R * 0.55, R * 0.36);
      ctx.fillRect(-R * 0.6, R * 0.46, R * 0.55, R * 0.36);
      ctx.fillRect(R * 0.1, -R * 0.78, R * 0.48, R * 0.32);
      ctx.fillRect(R * 0.1, R * 0.46, R * 0.48, R * 0.32);
      // Enyhén aszimmetrikus híd / szenzor / lövegtorony blokk
      ctx.fillStyle = "#adb5bd";
      ctx.fillRect(R * 0.35, -R * 0.25, R * 0.45, R * 0.45);
      ctx.fillStyle = "#74c0fc";
      ctx.fillRect(-R * 0.2, R * 0.08, R * 0.32, R * 0.28);
      ctx.restore();
      ctx.fillStyle = "#111";
      ctx.fillRect(cv.x - 18, cv.y - cv.radius - 10, 36, 4);
      ctx.fillStyle = "#ffd43b";
      ctx.fillRect(cv.x - 18, cv.y - cv.radius - 10, 36 * Math.max(0, cv.hp / Math.max(1, cv.maxHp)), 4);
    }

    // Aszteroidák, konténerek és roncsok (a látótávon kívül a ködben elhalványulnak)
    for (const n of (st.nodes || [])) {
      if (n.respawnTimer > 0) continue;
      const nVis = getPointVisibilityForTeam(n.x, n.y, watchers);
      if (nVis <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = nVis;
      ctx.translate(n.x, n.y);
      ctx.rotate(n.rot || 0);
      if (n.type === "asteroid" && Array.isArray(n.shape)) {
        ctx.beginPath();
        n.shape.forEach((pt, idx) => {
          const px = Math.cos(pt.ang) * pt.r, py = Math.sin(pt.ang) * pt.r;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        const ag = ctx.createLinearGradient(-n.radius, -n.radius, n.radius, n.radius);
        ag.addColorStop(0, n.radius > 24 ? "#8b949c" : "#aab3bb");
        ag.addColorStop(1, "#3b4147");
        ctx.fillStyle = ag;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = "#adb5bd";
        ctx.stroke();
        ctx.fillStyle = "rgba(0,0,0,0.22)";
        for (let c = 0; c < 3; c++) {
          const ca = c * 2.1 + n.radius, cr = n.radius * (0.14 + 0.05 * c);
          ctx.beginPath();
          ctx.arc(Math.cos(ca) * n.radius * 0.4, Math.sin(ca) * n.radius * 0.4, cr, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (n.type === "container") {
        ctx.fillStyle = "#f59f00";
        ctx.fillRect(-n.radius * 0.75, -n.radius * 0.75, n.radius * 1.5, n.radius * 1.5);
        ctx.strokeStyle = "#ffe066";
        ctx.strokeRect(-n.radius * 0.75, -n.radius * 0.75, n.radius * 1.5, n.radius * 1.5);
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -n.radius);
        ctx.lineTo(n.radius, n.radius * 0.7);
        ctx.lineTo(-n.radius * 0.8, n.radius);
        ctx.closePath();
        ctx.fillStyle = "#495057";
        ctx.fill();
        ctx.strokeStyle = "#63e6be";
        ctx.stroke();
      }
      ctx.restore();
    }

    // Ritka Kristály (10 mp-ig jelenik meg, majd felrobban; az utolsó 3 mp-ben villog)
    if (st.crystal) {
      const cr = st.crystal;
      const crVis = getPointVisibilityForTeam(cr.x, cr.y, watchers);
      if (crVis > 0.02) {
        const dying = (cr.life || 10) < 3.0;
        ctx.save();
        ctx.globalAlpha = crVis * (dying ? (0.45 + 0.55 * Math.abs(Math.sin(T * 18))) : 1);
        ctx.translate(cr.x, cr.y);
        ctx.rotate(T * 1.8);
        ctx.globalCompositeOperation = "lighter";
        const cg = ctx.createRadialGradient(0, 0, 2, 0, 0, cr.radius * 3.2);
        cg.addColorStop(0, "rgba(102, 217, 232, 0.85)");
        cg.addColorStop(1, "rgba(102, 217, 232, 0)");
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(0, 0, cr.radius * 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = "source-over";
        ctx.beginPath();
        ctx.moveTo(0, -cr.radius);
        ctx.lineTo(cr.radius * 0.75, 0);
        ctx.lineTo(0, cr.radius);
        ctx.lineTo(-cr.radius * 0.75, 0);
        ctx.closePath();
        ctx.fillStyle = "#a5f3fc";
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Felvehető nyersanyagok (pickups — 10-30 mp után felrobbannak, az utolsó 3 mp-ben gyorsan villognak)
    for (const pk of (st.pickups || [])) {
      const pkVis = getPointVisibilityForTeam(pk.x, pk.y, watchers);
      if (pkVis <= 0.02) continue;
      const dying = (typeof pk.life === "number" && pk.life < 3.0);
      const flashAlpha = dying ? (0.45 + 0.55 * Math.abs(Math.sin(T * 18))) : 1;
      ctx.save();
      ctx.globalAlpha = pkVis * flashAlpha;
      ctx.translate(pk.x, pk.y);
      {
        const pg = ctx.createRadialGradient(0, 0, 1, 0, 0, pk.radius * 3);
        pg.addColorStop(0, dying ? "rgba(255,110,80,0.65)" : "rgba(255,220,80,0.5)");
        pg.addColorStop(1, "rgba(255,200,0,0)");
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(0, 0, pk.radius * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = "source-over";
        ctx.rotate(T * 2 + pk.x);
      }
      ctx.beginPath();
      ctx.moveTo(0, -pk.radius);
      ctx.lineTo(pk.radius, 0);
      ctx.lineTo(0, pk.radius);
      ctx.lineTo(-pk.radius, 0);
      ctx.closePath();
      ctx.fillStyle = dying ? "#ff8787" : "#ffd43b";
      ctx.fill();
      ctx.strokeStyle = "#fff3bf";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // Sugárnyalábok (bányászat és W2 Beam)
    for (const bm of (st.beams || [])) {
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(bm.x1, bm.y1);
      ctx.lineTo(bm.x2, bm.y2);
      ctx.globalAlpha = 0.25;
      ctx.strokeStyle = bm.color;
      ctx.lineWidth = (bm.width || 3) * 3.2;
      ctx.stroke();
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = (bm.width || 3) * (0.9 + 0.2 * Math.sin(T * 60));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(1, (bm.width || 3) * 0.35);
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
    }

    // Drónok (saját frakció mindig látszik, ellenséges csak a látótávon belül)
    for (const dr of (st.drones || [])) {
      let drVis = 1;
      if (dr.team !== myTeam) {
        drVis = getPointVisibilityForTeam(dr.x, dr.y, watchers);
        if (drVis <= 0.02) continue;
      }
      ctx.save();
      ctx.globalAlpha = drVis;
      ctx.translate(dr.x, dr.y);
      ctx.fillStyle = dr.team === "blue" ? "#74c0fc" : "#ffa8a8";
      ctx.fillRect(-dr.radius, -dr.radius, dr.radius * 2, dr.radius * 2);
      ctx.strokeStyle = dr.cargo > 0 ? "#ffd43b" : "#ffffff";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(-dr.radius, -dr.radius, dr.radius * 2, dr.radius * 2);
      ctx.restore();
    }

    // Hajók (Vadász, Cirkáló, Anyahajó + Szellemhajó; ellenség csak szövetséges látótávon belül!)
    for (const s of st.ships) {
      const isMe = s.id === player.id;
      const isGhost = s.respawnTimer > 0;
      if (isGhost && !isMe) continue;

      let enemyVis = 1;
      if (!isGhost && s.team !== myTeam) {
        const targetVis = getPointVisibilityForTeam(s.x, s.y, watchers);
        // Simított láthatósági áttűnés (fade-in / fade-out), hogy a köd határán soha ne villanjanak fel a hajók!
        const prevVis = typeof s.visAlpha === "number" ? s.visAlpha : targetVis;
        s.visAlpha = prevVis + (targetVis - prevVis) * 0.22;
        if (s.visAlpha < 0.03 && targetVis <= 0.02) {
          s.visAlpha = 0;
          continue;
        }
        enemyVis = root.clamp(s.visAlpha, 0, 1);
      } else {
        s.visAlpha = 1;
      }

      if (isGhost) {
        ctx.globalAlpha = 0.36 + 0.12 * Math.sin(T * 7);
      } else {
        const fogA = (s.fogStealth || 0) > 0 ? (s.team === player.team ? (1 - 0.65 * s.fogStealth) : Math.max(0.02, 1 - 0.98 * s.fogStealth)) : 1;
        const baseAlpha = (s.cloakT > 0 ? (s.team === player.team ? 0.33 : 0.03) : 1) * fogA;
        ctx.globalAlpha = baseAlpha * enemyVis;
      }
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.beginPath();
      if (s.shipClass === "carrier") {
        // Szállító (Transporter): karaván hajókhoz hasonló teherhajó forma oldalsó konténerekkel
        const R = s.radius;
        ctx.rect(-R * 0.95, -R * 0.42, R * 1.95, R * 0.84);
        ctx.rect(-R * 0.58, -R * 0.82, R * 0.52, R * 0.34);
        ctx.rect(-R * 0.58, R * 0.48, R * 0.52, R * 0.34);
        ctx.rect(R * 0.12, -R * 0.78, R * 0.46, R * 0.30);
        ctx.rect(R * 0.12, R * 0.48, R * 0.46, R * 0.30);
      } else if (s.shipClass === "tank") {
        // Tank: egyedi, széles lánctalpas páncélozott test
        ctx.rect(-s.radius * 0.95, -s.radius * 0.98, s.radius * 1.9, s.radius * 0.36);
        ctx.rect(-s.radius * 0.95, s.radius * 0.62, s.radius * 1.9, s.radius * 0.36);
        ctx.rect(-s.radius * 0.72, -s.radius * 0.64, s.radius * 1.48, s.radius * 1.28);
        ctx.rect(s.radius * 0.3, -3.5, s.radius * 0.95, 7);
      } else if (s.shipClass === "battleship") {
        ctx.moveTo(s.radius + 6, 0);
        ctx.lineTo(s.radius * 0.25, -s.radius * 0.95);
        ctx.lineTo(-s.radius, -s.radius * 0.88);
        ctx.lineTo(-s.radius * 0.75, 0);
        ctx.lineTo(-s.radius, s.radius * 0.88);
        ctx.lineTo(s.radius * 0.25, s.radius * 0.95);
      } else if (s.shipClass === "cruiser") {
        ctx.moveTo(s.radius + 5, 0);
        ctx.lineTo(-s.radius * 0.2, -s.radius * 0.82);
        ctx.lineTo(-s.radius, -s.radius * 0.55);
        ctx.lineTo(-s.radius * 0.65, 0);
        ctx.lineTo(-s.radius, s.radius * 0.55);
        ctx.lineTo(-s.radius * 0.2, s.radius * 0.82);
      } else {
        ctx.moveTo(s.radius + 4, 0);
        ctx.lineTo(-s.radius, -s.radius * 0.72);
        ctx.lineTo(-s.radius * 0.55, 0);
        ctx.lineTo(-s.radius, s.radius * 0.72);
      }
      ctx.closePath();
      if (isGhost) {
        const R = s.radius;
        ctx.fillStyle = "rgba(170, 225, 255, 0.28)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = "#b8ecff";
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(0, 0, R * 1.65, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(165, 235, 255, 0.45)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        const tc = s.team === "blue", R = s.radius;
        const hg = ctx.createLinearGradient(-R, 0, R, 0);
        hg.addColorStop(0, tc ? "#124a8a" : "#8a1a1a");
        hg.addColorStop(1, tc ? "#5db4ff" : "#ff8a8a");
        ctx.fillStyle = hg;
        ctx.fill();
        ctx.lineWidth = isMe ? 2.5 : 1.5;
        ctx.strokeStyle = isMe ? "#ffffff" : "#111";
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-R * 0.6, 0);
        ctx.lineTo(R * 0.9, 0);
        ctx.stroke();
        ctx.fillStyle = "rgba(220,245,255,0.85)";
        ctx.beginPath();
        ctx.ellipse(R * 0.25, 0, R * 0.28, R * 0.14, 0, 0, Math.PI * 2);
        ctx.fill();
        const spd = Math.hypot(s.vx || 0, s.vy || 0);
        const fl = root.clamp(spd / (s.maxSpeed || 290), 0.2, 1.2);
        const fx = -R * 0.7, fl2 = R * (0.5 + fl * 1.2) * (0.85 + 0.15 * Math.sin(T * 40 + R));
        ctx.globalCompositeOperation = "lighter";
        const fg = ctx.createLinearGradient(fx, 0, fx - fl2, 0);
        fg.addColorStop(0, "rgba(255,255,255,0.9)");
        fg.addColorStop(0.3, tc ? "rgba(90,170,255,0.7)" : "rgba(255,140,60,0.7)");
        fg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.moveTo(fx, -R * 0.28);
        ctx.lineTo(fx - fl2, 0);
        ctx.lineTo(fx, R * 0.28);
        ctx.closePath();
        ctx.fill();
        if (isMe) {
          const ph = ctx.createRadialGradient(0, 0, R * 0.5, 0, 0, R * 2.4);
          ph.addColorStop(0, "rgba(120,200,255,0.2)");
          ph.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = ph;
          ctx.beginPath();
          ctx.arc(0, 0, R * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
        if (s.armor > 0) {
          const af = s.armor / Math.max(1, s.maxArmor), ah = s.armorHit > 0 ? 0.35 : 0, AR = R * 1.45;
          const arg = ctx.createRadialGradient(0, 0, AR * 0.7, 0, 0, AR);
          arg.addColorStop(0, "rgba(120,180,255,0)");
          arg.addColorStop(1, "rgba(150,200,255," + (0.07 + 0.08 * af + ah * 0.5) + ")");
          ctx.fillStyle = arg;
          ctx.beginPath();
          ctx.arc(0, 0, AR, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "rgba(170,210,255," + (0.16 + 0.22 * af + ah) + ")";
          ctx.lineWidth = 1.3;
          ctx.setLineDash([6, 5]);
          ctx.lineDashOffset = -T * 12;
          ctx.beginPath();
          ctx.arc(0, 0, AR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (s.dmgBoostT > 0) {
          const dg2 = ctx.createRadialGradient(0, 0, R * 0.4, 0, 0, R * 2);
          dg2.addColorStop(0, "rgba(255,120,40," + (0.3 + 0.15 * Math.sin(T * 12)) + ")");
          dg2.addColorStop(1, "rgba(255,0,0,0)");
          ctx.fillStyle = dg2;
          ctx.beginPath();
          ctx.arc(0, 0, R * 2, 0, Math.PI * 2);
          ctx.fill();
        }
        if (s.shieldHp > 0) {
          const SR = R * 2.1, fr = s.shieldHp / Math.max(1, s.shieldMax), hit = s.shieldHit > 0 ? 0.35 : 0;
          const shg = ctx.createRadialGradient(0, 0, SR * 0.55, 0, 0, SR);
          shg.addColorStop(0, "rgba(80,200,255,0.04)");
          shg.addColorStop(1, "rgba(120,220,255," + (0.28 + hit) + ")");
          ctx.fillStyle = shg;
          ctx.beginPath();
          ctx.arc(0, 0, SR, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "rgba(160,235,255," + (0.45 + 0.25 * Math.sin(T * 6) + hit) * (0.5 + 0.5 * fr) + ")";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, SR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.lineWidth = 1;
          ctx.strokeStyle = "rgba(160,235,255,0.2)";
          for (let h = 0; h < 6; h++) {
            const ha = T * 0.7 + h * Math.PI / 3;
            ctx.beginPath();
            ctx.moveTo(Math.cos(ha) * SR * 0.55, Math.sin(ha) * SR * 0.55);
            ctx.lineTo(Math.cos(ha + 1.05) * SR, Math.sin(ha + 1.05) * SR);
            ctx.stroke();
          }
        }
        if ((s.carrierBubbleT || 0) > 0) {
          const pulseProg = root.clamp(1 - ((s.carrierPulseT || 0) / 2.0), 0, 1);
          const bR = R * (2.0 + pulseProg * 1.8);
          ctx.strokeStyle = `rgba(255, 212, 59, ${0.45 + 0.45 * pulseProg})`;
          ctx.lineWidth = 2.6 + pulseProg * 2.2;
          ctx.beginPath();
          ctx.arc(0, 0, bR, 0, Math.PI * 2);
          ctx.stroke();
          const bg = ctx.createRadialGradient(0, 0, R * 0.5, 0, 0, bR);
          bg.addColorStop(0, "rgba(102, 217, 232, 0.04)");
          bg.addColorStop(1, `rgba(255, 212, 59, ${0.18 + 0.18 * pulseProg})`);
          ctx.fillStyle = bg;
          ctx.fill();
        }
        if ((s.portalArriveT || 0) > 0) {
          const pa = root.clamp(s.portalArriveT / 1.1, 0, 1);
          const prR = R * (1.25 + pa * 1.45);
          ctx.strokeStyle = `rgba(81, 224, 127, ${0.85 * pa})`;
          ctx.lineWidth = 2.4;
          ctx.setLineDash([7, 4]);
          ctx.lineDashOffset = T * 28;
          ctx.beginPath();
          ctx.arc(0, 0, prR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          const pg = ctx.createRadialGradient(0, 0, R * 0.2, 0, 0, prR);
          pg.addColorStop(0, `rgba(116, 192, 252, ${0.42 * pa})`);
          pg.addColorStop(1, "rgba(81, 224, 127, 0)");
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(0, 0, prR, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalCompositeOperation = "source-over";
      }
      ctx.restore();

      if (!isGhost && (s.recallChannelT || 0) > 0) {
        const prog = root.clamp(1 - s.recallChannelT / 5.0, 0, 1);
        const rr = s.radius * 1.95;
        ctx.save();
        ctx.globalAlpha = 0.92;
        ctx.strokeStyle = "rgba(116, 192, 252, 0.28)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(s.x, s.y, rr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "#51e07f";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, rr, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "#51e07f";
        ctx.font = "bold 12px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(`PORTAL ${Math.ceil(s.recallChannelT)}s`, s.x, s.y - s.radius - 20);
        ctx.restore();
      }

      if (isGhost) {
        ctx.globalAlpha = 0.88;
        ctx.fillStyle = "#b8ecff";
        ctx.font = "bold 10.5px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          s.waitingForBuildMat && s.respawnTimer <= 1.05
            ? "GHOST SHIP (waiting for build material...)"
            : `GHOST SHIP (${Math.ceil(s.respawnTimer)} s)`,
          s.x,
          s.y - s.radius - 10
        );
      } else {
        if (root.uiMode === "normal") {
          const tag = s.shipClass === "battleship" ? "A" : (s.shipClass === "cruiser" ? "C" : "V");
          const pLabel = s.controlledBy
            ? `★${s.pilotName || s.id}[${tag}]`
            : `${s.id} (AI)[${tag}]`;
          ctx.fillStyle = s.controlledBy ? "#a5f3c4" : "#e6eefc";
          ctx.font = "10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(pLabel, s.x, s.y - s.radius - 10);
        }
        ctx.fillStyle = "#2b2b2b";
        ctx.fillRect(s.x - 16, s.y - s.radius - 7, 32, 3);
        ctx.fillStyle = s.team === "blue" ? "#4dabf7" : "#ff6b6b";
        ctx.fillRect(s.x - 16, s.y - s.radius - 7, 32 * Math.max(0, s.hp / Math.max(1, s.maxHp)), 3);
      }
      ctx.globalAlpha = 1;
    }

    // Lövedékek
    for (const p of (st.projectiles || [])) {
      const pr = p.kind === "seeker" ? 5 : (p.kind === "kraken" ? 5.5 : (p.kind === "w2" ? 4.5 : (p.kind === "base" ? 4 : 3)));
      ctx.globalCompositeOperation = "lighter";
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - (p.vx || 0) * 0.045, p.y - (p.vy || 0) * 0.045);
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = pr * 1.4;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr * 2.4, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
      ctx.fillStyle = p.color;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
    }

    // Száguldó kis aszteroidák / meteorok (hosszúkás lövedék/lézercsík effekt)
    for (const m of (st.meteors || [])) {
      if (!m) continue;
      const mVis = getPointVisibilityForTeam(m.x, m.y, watchers);
      if (mVis <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = mVis;
      ctx.globalCompositeOperation = "lighter";
      const spd = Math.hypot(m.vx || 0, m.vy || 0) || 1;
      const tailLen = Math.min(130, spd * 0.16);
      const tx = m.x - ((m.vx || 0) / spd) * tailLen;
      const ty = m.y - ((m.vy || 0) / spd) * tailLen;
      const mg = ctx.createLinearGradient(m.x, m.y, tx, ty);
      mg.addColorStop(0, "#ffffff");
      mg.addColorStop(0.25, m.color || "#ffa94d");
      mg.addColorStop(1, "rgba(255, 80, 30, 0)");
      ctx.strokeStyle = mg;
      ctx.lineWidth = (m.radius || 8) * 1.45;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.radius || 8, 0, Math.PI * 2);
      ctx.fillStyle = "#ffe8cc";
      ctx.fill();
      ctx.restore();
    }

    // Lökéshullámok
    for (const sw of (st.shockwaves || [])) {
      ctx.save();
      ctx.globalAlpha = root.clamp(sw.life / Math.max(0.01, sw.maxLife), 0, 1) * 0.65;
      ctx.globalCompositeOperation = "lighter";
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
      ctx.restore();
    }

    // Részecskék
    ctx.globalCompositeOperation = "lighter";
    for (const pt of (st.particles || [])) {
      ctx.fillStyle = pt.color;
      const lf = root.clamp(pt.life / Math.max(0.01, pt.maxLife), 0, 1);
      ctx.globalAlpha = lf;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(0.6, (pt.size || 4) * (0.4 + 0.6 * lf)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    // ================= LÁTÓTÁVOLSÁG ÉS HÁBORÚ KÖDE (FOG OF WAR ÁTMENET KÖD A VILÁGBAN) =================
    // A látótávolság fix a világban (800..1100 a hajóosztálytól függően), függetlenül a kamera nagyításától!
    {
      const fogInner = myVisionRange * 0.80;
      const fogOuter = myVisionRange + 220;
      const reach = Math.max(WORLD_SIZE, 3600);
      const fogMidCol = (st.theme && st.theme.fogMid) ? st.theme.fogMid : "rgba(12, 16, 36, 0.36)";
      const fogOutCol = (st.theme && st.theme.fogOut) ? st.theme.fogOut : "rgba(7, 10, 24, 0.76)";
      const fg = ctx.createRadialGradient(player.x, player.y, fogInner, player.x, player.y, fogOuter);
      fg.addColorStop(0, "rgba(0, 0, 0, 0)");
      fg.addColorStop(0.55, fogMidCol);
      fg.addColorStop(1, fogOutCol);
      ctx.fillStyle = fg;
      ctx.fillRect(player.x - reach, player.y - reach, reach * 2, reach * 2);

      // Finom érzékelő-gyűrű a saját hajó látótávolságának határán (800 / 920 / 1050)
      ctx.beginPath();
      ctx.arc(player.x, player.y, myVisionRange, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(116, 192, 252, 0.14)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([12, 10]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    // Magasabb réteg a kamera előtt: nagyobb, sűrűbb, szép élmentes átmenetű ködfelhők (semmi élek/csíkok!)
    if (Array.isArray(st.foregroundClouds)) {
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-player.x * 1.15, -player.y * 1.15);
      for (const cl of st.foregroundClouds) {
        if (!cl || !Array.isArray(cl.lobes)) continue;
        const baseCol = cl.color || "rgba(135, 95, 225, 0.32)";
        const midCol = baseCol.replace(/0\.[0-9]+\)/, "0.14)");
        const softCol = baseCol.replace(/0\.[0-9]+\)/, "0.04)");
        for (const lb of cl.lobes) {
          const cx = cl.x + lb.ox, cy = cl.y + lb.oy;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(lb.rot || 0);
          ctx.scale(1, (lb.ry || 150) / Math.max(1, lb.rx || 200));
          const r = lb.rx || 260;
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
          g.addColorStop(0, baseCol);
          g.addColorStop(0.45, midCol);
          g.addColorStop(0.78, softCol);
          g.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.restore();
      // Ha találat ért egy szereplőt (fogRevealT > 0), rövid ideig a ködben is tisztán látható marad!
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-player.x, -player.y);
      for (const s of st.ships) {
        if (s && s.respawnTimer <= 0 && (s.fogRevealT || 0) > 0 && getPointVisibilityForTeam(s.x, s.y, watchers) > 0.05) {
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.radius + 9, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(255, 212, 59, 0.85)";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Perem-sötétítés (Vignette — enyhébb, hogy a színes sötét űr-árnyalatok és erősebb csillagok szépen érvényesüljenek)
    {
      const W = canvas.width, H = canvas.height;
      const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.82);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, "rgba(0,0,8,0.38)");
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);
    }

    if (root.uiMode !== "off") renderMinimapTarget(mmCanvas, mmCtx);
  }

  // ================= TELJES KÉPERNYŐS ÁTTETSZŐ VEZÉRLŐPULT SZINKRONIZÁLÁSA =================
  const hubDom = { built: false, classBtns: {}, w2Btns: {}, shipBtns: {}, baseBtns: {}, abilRows: {} };

  function selectOrQueueShipClass(clsKey) {
    const st = root.state;
    const p = root.getActivePlayerShip(st);
    if (!st || !p || !root.SHIP_CLASSES[clsKey]) return;
    if (p.shipClass === clsKey) {
      root.settings.queuedClass = "";
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      return;
    }
    const ownBase = st.bases && st.bases[p.team || "blue"];
    const atBase = ownBase && p.respawnTimer <= 0 && root.dist(p, ownBase) <= ownBase.radius + 140;
    const cost = root.getShipSwitchCost(p, clsKey);
    const canNow = atBase && p.materials >= cost.mat && p.points >= cost.pts && p.energy >= cost.en;
    if (canNow) {
      root.switchShipClass(p, clsKey, st);
      root.settings.queuedClass = "";
    } else {
      // Előre kijelöljük: amint a bázison lesz és megvan az anyag/pont/energia, automatikusan átvált!
      root.settings.queuedClass = (root.settings.queuedClass === clsKey) ? "" : clsKey;
    }
    root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
    syncHUD();
  }

  function buildFullHubOnce() {
    if (hubDom.built) return;
    const clsBox = document.getElementById("hub-class-list");
    const w2Box = document.getElementById("hub-w2-list");
    const shipBox = document.getElementById("hub-ship-upgs");
    const baseBox = document.getElementById("hub-base-upgs");
    const abilBox = document.getElementById("hub-abil-upgs");
    if (!clsBox || !w2Box || !shipBox || !baseBox || !abilBox) return;

    ["fighter", "cruiser", "battleship", "tank", "carrier"].forEach(k => {
      const b = document.createElement("button");
      b.onclick = () => selectOrQueueShipClass(k);
      clsBox.appendChild(b);
      hubDom.classBtns[k] = b;
    });

    [
      { key: "twin", label: "1. Basic (2 warheads)" },
      { key: "seeker", label: "2. Missile (homing)" },
      { key: "beam", label: "3. Beam (long laser)" },
      { key: "spark", label: "4. Spark (slow + chain)" }
    ].forEach(w => {
      const b = document.createElement("button");
      b.textContent = w.label;
      b.onclick = () => {
        root.settings.queuedW2 = w.key;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        root.setSecondaryWeapon(root.getActivePlayerShip(), w.key);
        syncHUD();
      };
      w2Box.appendChild(b);
      hubDom.w2Btns[w.key] = b;
    });

    root.SHIP_UPGRADE_DEFS.forEach(u => {
      const b = document.createElement("button");
      b.onclick = () => { root.buyShipUpgrade(u.key, root.getActivePlayerShip()); syncHUD(); };
      shipBox.appendChild(b);
      hubDom.shipBtns[u.key] = b;
    });

    root.BASE_UPGRADE_DEFS.forEach(u => {
      const b = document.createElement("button");
      b.onclick = () => {
        const st = root.state;
        const p = root.getActivePlayerShip(st);
        if (st && st.bases && p) {
          root.buyBaseUpgrade(u.key, st.bases[p.team || "blue"], p);
          syncHUD();
        }
      };
      baseBox.appendChild(b);
      hubDom.baseBtns[u.key] = b;
    });

    root.ABIL_KEYS.forEach(k => {
      const row = document.createElement("div");
      row.style.cssText = "display:flex; justify-content:space-between; align-items:center; gap:4px; background:rgba(255,255,255,0.04); padding:3px 5px; border-radius:4px;";
      const lbl = document.createElement("span");
      lbl.style.fontSize = "9.5px";
      const btns = document.createElement("div");
      btns.style.cssText = "display:flex; gap:3px;";
      const bQ = document.createElement("button");
      bQ.style.cssText = "padding:2px 6px; font-size:9px; background:#23446e; color:#fff; border:1px solid #5c8ec9; border-radius:4px; cursor:pointer;";
      bQ.onclick = () => { root.buyAbility(k, root.getActivePlayerShip(), "Q"); syncHUD(); };
      const bE = document.createElement("button");
      bE.style.cssText = "padding:2px 6px; font-size:9px; background:#23446e; color:#fff; border:1px solid #5c8ec9; border-radius:4px; cursor:pointer;";
      bE.onclick = () => { root.buyAbility(k, root.getActivePlayerShip(), "E"); syncHUD(); };
      const bUp = document.createElement("button");
      bUp.style.cssText = "padding:2px 6px; font-size:9px; background:#2b587a; color:#fff; border:1px solid #74c0fc; border-radius:4px; cursor:pointer;";
      bUp.onclick = () => { root.buyAbility(k, root.getActivePlayerShip()); syncHUD(); };
      const bRev = document.createElement("button");
      bRev.style.cssText = "padding:2px 6px; font-size:9px; background:#8a1f28; color:#fff; border:1px solid #ff6b6b; border-radius:4px; cursor:pointer; display:none;";
      bRev.onclick = () => {
        const pl = root.getActivePlayerShip();
        if (!pl) return;
        const sl = pl.slotQ === k ? "Q" : (pl.slotE === k ? "E" : null);
        if (sl && root.revokeAbility && root.revokeAbility(sl, pl)) syncHUD();
      };
      btns.append(bUp, bQ, bE, bRev);
      row.append(lbl, btns);
      abilBox.appendChild(row);
      hubDom.abilRows[k] = { lbl, bUp, bQ, bE, bRev };
    });

    hubDom.built = true;
  }

  function syncFullHubUI(st, p, ownBase, atBase) {
    const hubEl = document.getElementById("full-hub-overlay");
    if (!hubEl || !hubEl.classList.contains("show")) return;
    buildFullHubOnce();

    const sumEl = document.getElementById("hub-ship-summary");
    if (sumEl) {
      const clsName = (root.SHIP_CLASSES[p.shipClass] || root.SHIP_CLASSES.fighter).name;
      const bb = st.bases.blue, rb = st.bases.red;
      const bPct = Math.ceil((bb.hp / Math.max(1, bb.maxHp)) * 100);
      const rPct = Math.ceil((rb.hp / Math.max(1, rb.maxHp)) * 100);
      const bt = (st.turrets || []).filter(t => t.owner === "blue").length;
      const rt = (st.turrets || []).filter(t => t.owner === "red").length;
      sumEl.innerHTML =
        `Ship: <strong>${p.id} (${clsName})</strong> | K/D: <strong>${p.kills || 0}/${p.deaths || 0}</strong> | Points: <strong style="color:#ffd43b;">${Math.floor(p.points || 0)}</strong> | Cargo: <strong style="color:#ffd43b;">${Math.floor(p.cargo || 0)}/${p.maxCargo}</strong><br>` +
        `HP: <strong>${Math.ceil(p.hp)}/${p.maxHp}</strong> | Armor: <strong>${Math.ceil(p.armor)}/${p.maxArmor}</strong> | Fuel: <strong>${Math.ceil(p.fuel)}/${p.maxFuel}</strong> | Energy: <strong>${Math.ceil(p.energy)}/${p.maxEnergy}</strong><br>` +
        `Match: <strong>${root.fmtClock(st.matchTime)}/${root.fmtClock(st.targetDuration)}</strong> | Bases: <strong style="color:#74c0fc;">B:${bPct}%</strong> / <strong style="color:#ff8787;">R:${rPct}%</strong> | Turrets: <strong>${bt}-${rt}</strong><br>` +
        `Own Base: Mat <strong>${Math.floor(ownBase.materials)}/${ownBase.maxStorage}</strong> | Build: <strong>${Math.floor(ownBase.buildMaterials)}</strong> | Energy: <strong>${Math.floor(ownBase.energy)}</strong>`;
    }

    const thrInp = document.getElementById("hub-inp-thr");
    const thrVal = document.getElementById("hub-thr-val");
    const curThr = Math.round((p.throttle || 1) * 100);
    if (thrInp && document.activeElement !== thrInp) thrInp.value = String(curThr);
    if (thrVal) thrVal.textContent = curThr + "%";

    const taxInp = document.getElementById("hub-inp-tax");
    const taxVal = document.getElementById("hub-tax-val");
    const curTax = root.clamp(Number(p.baseTaxPct) || (root.settings && root.settings.baseTaxPct) || 25, 10, 100);
    if (taxInp && document.activeElement !== taxInp) taxInp.value = String(curTax);
    if (taxVal) taxVal.textContent = curTax + "%";

    const qCls = (root.settings && root.settings.queuedClass) || "";
    for (const k of ["fighter", "cruiser", "battleship", "tank", "carrier"]) {
      const b = hubDom.classBtns[k];
      if (!b) continue;
      const c = root.getShipSwitchCost(p, k);
      const same = p.shipClass === k;
      const queued = !same && qCls === k;
      b.classList.toggle("active-item", same);
      b.classList.toggle("queued-item", queued);
      const statusTxt = same
        ? "✔ Active"
        : (queued ? (atBase ? "⏳ Waiting for material..." : "★ Selected (switches at Base)") : (atBase ? "Switch now" : "Select for base"));
      b.innerHTML = `<span>${root.SHIP_CLASSES[k].name} (${c.mat}a/${c.pts}p/${c.en}e)</span><span>${statusTxt}</span>`;
    }

    const hubAutoSel = document.getElementById("hub-sel-autoupg");
    if (hubAutoSel && root.playerProfile && document.activeElement !== hubAutoSel) {
      hubAutoSel.value = root.playerProfile.autoUpgradeMode || "manual";
    }
    const hubPriSel = document.getElementById("hub-sel-priority");
    if (hubPriSel && root.playerProfile && document.activeElement !== hubPriSel) {
      hubPriSel.value = root.playerProfile.priorityType || "upgrade";
    }

    for (const k of ["twin", "seeker", "beam", "spark"]) {
      const b = hubDom.w2Btns[k];
      if (!b) continue;
      const active = (p.w2Type || "twin") === k;
      b.classList.toggle("active-item", active);
    }

    const applyHubBtnColor = (btn, availMat, availPts, availEn, cost, blocked) => {
      if (!btn) return;
      if (blocked) { btn.style.borderColor = "#ff6b6b"; btn.style.background = "rgba(90,25,30,0.75)"; return; }
      const r = Math.min(cost.mat > 0 ? Math.min(1, availMat / cost.mat) : 1, cost.pts > 0 ? Math.min(1, availPts / cost.pts) : 1, cost.en > 0 ? Math.min(1, availEn / cost.en) : 1);
      if (r >= 1) {
        btn.style.borderColor = "#51e07f";
        btn.style.background = "rgba(25,110,60,0.75)";
      } else {
        const hue = Math.round(r * 50);
        btn.style.borderColor = `hsl(${hue}, 90%, 60%)`;
        btn.style.background = `hsla(${hue}, 70%, 26%, 0.78)`;
      }
    };

    for (const u of root.SHIP_UPGRADE_DEFS) {
      const b = hubDom.shipBtns[u.key];
      if (!b) continue;
      const lvl = (p.levels && p.levels[u.key]) || 1;
      const c = root.getShipUpgradeCost(p, u.key);
      const afford = p.materials >= c.mat && p.points >= c.pts && p.energy >= c.en && p.respawnTimer <= 0;
      b.disabled = !afford;
      applyHubBtnColor(b, p.materials, p.points, p.energy, c, p.respawnTimer > 0);
      b.innerHTML = `<span>${u.label} (Lv.${lvl})</span><span>${c.mat}a / ${c.pts}p / ${c.en}e</span>`;
    }

    for (const u of root.BASE_UPGRADE_DEFS) {
      const b = hubDom.baseBtns[u.key];
      if (!b) continue;
      const lvl = (ownBase.levels && ownBase.levels[u.key]) || 1;
      const c = root.getBaseUpgradeCost(ownBase, u.key);
      const afford = (ownBase.materials + p.materials) >= c.mat && (ownBase.points + p.points) >= c.pts && ownBase.energy >= c.en;
      b.disabled = !afford;
      applyHubBtnColor(b, ownBase.materials + p.materials, ownBase.points + p.points, ownBase.energy, c, false);
      b.innerHTML = `<span>${u.label} (Lv.${lvl})</span><span>${c.mat}a / ${c.pts}p / ${c.en}e</span>`;
    }

    const freeQ = !p.slotQ, freeE = !p.slotE, full = !freeQ && !freeE;
    const revCost = root.getAbilityRevokeCost ? root.getAbilityRevokeCost(p) : { mat: 25, pts: 15 };
    const canRevoke = p.materials >= revCost.mat && p.points >= revCost.pts && p.respawnTimer <= 0;
    for (const k of root.ABIL_KEYS) {
      const r = hubDom.abilRows[k];
      if (!r) continue;
      const L = (p.abil && p.abil[k]) || 0;
      const c = root.abilCost(L);
      const afford = p.materials >= c.mat && p.points >= c.pts && p.energy >= c.en && p.respawnTimer <= 0;
      const costTxt = `${c.mat}a/${c.pts}p/${c.en}e`;
      if (L > 0) {
        const slotTag = p.slotQ === k ? "[Q]" : (p.slotE === k ? "[E]" : "");
        r.lbl.textContent = `${root.ABIL[k].name} L${L} ${slotTag}`;
        r.bUp.style.display = "";
        r.bUp.textContent = L >= root.ABIL_MAX ? "MAX" : `Upg. (${costTxt})`;
        r.bUp.disabled = L >= root.ABIL_MAX || !afford;
        r.bQ.style.display = "none";
        r.bE.style.display = "none";
        if (r.bRev) {
          r.bRev.style.display = "";
          r.bRev.textContent = `✕ ${revCost.mat}a/${revCost.pts}p`;
          r.bRev.title = `Revoke (${revCost.mat} mat, ${revCost.pts} pts)`;
          r.bRev.disabled = !canRevoke;
        }
      } else {
        r.lbl.textContent = `${root.ABIL[k].name} (${costTxt})`;
        r.bUp.style.display = "none";
        r.bQ.style.display = "";
        r.bE.style.display = "";
        r.bQ.textContent = full ? "↻Q" : "Q";
        r.bE.textContent = full ? "↻E" : "E";
        r.bQ.disabled = !afford || (!freeQ && !full);
        r.bE.disabled = !afford || (!freeE && !full);
        if (r.bRev) r.bRev.style.display = "none";
      }
    }
  }

  Object.assign(root, {
    canvas, ctx, resize, setUiMode, selectOrQueueShipClass,
    getCameraZoom, getFriendlyWatchers, getPointVisibilityForTeam,
    AIM_ZONE_W1, AIM_ZONE_W2, drawTouchJoysticks,
    refreshAbilUI, drawHistoryChart, drawReportCharts, showMatchReportOverlay,
    syncHUD, renderMinimapBase, renderMinimapTarget, draw
  });
})(typeof window !== "undefined" ? window : globalThis);
