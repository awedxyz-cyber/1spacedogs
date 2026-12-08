// ============================================================================
// 5. MODUL: sim-engine.js — Szimuláció, AI, bányászat, fegyverek, képességek, pontszámítás
// Offline módban (`updateOffline`) és a Node.js szerveren is ugyanazt a játékmenetet futtatja.
// ============================================================================
(function (root) {
  "use strict";

  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

  // ================= RAKTÁR, FEGYVER ÉS OSZTÁLYVÁLTÁS MŰVELETEK =================
  function addShipCargo(ship, amount) {
    if (!ship || amount <= 0) return 0;
    const space = Math.max(0, ship.maxCargo - ship.cargo);
    const added = Math.min(space, amount);
    ship.cargo += added;
    ship.materials = ship.cargo;
    return added;
  }

  function removeShipCargo(ship, amount) {
    if (!ship || amount <= 0) return 0;
    const removed = Math.min(ship.cargo, amount);
    ship.cargo -= removed;
    ship.materials = ship.cargo;
    return removed;
  }

  function setSecondaryWeapon(ship, w2Type) {
    if (!ship) return false;
    if (!["twin", "seeker", "beam", "spark"].includes(w2Type)) return false;
    // Online kliens esetén a szervernek is elküldjük a kérést
    if (isBrowser && root.state && root.state.isOnline && root.sendNetAction && ship === root.getActivePlayerShip()) {
      root.sendNetAction({ type: "setW2", w2Type });
    }
    ship.w2Type = w2Type;
    if (isBrowser && ship === root.getActivePlayerShip()) {
      if (root.playerProfile) root.playerProfile.preferredW2 = w2Type;
      if (root.settings) {
        root.settings.preferredW2 = w2Type;
        root.settings.queuedW2 = w2Type;
        if (root.lsSet) root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      }
    }
    root.playToneAt(ship.x, ship.y, 380, 560, 0.1, "triangle", 0.03, true);
    return true;
  }

  function setShipBaseTaxPct(ship, pct) {
    if (!ship) return;
    const clean = root.clamp(Math.round(Number(pct) || 25), 10, 100);
    ship.baseTaxPct = clean;
    if (root.settings && ship === root.getActivePlayerShip()) {
      root.settings.baseTaxPct = clean;
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
    }
    if (isBrowser && root.state && root.state.isOnline && root.sendNetAction && ship === root.getActivePlayerShip()) {
      root.sendNetAction({ type: "setBaseTax", pct: clean });
    }
  }

  function switchShipClass(ship, targetClass, customState = null) {
    const st = customState || root.state;
    if (!st || !ship || ship.respawnTimer > 0) return false;
    if (!root.SHIP_CLASSES[targetClass]) return false;
    const ownBase = st.bases && st.bases[ship.team];
    if (!ownBase || root.dist(ship, ownBase) > ownBase.radius + 140) return false;
    if (ship.shipClass === targetClass) return false;

    if (isBrowser && st.isOnline && root.sendNetAction && ship === root.getActivePlayerShip(st)) {
      root.sendNetAction({ type: "switchClass", targetClass });
      return true;
    }

    const cost = root.getShipSwitchCost(ship, targetClass);
    if (ship.materials >= cost.mat && ship.points >= cost.pts && ship.energy >= cost.en) {
      removeShipCargo(ship, cost.mat);
      ship.points -= cost.pts;
      ship.energy -= cost.en;
      ship.shipClass = targetClass;
      ship.switchCount = (ship.switchCount || 0) + 1;
      root.recalcShipStats(ship, true);
      root.spawnParticles(ship.x, ship.y, "#7cc4ff", 14, true, st);
      root.playToneAt(ship.x, ship.y, 320, 640, 0.16, "triangle", 0.045, true);
      return true;
    }
    return false;
  }

  // ================= HAJÓ ÉS BÁZIS FEJLESZTÉSEK VÁSÁRLÁSA =================
  function buyShipUpgrade(key, ship, customState = null) {
    const st = customState || root.state;
    ship = ship || root.getActivePlayerShip(st);
    if (!ship || ship.respawnTimer > 0) return false;

    if (isBrowser && st && st.isOnline && root.sendNetAction && ship === root.getActivePlayerShip(st)) {
      root.sendNetAction({ type: "buyShipUpg", key });
      return true;
    }

    const cost = root.getShipUpgradeCost(ship, key);
    if (ship.materials >= cost.mat && ship.points >= cost.pts && ship.energy >= cost.en) {
      removeShipCargo(ship, cost.mat);
      ship.points -= cost.pts;
      ship.energy -= cost.en;
      if (root.applyShipUpgradeBonus) root.applyShipUpgradeBonus(ship, key);
      ship.levels[key] = (ship.levels[key] || 1) + 1;
      ship.points += 4;
      root.recalcShipStats(ship, false);
      root.playToneAt(ship.x, ship.y, 440, 660, 0.12, "triangle", 0.04);
      return true;
    }
    return false;
  }

  function buyBaseUpgrade(key, base, sponsorShip = null, customState = null) {
    const st = customState || root.state;
    if (!base) return false;

    if (isBrowser && st && st.isOnline && root.sendNetAction && sponsorShip && sponsorShip === root.getActivePlayerShip(st)) {
      root.sendNetAction({ type: "buyBaseUpg", key });
      return true;
    }

    const cost = root.getBaseUpgradeCost(base, key);
    const availMat = base.materials + (sponsorShip ? sponsorShip.materials : 0);
    const availPts = base.points + (sponsorShip ? sponsorShip.points : 0);
    if (availMat >= cost.mat && availPts >= cost.pts && base.energy >= cost.en) {
      let remMat = cost.mat;
      const fromBaseMat = Math.min(base.materials, remMat);
      base.materials -= fromBaseMat;
      remMat -= fromBaseMat;
      if (remMat > 0 && sponsorShip) removeShipCargo(sponsorShip, remMat);

      let remPts = cost.pts;
      const fromBasePts = Math.min(base.points, remPts);
      base.points -= fromBasePts;
      remPts -= fromBasePts;
      if (remPts > 0 && sponsorShip) sponsorShip.points -= remPts;

      base.energy -= cost.en;
      if (root.applyBaseUpgradeBonus) root.applyBaseUpgradeBonus(base, key);
      base.levels[key] += 1;
      base.points += 5;
      root.recalcBaseStats(base, false);
      root.playToneAt(base.x, base.y, 280, 520, 0.14, "sine", 0.04, false, 2200);
      return true;
    }
    return false;
  }

  // ================= KÉPESSÉGEK (Q / E) VÁSÁRLÁSA ÉS AKTIVÁLÁSA =================
  function buyAbility(key, ship, slot, customState = null) {
    const st = customState || root.state;
    ship = ship || root.getActivePlayerShip(st);
    if (!ship || ship.respawnTimer > 0 || !root.ABIL[key]) return false;

    if (isBrowser && st && st.isOnline && root.sendNetAction && ship === root.getActivePlayerShip(st)) {
      root.sendNetAction({ type: "buyAbility", key, slot: slot || null });
      return true;
    }

    const L = ship.abil[key] || 0;
    if (L >= root.ABIL_MAX) return false;
    let target = null, replaced = null;
    if (L === 0) {
      const freeQ = !ship.slotQ, freeE = !ship.slotE;
      if (freeQ || freeE) {
        if (!slot) target = freeQ ? "Q" : "E";
        else if (slot === "Q" && freeQ) target = "Q";
        else if (slot === "E" && freeE) target = "E";
        else return false;
      } else {
        if (slot !== "Q" && slot !== "E") return false;
        target = slot;
        replaced = slot === "Q" ? ship.slotQ : ship.slotE;
      }
    }
    const c = root.abilCost(L);
    if (ship.materials >= c.mat && ship.points >= c.pts && ship.energy >= c.en) {
      removeShipCargo(ship, c.mat);
      ship.points -= c.pts;
      ship.energy -= c.en;
      if (replaced) {
        ship.abil[replaced] = 0;
        ship.abilCd[replaced] = 0;
      }
      if (target === "Q") ship.slotQ = key;
      else if (target === "E") ship.slotE = key;
      ship.abil[key] = L + 1;
      root.playToneAt(ship.x, ship.y, 520, 880, 0.18, "triangle", 0.05, true);
      return true;
    }
    return false;
  }

  function assignAbility(key, slot, ship, customState = null) {
    const st = customState || root.state;
    ship = ship || root.getActivePlayerShip(st);
    if (!ship || !ship.abil[key]) return;
    const mine = slot === "Q" ? "slotQ" : "slotE";
    const other = slot === "Q" ? "slotE" : "slotQ";
    if (ship[other] === key) ship[other] = ship[mine];
    ship[mine] = key;
  }

  function getAbilityRevokeCost(ship) {
    const cnt = (ship && ship.abilRevokeCount) || 0;
    return { mat: 25 + cnt * 20, pts: 15 + cnt * 15 };
  }

  function revokeAbility(slot, ship, customState = null) {
    const st = customState || root.state;
    ship = ship || root.getActivePlayerShip(st);
    if (!ship || ship.respawnTimer > 0 || (slot !== "Q" && slot !== "E")) return false;

    if (isBrowser && st && st.isOnline && root.sendNetAction && ship === root.getActivePlayerShip(st)) {
      root.sendNetAction({ type: "revokeAbility", slot });
      return true;
    }

    const key = slot === "Q" ? ship.slotQ : ship.slotE;
    if (!key) return false;
    const c = getAbilityRevokeCost(ship);
    if (ship.materials >= c.mat && ship.points >= c.pts) {
      removeShipCargo(ship, c.mat);
      ship.points -= c.pts;
      if (ship.abil) ship.abil[key] = 0;
      if (ship.abilCd) ship.abilCd[key] = 0;
      if (slot === "Q") ship.slotQ = null;
      else ship.slotE = null;
      ship.abilRevokeCount = (ship.abilRevokeCount || 0) + 1;
      root.playToneAt(ship.x, ship.y, 440, 220, 0.16, "triangle", 0.045, true);
      return true;
    }
    return false;
  }

  function isShipStealthed(s) {
    return !!(s && ((s.cloakT || 0) > 0 || ((s.fogStealth || 0) >= 0.7 && (s.fogRevealT || 0) <= 0)));
  }

  function useAbility(ship, slot, aimDistOverride = null, customState = null, aimAngleOverride = null) {
    const st = customState || root.state;
    if (!st || st.gameOver || !ship || ship.respawnTimer > 0) return false;

    if (isBrowser && st.isOnline && root.sendNetAction && ship === root.getActivePlayerShip(st)) {
      const cv = document.getElementById("game");
      const cx = cv ? cv.width / 2 : 400;
      const cy = cv ? cv.height / 2 : 300;
      const m = root.mouse || { x: cx, y: cy };
      let md = Math.hypot(m.x - cx, m.y - cy);
      let jumpAng = ship.angle;
      const isTouch = !!(root.touchControls && root.touchControls.enabled);
      if (isTouch) {
        // Érintőképernyőn: arra ugrik szabad helyre, amerre a hajó néz
        jumpAng = ship.angle;
        md = 520;
      } else {
        // PC-n: az egér pozíciója felé ugrik
        jumpAng = Math.atan2(m.y - cy, m.x - cx);
      }
      root.sendNetAction({ type: "useAbility", slot, aimDist: md, aimAngle: jumpAng });
      return true;
    }

    const key = slot === "Q" ? ship.slotQ : ship.slotE;
    if (!key) return false;
    const L = ship.abil[key] || 0;
    if (L <= 0) return false;
    if ((ship.abilCd[key] || 0) > 0) {
      root.playToneAt(ship.x, ship.y, 180, 120, 0.08, "square", 0.03, true);
      return false;
    }

    let ok = true;
    if (key === "help") {
      st.flashes = st.flashes || [];
      st.flashes.push({ x: ship.x, y: ship.y, team: ship.team, t: 3, max: 3, ring: 0 });
      for (const s of st.ships) {
        if (s !== ship && s.team === ship.team && s.respawnTimer <= 0) {
          s.helpT = 8 + 2 * L;
          s.helpX = ship.x;
          s.helpY = ship.y;
        }
      }
      root.spawnParticles(ship.x, ship.y, "#ffd43b", 16, true, st);
      if (isBrowser) {
        [0, 170, 340].forEach((d, i) =>
          setTimeout(() => root.playToneAt(ship.x, ship.y, 700 + i * 160, 950 + i * 160, 0.14, "square", 0.05, true, 4000), d)
        );
      } else {
        root.playToneAt(ship.x, ship.y, 700, 950, 0.18, "square", 0.05, true, 4000);
      }
    } else if (key === "cloak") {
      ship.cloakT = 4 + 1.5 * L;
      root.spawnParticles(ship.x, ship.y, "#b197fc", 14, true, st);
      root.playToneAt(ship.x, ship.y, 900, 160, 0.4, "sine", 0.06, true);
    } else if (key === "portal") {
      let md = 520;
      let jumpAng = (typeof aimAngleOverride === "number" && Number.isFinite(aimAngleOverride))
        ? aimAngleOverride
        : ship.angle;
      if (typeof aimDistOverride === "number" && aimDistOverride > 0) {
        md = aimDistOverride;
      } else if (isBrowser && ship.isPlayer && !ship.idleAiControlled) {
        const isTouch = !!(root.touchControls && root.touchControls.enabled);
        if (isTouch) {
          // Érintőképernyőről játszva: arra ugrik egy szabad helyre, amerre a hajó néz
          jumpAng = ship.angle;
          md = 450 + 120 * L;
        } else {
          // PC használóknak: az egér pozíciója felé ugrik
          const cv = document.getElementById("game");
          const cx = cv ? cv.width / 2 : 400;
          const cy = cv ? cv.height / 2 : 300;
          const m = root.mouse || { x: cx + 300, y: cy };
          md = Math.hypot(m.x - cx, m.y - cy);
          jumpAng = Math.atan2(m.y - cy, m.x - cx);
        }
      }
      const maxD = Math.min(Math.max(md, 160), 450 + 120 * L);
      let fx = null, fy = null;
      for (let k = 0; k <= 16; k++) {
        const d = maxD * (1 - k / 16);
        if (d < 70) break;
        const tx = ship.x + Math.cos(jumpAng) * d;
        const ty = ship.y + Math.sin(jumpAng) * d;
        if (root.portalSpotFree(tx, ty, ship.radius + 14, ship, st)) {
          fx = tx;
          fy = ty;
          break;
        }
      }
      if (fx === null) {
        ok = false;
        root.playToneAt(ship.x, ship.y, 180, 110, 0.12, "square", 0.04, true);
      } else {
        root.spawnParticles(ship.x, ship.y, "#9775fa", 18, true, st);
        st.shockwaves.push({ x: ship.x, y: ship.y, r: 8, maxR: ship.radius * 3.4, color: "#9775fa", life: 0.45, maxLife: 0.45 });
        ship.x = fx;
        ship.y = fy;
        ship.vx *= 0.3;
        ship.vy *= 0.3;
        ship.portalArriveT = 0.9;
        root.spawnParticles(fx, fy, "#d0bfff", 18, true, st);
        st.shockwaves.push({ x: fx, y: fy, r: 8, maxR: ship.radius * 3.8, color: "#74c0fc", life: 0.5, maxLife: 0.5 });
        root.playToneAt(fx, fy, 200, 1200, 0.3, "sawtooth", 0.05, true);
        root.playToneAt(fx, fy, 1200, 300, 0.25, "sine", 0.05, true);
      }
    } else if (key === "shield") {
      ship.shieldT = 5 + 1.5 * L;
      ship.shieldMax = 50 + 70 * L;
      ship.shieldHp = ship.shieldMax;
      root.spawnParticles(ship.x, ship.y, "#6fd6ff", 12, true, st);
      root.playToneAt(ship.x, ship.y, 300, 800, 0.3, "triangle", 0.06, true);
    } else if (key === "heal") {
      const range = 600 + 150 * L;
      for (const s of st.ships) {
        if (s.team !== ship.team || s.respawnTimer > 0) continue;
        if (Math.hypot(s.x - ship.x, s.y - ship.y) > range) continue;
        s.hp = Math.min(s.maxHp, s.hp + s.maxHp * 0.5);
        root.spawnParticles(s.x, s.y, "#51e07f", 12, true, st);
      }
      st.shockwaves.push({ x: ship.x, y: ship.y, r: 10, maxR: range, color: "#51e07f", life: 0.7, maxLife: 0.7 });
      if (isBrowser) {
        [0, 120, 240].forEach((d, i) =>
          setTimeout(() => root.playToneAt(ship.x, ship.y, 440 * Math.pow(1.26, i), 440 * Math.pow(1.26, i) * 1.3, 0.2, "sine", 0.06, true, 3000), d)
        );
      } else {
        root.playToneAt(ship.x, ship.y, 440, 740, 0.24, "sine", 0.06, true, 3000);
      }
    } else if (key === "dmg") {
      ship.dmgBoostT = 6 + 1.5 * L;
      ship.dmgMult = 1.5 + 0.1 * L;
      root.spawnParticles(ship.x, ship.y, "#ff8a3d", 14, true, st);
      root.playToneAt(ship.x, ship.y, 140, 500, 0.3, "sawtooth", 0.06, true);
    }
    if (ok) ship.abilCd[key] = Math.max(8, root.ABIL[key].cd(L));
    return ok;
  }

  function initAiProfile(ship) {
    if (!ship || ship.aiProfileInit) return;
    ship.aiProfileInit = true;
    const classes = ["fighter", "cruiser", "battleship", "tank", "carrier"];
    const w2s = ["twin", "seeker", "beam", "spark"];
    const keysArr = (root.SHIP_UPGRADE_DEFS || []).map(u => u.key);
    ship.aiPrefClass = classes[root.randInt(0, classes.length - 1)];
    ship.aiPrefW2 = w2s[root.randInt(0, w2s.length - 1)];
    ship.aiSpec = keysArr.length ? keysArr[root.randInt(0, keysArr.length - 1)] : "hp";
    ship.aiSpec2 = keysArr.length ? keysArr[root.randInt(0, keysArr.length - 1)] : "w1";
    const abPool = [...(root.ABIL_KEYS || ["shield", "dmg", "heal", "cloak", "portal", "help"])].sort(() => Math.random() - 0.5);
    ship.aiAbilPrefs = abPool.slice(0, 2);
    ship.aiReckless = Math.random() < 0.18;
    ship.aiMineGoal = root.rand(0.55, 0.85);
    ship.aiStrafeDir = Math.random() < 0.5 ? 1 : -1;
    ship.baseTaxPct = root.randInt(3, 16) * 5;
  }

  function aiAbilities(s, dt, st) {
    initAiProfile(s);
    s.aiAbT = (s.aiAbT === undefined ? root.rand(1.2, 3.0) : s.aiAbT) - dt;
    s.aiBuyT = (s.aiBuyT === undefined ? root.rand(5, 12) : s.aiBuyT) - dt;
    if (s.aiBuyT <= 0) {
      s.aiBuyT = root.rand(6, 13) * (s.team === "red" ? root.D().aiRate : 1);
      const owned = root.ownedAbils(s);
      const prefs = (s.aiAbilPrefs || []).filter(k => !(s.abil[k] > 0));
      const pool = root.ABIL_KEYS.filter(k => !(s.abil[k] > 0));
      if (owned.length < 2) {
        const pick = prefs.length ? prefs[0] : (pool.length ? pool[root.randInt(0, pool.length - 1)] : null);
        if (pick) buyAbility(pick, s, null, st);
      } else {
        buyAbility(owned[root.randInt(0, owned.length - 1)], s, null, st);
      }
    }
    if (s.aiAbT > 0) return;
    s.aiAbT = root.rand(0.7, 1.8);
    if (Math.random() < (s.team === "red" ? root.D().aiSkip : 0.20)) return;

    const enemyTeam = s.team === "blue" ? "red" : "blue";
    const ownBase = st.bases && st.bases[s.team];
    const enemyBase = st.bases && st.bases[enemyTeam];
    let nearEnemy = null, nd = 680, enemyNearCount = 0;
    for (const o of (st.ships || [])) {
      if (!o || o.team === s.team || o.respawnTimer > 0 || isShipStealthed(o)) continue;
      const d = Math.hypot(o.x - s.x, o.y - s.y);
      if (d < 620) enemyNearCount++;
      if (d < nd) { nd = d; nearEnemy = o; }
    }
    const nearKraken = st.kraken && Math.hypot(st.kraken.x - s.x, st.kraken.y - s.y) < 560;
    const nearEnemyBase = enemyBase && Math.hypot(enemyBase.x - s.x, enemyBase.y - s.y) < 620;
    const hpf = s.hp / Math.max(1, s.maxHp);
    const arf = s.armor / Math.max(1, s.maxArmor);
    const enf = s.energy / Math.max(1, s.maxEnergy);

    // Speciális F képesség okos használata harcban
    if ((s.fCd || 0) <= 0 && enf > 0.35 && (nearEnemy && nd < 460 || nearKraken)) {
      if (nearEnemy) s.angle = Math.atan2(nearEnemy.y - s.y, nearEnemy.x - s.x);
      useSpecialF(s, st, s.angle);
    }

    for (const slot of ["Q", "E"]) {
      const key = slot === "Q" ? s.slotQ : s.slotE;
      if (!key || (s.abilCd[key] || 0) > 0) continue;
      let want = false;
      if (key === "heal") {
        want = hpf < 0.58 || (st.ships || []).some(o => o && o !== s && o.team === s.team && o.respawnTimer <= 0 && o.hp < o.maxHp * 0.52 && Math.hypot(o.x - s.x, o.y - s.y) < 650);
      } else if (key === "shield") {
        want = (!!nearEnemy && nd < 540) || nearKraken || nearEnemyBase || (hpf < 0.85 && enemyNearCount > 0);
      } else if (key === "dmg") {
        want = (!!nearEnemy && nd < 500) || nearKraken || nearEnemyBase;
      } else if (key === "cloak") {
        want = (!!nearEnemy && (hpf < 0.55 || enemyNearCount >= 2)) || (nearEnemyBase && hpf < 0.85);
      } else if (key === "help") {
        want = !!nearEnemy && (hpf < 0.52 || enemyNearCount >= 2);
      } else if (key === "portal") {
        if (!!nearEnemy && (hpf < 0.38 || arf < 0.15) && ownBase) {
          s.angle = Math.atan2(ownBase.y - s.y, ownBase.x - s.x);
          want = true;
        } else if (nearEnemy && nearEnemy.hp < nearEnemy.maxHp * 0.32 && nd > 320 && nd < 620 && hpf > 0.65) {
          s.angle = Math.atan2(nearEnemy.y - s.y, nearEnemy.x - s.x);
          want = true;
        }
      }
      if (want) {
        useAbility(s, slot, 520, st, s.angle);
        break;
      }
    }
  }

  function clampToOval(obj, margin = 30) {
    if (!obj) return;
    const hx = Math.max(100, (root.HALF_X || 4400) - margin);
    const hy = Math.max(100, (root.HALF_Y || 2600) - margin);
    const nx = (obj.x || 0) / hx;
    const ny = (obj.y || 0) / hy;
    const len = Math.hypot(nx, ny);
    if (len > 1) {
      obj.x = (nx / len) * hx;
      obj.y = (ny / len) * hy;
    }
  }

  // ================= HAZAPORTÁLÁS (1 PERC COOLDOWN, 5 MP MOZDULATLANSÁG) =================
  function startHomeRecall(ship, customState = null) {
    const st = customState || root.state;
    if (!st || st.gameOver || !ship || ship.respawnTimer > 0) return false;
    if (isBrowser && st.isOnline && root.sendNetAction && ship === root.getActivePlayerShip(st)) {
      root.sendNetAction({ type: "homeRecall" });
      return true;
    }
    if ((ship.recallCd || 0) > 0 || (ship.recallChannelT || 0) > 0) {
      return false;
    }
    ship.recallChannelT = 5.0; // 5 másodperc mozdulatlanság kell
    root.playToneAt(ship.x, ship.y, 380, 620, 0.14, "sine", 0.04, true, 1600, st);
    return true;
  }

  function getCloudDensityAt(x, y, st) {
    if (!st || !Array.isArray(st.foregroundClouds)) return 0;
    let maxD = 0;
    for (const cl of st.foregroundClouds) {
      if (!cl || !Array.isArray(cl.lobes)) continue;
      for (const lb of cl.lobes) {
        const dx = (x - (cl.x + lb.ox)) / Math.max(1, lb.rx);
        const dy = (y - (cl.y + lb.oy)) / Math.max(1, lb.ry);
        const d = 1 - Math.hypot(dx, dy);
        if (d > maxD) maxD = d;
      }
    }
    return root.clamp(maxD, 0, 1);
  }

  // ================= HAJÓK SPECIÁLIS F KÉPESSÉGE =================
  function getShipSpecialFCd(ship) {
    const lvl = (ship && ship.levels && ship.levels.speed) || 1;
    // Szint szerint 30s -> 15s újratöltődés
    return Math.max(15, 30 - (lvl - 1) * 3);
  }

  function useSpecialF(ship, customState = null, aimAngleOverride = null) {
    const st = customState || root.state;
    if (!st || st.gameOver || !ship || ship.respawnTimer > 0) return false;

    if (isBrowser && st.isOnline && root.sendNetAction && ship === root.getActivePlayerShip(st)) {
      let ang = ship.angle;
      if (!(root.touchControls && root.touchControls.enabled)) {
        const cv = document.getElementById("game");
        const cx = cv ? cv.width / 2 : 400;
        const cy = cv ? cv.height / 2 : 300;
        const m = root.mouse || { x: cx + 100, y: cy };
        ang = Math.atan2(m.y - cy, m.x - cx);
      }
      root.sendNetAction({ type: "useSpecialF", aimAngle: ang });
      return true;
    }

    if ((ship.fCd || 0) > 0) {
      root.playToneAt(ship.x, ship.y, 160, 110, 0.08, "square", 0.03, true, 1400, st);
      return false;
    }

    // Az F képesség magától fejlődik használattal, de egyre több energiát fogyaszt
    const fLvl = ship.fLevel || 1;
    const enCost = 14 + (fLvl - 1) * 9;
    if ((ship.energy || 0) < enCost) {
      root.playToneAt(ship.x, ship.y, 150, 100, 0.08, "square", 0.03, true, 1400, st);
      return false;
    }
    ship.energy = Math.max(0, ship.energy - enCost);
    ship.fUses = (ship.fUses || 0) + 1;
    if (ship.fUses % 3 === 0) {
      ship.fLevel = Math.min(8, fLvl + 1);
    }

    const cls = ship.shipClass || "fighter";
    if (cls === "fighter") {
      // Vadász: 1 másodperc extra gyorsítás, szint szerint 30-15s újratöltődés
      ship.dashT = 1.0;
      ship.fCd = getShipSpecialFCd(ship);
      root.spawnParticles(ship.x, ship.y, "#74c0fc", 16, true, st);
      root.playToneAt(ship.x, ship.y, 340, 980, 0.22, "sawtooth", 0.05, true, 1800, st);
      return true;
    } else if (cls === "cruiser") {
      // Cirkáló: 1 másodpercig rezgő villámot lő ki, ami követi a kurzort és sebez (minél messzebb, annál gyengébb)
      ship.lightningT = 1.0;
      if (typeof aimAngleOverride === "number" && Number.isFinite(aimAngleOverride)) {
        ship.angle = aimAngleOverride;
      }
      ship.fCd = getShipSpecialFCd(ship);
      root.playToneAt(ship.x, ship.y, 780, 320, 0.25, "sawtooth", 0.05, true, 1800, st);
      return true;
    } else if (cls === "battleship") {
      // Anyahajó: védelmező és támadó drónok (max 3 db, 30-15 mp-enként termelődik egy)
      const myEscorts = (st.drones || []).filter(d => d && d.ownerId === ship.id && d.hp > 0);
      if (myEscorts.length >= 3) {
        root.playToneAt(ship.x, ship.y, 180, 120, 0.08, "square", 0.03, true, 1400, st);
        return false;
      }
      const dr = root.createDrone(ship.team, ship.x + root.rand(-35, 35), ship.y + root.rand(-35, 35));
      dr.ownerId = ship.id;
      dr.isEscort = true;
      dr.hp = 95;
      dr.maxHp = 95;
      st.drones.push(dr);
      ship.fCd = getShipSpecialFCd(ship);
      root.spawnParticles(ship.x, ship.y, "#ffd43b", 14, true, st);
      root.playToneAt(ship.x, ship.y, 280, 620, 0.18, "triangle", 0.05, true, 1800, st);
      return true;
    } else if (cls === "tank") {
      // Tank: bénítja a nem-frakcióbeli szereplőket
      const stunRange = ship.radius * 7.5;
      for (const o of (st.ships || [])) {
        if (o && o.team !== ship.team && o.respawnTimer <= 0 && Math.hypot(o.x - ship.x, o.y - ship.y) <= stunRange) {
          o.stunT = 2.6;
          root.spawnParticles(o.x, o.y, "#66d9e8", 12, true, st);
        }
      }
      for (const dr of (st.drones || [])) {
        if (dr && dr.team !== ship.team && dr.hp > 0 && Math.hypot(dr.x - ship.x, dr.y - ship.y) <= stunRange) {
          dr.stunT = 2.6;
        }
      }
      if (st.kraken && Math.hypot(st.kraken.x - ship.x, st.kraken.y - ship.y) <= stunRange) {
        st.kraken.stunT = 2.0;
      }
      st.shockwaves.push({ x: ship.x, y: ship.y, r: 10, maxR: stunRange, color: "#66d9e8", life: 0.55, maxLife: 0.55 });
      ship.fCd = getShipSpecialFCd(ship);
      root.playToneAt(ship.x, ship.y, 220, 80, 0.32, "sawtooth", 0.06, true, 2200, st);
      return true;
    } else if (cls === "carrier") {
      // Szállító (Transporter): 10 mp-es extra nagy sugarú páncélbuborék, amely 2 mp-enként lüktetve nő majd felrobban
      ship.carrierBubbleT = 10.0;
      ship.carrierPulseT = 2.0;
      ship.shieldMax = Math.max(ship.shieldMax || 0, Math.round(ship.maxArmor * 0.65));
      ship.shieldHp = Math.min(ship.shieldMax, (ship.shieldHp || 0) + Math.round(ship.maxArmor * 0.50));
      ship.shieldT = Math.max(ship.shieldT || 0, 10.0);
      ship.fCd = getShipSpecialFCd(ship);
      root.spawnParticles(ship.x, ship.y, "#ffd43b", 16, true, st);
      root.playToneAt(ship.x, ship.y, 260, 680, 0.28, "triangle", 0.055, true, 2200, st);
      return true;
    }
    return false;
  }

  function updateAbilities(dt, customState = null) {
    const st = customState || root.state;
    if (!st || !st.ships) return;
    for (const s of st.ships) {
      const isHumanControlled = (s.isPlayer && !(isBrowser && root.isPlayerIdleAi && root.isPlayerIdleAi())) || (!!s.controlledBy && !s.idleAiControlled);
      if (!isHumanControlled && s.respawnTimer <= 0) aiAbilities(s, dt, st);
      s.armorHit = Math.max(0, (s.armorHit || 0) - dt);
      for (const k of root.ABIL_KEYS) {
        if ((s.abilCd[k] || 0) > 0) s.abilCd[k] = Math.max(0, s.abilCd[k] - dt);
      }
      s.cloakT = Math.max(0, (s.cloakT || 0) - dt);
      s.dmgBoostT = Math.max(0, (s.dmgBoostT || 0) - dt);
      s.shieldHit = Math.max(0, (s.shieldHit || 0) - dt);
      s.fCd = Math.max(0, (s.fCd || 0) - dt);
      s.dashT = Math.max(0, (s.dashT || 0) - dt);
      s.stunT = Math.max(0, (s.stunT || 0) - dt);
      s.recallCd = Math.max(0, (s.recallCd || 0) - dt);
      s.portalArriveT = Math.max(0, (s.portalArriveT || 0) - dt);
      s.fogRevealT = Math.max(0, (s.fogRevealT || 0) - dt);
      if (s.respawnTimer <= 0) {
        const denseCenter = getCloudDensityAt(s.x, s.y, st) >= 0.55;
        const spd = Math.hypot(s.vx || 0, s.vy || 0);
        if (denseCenter && spd <= 25 && (s.fogRevealT || 0) <= 0) {
          s.fogStealthStandT = Math.min(5.0, (s.fogStealthStandT || 0) + dt);
          if (s.fogStealthStandT >= 5.0) {
            s.fogStealth = Math.min(1, (s.fogStealth || 0) + dt * 0.65);
          }
        } else {
          s.fogStealthStandT = 0;
          s.fogStealth = Math.max(0, (s.fogStealth || 0) - dt * 1.6);
        }
      } else {
        s.fogStealthStandT = 0;
        s.fogStealth = 0;
      }
      if ((s.carrierBubbleT || 0) > 0) {
        s.carrierBubbleT = Math.max(0, s.carrierBubbleT - dt);
        s.carrierPulseT = (s.carrierPulseT || 2.0) - dt;
        if (s.carrierPulseT <= 0) {
          s.carrierPulseT = s.carrierBubbleT > 0.1 ? 2.0 : 0;
          const boomR = s.radius * 4.2;
          const boomDmg = 24 + ((s.fLevel || 1) - 1) * 7;
          st.shockwaves.push({ x: s.x, y: s.y, r: s.radius * 1.5, maxR: boomR, color: "#ffd43b", life: 0.45, maxLife: 0.45 });
          root.spawnParticles(s.x, s.y, "#ffd43b", 18, true, st);
          root.playToneAt(s.x, s.y, 420, 120, 0.24, "sawtooth", 0.05, true, 2200, st);
          for (const o of (st.ships || [])) {
            if (o && o.team !== s.team && o.respawnTimer <= 0 && Math.hypot(o.x - s.x, o.y - s.y) <= boomR) {
              damageShip(o, boomDmg, s, st);
            }
          }
          for (const dr of (st.drones || [])) {
            if (dr && dr.team !== s.team && dr.hp > 0 && Math.hypot(dr.x - s.x, dr.y - s.y) <= boomR) {
              dr.hp -= boomDmg;
            }
          }
          if (st.kraken && Math.hypot(st.kraken.x - s.x, st.kraken.y - s.y) <= boomR) {
            damageKraken(boomDmg, s, st);
          }
        }
      }
      if ((s.recallChannelT || 0) > 0) {
        const curSpd = Math.hypot(s.vx || 0, s.vy || 0);
        if (curSpd > 24 || s.respawnTimer > 0) {
          // Ha megmozdult/meglökték, csendben megszakad a hazaportálás (zúgó hang nélkül)
          s.recallChannelT = 0;
          s.aiRecallTryCd = root.rand(12, 22);
          s.aiRecallSpot = null;
        } else {
          s.recallChannelT -= dt;
          if (s.recallChannelT <= 0) {
            s.recallChannelT = 0;
            const ownB = st.bases && st.bases[s.team];
            if (ownB) {
              for (let k = 0; k < 16; k++) {
                const ang = (k / 16) * Math.PI * 2;
                const tx = ownB.x + Math.cos(ang) * (ownB.radius + 55);
                const ty = ownB.y + Math.sin(ang) * (ownB.radius + 55);
                if (root.portalSpotFree(tx, ty, s.radius + 10, s, st)) {
                  root.spawnParticles(s.x, s.y, "#74c0fc", 18, true, st);
                  st.shockwaves.push({ x: s.x, y: s.y, r: 8, maxR: s.radius * 3.8, color: "#74c0fc", life: 0.55, maxLife: 0.55 });
                  s.x = tx; s.y = ty; s.vx = 0; s.vy = 0;
                  s.recallCd = 60.0; // 1 perc újratöltési idő
                  s.portalArriveT = 1.1; // Vizuális újratermelődés hatás
                  root.spawnParticles(tx, ty, "#51e07f", 22, true, st);
                  st.shockwaves.push({ x: tx, y: ty, r: 6, maxR: s.radius * 4.4, color: "#51e07f", life: 0.65, maxLife: 0.65 });
                  root.playToneAt(tx, ty, 300, 960, 0.32, "triangle", 0.06, true, 2400, st);
                  if (isBrowser) {
                    setTimeout(() => root.playToneAt(tx, ty, 520, 1180, 0.24, "sine", 0.045, true, 2400, st), 90);
                  }
                  break;
                }
              }
            }
          }
        }
      }
      if ((s.lightningT || 0) > 0) {
        s.lightningT = Math.max(0, s.lightningT - dt);
        const lRange = 460;
        const lx = s.x + Math.cos(s.angle) * lRange;
        const ly = s.y + Math.sin(s.angle) * lRange;
        if (st.beams.length < 180) {
          st.beams.push({ x1: s.x, y1: s.y, x2: lx, y2: ly, color: "#66d9e8", life: 0.06, width: 4, zigzag: true });
        }
        const segLenSq = Math.max(1, (lx - s.x) ** 2 + (ly - s.y) ** 2);
        for (const o of (st.ships || [])) {
          if (!o || o.team === s.team || o.respawnTimer > 0) continue;
          const t = root.clamp(((o.x - s.x) * (lx - s.x) + (o.y - s.y) * (ly - s.y)) / segLenSq, 0, 1);
          const px = s.x + t * (lx - s.x), py = s.y + t * (ly - s.y);
          if (Math.hypot(o.x - px, o.y - py) <= o.radius + 18) {
            // Minél messzebb van, annál gyengébb a sebzés (100% közel -> 30% távol)
            const falloff = Math.max(0.30, 1.0 - t * 0.70);
            damageShip(o, 78 * falloff * dt, s, st);
          }
        }
      }
      // Tank és Anyahajó aura: 5x sugárban 3 mp-enként mindent kicsit tölt; Tank a páncélt 2x jobban, Anyahajó az életet 2x jobban!
      if ((s.shipClass === "tank" || s.shipClass === "battleship") && s.respawnTimer <= 0) {
        s.tankAuraT = (typeof s.tankAuraT === "number" ? s.tankAuraT : 3.0) - dt;
        if (s.tankAuraT <= 0) {
          s.tankAuraT = 3.0;
          const auraR = s.radius * 5;
          const isTank = s.shipClass === "tank";
          for (const ally of (st.ships || [])) {
            if (ally && ally.team === s.team && ally.respawnTimer <= 0 && Math.hypot(ally.x - s.x, ally.y - s.y) <= auraR) {
              ally.hp = Math.min(ally.maxHp, ally.hp + ally.maxHp * (isTank ? 0.03 : 0.06));
              ally.armor = Math.min(ally.maxArmor, ally.armor + ally.maxArmor * (isTank ? 0.06 : 0.03));
              ally.fuel = Math.min(ally.maxFuel, ally.fuel + ally.maxFuel * 0.03);
              ally.energy = Math.min(ally.maxEnergy, ally.energy + ally.maxEnergy * 0.04);
            }
          }
          if (st.shockwaves.length < 60) {
            st.shockwaves.push({ x: s.x, y: s.y, r: s.radius, maxR: auraR, color: isTank ? "#4dabf7" : "#51e07f", life: 0.55, maxLife: 0.55 });
          }
          root.playToneAt(s.x, s.y, 420, 680, 0.16, "sine", 0.035, false, 1600, st);
        }
      }
      // Anyahajó: max 3 védelmező/támadó drón automatikus termelése 30-15 mp-enként
      if (s.shipClass === "battleship" && s.respawnTimer <= 0) {
        s.escortCd = (typeof s.escortCd === "number" ? s.escortCd : getShipSpecialFCd(s)) - dt;
        if (s.escortCd <= 0) {
          s.escortCd = getShipSpecialFCd(s);
          const myEscorts = (st.drones || []).filter(d => d && d.ownerId === s.id && d.hp > 0);
          if (myEscorts.length < 3) {
            const dr = root.createDrone(s.team, s.x + root.rand(-35, 35), s.y + root.rand(-35, 35));
            dr.ownerId = s.id;
            dr.isEscort = true;
            dr.hp = 95;
            dr.maxHp = 95;
            st.drones.push(dr);
          }
        }
      }
      if (s.shieldT > 0) {
        s.shieldT -= dt;
        if (s.shieldT <= 0) s.shieldHp = 0;
      }
      if (s.helpT > 0) {
        s.helpT -= dt;
        if (!isHumanControlled && s.respawnTimer <= 0) {
          const dx = s.helpX - s.x, dy = s.helpY - s.y, d = Math.hypot(dx, dy);
          if (d > 260) {
            s.vx += (dx / d) * 240 * dt;
            s.vy += (dy / d) * 240 * dt;
          }
        }
      }
    }
    if (st.flashes) {
      for (const f of st.flashes) {
        f.t -= dt;
        f.ring -= dt;
        if (f.ring <= 0 && f.t > 0 && st.shockwaves.length < 60) {
          f.ring = 0.55;
          st.shockwaves.push({ x: f.x, y: f.y, r: 8, maxR: 130, color: "#ffd43b", life: 0.7, maxLife: 0.7 });
        }
      }
      st.flashes = st.flashes.filter(f => f.t > 0);
    }
  }

  // ================= PONTSZÁMÍTÁS ÉS MECCS LEZÁRÁSA =================
  function computeTeamCompositeScore(team, customState = null) {
    const st = customState || root.state;
    if (!st || !st.bases || !st.bases[team]) {
      return { total: 0, kdRatio: "1.00", holdTime: 0, basePct: 100, teamPts: 0, opp: team === "blue" ? "red" : "blue" };
    }
    const opp = team === "blue" ? "red" : "blue";
    const kills = (st.teamKills && st.teamKills[team]) || 0;
    const deaths = (st.teamDeaths && st.teamDeaths[team]) || 0;
    const kdRatio = (kills + 1) / (deaths + 1);
    const kdPoints = kdRatio * 35 + kills * 12 - deaths * 6;

    const holdTime = (st.turretHoldTime && st.turretHoldTime[team]) || 0;
    const holdPoints = holdTime * 0.45;

    const base = st.bases[team];
    const baseHpPct = base.maxHp > 0 ? (base.hp / base.maxHp) : 0;
    const baseArmorPct = base.maxArmor > 0 ? (base.armor / base.maxArmor) : 0;
    const basePoints = baseHpPct * 80 + baseArmorPct * 25;

    const teamPts = (st.ships || [])
      .filter(s => s && s.team === team)
      .reduce((a, s) => a + (Number.isFinite(s.points) ? s.points : 0), 0) + (Number.isFinite(base.points) ? base.points : 0);

    return {
      total: Math.round(kdPoints + holdPoints + basePoints + teamPts * 0.35),
      kdRatio: kdRatio.toFixed(2),
      holdTime: Math.round(holdTime),
      basePct: Math.round(baseHpPct * 100),
      teamPts,
      opp
    };
  }

  function recordResult(winnerTeam, customState = null) {
    if (!isBrowser) return;
    const st = customState || root.state;
    if (!st) return;
    const bC = computeTeamCompositeScore("blue", st);
    const rC = computeTeamCompositeScore("red", st);
    const p = root.getActivePlayerShip(st) || st.ships[0];
    if (!p) return;
    const myTeam = p.team || "blue";
    const didWin = winnerTeam === myTeam;
    if (root.updateProfileOnMatchEnd) {
      root.updateProfileOnMatchEnd(didWin);
    }
    const list = root.loadHist();
    list.push({
      win: didWin,
      bScore: bC.total,
      rScore: rC.total,
      kills: p.kills || 0,
      deaths: p.deaths || 0,
      min: Math.round((st.matchTime || 0) / 6) / 10,
      diff: root.settings.diff,
      d: Date.now()
    });
    while (list.length > 12) list.shift();
    root.saveHist(list);
  }

  function finishMatch(winnerTeam, reasonText, customState = null) {
    const st = customState || root.state;
    if (!st || st.gameOver) return;
    st.winnerTeam = winnerTeam;
    st.endReason = reasonText;
    st.gameOver = winnerTeam === "blue" ? "BLUE TEAM WINS!" : "RED TEAM WINS!";
    st.postMatchRemaining = root.POST_MATCH_MAX_SEC || 15;

    if (isBrowser && root.showMatchReportOverlay) {
      root.showMatchReportOverlay(winnerTeam, reasonText, st);
      try {
        recordResult(winnerTeam, st);
        if (root.drawHistoryChart) {
          root.drawHistoryChart(document.getElementById("chart-last"));
        }
      } catch (err) {
        root.showError(err && err.message ? err.message : String(err));
      }
    }
  }

  // ================= IDŐALARM ÉS BÍRÓI DÖNTÉS =================
  function updateTimeAlarm(dt, st) {
    const baseDur = st.baseDuration || root.BASE_MATCH_DURATION || 180;
    const nextMinuteSec = Math.max(baseDur, (Math.floor(st.matchTime / 60) + 1) * 60);
    const targetMark = st.matchTime < baseDur ? baseDur : nextMinuteSec;
    const rem = targetMark - st.matchTime;
    const wt = st.teamWipeTimer || { blue: 0, red: 0 };
    const wipeParts = [];
    if (wt.blue > 0) wipeParts.push(`BLUE WIPEOUT: ${Math.ceil(wt.blue)}s`);
    if (wt.red > 0) wipeParts.push(`RED WIPEOUT: ${Math.ceil(wt.red)}s`);
    const wipeMsg = wipeParts.join(" | ");

    if (wipeMsg) {
      st.timeAlarmText = wipeMsg;
      if (root.canPlayAlarmBeep()) {
        const p = root.getActivePlayerShip(st) || st.ships[0];
        if (p) root.playToneAt(p.x, p.y, 960, 520, 0.14, "sawtooth", 0.05, true);
      }
    } else if (rem > 0 && rem <= 15) {
      const minLabel = Math.round(targetMark / 60);
      st.timeAlarmText = `TIME ALARM: ${Math.ceil(rem)} s until the ${minLabel} minute mark!`;
      if (root.canPlayAlarmBeep()) {
        const p = root.getActivePlayerShip(st) || st.ships[0];
        if (p) root.playToneAt(p.x, p.y, 880, 620, 0.14, "triangle", 0.05, true);
      }
    } else {
      st.timeAlarmText = "";
    }
  }

  function updateTeamWipeCountdown(dt, st) {
    if (!st || st.gameOver || !Array.isArray(st.ships)) return false;
    st.teamWipeTimer = st.teamWipeTimer || { blue: 0, red: 0 };
    for (const team of ["blue", "red"]) {
      const teamShips = st.ships.filter(s => s && s.team === team);
      const aliveCount = teamShips.filter(s => (s.respawnTimer || 0) <= 0).length;
      if (teamShips.length > 0 && aliveCount === 0) {
        if (st.teamWipeTimer[team] <= 0) {
          st.teamWipeTimer[team] = 15.0;
        } else {
          st.teamWipeTimer[team] -= dt;
          if (st.teamWipeTimer[team] <= 0) {
            st.teamWipeTimer[team] = 0;
            const winner = team === "blue" ? "red" : "blue";
            finishMatch(winner, `${team === "blue" ? "Blue" : "Red"} team wiped out (no ship respawned within 15s)`, st);
            return true;
          }
        }
      } else {
        st.teamWipeTimer[team] = 0;
      }
    }
    return false;
  }

  function updateMatchTimerAndJudge(dt, customState = null) {
    const st = customState || root.state;
    if (!st) return;
    const maxDur = st.maxDuration || root.MAX_MATCH_DURATION || ((st.baseDuration || 180) + 120);

    st.matchTime += dt;
    if (updateTeamWipeCountdown(dt, st)) return;
    updateTimeAlarm(dt, st);

    for (const t of st.turrets) {
      if (t.owner === "blue" || t.owner === "red") {
        st.turretHoldTime[t.owner] += dt;
      }
    }

    st.historyCd -= dt;
    if (st.historyCd <= 0) {
      st.historyCd = 3.0;
      const bC = computeTeamCompositeScore("blue", st);
      const rC = computeTeamCompositeScore("red", st);
      if (st.history.length > 240) st.history.shift();
      st.history.push({
        t: Math.round(st.matchTime),
        bScore: bC.total,
        rScore: rC.total,
        bHp: bC.basePct,
        rHp: rC.basePct,
        bKills: st.teamKills.blue,
        rKills: st.teamKills.red
      });
    }

    if (st.matchTime >= st.nextJudgeTime) {
      const bC = computeTeamCompositeScore("blue", st);
      const rC = computeTeamCompositeScore("red", st);
      const diff = Math.abs(bC.total - rC.total);
      const closeThreshold = 28;

      if (diff <= closeThreshold && st.matchTime < maxDur) {
        st.targetDuration = Math.min(maxDur, st.nextJudgeTime + 60);
        st.nextJudgeTime += 60;
        st.judgeNote = `Judge: Too close (${diff} difference) — +1 min extension (until ${Math.round(st.nextJudgeTime / 60)}:00)`;
      } else {
        const winner = bC.total >= rC.total ? "blue" : "red";
        finishMatch(winner, `Judge's decision (Blue total: ${bC.total} vs Red total: ${rC.total})`, st);
      }
    }
  }

  // ================= SEBZÉSKEZELÉS (OBJEKTUMOK, TORNYOK, BÁZISOK, HAJÓK, KRAKEN) =================
  function damageNode(node, amount, attackerShip = null, isDeath = false, customState = null) {
    const st = customState || root.state;
    if (!st || !node || node.respawnTimer > 0) return;
    node.hp -= amount;
    node.dropCooldown = Math.max(0, (node.dropCooldown || 0) - amount);
    if (node.hp > 0) {
      if ((node.dropCooldown || 0) <= 0) {
        node.dropCooldown = 28;
        root.spawnPickups(node.x, node.y, 1, 5, 2, st);
      }
      return;
    }

    const matCount = isDeath ? root.randInt(2, 4) : root.randInt(1, 3);
    const perMat = Math.max(4, Math.round(node.rewardMat / matCount));
    const perPt = Math.max(2, Math.round(node.rewardPts / matCount));
    root.spawnPickups(node.x, node.y, matCount, perMat, perPt, st);
    root.spawnParticles(node.x, node.y, "#ffd43b", 14, true, st);
    root.playExplosionSoundAt(node.x, node.y, false);
    if (attackerShip) attackerShip.points += Math.max(4, Math.round(node.rewardPts * 0.4));
    // Azonnal a pályán kívülre helyezzük az új belépési pontra, hogy online se villanjon fel a régi helyén!
    root.placeNodeEnteringSystem(node);
    node.respawnTimer = 6.0;
    node.dropCooldown = 0;
  }

  function damageTurret(turret, amount, attackerShip = null, customState = null) {
    const st = customState || root.state;
    if (!st || !turret) return;
    turret.hp -= amount;
    turret.dropCooldown = Math.max(0, (turret.dropCooldown || 0) - amount);
    if (turret.hp > 0) {
      if ((turret.dropCooldown || 0) <= 0) {
        turret.dropCooldown = 65;
        root.spawnPickups(turret.x, turret.y, 1, 6, 3, st);
      }
      return;
    }
    root.spawnPickups(turret.x, turret.y, 3, 10, 6, st);
    root.spawnParticles(turret.x, turret.y, "#ffa94d", 18, true, st);
    root.playExplosionSoundAt(turret.x, turret.y, true);
    if (attackerShip) {
      attackerShip.points += 20;
      addShipCargo(attackerShip, 10);
    }
    turret.owner = null;
    turret.captureProgress = 0;
    turret.hp = turret.maxHp;
    turret.dropCooldown = 0;
  }

  function damageBase(base, amount, attackerShip = null, customState = null) {
    const st = customState || root.state;
    if (!st || !base || st.gameOver) return;
    // Támadás alatt (5.5 mp-ig) a bázis nem regenerálódik automatikusan, így mindig elpusztítható marad!
    base.underAttackTimer = 5.5;
    let rem = amount;
    if (base.armor > 0) {
      // A páncél a sebzés 55%-át nyeli el, a többi közvetlenül a bázis életerejét (HP) sebzi
      const absorbed = Math.min(base.armor, rem * 0.55);
      base.armor -= absorbed;
      rem -= absorbed;
    }
    base.hp -= rem;
    base.dropCooldown = Math.max(0, (base.dropCooldown || 0) - amount);
    if (base.hp > 0) {
      if ((base.dropCooldown || 0) <= 0) {
        base.dropCooldown = 140;
        root.spawnPickups(base.x, base.y, 1, 8, 4, st);
      }
      return;
    }
    base.hp = 0;
    root.spawnPickups(base.x, base.y, 6, 12, 8, st);
    root.spawnParticles(base.x, base.y, base.team === "blue" ? "#4dabf7" : "#ff6b6b", 30, true, st);
    root.playExplosionSoundAt(base.x, base.y, true);
    if (attackerShip) {
      attackerShip.points += 50;
      addShipCargo(attackerShip, 20);
    }

    const winnerTeam = base.team === "red" ? "blue" : "red";
    finishMatch(winnerTeam, "The enemy main base was destroyed", st);
  }

  function damageKraken(amount, attackerShip = null, customState = null) {
    const st = customState || root.state;
    const k = st && st.kraken;
    if (!k) return;
    k.hp = (k.hp || 0) - amount;
    if (k.hp > 0) return;
    root.spawnPickups(k.x, k.y, 8, 16, 12, st);
    root.spawnParticles(k.x, k.y, "#da77f2", 34, true, st);
    root.playExplosionSoundAt(k.x, k.y, true);
    if (attackerShip) {
      attackerShip.points += 60;
      addShipCargo(attackerShip, 20);
    }
    st.kraken = null;
  }

  function damageShip(ship, amount, attackerShip = null, customState = null) {
    const st = customState || root.state;
    if (!st || !ship || ship.respawnTimer > 0 || st.gameOver) return;
    ship.fogRevealT = 2.4; // Ha találat éri, rövid ideig látható lesz a ködben is!
    ship.fogStealthStandT = 0;
    ship.fogStealth = 0;
    if (ship.team === "blue") amount *= root.D().taken;
    if (ship.cloakT > 0) amount *= 0.5;
    let rem = amount;
    if (ship.shieldHp > 0) {
      const ab = Math.min(ship.shieldHp, rem);
      ship.shieldHp -= ab;
      rem -= ab;
      ship.shieldHit = 0.25;
      if (ship.shieldHp <= 0) {
        ship.shieldT = 0;
        root.spawnParticles(ship.x, ship.y, "#6fd6ff", 10, true, st);
      }
      if (rem <= 0) return;
    }
    if (ship.armor > 0) {
      const absorbed = Math.min(ship.armor, rem * 0.75);
      ship.armor -= absorbed;
      rem -= absorbed;
      ship.armorHit = 0.2;
    }
    ship.hp -= rem;
    ship.dropCooldown = Math.max(0, (ship.dropCooldown || 0) - amount);

    if (ship.hp > 0) {
      if ((ship.dropCooldown || 0) <= 0) {
        ship.dropCooldown = 35;
        root.spawnPickups(ship.x, ship.y, 1, 6, 3, st);
      }
      return;
    }

    ship.hp = 0;
    ship.deaths = (ship.deaths || 0) + 1;
    st.teamDeaths[ship.team] = (st.teamDeaths[ship.team] || 0) + 1;

    if (attackerShip && attackerShip.team !== ship.team) {
      attackerShip.kills = (attackerShip.kills || 0) + 1;
      st.teamKills[attackerShip.team] = (st.teamKills[attackerShip.team] || 0) + 1;
      attackerShip.points += 35;
      addShipCargo(attackerShip, 15);
    }

    ship.cloakT = 0;
    ship.fogStealthStandT = 0;
    ship.fogStealth = 0;
    ship.shieldT = 0;
    ship.shieldHp = 0;
    ship.dmgBoostT = 0;
    ship.helpT = 0;
    ship.respawnTimer = 5.0;
    ship.waitingForBuildMat = true;
    ship.dropCooldown = 0;
    ship.shipClass = "fighter";
    st.wrecks = st.wrecks || [];
    if (st.wrecks.length < 24) {
      st.wrecks.push({
        x: ship.x, y: ship.y,
        radius: ship.radius + 4,
        hp: 85, maxHp: 85,
        life: root.rand(12, 18), maxLife: 18,
        angle: ship.angle || 0,
        team: ship.team
      });
    }
    root.spawnPickups(ship.x, ship.y, 3, 10, 8, st);
    root.spawnParticles(ship.x, ship.y, ship.team === "blue" ? "#4dabf7" : "#ff6b6b", 22, true, st);
    root.playExplosionSoundAt(ship.x, ship.y, true);
  }

  // ================= FEGYVEREK (W1, W2: TWIN, SEEKER, BEAM) ÉS BÁNYÁSZAT =================
  function findNearestEnemyTarget(ship, maxRange, customState = null) {
    const st = customState || root.state;
    if (!st) return null;
    let best = null;
    let bestD = maxRange;
    for (const other of st.ships) {
      if (other.team !== ship.team && other.respawnTimer <= 0 && !isShipStealthed(other)) {
        const d = Math.hypot(other.x - ship.x, other.y - ship.y);
        if (d < bestD) { bestD = d; best = other; }
      }
    }
    if (st.kraken) {
      const d = Math.hypot(st.kraken.x - ship.x, st.kraken.y - ship.y);
      if (d < bestD) { bestD = d; best = st.kraken; }
    }
    for (const dr of st.drones) {
      if (dr.team !== ship.team && dr.hp > 0) {
        const d = Math.hypot(dr.x - ship.x, dr.y - ship.y);
        if (d < bestD) { bestD = d; best = dr; }
      }
    }
    return best;
  }

  function applyDamageToTargetAt(x, y, dmg, attackerShip, team, color, customState = null) {
    const st = customState || root.state;
    if (!st) return;
    root.spawnParticles(x, y, color || "#ffa94d", 14, true, st);
    root.playExplosionSoundAt(x, y, false);

    if (st.kraken && Math.hypot(st.kraken.x - x, st.kraken.y - y) < st.kraken.radius + 45) {
      damageKraken(dmg, attackerShip, st);
    }
    for (const s of st.ships) {
      if (s.team !== team && s.respawnTimer <= 0 && Math.hypot(s.x - x, s.y - y) < s.radius + 40) {
        damageShip(s, dmg, attackerShip, st);
      }
    }
    for (let di = st.drones.length - 1; di >= 0; di--) {
      const dr = st.drones[di];
      if (dr.team !== team && dr.hp > 0 && Math.hypot(dr.x - x, dr.y - y) < dr.radius + 35) {
        dr.hp -= dmg;
      }
    }
    for (const tKey of ["blue", "red"]) {
      if (tKey === team) continue;
      const b = st.bases[tKey];
      if (Math.hypot(b.x - x, b.y - y) < b.radius + 35) {
        damageBase(b, dmg, attackerShip, st);
      }
    }
    for (const t of st.turrets) {
      if (t.owner !== team && Math.hypot(t.x - x, t.y - y) < t.radius + 35) {
        damageTurret(t, dmg * 0.75, attackerShip, st);
      }
    }
    for (const n of st.nodes) {
      if (n.respawnTimer <= 0 && Math.hypot(n.x - x, n.y - y) < n.radius + 35) {
        damageNode(n, dmg, attackerShip, false, st);
      }
    }
  }

  function dmgMulFor(ship) {
    let m = ship.dmgBoostT > 0 ? ship.dmgMult : 1;
    if (ship.team === "red") m *= root.D().redDmg;
    return m;
  }

  function fireWeaponRaw1(ship, aimAngle, customState = null) {
    const st = customState || root.state;
    if (!st || !ship || ship.w1Cd > 0) return;
    const ef = root.getEnergyFireFactor(ship);
    const fuelSlow = 1;
    ship.energy = Math.max(0, ship.energy - (ship.energy > 0 ? root.w1EnergyCost(ship) : 0));
    ship.w1Cd = ((ship.w1Interval || 0.24) / fuelSlow) / ef.rateMult;

    const speed = 560;
    const life = ((ship.w1Range || 450) / speed) * root.rand(0.8, 1.2);
    if (st.projectiles.length < 360) {
      st.projectiles.push({
        ownerId: ship.id, team: ship.team, kind: "w1",
        x: ship.x + Math.cos(aimAngle) * (ship.radius + 6),
        y: ship.y + Math.sin(aimAngle) * (ship.radius + 6),
        vx: Math.cos(aimAngle) * speed, vy: Math.sin(aimAngle) * speed,
        dmg: ship.w1Dmg * fuelSlow * ef.dmgMult, life,
        aimAssist: (ship.levels && ship.levels.aimAssist) || 0,
        color: ship.team === "blue" ? "#74c0fc" : "#ff8787"
      });
    }
    root.playToneAt(ship.x, ship.y, 680, 260, 0.07, "square", 0.025);
    markDenseCloudShot(ship, aimAngle, ship.w1Range || 450, st);
  }

  function markDenseCloudShot(ship, aimAngle, range, st) {
    if (!st || !ship || !Array.isArray(st.foregroundClouds) || st.foregroundClouds.length === 0) return;
    const ex = ship.x + Math.cos(aimAngle) * range;
    const ey = ship.y + Math.sin(aimAngle) * range;
    const segLenSq = Math.max(1, (ex - ship.x) ** 2 + (ey - ship.y) ** 2);
    for (const cl of st.foregroundClouds) {
      if (!cl || getCloudDensityAt(cl.x, cl.y, st) < 0.55) continue;
      const t = root.clamp(((cl.x - ship.x) * (ex - ship.x) + (cl.y - ship.y) * (ey - ship.y)) / segLenSq, 0, 1);
      const px = ship.x + t * (ex - ship.x);
      const py = ship.y + t * (ey - ship.y);
      if (Math.hypot(cl.x - px, cl.y - py) < 260) {
        cl.factionCdUntil = cl.factionCdUntil || {};
        if ((cl.factionCdUntil[ship.team] || 0) <= (st.matchTime || 0)) {
          cl.factionCdUntil[ship.team] = (st.matchTime || 0) + root.rand(15, 30);
        }
      }
    }
  }

  function fireWeaponRaw2(ship, aimAngle, customState = null) {
    const st = customState || root.state;
    if (!st || !ship || ship.w2Cd > 0) return;
    const ef = root.getEnergyFireFactor(ship);
    const fuelSlow = 1;
    const w2Type = ship.w2Type || "twin";

    if (w2Type === "spark") {
      // Spark: megnövelt hatótáv, erősebb sebzés és 4 láncolási ugrás, lassítja a mozgást és a fegyvert is
      ship.energy = Math.max(0, ship.energy - (ship.energy > 0 ? 14 : 0));
      ship.w2Cd = ((0.92 * (root.SHIP_CLASSES[ship.shipClass]?.reloadMult || 1)) / fuelSlow) / ef.rateMult;
      const speed = 580;
      const life = (((ship.w2Range || 330) * 1.72) / speed) * root.rand(0.85, 1.15);
      if (st.projectiles.length < 360) {
        st.projectiles.push({
          ownerId: ship.id, team: ship.team, kind: "spark",
          x: ship.x + Math.cos(aimAngle) * (ship.radius + 7),
          y: ship.y + Math.sin(aimAngle) * (ship.radius + 7),
          vx: Math.cos(aimAngle) * speed, vy: Math.sin(aimAngle) * speed,
          dmg: ship.w2Dmg * 1.45 * fuelSlow * ef.dmgMult,
          life,
          chainLeft: 4,
          aimAssist: (ship.levels && ship.levels.aimAssist) || 0,
          color: "#66d9e8"
        });
      }
      root.playToneAt(ship.x, ship.y, 760, 420, 0.12, "triangle", 0.035);
      return;
    }

    if (w2Type === "seeker") {
      ship.energy = Math.max(0, ship.energy - (ship.energy > 0 ? 16 : 0));
      ship.w2Cd = ((1.15 * (root.SHIP_CLASSES[ship.shipClass]?.reloadMult || 1)) / fuelSlow) / ef.rateMult;
      const fuse = root.rand(1.0, 5.0) * root.rand(0.8, 1.2);
      const speed = 430;
      const sx = ship.x + Math.cos(aimAngle) * (ship.radius + 8);
      const sy = ship.y + Math.sin(aimAngle) * (ship.radius + 8);
      if (st.projectiles.length < 360) {
        st.projectiles.push({
          ownerId: ship.id, team: ship.team, kind: "seeker",
          x: sx, y: sy,
          vx: Math.cos(aimAngle) * speed, vy: Math.sin(aimAngle) * speed,
          dmg: ship.w2Dmg * 1.15 * fuelSlow * ef.dmgMult,
          life: fuse,
          homingTime: 1.6,
          color: "#ffa94d"
        });
      }
      root.playToneAt(ship.x, ship.y, 320, 520, 0.14, "sawtooth", 0.035);
      return;
    }

    if (w2Type === "beam") {
      ship.energy = Math.max(0, ship.energy - (ship.energy > 0 ? 24 : 0));
      ship.w2Cd = ((1.85 * (root.SHIP_CLASSES[ship.shipClass]?.reloadMult || 1)) / fuelSlow) / ef.rateMult;
      const range = (ship.w2Range || 330) * 1.55;
      // Emberi játékosoknál a lézersugár alapból 1. szintű célzásrásegítést kap
      const isHumanPilot = !ship.isAI || !!ship.controlledBy;
      const beamAssistLvl = Math.max(isHumanPilot ? 1 : 0, (ship.levels && ship.levels.aimAssist) || 0);
      if (beamAssistLvl > 0) {
        const maxCone = 0.24 + (beamAssistLvl - 1) * 0.05;
        let bestTgt = null, bestAngDiff = maxCone;
        const tryCand = (tx, ty) => {
          const d = Math.hypot(tx - ship.x, ty - ship.y);
          if (d > range + 20 || d < 10) return;
          const da = Math.atan2(Math.sin(Math.atan2(ty - ship.y, tx - ship.x) - aimAngle), Math.cos(Math.atan2(ty - ship.y, tx - ship.x) - aimAngle));
          if (Math.abs(da) < bestAngDiff) { bestAngDiff = Math.abs(da); bestTgt = da; }
        };
        for (const s of (st.ships || [])) {
          if (s && s.team !== ship.team && s.respawnTimer <= 0 && !isShipStealthed(s)) tryCand(s.x, s.y);
        }
        if (st.kraken) tryCand(st.kraken.x, st.kraken.y);
        for (const km of (st.krakenMinions || [])) {
          if (km && km.hp > 0) tryCand(km.x, km.y);
        }
        for (const tr of (st.turrets || [])) {
          if (tr && tr.owner !== ship.team) tryCand(tr.x, tr.y);
        }
        if (bestTgt !== null) {
          const maxPull = 0.16 + beamAssistLvl * 0.06;
          aimAngle += root.clamp(bestTgt, -maxPull, maxPull);
        }
      }
      const ex = ship.x + Math.cos(aimAngle) * range;
      const ey = ship.y + Math.sin(aimAngle) * range;
      const beamDmg = ship.w2Dmg * 1.9 * fuelSlow * ef.dmgMult;
      const beamColor = ship.team === "blue" ? "#66d9e8" : "#ff6b6b";

      st.beams.push({
        x1: ship.x + Math.cos(aimAngle) * (ship.radius + 6),
        y1: ship.y + Math.sin(aimAngle) * (ship.radius + 6),
        x2: ex, y2: ey,
        color: beamColor,
        life: 0.16,
        width: 6
      });
      root.playToneAt(ship.x, ship.y, 920, 210, 0.22, "sawtooth", 0.045);

      const segLenSq = Math.max(1, (ex - ship.x) ** 2 + (ey - ship.y) ** 2);
      const hitSeg = (tx, ty, rad) => {
        const t = root.clamp(((tx - ship.x) * (ex - ship.x) + (ty - ship.y) * (ey - ship.y)) / segLenSq, 0, 1);
        const px = ship.x + t * (ex - ship.x);
        const py = ship.y + t * (ey - ship.y);
        return Math.hypot(tx - px, ty - py) <= rad + 12;
      };

      const attacker = st.ships.find(s => s.id === ship.id) || ship;
      if (st.kraken && hitSeg(st.kraken.x, st.kraken.y, st.kraken.radius)) {
        const kx = st.kraken.x, ky = st.kraken.y;
        damageKraken(beamDmg, attacker, st);
        root.spawnParticles(kx, ky, beamColor, 8, false, st);
      }
      for (const s of st.ships) {
        if (s.team !== ship.team && s.respawnTimer <= 0 && hitSeg(s.x, s.y, s.radius)) {
          damageShip(s, beamDmg, attacker, st);
          root.spawnParticles(s.x, s.y, beamColor, 8, false, st);
        }
      }
      for (let di = st.drones.length - 1; di >= 0; di--) {
        const dr = st.drones[di];
        if (dr.team !== ship.team && dr.hp > 0 && hitSeg(dr.x, dr.y, dr.radius)) {
          dr.hp -= beamDmg;
          root.spawnParticles(dr.x, dr.y, beamColor, 6, false, st);
        }
      }
      for (const tKey of ["blue", "red"]) {
        if (tKey === ship.team) continue;
        const b = st.bases[tKey];
        if (hitSeg(b.x, b.y, b.radius)) {
          damageBase(b, beamDmg, attacker, st);
          root.spawnParticles(b.x, b.y, beamColor, 8, false, st);
        }
      }
      for (const t of st.turrets) {
        if (t.owner !== ship.team && hitSeg(t.x, t.y, t.radius)) {
          damageTurret(t, beamDmg * 0.8, attacker, st);
          root.spawnParticles(t.x, t.y, beamColor, 7, false, st);
        }
      }
      for (const n of st.nodes) {
        if (n.respawnTimer <= 0 && hitSeg(n.x, n.y, n.radius)) {
          damageNode(n, beamDmg, attacker, false, st);
          root.spawnParticles(n.x, n.y, "#ffd43b", 6, false, st);
        }
      }
      return;
    }

    ship.energy = Math.max(0, ship.energy - (ship.energy > 0 ? 12 : 0));
    ship.w2Cd = ((ship.w2Interval || 0.75) / fuelSlow) / ef.rateMult;

    for (const spread of [-0.08, 0.08]) {
      if (st.projectiles.length >= 360) break;
      const a = aimAngle + spread;
      const speed = 440;
      const life = ((ship.w2Range || 330) / speed) * root.rand(0.8, 1.2);
      st.projectiles.push({
        ownerId: ship.id, team: ship.team, kind: "w2",
        x: ship.x + Math.cos(a) * (ship.radius + 8),
        y: ship.y + Math.sin(a) * (ship.radius + 8),
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        dmg: ship.w2Dmg * fuelSlow * ef.dmgMult, life,
        aimAssist: (ship.levels && ship.levels.aimAssist) || 0,
        color: ship.team === "blue" ? "#a5d8ff" : "#ffa8a8"
      });
    }
    root.playToneAt(ship.x, ship.y, 380, 140, 0.14, "sawtooth", 0.035);
  }

  function fireWeapon1(ship, a, customState = null) {
    const m = dmgMulFor(ship);
    if (m !== 1) {
      const o = ship.w1Dmg;
      ship.w1Dmg = o * m;
      try { return fireWeaponRaw1(ship, a, customState); } finally { ship.w1Dmg = o; }
    }
    return fireWeaponRaw1(ship, a, customState);
  }

  function fireWeapon2(ship, a, customState = null) {
    const m = dmgMulFor(ship);
    if (m !== 1) {
      const o = ship.w2Dmg;
      ship.w2Dmg = o * m;
      try { return fireWeaponRaw2(ship, a, customState); } finally { ship.w2Dmg = o; }
    }
    return fireWeaponRaw2(ship, a, customState);
  }

  function autoMineNearby(ship, dt, customState = null) {
    const st = customState || root.state;
    if (!st) return false;
    const slow = ship.energy <= 0.5 ? 0.5 : 1;
    let best = null, bestD = ship.miningRange || 190;
    for (const n of st.nodes) {
      if (n.respawnTimer > 0) continue;
      const d = Math.hypot(n.x - ship.x, n.y - ship.y);
      if (d < bestD) { bestD = d; best = n; }
    }
    if (!best) return false;
    ship.miningBeamTarget = best;
    const dps = (ship.miningDps || 38) * slow;
    if (st.beams.length < 180) {
      st.beams.push({
        x1: ship.x, y1: ship.y, x2: best.x, y2: best.y,
        color: best.type === "container" ? "#ffd43b" : (best.type === "wreck" ? "#63e6be" : "#74c0fc"),
        life: 0.06
      });
    }
    if (isBrowser && Math.random() < dt * 4.5) {
      root.playToneAt(best.x, best.y, 210, 290, 0.05, "sine", 0.015);
    }
    damageNode(best, dps * dt, ship, false, st);
    return true;
  }

  // ================= CSAPAT EGYENSÚLY, KRAKEN, BÁZISOK, DRÓNOK ÉS AI =================
  function updateTeamBalance(dt, st) {
    st.balanceCd -= dt;
    if (st.balanceCd > 0) return;
    st.balanceCd = 3.0;

    const bC = computeTeamCompositeScore("blue", st);
    const rC = computeTeamCompositeScore("red", st);
    const diff = bC.total - rC.total;

    if (Math.abs(diff) > 25) {
      const trailingTeam = diff > 0 ? "red" : "blue";
      const trailBase = st.bases[trailingTeam];
      trailBase.materials = Math.min(trailBase.maxStorage, trailBase.materials + 10);
      trailBase.buildMaterials = Math.min(trailBase.maxStorage, trailBase.buildMaterials + 8);
      trailBase.energy = Math.min(trailBase.maxEnergy, trailBase.energy + 12);
      trailBase.fuel = Math.min(trailBase.maxFuel, trailBase.fuel + 10);
      for (const s of st.ships) {
        if (s.team === trailingTeam && s.respawnTimer <= 0) {
          s.points += 2;
          s.energy = Math.min(s.maxEnergy, s.energy + 4);
        }
      }
    }
  }

  function updateKraken(dt, st) {
    const HALF = root.HALF || 2200;
    if (!st.kraken) {
      st.krakenSpawnCd -= dt;
      if (st.krakenSpawnCd <= 0) {
        root.spawnKraken(st);
        st.krakenSpawnCd = root.rand(38, 60);
      }
      return;
    }

    const k = st.kraken;
    k.tentaclePhase += dt * 4.2;
    k.attackCd = Math.max(0, (k.attackCd || 0) - dt);
    k.aiTimer = (k.aiTimer || 0) - dt;

    let nearestObj = null, bestD = 720;
    for (const s of st.ships) {
      if (s.respawnTimer <= 0) {
        const d = root.dist(k, s);
        if (d < bestD) { bestD = d; nearestObj = s; }
      }
    }
    if (!nearestObj) {
      for (const dr of st.drones) {
        if (dr.hp > 0) {
          const d = root.dist(k, dr);
          if (d < bestD) { bestD = d; nearestObj = dr; }
        }
      }
    }
    if (!nearestObj) {
      for (const t of st.turrets) {
        const d = root.dist(k, t);
        if (d < bestD) { bestD = d; nearestObj = t; }
      }
    }
    if (!nearestObj) {
      for (const b of [st.bases.blue, st.bases.red]) {
        const d = root.dist(k, b);
        if (d < bestD) { bestD = d; nearestObj = b; }
      }
    }

    if (k.aiTimer <= 0) {
      k.aiTimer = root.rand(0.9, 1.8);
      k.targetPos = nearestObj ? { x: nearestObj.x, y: nearestObj.y } : { x: root.rand(-1100, 1100), y: root.rand(-850, 850) };
    }

    const tx = k.targetPos ? k.targetPos.x : 0;
    const ty = k.targetPos ? k.targetPos.y : 0;
    const dx = tx - k.x, dy = ty - k.y, dToTarget = Math.hypot(dx, dy);

    // Kraken néha megállhat, de maximum 3 másodpercig
    if ((k.pauseT || 0) > 0) {
      k.pauseT = Math.max(0, k.pauseT - dt);
    } else if (Math.random() < 0.004 * Math.max(1, dt * 60)) {
      k.pauseT = root.rand(0.8, 3.0);
    }

    if ((k.pauseT || 0) <= 0 && dToTarget > 60) {
      k.vx = (k.vx || 0) + (dx / dToTarget) * 65 * dt;
      k.vy = (k.vy || 0) + (dy / dToTarget) * 65 * dt;
    }
    k.vx = (k.vx || 0) * Math.pow(0.25, dt);
    k.vy = (k.vy || 0) * Math.pow(0.25, dt);
    const spd = Math.hypot(k.vx, k.vy);
    if (spd < 12) {
      k.stopT = (k.stopT || 0) + dt;
      if (k.stopT >= 3.0) {
        k.pauseT = 0;
        k.stopT = 0;
        k.aiTimer = 0;
        k.targetPos = { x: root.clamp(k.x + root.rand(-550, 550), -HALF + 120, HALF - 120), y: root.clamp(k.y + root.rand(-550, 550), -HALF + 120, HALF - 120) };
        const nAng = Math.atan2(k.targetPos.y - k.y, k.targetPos.x - k.x);
        k.vx += Math.cos(nAng) * 55;
        k.vy += Math.sin(nAng) * 55;
      }
    } else {
      k.stopT = 0;
    }
    // A Kraken sokkal lassabb legyen, mint az űrhajók kezdeti sebessége
    const spdAfter = Math.hypot(k.vx, k.vy);
    if (spdAfter > 88) { k.vx = (k.vx / spdAfter) * 88; k.vy = (k.vy / spdAfter) * 88; }
    k.x = root.clamp(k.x + k.vx * dt, -HALF + 60, HALF - 60);
    k.y = root.clamp(k.y + k.vy * dt, -HALF + 60, HALF - 60);

    if (k.attackCd <= 0) {
      k.attackCd = 1.15;
      root.playToneAt(k.x, k.y, 175, 85, 0.18, "sawtooth", 0.032, false, 2000);
      for (const s of st.ships) {
        if (s.respawnTimer <= 0 && root.dist(k, s) < 340 && st.projectiles.length < 360) {
          const ang = Math.atan2(s.y - k.y, s.x - k.x);
          st.projectiles.push({
            ownerId: "kraken", team: "kraken", kind: "kraken",
            x: k.x + Math.cos(ang) * (k.radius + 8), y: k.y + Math.sin(ang) * (k.radius + 8),
            vx: Math.cos(ang) * 390, vy: Math.sin(ang) * 390,
            dmg: 22, life: 1.0, color: "#da77f2"
          });
        }
      }
      for (const dr of st.drones) {
        if (dr.hp > 0 && root.dist(k, dr) < 220) {
          dr.hp -= 16;
          if (st.beams.length < 180) {
            st.beams.push({ x1: k.x, y1: k.y, x2: dr.x, y2: dr.y, color: "#da77f2", life: 0.12 });
          }
        }
      }
      for (const t of st.turrets) {
        if (root.dist(k, t) < 260) {
          damageTurret(t, 14, null, st);
          if (st.beams.length < 180) {
            st.beams.push({ x1: k.x, y1: k.y, x2: t.x, y2: t.y, color: "#da77f2", life: 0.12 });
          }
        }
      }
      for (const b of [st.bases.blue, st.bases.red]) {
        if (root.dist(k, b) < 320) {
          damageBase(b, 16, null, st);
          if (st.beams.length < 180) {
            st.beams.push({ x1: k.x, y1: k.y, x2: b.x, y2: b.y, color: "#da77f2", life: 0.14 });
          }
        }
      }
    }
  }

  function updateAI(ship, dt, st) {
    initAiProfile(ship);
    const dCfg = root.D ? root.D() : { aiRate: 1, aiSkip: 0.35 };
    const dSkill = (dCfg.aiSkip || 0.35) >= 0.5 ? 0.72 : ((dCfg.aiSkip || 0.35) <= 0.2 ? 1.35 : 1.0);
    ship.aiTimer -= dt;
    const enemyTeam = ship.team === "blue" ? "red" : "blue";
    const ownBase = st.bases[ship.team];
    const enemyBase = st.bases[enemyTeam];

    if (!ship.aiTactic) {
      ship.aiTactic = {
        aggro: root.randInt(-2, 3),
        mine: root.randInt(-2, 3),
        turret: root.randInt(-2, 3),
        rangeOff: root.rand(-36, 42),
        risk: root.randInt(-1, 2)
      };
    }

    ship.aiHideCd = Math.max(0, (ship.aiHideCd || 0) - dt);
    ship.aiRecallTryCd = Math.max(0, (ship.aiRecallTryCd || 0) - dt);
    ship.aiBorderReturnT = Math.max(0, (ship.aiBorderReturnT || 0) - dt);
    if ((ship.aiHideT || 0) > 0) ship.aiHideT = Math.max(0, ship.aiHideT - dt);
    if (Math.random() < 0.008) ship.aiStrafeDir = -(ship.aiStrafeDir || 1);

    const HX_B = Math.max(200, root.HALF_X || 4400);
    const HY_B = Math.max(200, root.HALF_Y || 2600);
    const isInsideSafeBorder = (px, py, margin = 130) => {
      const rx = Math.max(100, HX_B - margin);
      const ry = Math.max(100, HY_B - margin);
      return ((px * px) / (rx * rx) + (py * py) / (ry * ry)) <= 1;
    };

    // Ha az AI hozzáér a pálya határához, hagyja abba amit csinál, forduljon vissza a középpont felé, majd új feladatot választ
    if (!isInsideSafeBorder(ship.x, ship.y, 75)) {
      ship.aiTarget = null;
      ship.aiRecallSpot = null;
      ship.aiHideT = 0;
      ship.aiBorderReturnT = root.rand(1.2, 1.9);
      ship.aiTimer = 0.6;
    }

    st.teamRecallCd = st.teamRecallCd || { blue: 0, red: 0 };
    if (st.teamRecallCd[ship.team] > 0) st.teamRecallCd[ship.team] = Math.max(0, st.teamRecallCd[ship.team] - dt * 0.25);

    const distToOwnBase = root.dist(ship, ownBase);
    const nearOwnBase = distToOwnBase < ownBase.radius + 175;
    const baseUnderAttack = (ownBase.underAttackTimer || 0) > 0;
    const baseLowMat = ownBase.materials < ownBase.maxStorage * 0.50 || (ownBase.noMatAlertTimer || 0) > 0;
    // Ha a bázisnak kevés az anyaga (<50%), legalább 1-2 AI hajó (köztük a Szállító) 100%-os beszállítással bányászik/szállít a bázisnak
    const teamAiList = (st.ships || []).filter(o => o && o.team === ship.team && o.respawnTimer <= 0 && !((o.isPlayer || !!o.controlledBy) && !o.idleAiControlled));
    const isSupplyHelper = baseLowMat && (ship.shipClass === "carrier" || teamAiList.indexOf(ship) < 2);
    if (isSupplyHelper) ship.baseTaxPct = 100;
    else if (ship.shipClass === "carrier") ship.baseTaxPct = 100;

    const lowHp = ship.hp < ship.maxHp * 0.36 || ship.armor < ship.maxArmor * 0.22;
    const lowFuel = ship.fuel < ship.maxFuel * 0.25;
    const fullCargo = ship.cargo >= ship.maxCargo * (isSupplyHelper || ship.shipClass === "carrier" ? 0.78 : 0.88);
    const needsRefill = lowHp || lowFuel || fullCargo || (baseUnderAttack && distToOwnBase > 750);
    const stillRefillingAtBase = nearOwnBase && (
      ship.hp < ship.maxHp * 0.90 ||
      ship.armor < ship.maxArmor * 0.90 ||
      ship.fuel < ship.maxFuel * 0.90 ||
      ship.energy < ship.maxEnergy * 0.90
    );

    // Alacsony üzemanyag esetén közeli bolygó vagy baráti anyahajó keresése (ha nem sérült súlyosan)
    let refuelSpot = null;
    if (lowFuel && !lowHp && !nearOwnBase) {
      let bestFuelD = 1550;
      for (const pl of (st.planets || [])) {
        if (pl && isInsideSafeBorder(pl.x, pl.y, 120)) {
          const pd = root.dist(ship, pl);
          if (pd < bestFuelD) { bestFuelD = pd; refuelSpot = { x: pl.x, y: pl.y, ref: pl }; }
        }
      }
      for (const ally of (st.ships || [])) {
        if (ally && ally !== ship && ally.team === ship.team && ally.respawnTimer <= 0 && ally.shipClass === "battleship") {
          const ad = root.dist(ship, ally);
          if (ad < bestFuelD) { bestFuelD = ad; refuelSpot = { x: ally.x, y: ally.y, ref: ally }; }
        }
      }
    }

    const isSafeRecallSpot = (px, py) => {
      if (st.star && Math.hypot(px - st.star.x, py - st.star.y) < st.star.radius + 450) return false;
      if (enemyBase && Math.hypot(px - enemyBase.x, py - enemyBase.y) < enemyBase.radius + 750) return false;
      for (const o of (st.ships || [])) {
        if (!o || o === ship || o.respawnTimer > 0) continue;
        const dO = Math.hypot(px - o.x, py - o.y);
        if (o.team === enemyTeam && dO < 650) return false;
        if (dO < 220) return false;
      }
      if (Math.hypot(px, py) < 750 && Math.random() >= 0.15) return false;
      return true;
    };

    // 1. BIZTONSÁGOS HAZAPORTÁLÁS (kevés életnél, alacsony üzemanyagnál vagy tele szállítónál félreeső helyről)
    if (needsRefill && !nearOwnBase && distToOwnBase > 1200 && (ship.recallCd || 0) <= 0 && (ship.recallChannelT || 0) <= 0 && ship.aiRecallTryCd <= 0) {
      const recallChance = (lowHp || lowFuel || (ship.shipClass === "carrier" && fullCargo)) ? 0.52 : 0.24;
      if ((st.teamRecallCd[ship.team] || 0) <= 0 && Math.random() < recallChance) {
        if (!ship.aiRecallSpot) {
          const HX = root.HALF_X || 4400, HY = root.HALF_Y || 2600;
          for (let k = 0; k < 10; k++) {
            const ang = Math.atan2(ownBase.y - ship.y, ownBase.x - ship.x) + root.rand(-1.3, 1.3);
            const sx = root.clamp(ship.x + Math.cos(ang) * root.rand(260, 520), -HX * 0.86, HX * 0.86);
            const sy = root.clamp(ship.y + Math.sin(ang) * root.rand(260, 520), -HY * 0.86, HY * 0.86);
            if (isSafeRecallSpot(sx, sy)) {
              ship.aiRecallSpot = { x: sx, y: sy };
              break;
            }
          }
          if (!ship.aiRecallSpot) ship.aiRecallTryCd = root.rand(8, 15);
        }
      } else {
        ship.aiRecallTryCd = root.rand(7, 13);
      }
    } else if (!needsRefill && (ship.recallChannelT || 0) <= 0) {
      ship.aiRecallSpot = null;
    }

    if ((ship.recallChannelT || 0) > 0) {
      ship.aiTarget = { x: ownBase.x, y: ownBase.y, mode: "recall_wait" };
    } else if (ship.aiRecallSpot && needsRefill && !nearOwnBase && (ship.recallCd || 0) <= 0) {
      ship.aiTarget = { x: ship.aiRecallSpot.x, y: ship.aiRecallSpot.y, mode: "recall_seek" };
      if (Math.hypot(ship.aiRecallSpot.x - ship.x, ship.aiRecallSpot.y - ship.y) < 70) {
        if (isSafeRecallSpot(ship.x, ship.y)) {
          startHomeRecall(ship, st);
          st.teamRecallCd[ship.team] = root.rand(18, 28);
          ship.aiRecallSpot = null;
        } else {
          ship.aiRecallSpot = null;
          ship.aiRecallTryCd = root.rand(14, 24);
        }
      }
    } else if (refuelSpot) {
      ship.aiTarget = { x: refuelSpot.x, y: refuelSpot.y, mode: "refuel_spot", ref: refuelSpot.ref };
    } else if (needsRefill || stillRefillingAtBase) {
      ship.aiHideT = 0;
      if (!ship.baseDockSpot || Math.hypot(ship.baseDockSpot.x - ownBase.x, ship.baseDockSpot.y - ownBase.y) > ownBase.radius + ship.radius + 130) {
        let picked = null;
        for (let k = 0; k < 12; k++) {
          const ang = root.rand(0, Math.PI * 2);
          const distB = ownBase.radius + ship.radius + root.rand(48, 96);
          const tx = ownBase.x + Math.cos(ang) * distB;
          const ty = ownBase.y + Math.sin(ang) * distB;
          if (root.portalSpotFree(tx, ty, ship.radius + 14, ship, st)) {
            picked = { x: tx, y: ty };
            break;
          }
        }
        ship.baseDockSpot = picked || {
          x: ownBase.x + Math.cos(ship.angle + Math.PI) * (ownBase.radius + ship.radius + 68),
          y: ownBase.y + Math.sin(ship.angle + Math.PI) * (ownBase.radius + ship.radius + 68)
        };
      }
      ship.aiTarget = { x: ship.baseDockSpot.x, y: ship.baseDockSpot.y, mode: "base_dock" };
    } else if (ship.aiTimer <= 0) {
      ship.baseDockSpot = null;
      ship.aiTimer = root.rand(0.24, 0.55) * (dSkill < 0.9 ? 1.35 : (dSkill > 1.1 ? 0.72 : 1.0));

      // 2. TAKTIKAI CÉLPONTVÁLASZTÁS (Kraken, ellenség, torony, bányászat, konvoj, köd-rejtőzés, falka)
      let bestEnemy = null, bestScore = 99999;
      const visBase = Math.max(580, (ship.w1Range || 450) + 210);
      for (const other of (st.ships || [])) {
        if (!other || other.team !== enemyTeam || other.respawnTimer > 0 || isShipStealthed(other)) continue;
        if (!isInsideSafeBorder(other.x, other.y, 90)) continue;
        const dE = root.dist(ship, other);
        const clD = (other.fogRevealT || 0) > 0 ? 0 : getCloudDensityAt(other.x, other.y, st);
        const effVis = visBase * (1 - clD * 0.78);
        if (dE < effVis) {
          const hpFrac = other.hp / Math.max(1, other.maxHp);
          const score = dE * (0.65 + 0.55 * hpFrac);
          if (score < bestScore) { bestScore = score; bestEnemy = other; }
        }
      }

      const nearPickup = (st.pickups || []).find(pk => pk && isInsideSafeBorder(pk.x, pk.y, 170) && Math.hypot(pk.x - ship.x, pk.y - ship.y) < 340);
      const nearMinion = (st.krakenMinions || []).find(km => km && km.hp > 0 && isInsideSafeBorder(km.x, km.y, 100) && root.dist(ship, km) < 460);

      const tac = ship.aiTactic || { aggro: 0, mine: 0, turret: 0, rangeOff: 0, risk: 0 };
      const rolePlay = Math.random() < 0.50;

      if (isSupplyHelper && !bestEnemy) {
        // Bázis anyagellátó mód: toronyból szállítás (carrier) vagy közeli aszteroida bányászat 100%-os leadással
        const richTurret = ship.shipClass === "carrier"
          ? (st.turrets || []).find(tr => tr && tr.owner === ship.team && (tr.cargo || 0) >= 6)
          : null;
        if (richTurret && ship.cargo < ship.maxCargo * 0.85) {
          ship.aiTarget = { x: richTurret.x, y: richTurret.y, mode: "turret_pickup", ref: richTurret };
        } else if (nearPickup && ship.cargo < ship.maxCargo * 0.90) {
          ship.aiTarget = { x: nearPickup.x, y: nearPickup.y, mode: "pickup", ref: nearPickup };
        } else {
          let bestSupNode = null, bestSupD = 1800;
          for (const n of (st.nodes || [])) {
            if (n && n.respawnTimer <= 0 && isInsideSafeBorder(n.x, n.y, 200)) {
              const nd2 = root.dist(ship, n);
              if (nd2 < bestSupD) { bestSupD = nd2; bestSupNode = n; }
            }
          }
          if (bestSupNode) ship.aiTarget = { x: bestSupNode.x, y: bestSupNode.y, mode: "mine", ref: bestSupNode };
        }
      } else if (ship.shipClass === "carrier" && ship.cargo < ship.maxCargo * 0.85 && (rolePlay || !bestEnemy)) {
        const richTurret = (st.turrets || []).find(tr => tr && tr.owner === ship.team && (tr.cargo || 0) >= 6);
        if (richTurret) {
          ship.aiTarget = { x: richTurret.x, y: richTurret.y, mode: "turret_pickup", ref: richTurret };
        }
      } else if (rolePlay && ship.shipClass === "tank" && !bestEnemy) {
        // Tank: torony vagy saját bázis közeli védelme/foglalása
        const defTurret = (st.turrets || []).find(tr => tr && tr.owner !== ship.team && root.dist(ship, tr) < 1600);
        if (defTurret) ship.aiTarget = { x: defTurret.x, y: defTurret.y, mode: "turret", ref: defTurret };
      } else if (rolePlay && ship.shipClass === "cruiser" && !bestEnemy) {
        // Cirkáló: lőtorony-foglalás előnyben
        const capTurret = (st.turrets || []).find(tr => tr && tr.owner !== ship.team && root.dist(ship, tr) < 1900);
        if (capTurret) ship.aiTarget = { x: capTurret.x, y: capTurret.y, mode: "turret", ref: capTurret };
      } else if (rolePlay && ship.shipClass === "fighter" && bestEnemy) {
        ship.aiTarget = { x: bestEnemy.x, y: bestEnemy.y, mode: "fight", ref: bestEnemy };
      } else if (rolePlay && ship.shipClass === "battleship") {
        // Anyahajó: harc vagy közepes távú bázis/torony támogatás
        if (bestEnemy) ship.aiTarget = { x: bestEnemy.x, y: bestEnemy.y, mode: "fight", ref: bestEnemy };
      }

      if (ship.aiTarget && (ship.aiTarget.mode === "turret_pickup" || (isSupplyHelper && (ship.aiTarget.mode === "mine" || ship.aiTarget.mode === "pickup")))) {
        // Tartja az ellátó / szállító célt
      } else if (bestEnemy && (tac.aggro >= -1 || Math.random() < 0.72)) {
        ship.aiHideT = 0;
        ship.aiTarget = { x: bestEnemy.x, y: bestEnemy.y, mode: "fight", ref: bestEnemy };
      } else if (nearMinion) {
        ship.aiTarget = { x: nearMinion.x, y: nearMinion.y, mode: "minion", ref: nearMinion };
      } else if (st.kraken && isInsideSafeBorder(st.kraken.x, st.kraken.y, 90) && root.dist(ship, st.kraken) < 660 && Math.random() < 0.75) {
        ship.aiTarget = { x: st.kraken.x, y: st.kraken.y, mode: "kraken" };
      } else if ((ship.aiHideT || 0) > 0 && ship.aiTarget && ship.aiTarget.mode === "hide_fog") {
        // Rejtőzés folytatása a ködben (5-10 mp)
      } else if (ship.aiHideCd <= 0 && Math.random() < 0.08 && Array.isArray(st.foregroundClouds) && st.foregroundClouds.length > 0) {
        const denseCl = st.foregroundClouds.find(cl => cl && isInsideSafeBorder(cl.x, cl.y, 200) && root.dist(ship, cl) < 950 && getCloudDensityAt(cl.x, cl.y, st) >= 0.55);
        if (denseCl) {
          ship.aiHideT = root.rand(5, 10);
          ship.aiHideCd = root.rand(26, 46);
          ship.aiTarget = { x: denseCl.x + root.rand(-70, 70), y: denseCl.y + root.rand(-70, 70), mode: "hide_fog" };
        }
      } else if (nearPickup && ship.cargo < ship.maxCargo * 0.92) {
        ship.aiTarget = { x: nearPickup.x, y: nearPickup.y, mode: "pickup", ref: nearPickup };
      } else if (Array.isArray(st.convoys) && st.convoys.length > 0 && Math.random() < 0.25) {
        const nearCv = st.convoys.find(cv => cv && cv.hp > 0 && isInsideSafeBorder(cv.x, cv.y, 130) && root.dist(ship, cv) < 780);
        if (nearCv) {
          const isHostileCv = !!(nearCv.warWith && nearCv.warWith[ship.team]);
          ship.aiTarget = { x: nearCv.x, y: nearCv.y, mode: isHostileCv ? "convoy_atk" : "convoy_def", ref: nearCv };
        }
      }

      if (!ship.aiTarget || !["fight", "minion", "kraken", "hide_fog", "pickup", "convoy_atk", "convoy_def"].includes(ship.aiTarget.mode)) {
        // Lőtorony-foglalás (közelről vagy ha már van elég nyersanyaga)
        let bestTurret = null, bestTd = 1750;
        for (const tr of (st.turrets || [])) {
          if (tr && tr.owner !== ship.team) {
            const td = root.dist(ship, tr);
            if (td < bestTd) { bestTd = td; bestTurret = tr; }
          }
        }
        if (bestTurret && (bestTd < 850 || ship.cargo >= ship.maxCargo * 0.45 || Math.random() < 0.35)) {
          ship.aiTarget = { x: bestTurret.x, y: bestTurret.y, mode: "turret", ref: bestTurret };
        } else if (ship.cargo < ship.maxCargo * (ship.aiMineGoal || 0.7)) {
          // Bányászat: legközelebbi biztonságos aszteroida/roncs/konténer (határ közelében NEM bányászik)
          let bestNode = null, bestNd = 1250;
          for (const n of (st.nodes || [])) {
            if (n && n.respawnTimer <= 0 && isInsideSafeBorder(n.x, n.y, 210)) {
              const nd2 = root.dist(ship, n);
              if (nd2 < bestNd) { bestNd = nd2; bestNode = n; }
            }
          }
          if (bestNode) {
            ship.aiTarget = { x: bestNode.x, y: bestNode.y, mode: "mine", ref: bestNode };
          } else {
            ship.aiTarget = bestTurret
              ? { x: bestTurret.x, y: bestTurret.y, mode: "turret", ref: bestTurret }
              : { x: enemyBase.x, y: enemyBase.y, mode: "base" };
          }
        } else {
          // Csatlakozás frakciótársakhoz (falkás támadás) vagy ellenséges bázis / torony támadása
          st.packTargets = st.packTargets || {};
          if (!st.packTargets[ship.team] || Math.random() < 0.05) {
            const packCand = (st.ships || []).find(o => o && o.team === enemyTeam && o.respawnTimer <= 0);
            st.packTargets[ship.team] = { ref: packCand || bestTurret || enemyBase };
          }
          const pk = st.packTargets[ship.team];
          if (pk && pk.ref && Math.random() < 0.55) {
            const isShipRef = !!(pk.ref.team && pk.ref.id);
            ship.aiTarget = { x: pk.ref.x, y: pk.ref.y, mode: isShipRef ? "fight" : (pk.ref.owner !== undefined ? "turret" : "base"), ref: pk.ref };
          } else if (bestTurret) {
            ship.aiTarget = { x: bestTurret.x, y: bestTurret.y, mode: "turret", ref: bestTurret };
          } else {
            ship.aiTarget = { x: enemyBase.x, y: enemyBase.y, mode: "base" };
          }
        }
      }
    }

    // 3. VÉLETLENSZERŰ FEJLESZTÉS, FEGYVER- ÉS HAJÓOSZTÁLY-VÁLTÁS (nehézségi szinttől függő tempóban)
    const upgChance = dSkill > 1.1 ? 0.11 : (dSkill < 0.9 ? 0.035 : 0.065);
    if (Math.random() < upgChance) {
      const keysArr = root.SHIP_UPGRADE_DEFS.map(u => u.key);
      const rU = Math.random();
      const pickKey = rU < 0.45 ? ship.aiSpec : (rU < 0.75 ? ship.aiSpec2 : keysArr[root.randInt(0, keysArr.length - 1)]);
      buyShipUpgrade(pickKey, ship, st);
    }
    if (!ship.aiW2Init) {
      ship.aiW2Init = true;
      ship.w2Type = ship.aiPrefW2 || "twin";
    }
    if (nearOwnBase && ship.aiPrefClass && ship.shipClass !== ship.aiPrefClass && Math.random() < 0.03) {
      switchShipClass(ship, ship.aiPrefClass, st);
    }

    // 4. CÉLPONT KÖVETÉS ÉS ÉRVÉNYESSÉG ELLENŐRZÉS
    const t = ship.aiTarget || { x: enemyBase.x, y: enemyBase.y, mode: "base" };
    if (t.mode === "kraken") {
      if (!st.kraken) t.mode = "base";
      else { t.x = st.kraken.x; t.y = st.kraken.y; }
    } else if (t.mode === "minion") {
      if (!t.ref || (t.ref.hp || 0) <= 0 || !(st.krakenMinions || []).includes(t.ref)) {
        t.mode = "base"; t.ref = null;
      } else { t.x = t.ref.x; t.y = t.ref.y; }
    } else if (t.mode === "convoy_atk" || t.mode === "convoy_def") {
      if (!t.ref || (t.ref.hp || 0) <= 0 || !(st.convoys || []).includes(t.ref)) {
        t.mode = "base"; t.ref = null;
      } else { t.x = t.ref.x; t.y = t.ref.y; }
    } else if (t.mode === "pickup") {
      if (!t.ref || !(st.pickups || []).includes(t.ref)) {
        t.mode = "mine"; t.ref = null; ship.aiTimer = 0;
      } else { t.x = t.ref.x; t.y = t.ref.y; }
    } else if (t.mode === "turret_pickup") {
      if (!t.ref || t.ref.owner !== ship.team || (t.ref.cargo || 0) < 2 || ship.cargo >= ship.maxCargo * 0.95) {
        ship.aiTarget = null;
        ship.aiTimer = 0;
      } else { t.x = t.ref.x; t.y = t.ref.y; }
    } else if (t.mode === "turret") {
      if (!t.ref || t.ref.owner === ship.team) {
        ship.aiTimer = 0;
      } else { t.x = t.ref.x; t.y = t.ref.y; }
    } else if (t.ref && t.ref.respawnTimer > 0) {
      t.x = enemyBase.x; t.y = enemyBase.y; t.mode = "base"; t.ref = null; ship.aiTimer = 0;
    } else if (t.ref) {
      t.x = t.ref.x; t.y = t.ref.y;
    }

    // Ha a célpont kisodródott a határ mellé/túlra, azonnal elengedi és új feladatot választ
    if (t.mode !== "base_dock" && t.mode !== "recall_seek" && !isInsideSafeBorder(t.x, t.y, 70)) {
      ship.aiTarget = null;
      ship.aiTimer = 0;
    }

    const dx = t.x - ship.x, dy = t.y - ship.y, d = Math.hypot(dx, dy);
    const desiredAngle = Math.atan2(dy, dx);

    // 5. MENEKÜLÉS ÉS ÜLDÖZŐRE LÖVÉS HÁTRAFELÉ
    const isFleeing = (t.mode === "base_dock" || (t.mode === "base" && Math.hypot(t.x - ownBase.x, t.y - ownBase.y) < 150)) && (ship.hp < ship.maxHp * 0.48 || ship.armor < ship.maxArmor * 0.30);
    let pursuer = null, pursuerD = 540;
    if (isFleeing) {
      for (const other of (st.ships || [])) {
        if (other && other.team === enemyTeam && other.respawnTimer <= 0 && !isShipStealthed(other)) {
          const ed = root.dist(ship, other);
          if (ed < pursuerD) { pursuerD = ed; pursuer = other; }
        }
      }
    }

    const slow = root.slowFactor(ship);
    const thrust = (ship.thrustBase || 220) * 0.90 * slow;
    const isEnemyStruct = t.mode === "turret" || (t.mode === "base" && Math.hypot(t.x - enemyBase.x, t.y - enemyBase.y) < 160);
    const structRad = isEnemyStruct ? (t.mode === "turret" ? 28 : enemyBase.radius) : 0;
    const isCombat = t.mode === "fight" || t.mode === "kraken" || t.mode === "minion" || t.mode === "convoy_atk";
    const rangeOff = (ship.aiTactic && ship.aiTactic.rangeOff) || 0;
    let stopDist = isCombat
      ? Math.max(95, (ship.w1Range || 450) * 0.68 + rangeOff)
      : (t.mode === "mine" || t.mode === "convoy_def" ? 115 : (t.mode === "base_dock" || t.mode === "refuel_spot" ? 45 : 70));
    if (isEnemyStruct && !ship.aiReckless) {
      stopDist = t.mode === "turret" ? 135 : Math.max(195, structRad + ship.radius + 165);
    }

    // Saját bázis elkerülése (ne ütközzön neki)
    const dOwnBase = root.dist(ship, ownBase);
    if (dOwnBase < ownBase.radius + ship.radius + 26 && dOwnBase > 0.001) {
      ship.vx += ((ship.x - ownBase.x) / dOwnBase) * thrust * 1.15 * dt;
      ship.vy += ((ship.y - ownBase.y) / dOwnBase) * thrust * 1.15 * dt;
    }

    // 6. LÖVEDÉK-KITÉRÉS ÉS KÖZELHARCI KITE / KÖRÖZÉS (nehézséghez igazított reakcióval)
    let dodgeX = 0, dodgeY = 0;
    const dodgeChance = dSkill > 1.1 ? 0.95 : (dSkill < 0.9 ? 0.45 : 0.75);
    if (!stillRefillingAtBase && (ship.recallChannelT || 0) <= 0 && Math.random() < dodgeChance) {
      for (const pr of (st.projectiles || [])) {
        if (!pr || pr.team === ship.team) continue;
        const px = ship.x - pr.x, py = ship.y - pr.y;
        const pd = Math.hypot(px, py);
        if (pd > 230 || pd < 1) continue;
        const pSpd = Math.hypot(pr.vx || 0, pr.vy || 0);
        if (pSpd < 10) continue;
        if ((pr.vx * px + pr.vy * py) / pSpd > 0) {
          const miss = Math.abs(pr.vx * py - pr.vy * px) / pSpd;
          if (miss < ship.radius + 34) {
            const sideSign = (pr.vx * py - pr.vy * px) >= 0 ? 1 : -1;
            dodgeX += (-pr.vy / pSpd) * sideSign;
            dodgeY += (pr.vx / pSpd) * sideSign;
            break;
          }
        }
      }
    }

    // Max 3 mp megállás (kivéve ha bázison töltődik min. 90%-ig vagy hazaportál)
    const isRecallingNow = (ship.recallChannelT || 0) > 0;
    const curAiSpd = Math.hypot(ship.vx || 0, ship.vy || 0);
    if (curAiSpd < 22 && !stillRefillingAtBase && !isRecallingNow) {
      ship.aiStopT = (ship.aiStopT || 0) + dt;
      if (ship.aiStopT >= 3.0) {
        ship.aiStopT = 0;
        ship.aiForceMoveT = root.rand(0.9, 1.5);
        ship.aiForceMoveAng = desiredAngle + (ship.aiStrafeDir || 1) * root.rand(0.7, 1.6);
      }
    } else {
      ship.aiStopT = 0;
    }

    if (isRecallingNow) {
      // 5 másodpercig mozdulatlan a portáláshoz
    } else if ((ship.aiBorderReturnT || 0) > 0) {
      // Határ érintésekor visszafordul a középpont (0,0) felé
      const toCenterAng = Math.atan2(-ship.y, -ship.x);
      ship.vx += Math.cos(toCenterAng) * thrust * dt;
      ship.vy += Math.sin(toCenterAng) * thrust * dt;
      ship.angle = toCenterAng;
      if (ship.fuel > 0) ship.fuel = Math.max(0, ship.fuel - 2.0 * root.fuelUseOf(ship) * dt);
    } else if ((ship.aiForceMoveT || 0) > 0 && !stillRefillingAtBase) {
      ship.aiForceMoveT = Math.max(0, ship.aiForceMoveT - dt);
      const mAng = ship.aiForceMoveAng || desiredAngle;
      ship.vx += Math.cos(mAng) * thrust * dt;
      ship.vy += Math.sin(mAng) * thrust * dt;
      if (ship.fuel > 0) ship.fuel = Math.max(0, ship.fuel - 2.2 * root.fuelUseOf(ship) * dt);
    } else if (dodgeX !== 0 || dodgeY !== 0) {
      const dl = Math.hypot(dodgeX, dodgeY) || 1;
      ship.vx += (dodgeX / dl) * thrust * 1.15 * dt;
      ship.vy += (dodgeY / dl) * thrust * 1.15 * dt;
      if (ship.fuel > 0) ship.fuel = Math.max(0, ship.fuel - 2.2 * root.fuelUseOf(ship) * dt);
    } else if ((isCombat || (isEnemyStruct && !ship.aiReckless)) && d < stopDist - 35 && d > 0.001) {
      // Kiting + oldalazó körözés, hogy ne álljon egy helyben és ne ütközzön
      const dirX = dx / d, dirY = dy / d;
      const perpX = -dirY * (ship.aiStrafeDir || 1);
      const perpY = dirX * (ship.aiStrafeDir || 1);
      ship.vx += (-dirX * 0.65 + perpX * 0.75) * thrust * dt;
      ship.vy += (-dirY * 0.65 + perpY * 0.75) * thrust * dt;
      if (ship.fuel > 0) ship.fuel = Math.max(0, ship.fuel - 2.0 * root.fuelUseOf(ship) * dt);
    } else if (d > stopDist && d > 0.001) {
      let dirX = dx / d, dirY = dy / d;
      if (isFleeing) {
        ship.zigzagT = (ship.zigzagT || 0) - dt;
        if (ship.zigzagT <= 0) {
          ship.zigzagT = root.rand(0.45, 1.1);
          ship.zigzagSign = Math.random() < 0.5 ? -1 : 1;
        }
        const perpX = -dirY * (ship.zigzagSign || 1) * 0.62;
        const perpY = dirX * (ship.zigzagSign || 1) * 0.62;
        const len = Math.hypot(dirX + perpX, dirY + perpY) || 1;
        dirX = (dirX + perpX) / len;
        dirY = (dirY + perpY) / len;
      }
      const approachMul = t.mode === "base_dock" ? 0.58 : 1.0;
      ship.vx += dirX * thrust * approachMul * dt;
      ship.vy += dirY * thrust * approachMul * dt;
      if (ship.fuel > 0) ship.fuel = Math.max(0, ship.fuel - 2.2 * root.fuelUseOf(ship) * dt);
    } else if (!stillRefillingAtBase && d > 0.001 && (isCombat || t.mode === "mine" || t.mode === "turret" || t.mode === "hide_fog")) {
      // Optimális távon belül finom körözés/mozgás (ne ácsorogjon egy helyben)
      const dirX = dx / d, dirY = dy / d;
      const perpX = -dirY * (ship.aiStrafeDir || 1);
      const perpY = dirX * (ship.aiStrafeDir || 1);
      ship.vx += perpX * thrust * 0.65 * dt;
      ship.vy += perpY * thrust * 0.65 * dt;
    }

    // 7. IRÁNYBA NÉZÉS (amerre megy, kivéve ha hátra lő az üldözőre vagy közeli célpontra céloz)
    const moveSpdNow = Math.hypot(ship.vx || 0, ship.vy || 0);
    const inActiveAim = (isFleeing && pursuer) || ((isCombat || isEnemyStruct) && d < (ship.w1Range || 450));
    if (isFleeing && pursuer) {
      ship.angle = Math.atan2(pursuer.y - ship.y, pursuer.x - ship.x);
    } else if (inActiveAim) {
      ship.angle = desiredAngle;
    } else if (moveSpdNow > 22) {
      ship.angle = Math.atan2(ship.vy, ship.vx);
    } else {
      ship.angle = desiredAngle;
    }

    // 8. FEGYVERHASZNÁLAT (célpont előretartás + nehézség szerinti pontosság) + RITKA SŰRŰ KÖD LÖVÉS
    const aimSpread = dSkill > 1.1 ? 0.05 : (dSkill < 0.9 ? 0.21 : 0.11);
    const skipShotProb = dSkill > 1.1 ? 0.05 : (dSkill < 0.9 ? 0.32 : 0.14);
    const aiAimErr = root.rand(-aimSpread, aimSpread);
    let combatAim = desiredAngle;
    if (t.ref && (t.ref.vx || t.ref.vy) && d > 40) {
      const leadTime = (d / 640) * (dSkill > 1.1 ? 0.95 : (dSkill < 0.9 ? 0.35 : 0.7));
      combatAim = Math.atan2((t.y + (t.ref.vy || 0) * leadTime) - ship.y, (t.x + (t.ref.vx || 0) * leadTime) - ship.x);
    }
    if (isFleeing && pursuer && pursuerD < (ship.w1Range || 450)) {
      ship.fogBurstShots = 0;
      if (Math.random() >= skipShotProb) {
        fireWeapon1(ship, ship.angle + aiAimErr, st);
        const w2MaxR = ship.w2Type === "beam" ? (ship.w2Range || 330) * 1.5 : (ship.w2Range || 330);
        if (pursuerD < w2MaxR) fireWeapon2(ship, ship.angle + aiAimErr, st);
      }
    } else if ((isCombat || isEnemyStruct) && d < (ship.w1Range || 450)) {
      ship.fogBurstShots = 0;
      if (Math.random() >= skipShotProb) {
        fireWeapon1(ship, combatAim + aiAimErr, st);
        const w2MaxR = ship.w2Type === "beam" ? (ship.w2Range || 330) * 1.5 : (ship.w2Range || 330);
        if (d < w2MaxR) fireWeapon2(ship, combatAim + aiAimErr, st);
      }
    } else {
      ship.fogBurstCd = Math.max(0, (ship.fogBurstCd || 0) - dt);
      if ((ship.fogBurstShots || 0) > 0 && ship.fogBurstTarget) {
        if (ship.fogBurstCd <= 0) {
          const fogAng = Math.atan2(ship.fogBurstTarget.y - ship.y, ship.fogBurstTarget.x - ship.x);
          fireWeapon1(ship, fogAng + root.rand(-0.18, 0.18), st);
          ship.fogBurstShots -= 1;
          ship.fogBurstCd = root.rand(0.14, 0.28);
        }
      } else {
        ship.fogCheckCd = (ship.fogCheckCd || 0) - dt;
        if (ship.fogCheckCd <= 0) {
          ship.fogCheckCd = root.rand(1.5, 2.8);
          if (Math.random() < 0.05 && Array.isArray(st.foregroundClouds) && st.foregroundClouds.length > 0) {
            const maxFogD = (ship.w1Range || 450) + 140;
            const nowT = st.matchTime || 0;
            let bestCloud = null, bestCloudD = maxFogD;
            for (const cl of st.foregroundClouds) {
              if (!cl) continue;
              if (cl.factionCdUntil && (cl.factionCdUntil[ship.team] || 0) > nowT) continue;
              const cd = Math.hypot(cl.x - ship.x, cl.y - ship.y);
              if (cd < bestCloudD && getCloudDensityAt(cl.x, cl.y, st) >= 0.55) {
                bestCloudD = cd;
                bestCloud = cl;
              }
            }
            if (bestCloud) {
              bestCloud.factionCdUntil = bestCloud.factionCdUntil || {};
              bestCloud.factionCdUntil[ship.team] = nowT + root.rand(15, 30);
              ship.fogBurstShots = root.randInt(1, 3);
              ship.fogBurstTarget = { x: bestCloud.x, y: bestCloud.y };
              ship.fogBurstCd = 0;
            }
          }
        }
      }
    }
  }

  function updateBases(dt, st) {
    for (const team of ["blue", "red"]) {
      const b = st.bases[team];
      const enemyTeam = team === "blue" ? "red" : "blue";
      b.underAttackTimer = Math.max(0, b.underAttackTimer - dt);
      b.noMatAlertTimer = Math.max(0, b.noMatAlertTimer - dt);
      b.fireCd = Math.max(0, (b.fireCd || 0) - dt);

      // Támadás alatt a bázis nem regenerálódik magától, békében is csak lassan, így elpusztítható!
      if (b.underAttackTimer <= 0) {
        b.hp = Math.min(b.maxHp, b.hp + (b.maxHp / 280) * dt);
        b.armor = Math.min(b.maxArmor, b.armor + (b.maxArmor / 210) * dt);
      }
      b.fuel = Math.min(b.maxFuel, b.fuel + (b.maxFuel / 150) * dt);
      b.energy = Math.min(b.maxEnergy, b.energy + (b.maxEnergy / 110) * dt);
      // Lassú alap nyersanyag-termelés a bázisokban
      b.materials = Math.min(b.maxStorage, b.materials + 0.55 * dt);

      const distStar = Math.max(150, root.dist(b, st.star));
      b.energy = Math.min(b.maxEnergy, b.energy + (2.6 + (1400 / distStar) * 1.5) * dt);

      const fuelTarget = b.maxFuel * 0.6;
      if (b.fuel < fuelTarget && b.materials >= 0.8 && b.energy >= 1.5) {
        const deficitRatio = root.clamp((fuelTarget - b.fuel) / Math.max(1, fuelTarget), 0.15, 1.0);
        const matBurn = Math.min(b.materials, (1.2 + deficitRatio * 1.6) * dt);
        b.materials -= matBurn;
        b.energy = Math.max(0, b.energy - matBurn * 0.9);
        b.fuel = Math.min(b.maxFuel, b.fuel + matBurn * 3.1);
        b.buildMaterials = Math.min(b.maxStorage, b.buildMaterials + matBurn * 1.1);
      } else if (b.materials >= 1 && b.energy >= 2) {
        const matBurn = Math.min(b.materials, 0.8 * dt);
        b.materials -= matBurn;
        b.energy = Math.max(0, b.energy - 1.0 * dt);
        b.buildMaterials = Math.min(b.maxStorage, b.buildMaterials + matBurn * 1.6);
      } else if (b.materials < 10) {
        b.noMatAlertTimer = 2.0;
      }

      // A bázis 50% anyagkészlet felett fejlesztheti magát (tartalék a hajók újraéledéséhez!)
      b.autoUpgradeCd -= dt;
      if (b.autoUpgradeCd <= 0) {
        b.autoUpgradeCd = root.rand(2.2, 4.8);
        if (b.materials >= b.maxStorage * 0.50) {
          const bKeys = root.BASE_UPGRADE_DEFS.map(u => u.key);
          if (!b.aiSpec) b.aiSpec = bKeys[root.randInt(0, bKeys.length - 1)];
          if (Math.random() < 0.65 && buyBaseUpgrade(b.aiSpec, b, null, st)) {
            // Specializált fejlesztés sikerült
          } else {
            const shuffled = [...bKeys].sort(() => Math.random() - 0.5);
            for (const k of shuffled) {
              if (buyBaseUpgrade(k, b, null, st)) break;
            }
          }
        }
      }

      // Bázis vonzza a közeli aszteroidákat és beszippantja a közeli nyersanyag-csomagokat
      for (const n of (st.nodes || [])) {
        if (!n || n.respawnTimer > 0) continue;
        const dn = root.dist(b, n);
        if (dn < 340 && dn > b.radius + 10) {
          n.vx = (n.vx || 0) + ((b.x - n.x) / dn) * 42 * dt;
          n.vy = (n.vy || 0) + ((b.y - n.y) / dn) * 42 * dt;
        }
      }
      for (let pi = (st.pickups || []).length - 1; pi >= 0; pi--) {
        const pk = st.pickups[pi];
        if (!pk) continue;
        const dp = root.dist(b, pk);
        if (dp < 270) {
          if (dp < b.radius + pk.radius + 14) {
            b.materials = Math.min(b.maxStorage, b.materials + (pk.mat || 5));
            b.points += Math.max(1, Math.round((pk.pts || 2) * 0.5));
            st.pickups.splice(pi, 1);
          } else {
            pk.x += ((b.x - pk.x) / Math.max(1, dp)) * 165 * dt;
            pk.y += ((b.y - pk.y) / Math.max(1, dp)) * 165 * dt;
          }
        }
      }

      if (b.fireCd <= 0) {
        let target = null, bestD = 470;
        if (st.kraken && root.dist(b, st.kraken) < bestD) { bestD = root.dist(b, st.kraken); target = st.kraken; }
        for (const s of st.ships) {
          if (s.team === enemyTeam && s.respawnTimer <= 0 && !isShipStealthed(s)) {
            const d = root.dist(b, s);
            if (d < bestD) { bestD = d; target = s; }
          }
        }
        if (!target) {
          for (const dr of st.drones) {
            if (dr.team === enemyTeam && dr.hp > 0) {
              const d = root.dist(b, dr);
              if (d < bestD) { bestD = d; target = dr; }
            }
          }
        }
        if (!target) {
          for (const pr of st.projectiles) {
            if (pr.team !== team) {
              const d = root.dist(b, pr);
              if (d < bestD * 0.85) { bestD = d; target = pr; }
            }
          }
        }
        if (!target) {
          for (const n of (st.nodes || [])) {
            if (n && n.respawnTimer <= 0 && root.dist(b, n) < 340) {
              target = n;
              break;
            }
          }
        }
        if (target && st.projectiles.length < 360) {
          b.fireCd = 0.42;
          const a = Math.atan2(target.y - b.y, target.x - b.x), spd = 560;
          st.projectiles.push({
            ownerId: "base-" + team, team, kind: "base",
            x: b.x + Math.cos(a) * (b.radius + 6), y: b.y + Math.sin(a) * (b.radius + 6),
            vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
            dmg: 26 + (b.levels.energy - 1) * 4, life: 1.0,
            color: team === "blue" ? "#74c0fc" : "#ffa8a8"
          });
          root.playToneAt(b.x, b.y, 520, 210, 0.08, "triangle", 0.025, false, 1800);
        }
      }

      const teamDrones = st.drones.filter(d => d.team === team);
      b.droneBuildCd -= dt;
      if (teamDrones.length < 5 && b.droneBuildCd <= 0) {
        b.droneBuildCd = root.rand(6, 13);
        // Tartalékol építőanyagot a hajók újraéledéséhez (35 / hajó) -> drón csak >= 65 felett épül
        if (b.buildMaterials >= 65 && b.energy >= 15) {
          b.buildMaterials -= 22;
          b.energy -= 15;
          b.points += 5;
          st.drones.push(root.createDrone(team, b.x + root.rand(-45, 45), b.y + root.rand(-45, 45)));
          root.spawnParticles(b.x, b.y, team === "blue" ? "#74c0fc" : "#ff8787", 10, false, st);
          root.playToneAt(b.x, b.y, 260, 480, 0.12, "sine", 0.025, false, 1800);
        } else {
          b.noMatAlertTimer = 2.5;
        }
      }
    }
  }

  function updateDrones(dt, st) {
    const HALF = root.HALF || 2200;
    for (let i = st.drones.length - 1; i >= 0; i--) {
      const dr = st.drones[i];
      if (dr.hp <= 0) {
        root.spawnParticles(dr.x, dr.y, "#adb5bd", 8, false, st);
        root.playExplosionSoundAt(dr.x, dr.y, false);
        st.drones.splice(i, 1);
        continue;
      }
      const ownBase = st.bases[dr.team];
      dr.aiTimer -= dt;

      // Anyahajó (Battleship) kísérő drónjai: körülötte mozognak, támadnak/védelmeznek, bányásznak és lassan életet töltenek
      if (dr.isEscort && dr.ownerId) {
        const mother = (st.ships || []).find(s => s && s.id === dr.ownerId && s.respawnTimer <= 0);
        if (mother) {
          let enemyTgt = null, bestEd = 420;
          for (const o of (st.ships || [])) {
            if (o && o.team !== dr.team && o.respawnTimer <= 0 && !isShipStealthed(o)) {
              const d = root.dist(mother, o);
              if (d < bestEd) { bestEd = d; enemyTgt = o; }
            }
          }
          if (!enemyTgt && st.kraken && root.dist(mother, st.kraken) < 440) enemyTgt = st.kraken;

          if (enemyTgt) {
            const dx = enemyTgt.x - dr.x, dy = enemyTgt.y - dr.y, d = Math.hypot(dx, dy);
            if (d > 90 && d > 0.01) { dr.vx += (dx / d) * 280 * dt; dr.vy += (dy / d) * 280 * dt; }
            if (d < 230) {
              if (enemyTgt.team) damageShip(enemyTgt, 14 * dt, mother, st);
              else damageKraken(14 * dt, mother, st);
              if (st.beams.length < 180) {
                st.beams.push({ x1: dr.x, y1: dr.y, x2: enemyTgt.x, y2: enemyTgt.y, color: "#ff8787", life: 0.06 });
              }
            }
          } else {
            // Keringés az anyahajó körül
            dr.orbitAng = (dr.orbitAng || root.rand(0, Math.PI * 2)) + dt * 1.6;
            const ox = mother.x + Math.cos(dr.orbitAng) * 85;
            const oy = mother.y + Math.sin(dr.orbitAng) * 85;
            const dx = ox - dr.x, dy = oy - dr.y, d = Math.hypot(dx, dy);
            if (d > 12 && d > 0.01) { dr.vx += (dx / d) * 260 * dt; dr.vy += (dy / d) * 260 * dt; }

            // Lassan javítja / tölti az anyahajó életét
            if (mother.hp < mother.maxHp - 0.5 && root.dist(dr, mother) < 160) {
              mother.hp = Math.min(mother.maxHp, mother.hp + 6.0 * dt);
              if (st.beams.length < 180 && Math.random() < dt * 5) {
                st.beams.push({ x1: dr.x, y1: dr.y, x2: mother.x, y2: mother.y, color: "#51e07f", life: 0.06 });
              }
            } else {
              // Közeli aszteroida bányászata és átadása az anyahajónak
              const nd = (st.nodes || []).find(n => n && n.respawnTimer <= 0 && root.dist(mother, n) < 420);
              if (nd && root.dist(dr, nd) < 210) {
                const nx = nd.x, ny = nd.y;
                damageNode(nd, 16 * dt, mother, false, st);
                addShipCargo(mother, 5.5 * dt);
                if (nd.respawnTimer <= 0 && st.beams.length < 180) {
                  st.beams.push({ x1: dr.x, y1: dr.y, x2: nx, y2: ny, color: "#ffd43b", life: 0.05 });
                }
              }
            }
          }
          dr.vx *= Math.pow(0.2, dt);
          dr.vy *= Math.pow(0.2, dt);
          dr.x += dr.vx * dt;
          dr.y += dr.vy * dt;
          clampToOval(dr, 20);
          continue;
        }
      }

      const baseDamaged = ownBase.hp < ownBase.maxHp - 0.5 || ownBase.armor < ownBase.maxArmor - 0.5;
      if (baseDamaged) {
        dr.target = { type: "repairBase", x: ownBase.x, y: ownBase.y };
      } else if (dr.cargo >= dr.maxCargo) {
        dr.target = { type: "deposit", x: ownBase.x, y: ownBase.y };
      } else if (dr.aiTimer <= 0 || !dr.target || dr.target.type === "repairBase") {
        dr.aiTimer = root.rand(0.25, 0.65);
        let nearPickup = null, bestPkD = 680;
        for (const pk of st.pickups) {
          if (Math.hypot(pk.x - ownBase.x, pk.y - ownBase.y) < 680) {
            const dDr = root.dist(dr, pk);
            if (dDr < bestPkD) { bestPkD = dDr; nearPickup = pk; }
          }
        }
        if (nearPickup) {
          dr.target = { type: "pickup", ref: nearPickup, x: nearPickup.x, y: nearPickup.y };
        } else {
          let nearestNode = null, bestD = 950;
          for (const n of st.nodes) {
            if (n.respawnTimer > 0) continue;
            const dBase = root.dist(n, ownBase);
            if (dBase < bestD) { bestD = dBase; nearestNode = n; }
          }
          if (nearestNode && (dr.cargo < dr.maxCargo * 0.6 || Math.random() < 0.75)) {
            dr.target = { type: "mine", ref: nearestNode, x: nearestNode.x, y: nearestNode.y };
          } else if (dr.cargo > 0) {
            dr.target = { type: "deposit", x: ownBase.x, y: ownBase.y };
          } else {
            dr.target = { type: "patrol", x: ownBase.x + root.rand(-140, 140), y: ownBase.y + root.rand(-140, 140) };
          }
        }
      }

      if (dr.target && dr.target.type === "pickup") {
        const idx = st.pickups.indexOf(dr.target.ref);
        if (idx === -1) {
          dr.target = dr.cargo > 0 ? { type: "deposit", x: ownBase.x, y: ownBase.y } : null;
        } else {
          dr.target.x = dr.target.ref.x;
          dr.target.y = dr.target.ref.y;
          if (root.dist(dr, dr.target.ref) < dr.radius + dr.target.ref.radius + 10) {
            dr.cargo = Math.min(dr.maxCargo, dr.cargo + dr.target.ref.mat);
            ownBase.points += Math.max(1, Math.floor(dr.target.ref.pts * 0.5));
            st.pickups.splice(idx, 1);
            dr.target = dr.cargo >= 6 ? { type: "deposit", x: ownBase.x, y: ownBase.y } : null;
          }
        }
      } else if (dr.target && dr.target.ref) {
        if (dr.target.ref.respawnTimer > 0) dr.target = dr.cargo > 0 ? { type: "deposit", x: ownBase.x, y: ownBase.y } : null;
        else { dr.target.x = dr.target.ref.x; dr.target.y = dr.target.ref.y; }
      }

      if (dr.target) {
        const dx = dr.target.x - dr.x, dy = dr.target.y - dr.y, d = Math.hypot(dx, dy);
        if (d > 24 && d > 0.001) { dr.vx += (dx / d) * 265 * dt; dr.vy += (dy / d) * 265 * dt; }
      }
      dr.vx *= Math.pow(0.2, dt);
      dr.vy *= Math.pow(0.2, dt);
      const spd = Math.hypot(dr.vx, dr.vy);
      if (spd > 235) { dr.vx = (dr.vx / spd) * 235; dr.vy = (dr.vy / spd) * 235; }
      dr.x = root.clamp(dr.x + dr.vx * dt, -HALF + 20, HALF - 20);
      dr.y = root.clamp(dr.y + dr.vy * dt, -HALF + 20, HALF - 20);

      if (dr.target && dr.target.type === "deposit" && root.dist(dr, ownBase) < ownBase.radius + 78) {
        const delivered = Math.min(dr.cargo, Math.max(0, ownBase.maxStorage - ownBase.materials));
        ownBase.materials += delivered;
        ownBase.points += Math.max(1, Math.round(delivered * 0.5));
        dr.cargo = Math.max(0, dr.cargo - delivered);
        if (st.beams.length < 180) {
          st.beams.push({ x1: dr.x, y1: dr.y, x2: ownBase.x, y2: ownBase.y, color: "#ffd43b", life: 0.08 });
        }
        dr.target = null;
      } else if (dr.target && dr.target.type === "repairBase" && root.dist(dr, ownBase) < ownBase.radius + 115) {
        // A drónok javítása anyagot fogyaszt és támadás alatt lassabb, hogy a bázis ne legyen sebezhetetlen
        if (ownBase.materials >= 0.4 * dt) {
          const repRate = ownBase.underAttackTimer > 0 ? 3.2 : 8.5;
          ownBase.materials = Math.max(0, ownBase.materials - 0.35 * dt);
          ownBase.hp = Math.min(ownBase.maxHp, ownBase.hp + repRate * dt);
          ownBase.armor = Math.min(ownBase.maxArmor, ownBase.armor + (repRate * 0.75) * dt);
          if (st.beams.length < 180) {
            st.beams.push({ x1: dr.x, y1: dr.y, x2: ownBase.x, y2: ownBase.y, color: "#63e6be", life: 0.05 });
          }
        } else {
          dr.target = null;
        }
      } else if (dr.target && dr.target.type === "mine" && dr.target.ref && dr.target.ref.respawnTimer <= 0 && root.dist(dr, dr.target.ref) < 155) {
        const nd = dr.target.ref;
        const nx = nd.x, ny = nd.y;
        damageNode(nd, 24 * dt, null, false, st);
        dr.cargo = Math.min(dr.maxCargo, dr.cargo + 8.0 * dt);
        if (nd.respawnTimer <= 0 && st.beams.length < 180) {
          st.beams.push({ x1: dr.x, y1: dr.y, x2: nx, y2: ny, color: "#ffd43b", life: 0.05 });
        }
      }
    }
  }

  // ================= JÁTÉKOS BEMENET ALKALMAZÁSA HAJÓRA =================
  function applyHumanInputToShip(ship, input, dt, st) {
    if (!ship || ship.respawnTimer > 0 || !input) return;
    if ((ship.stunT || 0) > 0) return; // Tank F képesség által bénítva
    if (typeof input.angle === "number" && Number.isFinite(input.angle)) {
      ship.angle = input.angle;
    }
    if (typeof input.throttle === "number" && Number.isFinite(input.throttle)) {
      ship.throttle = root.clamp(input.throttle, 0.2, 1.0);
    }
    let ax = Number(input.ax) || 0;
    let ay = Number(input.ay) || 0;
    const slow = root.slowFactor(ship);
    const dashMult = (ship.dashT || 0) > 0 ? 2.1 : 1.0;
    if (ax !== 0 || ay !== 0) {
      const len = Math.hypot(ax, ay);
      ax /= len;
      ay /= len;
      const thrust = (ship.thrustBase || 280) * ship.throttle * slow * dashMult;
      ship.vx += ax * thrust * dt;
      ship.vy += ay * thrust * dt;
      if (ship.fuel > 0) ship.fuel = Math.max(0, ship.fuel - 2.6 * root.fuelUseOf(ship) * ship.throttle * dt);
    }
    if (input.fire1) fireWeapon1(ship, ship.angle, st);
    if (input.fire2) fireWeapon2(ship, ship.angle, st);
  }

  // ================= KOZMIKUS KÜLSŐ LÉZEREK (NAPRENDSZEREN ÁTVÁGÓ VÉLETLEN SUGÁR) =================
  function updateCosmicLasers(dt, st) {
    if (!st) return;
    st.cosmicLaserCd = (typeof st.cosmicLaserCd === "number" ? st.cosmicLaserCd : root.rand(14, 30)) - dt;
    if (st.cosmicLaserCd > 0) return;
    st.cosmicLaserCd = root.rand(18, 42);

    const HX = root.HALF_X || 4400;
    const HY = root.HALF_Y || 2600;
    const count = root.randInt(1, 4);
    const colors = ["#ff4d6d", "#00f5d4", "#ffd166", "#9b5de5", "#4cc9f0", "#ff9f1c"];
    const waves = ["sawtooth", "square", "triangle"];

    for (let i = 0; i < count; i++) {
      // Kívülről induló véletlenszerű belépési pont a naprendszer szélén kívül
      const side = root.randInt(0, 3);
      let x1 = 0, y1 = 0;
      if (side === 0) { x1 = root.rand(-HX * 1.05, HX * 1.05); y1 = -HY - 260; }
      else if (side === 1) { x1 = HX + 260; y1 = root.rand(-HY * 1.05, HY * 1.05); }
      else if (side === 2) { x1 = root.rand(-HX * 1.05, HX * 1.05); y1 = HY + 260; }
      else { x1 = -HX - 260; y1 = root.rand(-HY * 1.05, HY * 1.05); }

      // Véletlenszerű irány/szög a naprendszer belsején keresztül a túloldalon kívülre
      const passX = root.rand(-HX * 0.72, HX * 0.72);
      const passY = root.rand(-HY * 0.72, HY * 0.72);
      const ang = Math.atan2(passY - y1, passX - x1) + root.rand(-0.18, 0.18);
      const totalLen = Math.hypot(HX * 2.6, HY * 2.6);
      const x2 = x1 + Math.cos(ang) * totalLen;
      const y2 = y1 + Math.sin(ang) * totalLen;

      const width = root.rand(3.5, 13.5);
      const dmg = root.rand(28, 95);
      const col = colors[root.randInt(0, colors.length - 1)];
      const life = root.rand(0.28, 0.55);

      if ((st.beams || []).length < 180) {
        st.beams.push({ x1, y1, x2, y2, color: col, life, width });
      }

      // Egyedi véletlenszerű hanghatás minden kozmikus lézerhez
      const f1 = root.rand(180, 980);
      const f2 = root.rand(55, 420);
      const sDur = root.rand(0.18, 0.42);
      const wave = waves[root.randInt(0, waves.length - 1)];
      root.playToneAt((x1 + x2) * 0.5, (y1 + y2) * 0.5, f1, f2, sDur, wave, 0.045, true, 9500, st);

      const segLenSq = Math.max(1, (x2 - x1) ** 2 + (y2 - y1) ** 2);
      const hitSeg = (tx, ty, rad) => {
        const t = root.clamp(((tx - x1) * (x2 - x1) + (ty - y1) * (y2 - y1)) / segLenSq, 0, 1);
        const px = x1 + t * (x2 - x1);
        const py = y1 + t * (y2 - y1);
        return Math.hypot(tx - px, ty - py) <= rad + width * 0.8 + 10;
      };

      for (const s of (st.ships || [])) {
        if (s && s.respawnTimer <= 0 && hitSeg(s.x, s.y, s.radius)) {
          damageShip(s, dmg, null, st);
          root.spawnParticles(s.x, s.y, col, 10, true, st);
        }
      }
      for (const dr of (st.drones || [])) {
        if (dr && dr.hp > 0 && hitSeg(dr.x, dr.y, dr.radius)) {
          dr.hp -= dmg;
          root.spawnParticles(dr.x, dr.y, col, 6, false, st);
        }
      }
      for (const n of (st.nodes || [])) {
        if (n && n.respawnTimer <= 0 && hitSeg(n.x, n.y, n.radius)) {
          damageNode(n, dmg * 0.9, null, false, st);
        }
      }
      for (const tr of (st.turrets || [])) {
        if (tr && hitSeg(tr.x, tr.y, tr.radius)) {
          damageTurret(tr, dmg * 0.7, null, st);
          root.spawnParticles(tr.x, tr.y, col, 8, false, st);
        }
      }
      for (const b of [st.bases && st.bases.blue, st.bases && st.bases.red]) {
        if (b && hitSeg(b.x, b.y, b.radius)) {
          damageBase(b, dmg * 0.55, null, st);
          root.spawnParticles(b.x, b.y, col, 10, false, st);
        }
      }
      if (st.kraken && hitSeg(st.kraken.x, st.kraken.y, st.kraken.radius)) {
        damageKraken(dmg * 1.1, null, st);
        root.spawnParticles(st.kraken.x, st.kraken.y, col, 12, true, st);
      }
      for (const km of (st.krakenMinions || [])) {
        if (km && km.hp > 0 && hitSeg(km.x, km.y, km.radius)) {
          km.hp -= dmg;
          root.spawnParticles(km.x, km.y, col, 6, false, st);
        }
      }
      for (const cv of (st.convoys || [])) {
        if (cv && cv.hp > 0 && hitSeg(cv.x, cv.y, cv.radius)) {
          cv.hp -= dmg;
          root.spawnParticles(cv.x, cv.y, col, 8, false, st);
        }
      }
    }
  }

  // ================= FŐ SZIMULÁCIÓS LÉPTETÉS (OFFLINE + SZERVER) =================
  function stepSimulation(dt, customState = null, playerInputsMap = null) {
    const st = customState || root.state;
    if (!st || !st.ships || !st.bases || !st.star) return;

    // Ha a meccs véget ért, a 15 mp-es visszaszámláló fut
    if (st.gameOver) {
      if (st.postMatchRemaining > 0) {
        st.postMatchRemaining = Math.max(0, st.postMatchRemaining - dt);
      }
      return;
    }

    const HALF = root.HALF || 2200;
    st.time += dt;
    root.tickAudioTimers(dt);

    updateMatchTimerAndJudge(dt, st);
    if (st.gameOver) return;

    updateTeamBalance(dt, st);
    updateBases(dt, st);
    updateDrones(dt, st);
    updateKraken(dt, st);
    updateConvoys(dt, st);
    updateMeteors(dt, st);
    updateCosmicLasers(dt, st);
    updateWrecks(dt, st);
    updateCrystal(dt, st);
    updateAbilities(dt, st);

    // Offline helyi játékos bemenet (ha 15 mp-ig inaktív, az AI átveszi az irányítást!)
    if (isBrowser && !st.isOnline) {
      const player = st.ships[0];
      if (player) {
        const idleAi = !!(root.isPlayerIdleAi && root.isPlayerIdleAi());
        player.idleAiControlled = idleAi;
        if (!idleAi) {
          const ctrl = root.getLocalControlInput ? root.getLocalControlInput(player) : null;
          if (ctrl) {
            player.throttle = ctrl.throttle;
            if (player.respawnTimer <= 0) {
              applyHumanInputToShip(player, ctrl, dt, st);
            } else {
            // Halál utáni szellemhajó: tud mozogni és forogni, de nem lő és nem használ semmit
            player.angle = ctrl.angle;
            let ax = ctrl.ax, ay = ctrl.ay;
            if (ax !== 0 || ay !== 0) {
              const len = Math.hypot(ax, ay);
              ax /= len;
              ay /= len;
              const thrust = (player.thrustBase || 280) * (player.throttle || 1);
              player.vx = (player.vx || 0) + ax * thrust * dt;
              player.vy = (player.vy || 0) + ay * thrust * dt;
            }
            player.vx = (player.vx || 0) * Math.pow(0.18, dt);
            player.vy = (player.vy || 0) * Math.pow(0.18, dt);
            const maxSpd = (player.maxSpeed || 290) * (player.throttle || 1);
            const spd = Math.hypot(player.vx, player.vy);
            if (spd > maxSpd && spd > 0.001) {
              player.vx = (player.vx / spd) * maxSpd;
              player.vy = (player.vy / spd) * maxSpd;
            }
            player.x = root.clamp(player.x + player.vx * dt, -HALF + 30, HALF - 30);
            player.y = root.clamp(player.y + player.vy * dt, -HALF + 30, HALF - 30);
            }
          }
        }
      }
    } else if (playerInputsMap) {
      // Online szerver oldali élő játékosok bemenetei (ha 15 mp-ig inaktív, az AI veszi át!)
      for (const s of st.ships) {
        if (s.controlledBy && !s.idleAiControlled && playerInputsMap[s.controlledBy]) {
          applyHumanInputToShip(s, playerInputsMap[s.controlledBy], dt, st);
        }
      }
    }

    // Hajók mozgása, bányászata, regenerációja
    for (const s of st.ships) {
      s.w1Cd = Math.max(0, s.w1Cd - dt);
      s.w2Cd = Math.max(0, s.w2Cd - dt);
      s.baseDepositCd = Math.max(0, (s.baseDepositCd || 0) - dt);
      s.miningBeamTarget = null;
      s.cargo = root.clamp(s.cargo || 0, 0, s.maxCargo || 55);
      s.materials = s.cargo;

      if (s.respawnTimer > 0) {
        s.respawnTimer -= dt;
        if (s.respawnTimer <= 0) {
          const b = st.bases[s.team];
          if (b.buildMaterials >= 35) {
            b.buildMaterials -= 35;
            s.waitingForBuildMat = false;
            s.shipClass = "fighter";
            s.x = b.x + root.rand(-70, 70);
            s.y = b.y + root.rand(-70, 70);
            s.vx = 0;
            s.vy = 0;
            s.dockedAtBase = true;
            root.recalcShipStats(s, true);
            root.playToneAt(s.x, s.y, 240, 520, 0.15, "sine", 0.03, false, 1800);
          } else {
            s.respawnTimer = 1.0;
            s.waitingForBuildMat = true;
            b.noMatAlertTimer = 2.0;
          }
        }
        const isGhostHuman = (s.isPlayer || !!s.controlledBy) && !s.idleAiControlled;
        if (s.respawnTimer > 0 && !isGhostHuman) {
          s.ghostAiTimer = (s.ghostAiTimer || 0) - dt;
          if (s.ghostAiTimer <= 0 || !s.ghostTarget) {
            s.ghostAiTimer = root.rand(2.5, 4.5);
            const r = Math.random();
            if (r < 0.30 && st.star) {
              const ang = root.rand(0, Math.PI * 2);
              const distS = st.star.radius + root.rand(140, 280);
              s.ghostTarget = { x: st.star.x + Math.cos(ang) * distS, y: st.star.y + Math.sin(ang) * distS };
            } else if (r < 0.62 && st.bases && st.bases.blue && st.bases.red) {
              const bCnt = (st.ships || []).filter(o => o && o.respawnTimer <= 0 && root.dist(o, st.bases.blue) < 650).length;
              const rCnt = (st.ships || []).filter(o => o && o.respawnTimer <= 0 && root.dist(o, st.bases.red) < 650).length;
              const busyBase = bCnt >= rCnt ? st.bases.blue : st.bases.red;
              s.ghostTarget = { x: busyBase.x + root.rand(-220, 220), y: busyBase.y + root.rand(-220, 220) };
            } else {
              let bestSpot = null, bestScore = -1;
              for (const cand of (st.ships || [])) {
                if (!cand || cand.respawnTimer > 0) continue;
                const sc = (st.ships || []).filter(o => o && o.respawnTimer <= 0 && root.dist(o, cand) < 520).length;
                if (sc > bestScore) { bestScore = sc; bestSpot = cand; }
              }
              if (st.kraken) bestSpot = st.kraken;
              s.ghostTarget = bestSpot
                ? { x: bestSpot.x + root.rand(-140, 140), y: bestSpot.y + root.rand(-140, 140) }
                : { x: root.rand(-1400, 1400), y: root.rand(-900, 900) };
            }
          }
          const gdx = s.ghostTarget.x - s.x, gdy = s.ghostTarget.y - s.y;
          const gd = Math.hypot(gdx, gdy);
          if (gd > 45) {
            const ga = Math.atan2(gdy, gdx);
            s.angle = ga;
            s.vx = (s.vx || 0) + Math.cos(ga) * (s.thrustBase || 260) * dt;
            s.vy = (s.vy || 0) + Math.sin(ga) * (s.thrustBase || 260) * dt;
          }
          s.vx = (s.vx || 0) * Math.pow(0.18, dt);
          s.vy = (s.vy || 0) * Math.pow(0.18, dt);
          const gMax = (s.maxSpeed || 280) * 1.05;
          const gSpd = Math.hypot(s.vx, s.vy);
          if (gSpd > gMax && gSpd > 0.001) {
            s.vx = (s.vx / gSpd) * gMax;
            s.vy = (s.vy / gSpd) * gMax;
          }
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          clampToOval(s, 30);
        }
        continue;
      }

      const isHuman = (s.isPlayer || !!s.controlledBy) && !s.idleAiControlled;
      if (!isHuman && (s.stunT || 0) <= 0) updateAI(s, dt, st);
      if ((s.stunT || 0) <= 0) autoMineNearby(s, dt, st);

      const slow = root.slowFactor(s) * ((s.slowT || 0) > 0 ? 0.55 : 1.0);
      s.slowT = Math.max(0, (s.slowT || 0) - dt);
      const dashMult = (s.dashT || 0) > 0 ? 2.1 : 1.0;
      s.vx *= Math.pow(0.18, dt);
      s.vy *= Math.pow(0.18, dt);
      const maxSpd = s.maxSpeed * (isHuman ? s.throttle : 1.0) * slow * dashMult;
      const spd = Math.hypot(s.vx, s.vy);
      if (spd > maxSpd && spd > 0.001) {
        s.vx = (s.vx / spd) * maxSpd;
        s.vy = (s.vy / spd) * maxSpd;
      }

      s.x += s.vx * dt;
      s.y += s.vy * dt;
      clampToOval(s, 30);

      const dStar = root.dist(s, st.star);
      if (dStar < st.star.radius + 230) {
        s.energy = Math.min(s.maxEnergy, s.energy + 12 * dt);
      }

      for (const pl of st.planets) {
        if (root.dist(s, pl) < pl.radius + 150) {
          s.fuel = Math.min(s.maxFuel, s.fuel + 11 * dt);
        }
      }
      // Baráti Anyahajó (Battleship) közelsége lassan tölti az üzemanyagot
      for (const ally of st.ships) {
        if (ally && ally !== s && ally.team === s.team && ally.respawnTimer <= 0 && ally.shipClass === "battleship" && root.dist(s, ally) < 190) {
          s.fuel = Math.min(s.maxFuel, s.fuel + 7.5 * dt);
          break;
        }
      }

      s.hp = Math.min(s.maxHp, s.hp + (s.maxHp / 200) * dt);
      s.armor = Math.min(s.maxArmor, s.armor + (s.maxArmor / 110) * dt);
      s.fuel = Math.min(s.maxFuel, s.fuel + (s.maxFuel / 400) * dt);
      s.energy = Math.min(s.maxEnergy, s.energy + (s.maxEnergy / 35) * dt);

      const ownBase = st.bases[s.team];
      const dToBase = root.dist(s, ownBase);
      if (dToBase < ownBase.radius + 130) {
        // Dokkolásonként egyszer vonja le a beállított százalékot (10–100%), nem időközönként!
        if (!s.dockedAtBase) {
          s.dockedAtBase = true;
          if (s.cargo >= 1) {
            const pct = root.clamp(Number(s.baseTaxPct) || 25, 10, 100);
            const tax = Math.max(1, Math.round(s.cargo * (pct / 100)));
            const spaceInBase = Math.max(0, ownBase.maxStorage - ownBase.materials);
            const toDeliver = Math.min(tax, spaceInBase);
            if (toDeliver > 0) {
              const removed = removeShipCargo(s, toDeliver);
              ownBase.materials = Math.min(ownBase.maxStorage, ownBase.materials + removed);
              ownBase.points += Math.max(1, Math.floor(removed * 0.35));
              s.points += Math.max(1, Math.floor(removed * 0.15));
              if (st.beams.length < 180) {
                st.beams.push({ x1: s.x, y1: s.y, x2: ownBase.x, y2: ownBase.y, color: "#ffd43b", life: 0.18, width: 4 });
              }
              root.playToneAt(s.x, s.y, 440, 680, 0.1, "sine", 0.03, false, 1600);
            }
          }
        }
        if (s.maxHp - s.hp > 0 && ownBase.materials > 0.2) {
          const heal = Math.min(s.maxHp - s.hp, 26 * dt, ownBase.materials * 5);
          s.hp += heal;
          ownBase.materials = Math.max(0, ownBase.materials - heal * 0.12);
        }
        if (s.maxArmor - s.armor > 0 && ownBase.materials > 0.2) {
          const rep = Math.min(s.maxArmor - s.armor, 22 * dt, ownBase.materials * 5);
          s.armor += rep;
          ownBase.materials = Math.max(0, ownBase.materials - rep * 0.12);
        }
        if (s.maxFuel - s.fuel > 0 && ownBase.fuel > 0.2) {
          const fu = Math.min(s.maxFuel - s.fuel, 16 * dt, ownBase.fuel);
          s.fuel += fu;
          ownBase.fuel -= fu;
        }
        if (s.maxEnergy - s.energy > 0 && ownBase.energy > 0.2) {
          const en = Math.min(s.maxEnergy - s.energy, 22 * dt, ownBase.energy);
          s.energy += en;
          ownBase.energy -= en;
        }
      } else {
        // Ha eltávolodott a bázis dokkolási zónájától (kis hiszterézissel), a következő visszatérés új dokkolásnak számít
        if (dToBase > ownBase.radius + 165) {
          s.dockedAtBase = false;
        }
        const enFactor = s.energy > 0 ? 1 : 0.45;
        s.hp = Math.min(s.maxHp, s.hp + s.regenRate * 0.35 * enFactor * dt);
        s.armor = Math.min(s.maxArmor, s.armor + s.regenRate * 0.45 * enFactor * dt);
        s.energy = Math.min(s.maxEnergy, s.energy + 3.2 * enFactor * dt);
      }
    }

    // Aszteroidák, konténerek, roncsok mozgása
    const HX_N = root.HALF_X || 4400;
    const HY_N = root.HALF_Y || 2600;
    for (const n of st.nodes) {
      if (n.respawnTimer > 0) {
        n.respawnTimer -= dt;
        if (n.respawnTimer <= 0) root.placeNodeEnteringSystem(n);
        continue;
      }
      n.rot += n.rotSpeed * dt;
      n.x += n.vx * dt;
      n.y += n.vy * dt;
      if (n.x < -HX_N - 220 || n.x > HX_N + 220 || n.y < -HY_N - 220 || n.y > HY_N + 220) {
        root.placeNodeEnteringSystem(n);
      }
    }

    // Ütközések feloldása és ütközési sebzés
    const activeShips = st.ships.filter(s => s.respawnTimer <= 0);
    const activeNodes = st.nodes.filter(n => n.respawnTimer <= 0);
    const allStructures = [st.bases.blue, st.bases.red, ...st.turrets];

    if (st.kraken) {
      for (const s of activeShips) {
        if (!st.kraken) break;
        const kx = st.kraken.x, ky = st.kraken.y;
        const impact = root.resolveCircleCollision(s, st.kraken, 0.7);
        if (impact && impact > 20) {
          damageShip(s, impact * 0.14, null, st);
          damageKraken(impact * 0.14, s, st);
          root.spawnParticles((s.x + kx) * 0.5, (s.y + ky) * 0.5, "#da77f2", 8, false, st);
          root.playToneAt(s.x, s.y, 130, 65, 0.12, "sawtooth", 0.03);
        }
      }
    }

    for (let i = 0; i < activeShips.length; i++) {
      for (let j = i + 1; j < activeShips.length; j++) {
        const a = activeShips[i], b = activeShips[j];
        const impact = root.resolveCircleCollision(a, b, 0.7);
        if (impact && impact > 55) {
          damageShip(a, impact * 0.14, b, st);
          damageShip(b, impact * 0.14, a, st);
          root.playToneAt((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 160, 70, 0.11, "triangle", 0.03);
        }
      }
    }

    for (let i = 0; i < activeNodes.length; i++) {
      for (let j = i + 1; j < activeNodes.length; j++) {
        const a = activeNodes[i], b = activeNodes[j];
        const impact = root.resolveCircleCollision(a, b, 0.8);
        if (impact && impact > 35) {
          damageNode(a, impact * 0.22, null, false, st);
          damageNode(b, impact * 0.22, null, false, st);
        }
      }
    }

    for (const s of activeShips) {
      for (const n of activeNodes) {
        const impact = root.resolveCircleCollision(s, n, 0.72);
        if (impact && impact > 40) {
          damageShip(s, impact * 0.18, null, st);
          damageNode(n, impact * 0.216, s, false, st);
          root.playToneAt(s.x, s.y, 145, 65, 0.1, "triangle", 0.025);
        }
      }
      // Hajók áthaladhatnak a Napon és a bolygókon (nincs bolygó-ütközés)
      for (const stObj of allStructures) {
        const impact = root.resolveCircleCollision(s, stObj, 0.55);
        if (impact && impact > 40) {
          damageShip(s, impact * 0.16, null, st);
          if (stObj.team) {
            if (stObj.team !== s.team) damageBase(stObj, impact * 0.08, s, st);
          } else {
            damageTurret(stObj, impact * 0.096, s, st);
          }
        }
      }
    }

    // A csoport (fekete lyuk, nap, bolygók, holdak): NINCS dinamikus ütközés!
    // B csoport (bázisok, lőtornyok, hajók, karaván, drónok): mindenki dinamikus ütközés + sebződés!
    const activeDrones = (st.drones || []).filter(dr => dr && dr.hp > 0);
    for (let i = 0; i < activeDrones.length; i++) {
      const dr = activeDrones[i];
      if (!dr.mass) dr.mass = 1.2;
      for (const s of activeShips) {
        const imp = root.resolveCircleCollision(dr, s, 0.7);
        if (imp && imp > 40) {
          dr.hp -= imp * 0.18;
          damageShip(s, imp * 0.08, null, st);
        }
      }
      for (let j = i + 1; j < activeDrones.length; j++) {
        const dr2 = activeDrones[j];
        const imp = root.resolveCircleCollision(dr, dr2, 0.75);
        if (imp && imp > 40) {
          dr.hp -= imp * 0.16;
          dr2.hp -= imp * 0.16;
        }
      }
      for (const stObj of allStructures) {
        const imp = root.resolveCircleCollision(dr, stObj, 0.65);
        if (imp && imp > 40) {
          dr.hp -= imp * 0.16;
          if (stObj.team) {
            if (stObj.team !== dr.team) damageBase(stObj, imp * 0.05, null, st);
          } else {
            damageTurret(stObj, imp * 0.05, null, st);
          }
        }
      }
    }

    for (const n of activeNodes) {
      for (const stObj of allStructures) {
        const impact = root.resolveCircleCollision(n, stObj, 0.65);
        if (impact && impact > 30) {
          damageNode(n, impact * 0.25, null, false, st);
          if (stObj.team) damageBase(stObj, impact * 0.1, null, st);
          else damageTurret(stObj, impact * 0.15, null, st);
        }
      }
    }

    // Elfoglalható tornyok (cargo, aszteroida vonzás/lövés, pickup beszippantás, frakció enyhe töltése, szállító rakodás)
    for (const t of st.turrets) {
      t.fireCd = Math.max(0, t.fireCd - dt);
      t.cargo = t.cargo || 0;
      t.maxCargo = t.maxCargo || 120;
      const prevOwner = t.owner;
      let blueNear = 0, redNear = 0;
      for (const s of activeShips) {
        const dst = root.dist(s, t);
        if (dst < 135) {
          if (s.team === "blue") blueNear++;
          else redNear++;
        }
        // Birtokolt torony kicsit tölti a frakcióját és kiszolgálja a Szállító (carrier) hajókat
        if (t.owner && s.team === t.owner) {
          if (dst < 220) {
            s.hp = Math.min(s.maxHp, s.hp + 3.5 * dt);
            s.armor = Math.min(s.maxArmor, s.armor + 2.5 * dt);
            s.energy = Math.min(s.maxEnergy, s.energy + 4.0 * dt);
          }
          if (s.shipClass === "carrier" && dst < t.radius + 95 && t.cargo > 0 && s.cargo < s.maxCargo) {
            const take = Math.min(t.cargo, s.maxCargo - s.cargo, 28 * dt);
            if (take > 0) {
              t.cargo -= take;
              addShipCargo(s, take);
              if (st.beams.length < 180 && Math.random() < dt * 8) {
                st.beams.push({ x1: t.x, y1: t.y, x2: s.x, y2: s.y, color: "#ffd43b", life: 0.08, width: 3 });
              }
            }
          }
        }
      }
      if (t.owner) {
        // Birtokolt torony vonzza a közeli aszteroidákat és beszippantja a nyersanyag-csomagokat
        for (const n of activeNodes) {
          const dn = root.dist(t, n);
          if (dn < 260 && dn > t.radius + 10) {
            n.vx = (n.vx || 0) + ((t.x - n.x) / dn) * 35 * dt;
            n.vy = (n.vy || 0) + ((t.y - n.y) / dn) * 35 * dt;
          }
        }
        for (let pi = (st.pickups || []).length - 1; pi >= 0; pi--) {
          const pk = st.pickups[pi];
          if (!pk) continue;
          const dp = root.dist(t, pk);
          if (dp < 220) {
            if (dp < t.radius + pk.radius + 12) {
              t.cargo = Math.min(t.maxCargo, t.cargo + (pk.mat || 5));
              st.pickups.splice(pi, 1);
            } else {
              pk.x += ((t.x - pk.x) / Math.max(1, dp)) * 155 * dt;
              pk.y += ((t.y - pk.y) / Math.max(1, dp)) * 155 * dt;
            }
          }
        }
      }
      if (blueNear > redNear) t.captureProgress = root.clamp(t.captureProgress + (18 + blueNear * 6) * dt, -100, 100);
      else if (redNear > blueNear) t.captureProgress = root.clamp(t.captureProgress - (18 + redNear * 6) * dt, -100, 100);
      if (t.captureProgress >= 60) t.owner = "blue";
      else if (t.captureProgress <= -60) t.owner = "red";
      else if (Math.abs(t.captureProgress) < 15) t.owner = null;

      if (t.owner && t.owner !== prevOwner) {
        root.playToneAt(t.x, t.y, 350, 620, 0.16, "triangle", 0.035, false, 2200);
      }

      if (t.owner && t.fireCd <= 0) {
        const target = activeShips.find(s => s.team !== t.owner && !isShipStealthed(s) && root.dist(s, t) < 420)
          || activeNodes.find(n => root.dist(n, t) < 260);
        if (target && st.projectiles.length < 360) {
          t.fireCd = 0.85;
          const a = Math.atan2(target.y - t.y, target.x - t.x);
          st.projectiles.push({
            ownerId: "turret-" + t.id, team: t.owner, kind: "turret",
            x: t.x + Math.cos(a) * (t.radius + 4), y: t.y + Math.sin(a) * (t.radius + 4),
            vx: Math.cos(a) * 510, vy: Math.sin(a) * 510,
            dmg: 30, life: 1.0, color: t.owner === "blue" ? "#4dabf7" : "#ff6b6b"
          });
          root.playToneAt(t.x, t.y, 580, 240, 0.07, "square", 0.02, false, 1800);
        }
      }
    }

    // Felvehető nyersanyagok (pickups) mágneses begyűjtése (gyengülő, max 3 mp-es követéssel) és 10-30 mp utáni felrobbanása
    for (let i = st.pickups.length - 1; i >= 0; i--) {
      const pk = st.pickups[i];
      pk.life -= dt;
      if (pk.life <= 0) {
        // Felrobban vizuálisan és hanggal, hogy ne terhelje a szervert!
        root.spawnParticles(pk.x, pk.y, "#ffd43b", 9, true, st);
        root.playExplosionSoundAt(pk.x, pk.y, false);
        st.pickups.splice(i, 1);
        continue;
      }
      pk.vx *= Math.pow(0.25, dt);
      pk.vy *= Math.pow(0.25, dt);

      let collected = false;
      let magnetPulled = false;
      const magT = pk.magnetT || 0;
      const magFade = magT < 3.0 ? Math.max(0, 1 - magT / 3.0) : 0;
      for (const s of activeShips) {
        if (s.cargo >= s.maxCargo) continue;
        const d = Math.hypot(s.x - pk.x, s.y - pk.y);
        if (d < 110 && d > 1 && magFade > 0) {
          pk.vx += ((s.x - pk.x) / d) * 260 * magFade * dt;
          pk.vy += ((s.y - pk.y) / d) * 260 * magFade * dt;
          magnetPulled = true;
        }
        if (d < s.radius + pk.radius + 6) {
          if (addShipCargo(s, pk.mat) > 0) {
            s.points += pk.pts;
            root.playToneAt(s.x, s.y, 520, 780, 0.06, "sine", 0.025, false, 1500);
            collected = true;
            break;
          }
        }
      }
      if (collected) { st.pickups.splice(i, 1); continue; }
      if (magnetPulled) pk.magnetT = Math.min(3.0, magT + dt);
      pk.x = root.clamp(pk.x + pk.vx * dt, -HX_N + 20, HX_N - 20);
      pk.y = root.clamp(pk.y + pk.vy * dt, -HY_N + 20, HY_N - 20);
    }

    // Lövedékek (W1, W2 Twin, Seeker, Bázis, Torony, Kraken)
    for (let i = st.projectiles.length - 1; i >= 0; i--) {
      const p = st.projectiles[i];
      const attacker = st.ships.find(s => s.id === p.ownerId) || null;

      if (p.kind === "seeker") {
        p.homingTime = Math.max(0, (p.homingTime || 0) - dt);
        if (p.homingTime > 0 && attacker) {
          const tgt = findNearestEnemyTarget(attacker, 460, st);
          if (tgt) {
            const desired = Math.atan2(tgt.y - p.y, tgt.x - p.x);
            const curSpd = Math.hypot(p.vx, p.vy) || 430;
            const curAng = Math.atan2(p.vy, p.vx);
            let diffAng = desired - curAng;
            while (diffAng > Math.PI) diffAng -= Math.PI * 2;
            while (diffAng < -Math.PI) diffAng += Math.PI * 2;
            const newAng = curAng + root.clamp(diffAng, -5.2 * dt, 5.2 * dt);
            p.vx = Math.cos(newAng) * curSpd;
            p.vy = Math.sin(newAng) * curSpd;
          }
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;

        let detonate = p.life <= 0;
        if (!detonate && st.kraken && p.team !== "kraken" && Math.hypot(st.kraken.x - p.x, st.kraken.y - p.y) < st.kraken.radius + 10) {
          detonate = true;
        }
        if (!detonate) {
          for (const s of activeShips) {
            if (s.team !== p.team && Math.hypot(s.x - p.x, s.y - p.y) < s.radius + 8) {
              detonate = true;
              break;
            }
          }
        }
        if (!detonate) {
          for (const dr of st.drones) {
            if (dr.team !== p.team && dr.hp > 0 && Math.hypot(dr.x - p.x, dr.y - p.y) < dr.radius + 7) {
              detonate = true;
              break;
            }
          }
        }
        if (!detonate) {
          for (const n of activeNodes) {
            if (Math.hypot(n.x - p.x, n.y - p.y) < n.radius + 7) {
              detonate = true;
              break;
            }
          }
        }
        if (detonate) {
          applyDamageToTargetAt(p.x, p.y, p.dmg, attacker, p.team, p.color, st);
          st.projectiles.splice(i, 1);
        }
        continue;
      }

      // Lövedékek automatikus célzás rásegítője (aimAssist fejlesztés)
      if ((p.aimAssist || 0) > 0 && p.kind !== "seeker" && attacker) {
        const tgt = findNearestEnemyTarget(attacker, 320, st);
        if (tgt) {
          const desired = Math.atan2(tgt.y - p.y, tgt.x - p.x);
          const curSpd = Math.hypot(p.vx, p.vy) || 500;
          const curAng = Math.atan2(p.vy, p.vx);
          let diffAng = desired - curAng;
          while (diffAng > Math.PI) diffAng -= Math.PI * 2;
          while (diffAng < -Math.PI) diffAng += Math.PI * 2;
          const turnRate = Math.min(3.4, 0.8 + p.aimAssist * 0.45);
          const newAng = curAng + root.clamp(diffAng, -turnRate * dt, turnRate * dt);
          p.vx = Math.cos(newAng) * curSpd;
          p.vy = Math.sin(newAng) * curSpd;
        }
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) { st.projectiles.splice(i, 1); continue; }

      let hit = false;

      if (p.kind === "base") {
        for (let j = st.projectiles.length - 1; j >= 0; j--) {
          if (i === j) continue;
          const other = st.projectiles[j];
          if (other.team !== p.team && Math.hypot(other.x - p.x, other.y - p.y) < 12) {
            root.spawnParticles(other.x, other.y, "#ffd43b", 4, false, st);
            root.playToneAt(other.x, other.y, 420, 190, 0.05, "triangle", 0.018);
            st.projectiles.splice(j, 1);
            if (j < i) i--;
            hit = true;
            break;
          }
        }
      }
      if (!hit && st.kraken && p.team !== "kraken" && Math.hypot(st.kraken.x - p.x, st.kraken.y - p.y) < st.kraken.radius + 6) {
        damageKraken(p.dmg, attacker, st);
        root.spawnParticles(p.x, p.y, "#da77f2", 6, false, st);
        root.playToneAt(p.x, p.y, 290, 140, 0.06, "sawtooth", 0.022);
        hit = true;
      }
      if (!hit) {
        for (const s of activeShips) {
          // 20%-kal nagyobb hitbox a hajókon és lövedékeken
          if (s.team !== p.team && Math.hypot(s.x - p.x, s.y - p.y) < s.radius * 1.2 + 6) {
            damageShip(s, p.dmg, attacker, st);
            root.spawnParticles(p.x, p.y, p.color, 6, false, st);
            root.playToneAt(p.x, p.y, 340, 150, 0.06, "square", 0.022);
            if (p.kind === "spark") {
              s.slowT = 1.0; // 1 másodpercre lassítja az ellenfelet
              s.w1Cd = Math.min(2.0, (s.w1Cd || 0) + 0.35); // Lassítja az ellenség fegyverét is
              s.w2Cd = Math.min(2.5, (s.w2Cd || 0) + 0.45);
              if ((p.chainLeft || 0) > 0) {
                let nextTgt = null, bestD = 380;
                for (const o of activeShips) {
                  if (o !== s && o.team !== p.team && !isShipStealthed(o)) {
                    const d2 = Math.hypot(o.x - s.x, o.y - s.y);
                    if (d2 < bestD) { bestD = d2; nextTgt = o; }
                  }
                }
                for (const dr of (st.drones || [])) {
                  if (dr && dr.team !== p.team && dr.hp > 0) {
                    const d2 = Math.hypot(dr.x - s.x, dr.y - s.y);
                    if (d2 < bestD) { bestD = d2; nextTgt = dr; }
                  }
                }
                if (!nextTgt && st.kraken && Math.hypot(st.kraken.x - s.x, st.kraken.y - s.y) < bestD) {
                  nextTgt = st.kraken;
                }
                if (nextTgt && st.projectiles.length < 360) {
                  const ca = Math.atan2(nextTgt.y - s.y, nextTgt.x - s.x);
                  st.projectiles.push({
                    ownerId: p.ownerId, team: p.team, kind: "spark",
                    x: s.x, y: s.y,
                    vx: Math.cos(ca) * 500, vy: Math.sin(ca) * 500,
                    dmg: p.dmg * 0.72, life: 0.82,
                    chainLeft: p.chainLeft - 1,
                    color: "#99e9f2"
                  });
                }
              }
            }
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        for (let di = st.drones.length - 1; di >= 0; di--) {
          const dr = st.drones[di];
          if (dr.team !== p.team && Math.hypot(dr.x - p.x, dr.y - p.y) < dr.radius + 4) {
            dr.hp -= p.dmg;
            root.spawnParticles(p.x, p.y, p.color, 4, false, st);
            root.playToneAt(p.x, p.y, 380, 170, 0.05, "square", 0.018);
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        for (const cv of (st.convoys || [])) {
          if (cv && cv.hp > 0 && Math.hypot(cv.x - p.x, cv.y - p.y) < cv.radius + 6) {
            damageConvoy(cv, p.dmg, attacker, st);
            root.spawnParticles(p.x, p.y, "#ffd43b", 5, false, st);
            hit = true;
            break;
          }
        }
      }
      if (!hit && Array.isArray(st.krakenMinions)) {
        for (const km of st.krakenMinions) {
          if (km && km.hp > 0 && Math.hypot(km.x - p.x, km.y - p.y) < km.radius + 6) {
            km.hp -= p.dmg;
            root.spawnParticles(p.x, p.y, "#9c36b5", 5, false, st);
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        for (const tKey of ["blue", "red"]) {
          if (tKey === p.team) continue;
          const b = st.bases[tKey];
          if (Math.hypot(b.x - p.x, b.y - p.y) < b.radius + 4) {
            damageBase(b, p.dmg, attacker, st);
            root.spawnParticles(p.x, p.y, p.color, 6, false, st);
            root.playToneAt(p.x, p.y, 240, 110, 0.07, "triangle", 0.022);
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        for (const t of st.turrets) {
          if (t.owner !== p.team && Math.hypot(t.x - p.x, t.y - p.y) < t.radius + 4) {
            damageTurret(t, p.dmg * 0.7, attacker, st);
            root.spawnParticles(p.x, p.y, p.color, 5, false, st);
            root.playToneAt(p.x, p.y, 260, 120, 0.06, "triangle", 0.02);
            hit = true;
            break;
          }
        }
      }
      if (!hit) {
        for (const n of activeNodes) {
          if (Math.hypot(n.x - p.x, n.y - p.y) < n.radius + 5) {
            damageNode(n, p.dmg, attacker, false, st);
            root.spawnParticles(p.x, p.y, "#ffd43b", 5, false, st);
            root.playToneAt(p.x, p.y, 310, 130, 0.05, "triangle", 0.018);
            hit = true;
            break;
          }
        }
      }
      if (hit) st.projectiles.splice(i, 1);
    }

    // Sugarak, részecskék, lökéshullámok életideje
    for (let i = st.beams.length - 1; i >= 0; i--) {
      st.beams[i].life -= dt;
      if (st.beams[i].life <= 0) st.beams.splice(i, 1);
    }
    for (let i = st.particles.length - 1; i >= 0; i--) {
      const pt = st.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.life -= dt;
      if (pt.life <= 0) st.particles.splice(i, 1);
    }
    for (let i = st.shockwaves.length - 1; i >= 0; i--) {
      const sw = st.shockwaves[i];
      sw.life -= dt;
      sw.r += (sw.maxR - sw.r) * Math.min(1, dt * 11);
      if (sw.life <= 0) st.shockwaves.splice(i, 1);
    }
  }

  // ================= KIFOSZTHATÓ ÉS VÉDELMEZHETŐ KONVOJOK =================
  function spawnConvoy(st) {
    const HX = root.HALF_X || 4400;
    const HY = root.HALF_Y || 2600;
    if (!st.convoys) st.convoys = [];
    const fromLeft = Math.random() < 0.5;
    const sx = fromLeft ? -HX - 100 : HX + 100;
    const sy = root.rand(-HY * 0.55, HY * 0.55);
    const tx = fromLeft ? HX + 150 : -HX - 150;
    const ty = root.rand(-HY * 0.55, HY * 0.55);
    const ang = Math.atan2(ty - sy, tx - sx);
    const spd = root.rand(68, 105); // Kicsit lassabbak
    const count = root.randInt(2, 5); // 2-5 darab
    const types = ["cargo", "tanker", "miner"];
    for (let i = 0; i < count; i++) {
      if (st.convoys.length >= 12) break;
      const cType = types[root.randInt(0, types.length - 1)];
      const maxHp = cType === "tanker" ? 340 : (cType === "miner" ? 280 : 240);
      // Véletlenszerű, nem egy vonalban lévő formáció
      const offAlong = root.rand(-140, 140) - i * root.rand(55, 110);
      const offPerp = root.rand(-135, 135);
      const perpAng = ang + Math.PI / 2;
      st.convoys.push({
        type: cType,
        x: sx + Math.cos(ang) * offAlong + Math.cos(perpAng) * offPerp,
        y: sy + Math.sin(ang) * offAlong + Math.sin(perpAng) * offPerp,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        targetX: tx + Math.cos(perpAng) * offPerp,
        targetY: ty + Math.sin(perpAng) * offPerp,
        baseSpeed: spd,
        mass: 4.2,
        angle: ang,
        radius: cType === "tanker" ? 21 : 17,
        hp: maxHp,
        maxHp,
        giftCd: 2.5,
        fireCd: root.rand(0.4, 1.0),
        hostileTimers: {},
        teamHits: { blue: [], red: [] },
        warWith: { blue: false, red: false }
      });
    }
  }

  function damageConvoy(cv, amount, attackerShip, st) {
    if (!cv || !st) return;
    cv.hp -= amount;
    if (attackerShip && attackerShip.id) {
      cv.hostileTimers = cv.hostileTimers || {};
      cv.hostileTimers[attackerShip.id] = 12.0; // Aki megtámadja, 12 mp-ig nem kap védelmezői jutalmat
    }
    if (attackerShip && (attackerShip.team === "blue" || attackerShip.team === "red")) {
      const tm = attackerShip.team;
      cv.teamHits = cv.teamHits || { blue: [], red: [] };
      const nowT = st.time || 0;
      cv.teamHits[tm].push(nowT);
      cv.teamHits[tm] = cv.teamHits[tm].filter(t0 => nowT - t0 <= 10.0);
      // Ha egy frakció 3-szor eltalálja 10 másodpercen belül, háborúba lépnek az adott frakcióval!
      if (cv.teamHits[tm].length >= 3) {
        cv.warWith = cv.warWith || { blue: false, red: false };
        cv.warWith[tm] = true;
      }
    }
    if (cv.hp > 0) return;
    root.spawnPickups(cv.x, cv.y, 4, 14, 10, st);
    root.spawnParticles(cv.x, cv.y, "#ffd43b", 20, true, st);
    root.playExplosionSoundAt(cv.x, cv.y, true, st);
    if (attackerShip) attackerShip.points += 30;
  }

  function updateConvoys(dt, st) {
    if (!st.convoys) st.convoys = [];
    st.convoyCd = (typeof st.convoyCd === "number" ? st.convoyCd : root.rand(20, 36)) - dt;
    if (st.convoyCd <= 0) {
      st.convoyCd = root.rand(24, 42);
      spawnConvoy(st);
    }

    const HX = (root.HALF_X || 4400) + 240;
    const HY = (root.HALF_Y || 2600) + 240;
    for (let i = st.convoys.length - 1; i >= 0; i--) {
      const cv = st.convoys[i];
      if (!cv || cv.hp <= 0 || Math.abs(cv.x) > HX || Math.abs(cv.y) > HY) {
        st.convoys.splice(i, 1);
        continue;
      }
      // Kis konvoj AI: akadály-kikerülés, elakadáskor visszatolatás, majd visszatérés az eredeti úti cél felé
      cv.reverseT = Math.max(0, (cv.reverseT || 0) - dt);
      const curSpd = Math.hypot(cv.vx || 0, cv.vy || 0);
      if (curSpd < 18 && cv.reverseT <= 0) {
        cv.stuckT = (cv.stuckT || 0) + dt;
        if (cv.stuckT > 0.45) {
          cv.reverseT = 0.85; // Visszatolat
          cv.stuckT = 0;
        }
      } else {
        cv.stuckT = 0;
      }

      if (typeof cv.targetX === "number" && typeof cv.targetY === "number") {
        const dxT = cv.targetX - cv.x, dyT = cv.targetY - cv.y;
        const dT = Math.hypot(dxT, dyT);
        if (dT > 10) {
          const spd0 = cv.baseSpeed || 85;
          let dirX = dxT / dT, dirY = dyT / dT;
          // Akadály ellenőrzése elöl (bázisok, tornyok, aszteroidák)
          const obstacles = [st.bases?.blue, st.bases?.red, ...(st.turrets || [])].filter(Boolean);
          for (const ob of obstacles) {
            const ox = ob.x - cv.x, oy = ob.y - cv.y;
            const od = Math.hypot(ox, oy);
            if (od > 1 && od < (ob.radius || 30) + cv.radius + 95) {
              // Merőleges kikerülés
              const sideSign = (ox * dirY - oy * dirX) >= 0 ? 1 : -1;
              dirX += (-oy / od) * sideSign * 1.1;
              dirY += (ox / od) * sideSign * 1.1;
              const nl = Math.hypot(dirX, dirY) || 1;
              dirX /= nl; dirY /= nl;
              break;
            }
          }
          if (cv.reverseT > 0) {
            dirX = -dirX * 0.85;
            dirY = -dirY * 0.85;
          }
          const desVx = dirX * spd0;
          const desVy = dirY * spd0;
          const steer = Math.min(1, dt * 2.2);
          cv.vx += (desVx - cv.vx) * steer;
          cv.vy += (desVy - cv.vy) * steer;
          if (cv.reverseT <= 0) cv.angle = Math.atan2(cv.vy, cv.vx);
        }
      }
      cv.x += cv.vx * dt;
      cv.y += cv.vy * dt;

      // Konvojok élő viselkedése: bányásznak útközben + töltődnek a Napnál és bolygóknál
      const nd = (st.nodes || []).find(n => n && n.respawnTimer <= 0 && root.dist(cv, n) < 175);
      if (nd) {
        damageNode(nd, 10 * dt, null, false, st);
        if (st.beams.length < 180) {
          st.beams.push({ x1: cv.x, y1: cv.y, x2: nd.x, y2: nd.y, color: "#ffd43b", life: 0.05 });
        }
      }
      if (st.star && root.dist(cv, st.star) < st.star.radius + 260) {
        cv.hp = Math.min(cv.maxHp, cv.hp + 12 * dt);
      }
      for (const pl of (st.planets || [])) {
        if (pl && root.dist(cv, pl) < pl.radius + 170) {
          cv.hp = Math.min(cv.maxHp, cv.hp + 10 * dt);
          break;
        }
      }
      // Dinamikus ütközés hajókkal, Kraken-nel, kis szörnyekkel, aszteroidákkal, tornyokkal, bázisokkal
      for (const s of (st.ships || [])) {
        if (!s || s.respawnTimer > 0) continue;
        const imp = root.resolveCircleCollision(cv, s, 0.65);
        if (imp && imp > 45) {
          damageShip(s, imp * 0.12, null, st);
          damageConvoy(cv, imp * 0.12, s, st);
        }
      }
      if (st.kraken) {
        const impK = root.resolveCircleCollision(cv, st.kraken, 0.65);
        if (impK && impK > 20) {
          damageConvoy(cv, impK * 0.16, null, st);
          damageKraken(impK * 0.12, null, st);
        }
      }
      for (const km of (st.krakenMinions || [])) {
        if (km && km.hp > 0) {
          const impM = root.resolveCircleCollision(cv, km, 0.65);
          if (impM && impM > 20) { km.hp -= impM * 0.2; damageConvoy(cv, impM * 0.1, null, st); }
        }
      }
      for (const n of (st.nodes || [])) {
        if (n && n.respawnTimer <= 0) {
          const impN = root.resolveCircleCollision(cv, n, 0.65);
          if (impN && impN > 25) { damageNode(n, impN * 0.2, null, false, st); damageConvoy(cv, impN * 0.1, null, st); }
        }
      }
      for (const dr of (st.drones || [])) {
        if (dr && dr.hp > 0) {
          const impD = root.resolveCircleCollision(cv, dr, 0.65);
          if (impD && impD > 40) {
            dr.hp -= impD * 0.16;
            damageConvoy(cv, impD * 0.08, null, st);
          }
        }
      }
      for (const t of (st.turrets || [])) {
        if (t) {
          const impT = root.resolveCircleCollision(cv, t, 0.65);
          if (impT && impT > 40) {
            damageConvoy(cv, impT * 0.12, null, st);
            damageTurret(t, impT * 0.10, null, st);
          }
        }
      }
      if (st.bases) {
        if (st.bases.blue) {
          const impB = root.resolveCircleCollision(cv, st.bases.blue, 0.65);
          if (impB && impB > 40) {
            damageConvoy(cv, impB * 0.12, null, st);
            damageBase(st.bases.blue, impB * 0.06, null, st);
          }
        }
        if (st.bases.red) {
          const impR = root.resolveCircleCollision(cv, st.bases.red, 0.65);
          if (impR && impR > 40) {
            damageConvoy(cv, impR * 0.12, null, st);
            damageBase(st.bases.red, impR * 0.06, null, st);
          }
        }
      }
      for (let j = i - 1; j >= 0; j--) {
        const otherCv = st.convoys[j];
        if (otherCv && otherCv.hp > 0) {
          const impC = root.resolveCircleCollision(cv, otherCv, 0.65);
          if (impC && impC > 40) {
            damageConvoy(cv, impC * 0.10, null, st);
            damageConvoy(otherCv, impC * 0.10, null, st);
          }
        }
      }
      // Háború esetén visszalőnek az adott frakcióra, miközben mennek tovább az útjukon
      cv.fireCd = Math.max(0, (cv.fireCd || 0) - dt);
      if (cv.fireCd <= 0 && cv.warWith && (cv.warWith.blue || cv.warWith.red)) {
        const tgt = (st.ships || []).find(s => s && s.respawnTimer <= 0 && cv.warWith[s.team] && !isShipStealthed(s) && root.dist(cv, s) < 420);
        if (tgt && st.projectiles.length < 360) {
          cv.fireCd = 0.95;
          const fa = Math.atan2(tgt.y - cv.y, tgt.x - cv.x);
          st.projectiles.push({
            ownerId: "convoy", team: "convoy", kind: "w1",
            x: cv.x + Math.cos(fa) * (cv.radius + 6),
            y: cv.y + Math.sin(fa) * (cv.radius + 6),
            vx: Math.cos(fa) * 460, vy: Math.sin(fa) * 460,
            dmg: 14, life: 1.0, color: "#ff922b"
          });
          root.playToneAt(cv.x, cv.y, 440, 200, 0.08, "square", 0.025, false, 1600, st);
        }
      }
      for (const k of Object.keys(cv.hostileTimers || {})) {
        cv.hostileTimers[k] -= dt;
        if (cv.hostileTimers[k] <= 0) delete cv.hostileTimers[k];
      }
      cv.giftCd -= dt;
      if (cv.giftCd <= 0) {
        cv.giftCd = 2.5;
        for (const s of (st.ships || [])) {
          if (!s || s.respawnTimer > 0) continue;
          if (cv.hostileTimers && cv.hostileTimers[s.id]) continue;
          if (Math.hypot(s.x - cv.x, s.y - cv.y) < 230) {
            // Aki követi / védelmezi a konvojt: alapanyagot kap és minden értéke töltődik kicsit!
            addShipCargo(s, 6);
            s.hp = Math.min(s.maxHp, s.hp + s.maxHp * 0.04);
            s.armor = Math.min(s.maxArmor, s.armor + s.maxArmor * 0.04);
            s.fuel = Math.min(s.maxFuel, s.fuel + s.maxFuel * 0.05);
            s.energy = Math.min(s.maxEnergy, s.energy + s.maxEnergy * 0.06);
            if (st.beams.length < 180) {
              st.beams.push({ x1: cv.x, y1: cv.y, x2: s.x, y2: s.y, color: "#51e07f", life: 0.12 });
            }
          }
        }
      }
    }

    // Kis Kraken szörnyek (1-3 db) véletlenszerű belépése a naprendszerbe + frissítése
    st.krakenMinions = st.krakenMinions || [];
    st.minionSpawnCd = (typeof st.minionSpawnCd === "number" ? st.minionSpawnCd : root.rand(20, 38)) - dt;
    if (st.minionSpawnCd <= 0 && st.krakenMinions.length < 5) {
      st.minionSpawnCd = root.rand(24, 44);
      const cnt = root.randInt(1, 3);
      const side = root.randInt(0, 3);
      const HX2 = root.HALF_X || 4400, HY2 = root.HALF_Y || 2600;
      const sx = side === 1 ? HX2 - 80 : (side === 3 ? -HX2 + 80 : root.rand(-HX2 * 0.6, HX2 * 0.6));
      const sy = side === 0 ? -HY2 + 80 : (side === 2 ? HY2 - 80 : root.rand(-HY2 * 0.6, HY2 * 0.6));
      for (let k = 0; k < cnt; k++) {
        st.krakenMinions.push({
          x: sx + root.rand(-55, 55), y: sy + root.rand(-55, 55),
          vx: 0, vy: 0, radius: 14, hp: 160, maxHp: 160, eatenMat: 0,
          phase: root.rand(0, Math.PI * 2), attackCd: root.rand(0.5, 1.5)
        });
      }
    }
    if (Array.isArray(st.krakenMinions)) {
      for (let i = st.krakenMinions.length - 1; i >= 0; i--) {
        const km = st.krakenMinions[i];
        if (!km || km.hp <= 0) {
          if (km) root.spawnParticles(km.x, km.y, "#7048e8", 10, true, st);
          st.krakenMinions.splice(i, 1);
          continue;
        }
        km.phase = (km.phase || 0) + dt * 5;
        km.attackCd = Math.max(0, (km.attackCd || 0) - dt);
        // Nyersanyag felvétele: minél többet eszik, annál erősebb a sebzése!
        for (let pi = (st.pickups || []).length - 1; pi >= 0; pi--) {
          const pk = st.pickups[pi];
          if (pk && Math.hypot(pk.x - km.x, pk.y - km.y) < km.radius + pk.radius + 14) {
            km.eatenMat = (km.eatenMat || 0) + (pk.mat || 5);
            km.hp = Math.min(km.maxHp + 80, km.hp + 12);
            st.pickups.splice(pi, 1);
          }
        }
        const anchor = st.kraken || { x: 0, y: 0 };
        const dx = anchor.x + Math.cos(km.phase * 0.4) * 140 - km.x;
        const dy = anchor.y + Math.sin(km.phase * 0.4) * 140 - km.y;
        // A kis Krakenek is maximum 3 másodpercig állhatnak néha
        if ((km.pauseT || 0) > 0) {
          km.pauseT = Math.max(0, km.pauseT - dt);
          km.vx = (km.vx || 0) * Math.pow(0.22, dt);
          km.vy = (km.vy || 0) * Math.pow(0.22, dt);
        } else {
          if (Math.random() < 0.0035 * Math.max(1, dt * 60)) km.pauseT = root.rand(0.8, 3.0);
          km.vx = (km.vx || 0) * Math.pow(0.22, dt) + dx * 0.72 * dt;
          km.vy = (km.vy || 0) * Math.pow(0.22, dt) + dy * 0.72 * dt;
        }
        const kmSpd = Math.hypot(km.vx, km.vy);
        if (kmSpd < 12) {
          km.stopT = (km.stopT || 0) + dt;
          if (km.stopT >= 3.0) {
            km.pauseT = 0;
            km.stopT = 0;
            const nAng = root.rand(0, Math.PI * 2);
            km.vx += Math.cos(nAng) * 58;
            km.vy += Math.sin(nAng) * 58;
          }
        } else {
          km.stopT = 0;
        }
        const kmSpdAfter = Math.hypot(km.vx, km.vy);
        // A kis Krakenek sokkal lassabbak, mint az űrhajók kezdeti sebessége
        if (kmSpdAfter > 92) { km.vx = (km.vx / kmSpdAfter) * 92; km.vy = (km.vy / kmSpdAfter) * 92; }
        km.x += km.vx * dt;
        km.y += km.vy * dt;
        if (km.attackCd <= 0) {
          const tgt = (st.ships || []).find(s => s && s.respawnTimer <= 0 && Math.hypot(s.x - km.x, s.y - km.y) < 250);
          if (tgt) {
            km.attackCd = 1.35;
            const kmDmg = 14 + Math.min(36, (km.eatenMat || 0) * 0.6);
            damageShip(tgt, kmDmg, null, st);
            if (st.beams.length < 180) st.beams.push({ x1: km.x, y1: km.y, x2: tgt.x, y2: tgt.y, color: "#9c36b5", life: 0.1 });
          }
        }
      }
    }
  }

  // ================= SZÁGULDÓ KIS ASZTEROIDA / METEOR RAJ (1-5 DB) =================
  function spawnMeteorShower(st) {
    const HX = root.HALF_X || 4400;
    const HY = root.HALF_Y || 2600;
    if (!st.meteors) st.meteors = [];
    const count = root.randInt(1, 5);
    const side = root.randInt(0, 3);
    let sx = 0, sy = 0;
    if (side === 0) { sx = root.rand(-HX * 0.85, HX * 0.85); sy = -HY - 90; }
    else if (side === 1) { sx = HX + 90; sy = root.rand(-HY * 0.85, HY * 0.85); }
    else if (side === 2) { sx = root.rand(-HX * 0.85, HX * 0.85); sy = HY + 90; }
    else { sx = -HX - 90; sy = root.rand(-HY * 0.85, HY * 0.85); }

    const tx = root.rand(-HX * 0.5, HX * 0.5);
    const ty = root.rand(-HY * 0.5, HY * 0.5);
    const baseAng = Math.atan2(ty - sy, tx - sx);

    for (let i = 0; i < count; i++) {
      if (st.meteors.length >= 16) break;
      const ang = baseAng + root.rand(-0.18, 0.18);
      const speed = root.rand(420, 860);
      const radius = root.rand(6, 13);
      const dmg = Math.round(root.rand(65, 145)); // Üstökösök sokkal nagyobbat sebeznek
      st.meteors.push({
        x: sx + root.rand(-95, 95),
        y: sy + root.rand(-95, 95),
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        radius,
        dmg,
        hp: Math.round(radius * 4),
        bouncesLeft: Math.random() < 0.45 ? 1 : 0,
        passThroughCelestial: Math.random() < 0.5, // 50% becsapódik vagy áthalad
        life: 14,
        color: Math.random() < 0.5 ? "#ffa94d" : "#ff6b6b"
      });
    }
    const p = root.getActivePlayerShip ? root.getActivePlayerShip(st) : st.ships[0];
    if (p) root.playToneAt(p.x, p.y, 190, 90, 0.28, "sawtooth", 0.035, true, 3000, st);
  }

  function updateMeteors(dt, st) {
    if (!st.meteors) st.meteors = [];
    st.meteorCd = (typeof st.meteorCd === "number" ? st.meteorCd : root.rand(18, 34)) - dt;
    if (st.meteorCd <= 0) {
      st.meteorCd = root.rand(22, 44);
      spawnMeteorShower(st);
    }

    const HX = root.HALF_X || 4400;
    const HY = root.HALF_Y || 2600;
    for (let i = st.meteors.length - 1; i >= 0; i--) {
      const m = st.meteors[i];
      if (!m) { st.meteors.splice(i, 1); continue; }
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.life -= dt;
      if (m.life <= 0 || m.hp <= 0 || Math.abs(m.x) > HX + 280 || Math.abs(m.y) > HY + 280) {
        st.meteors.splice(i, 1);
        continue;
      }

      let destroyed = false;
      // Becsapódás a Napba (50% eséllyel becsapódik, 50% áthalad)
      if (!m.passThroughCelestial && st.star && Math.hypot(m.x - st.star.x, m.y - st.star.y) < st.star.radius + m.radius) {
        root.spawnParticles(m.x, m.y, "#ffd43b", 16, true, st);
        root.playExplosionSoundAt(m.x, m.y, true, st);
        destroyed = true;
      }

      // Becsapódás bolygókba (50% eséllyel becsapódik, 50% áthalad)
      if (!destroyed && !m.passThroughCelestial) {
        for (const pl of (st.planets || [])) {
          if (!pl) continue;
          if (Math.hypot(m.x - pl.x, m.y - pl.y) < pl.radius + m.radius) {
            pl.hp = Math.max(0, (pl.hp || 0) - m.dmg);
            root.spawnParticles(m.x, m.y, pl.color || "#ffa94d", 14, true, st);
            root.playExplosionSoundAt(m.x, m.y, true, st);
            destroyed = true;
            break;
          }
        }
      }

      // Ütközés hajókkal (sebez + meglöki őket, lepattanhat vagy elpusztul)
      if (!destroyed) {
        for (const s of (st.ships || [])) {
          if (!s || s.respawnTimer > 0) continue;
          const dx = s.x - m.x, dy = s.y - m.y;
          const d = Math.hypot(dx, dy);
          if (d < s.radius + m.radius) {
            damageShip(s, m.dmg, null, st);
            const nx = d > 0.01 ? dx / d : 1, ny = d > 0.01 ? dy / d : 0;
            s.vx = (s.vx || 0) + nx * 240;
            s.vy = (s.vy || 0) + ny * 240;
            root.spawnParticles(m.x, m.y, m.color, 12, true, st);
            root.playExplosionSoundAt(m.x, m.y, false, st);
            if (m.bouncesLeft > 0) {
              m.bouncesLeft--;
              m.vx = -m.vx * 0.75 + root.rand(-80, 80);
              m.vy = -m.vy * 0.75 + root.rand(-80, 80);
              m.x -= nx * 16;
              m.y -= ny * 16;
            } else {
              destroyed = true;
            }
            break;
          }
        }
      }

      // Ütközés bázisokkal, tornyokkal, aszteroidákkal
      if (!destroyed && st.bases) {
        for (const key of ["blue", "red"]) {
          const b = st.bases[key];
          if (b && Math.hypot(m.x - b.x, m.y - b.y) < b.radius + m.radius) {
            damageBase(b, m.dmg, null, st);
            root.spawnParticles(m.x, m.y, m.color, 14, true, st);
            root.playExplosionSoundAt(m.x, m.y, true, st);
            destroyed = true;
            break;
          }
        }
      }
      if (!destroyed) {
        for (const t of (st.turrets || [])) {
          if (t && Math.hypot(m.x - t.x, m.y - t.y) < t.radius + m.radius) {
            damageTurret(t, m.dmg, null, st);
            root.spawnParticles(m.x, m.y, m.color, 10, true, st);
            root.playExplosionSoundAt(m.x, m.y, false, st);
            destroyed = true;
            break;
          }
        }
      }
      if (!destroyed) {
        for (const n of (st.nodes || [])) {
          if (n && n.respawnTimer <= 0 && Math.hypot(m.x - n.x, m.y - n.y) < n.radius + m.radius) {
            damageNode(n, m.dmg * 1.4, null, false, st);
            root.spawnParticles(m.x, m.y, "#ffd43b", 10, true, st);
            root.playExplosionSoundAt(m.x, m.y, false, st);
            if (m.bouncesLeft > 0) {
              m.bouncesLeft--;
              m.vx = -m.vx * 0.8;
              m.vy = -m.vy * 0.8;
            } else {
              destroyed = true;
            }
            break;
          }
        }
      }

      if (destroyed) st.meteors.splice(i, 1);
    }
  }

  // ================= AUTOMATIKUS FEJLESZTÉS (5 MP VISSZASZÁMLÁLÓ + Y/X ELFOGADÁS/ELUTASÍTÁS) =================
  const autoBuyState = {
    label: "",
    ratio: 0,
    ready: false,
    countdown: 0,
    rejectedKey: "",
    executeFn: null
  };
  if (isBrowser) root.autoBuyState = autoBuyState;

  function acceptAutoBuy() {
    if (autoBuyState.ready && typeof autoBuyState.executeFn === "function") {
      autoBuyState.executeFn();
      autoBuyState.ready = false;
      autoBuyState.countdown = 0;
      autoBuyState.rejectedKey = "";
    }
  }

  function rejectAutoBuy(key) {
    autoBuyState.rejectedKey = key || autoBuyState.label;
    autoBuyState.ready = false;
    autoBuyState.countdown = 0;
  }

  function processAutoUpgradeForPlayer(dt) {
    if (!isBrowser || !root.playerProfile) return;
    const mode = root.playerProfile.autoUpgradeMode || "manual";
    const st = root.state;
    const p = root.getActivePlayerShip ? root.getActivePlayerShip(st) : null;
    if (!st || !p || p.respawnTimer > 0 || st.gameOver) {
      autoBuyState.label = "";
      autoBuyState.ready = false;
      return;
    }

    if (root.playerProfile.preferredW2 && p.w2Type !== root.playerProfile.preferredW2) {
      setSecondaryWeapon(p, root.playerProfile.preferredW2);
    }
    if (root.playerProfile.preferredClass && root.settings && root.settings.queuedClass !== root.playerProfile.preferredClass && p.shipClass !== root.playerProfile.preferredClass) {
      root.settings.queuedClass = root.playerProfile.preferredClass;
      // Ha a hajóvásárlás az első prioritás, de nem elég a cargo mérete:
      if (root.playerProfile.priorityType === "ship") {
        const sc = root.getShipSwitchCost(p, root.playerProfile.preferredClass);
        if (sc.mat > p.maxCargo) {
          autoBuyState.tip = `Ship needs ${sc.mat}a, but Cargo is ${p.maxCargo}! Upgrade Cargo first!`;
        }
      }
    }

    if (mode === "manual") {
      autoBuyState.label = "";
      autoBuyState.ready = false;
      return;
    }

    // Következő célpont kiválasztása elsőbbség (priorityType) és terv alapján
    let nextKey = null;
    let nextLabel = "";
    let cost = null;
    let exec = null;

    if (root.playerProfile.preferredQ && p.slotQ !== root.playerProfile.preferredQ && (root.playerProfile.priorityType === "ability" || !p.slotQ)) {
      const c = root.abilCost(p.abil[root.playerProfile.preferredQ] || 0);
      nextKey = "abilQ_" + root.playerProfile.preferredQ;
      nextLabel = "Q: " + (root.ABIL[root.playerProfile.preferredQ]?.name || root.playerProfile.preferredQ);
      cost = c;
      exec = () => buyAbility(root.playerProfile.preferredQ, p, "Q", st);
    } else if (root.playerProfile.preferredE && p.slotE !== root.playerProfile.preferredE && (root.playerProfile.priorityType === "ability" || !p.slotE)) {
      const c = root.abilCost(p.abil[root.playerProfile.preferredE] || 0);
      nextKey = "abilE_" + root.playerProfile.preferredE;
      nextLabel = "E: " + (root.ABIL[root.playerProfile.preferredE]?.name || root.playerProfile.preferredE);
      cost = c;
      exec = () => buyAbility(root.playerProfile.preferredE, p, "E", st);
    } else {
      const defs = root.SHIP_UPGRADE_DEFS || [];
      if (mode === "plan") {
        const plan = (Array.isArray(root.playerProfile.upgradePlan) ? root.playerProfile.upgradePlan : []).filter(k => k !== autoBuyState.rejectedKey);
        if (plan.length) {
          let bestKey = plan[0], minLvl = (p.levels && p.levels[bestKey]) || 1;
          for (const k of plan) {
            const lv = (p.levels && p.levels[k]) || 1;
            if (lv < minLvl) { minLvl = lv; bestKey = k; }
          }
          nextKey = bestKey;
        }
      } else if (mode === "cheapest") {
        let bestScore = Infinity;
        for (const u of defs) {
          if (u.key === autoBuyState.rejectedKey) continue;
          const c = root.getShipUpgradeCost(p, u.key);
          const sc = c.mat + c.pts + c.en;
          if (sc < bestScore) { bestScore = sc; nextKey = u.key; }
        }
      } else if (mode === "random") {
        if (!autoBuyState.randomPick || autoBuyState.randomPick === autoBuyState.rejectedKey) {
          const pool = defs.filter(u => u.key !== autoBuyState.rejectedKey);
          if (pool.length) autoBuyState.randomPick = pool[root.randInt(0, pool.length - 1)].key;
        }
        nextKey = autoBuyState.randomPick;
      }
      if (nextKey) {
        const uDef = defs.find(d => d.key === nextKey);
        nextLabel = uDef ? uDef.label : nextKey;
        cost = root.getShipUpgradeCost(p, nextKey);
        const chosenK = nextKey;
        exec = () => {
          autoBuyState.randomPick = "";
          buyShipUpgrade(chosenK, p, st);
        };
      }
    }

    if (!nextKey || !cost || !exec) {
      autoBuyState.label = "";
      autoBuyState.ready = false;
      return;
    }

    // Ha nem manuális módban vagyunk, és a következő vásárláshoz (vagy hajóváltáshoz) nem elég a Cargo méret,
    // akkor automatikusan a Cargo fejlesztést választja elsőnek!
    const shipNeedMat = (root.playerProfile.priorityType === "ship" && root.playerProfile.preferredClass && p.shipClass !== root.playerProfile.preferredClass)
      ? root.getShipSwitchCost(p, root.playerProfile.preferredClass).mat
      : 0;
    if (nextKey !== "cargo" && (cost.mat > p.maxCargo || shipNeedMat > p.maxCargo)) {
      const cargoCost = root.getShipUpgradeCost(p, "cargo");
      nextKey = "cargo";
      nextLabel = "0. Cargo (Auto-fit)";
      cost = cargoCost;
      exec = () => buyShipUpgrade("cargo", p, st);
    }

    const rMat = cost.mat > 0 ? Math.min(1, p.materials / cost.mat) : 1;
    const rPts = cost.pts > 0 ? Math.min(1, p.points / cost.pts) : 1;
    const rEn  = cost.en  > 0 ? Math.min(1, p.energy / cost.en)  : 1;
    const ratio = Math.min(rMat, rPts, rEn);

    autoBuyState.label = nextLabel;
    autoBuyState.ratio = ratio;
    autoBuyState.executeFn = exec;

    // Segítő asszisztens üzenet + Cargo ellenőrzés (ha sok anyag kell és nem elég a cargo)
    if (root.isPlayerIdleAi && root.isPlayerIdleAi()) {
      autoBuyState.tip = "AI Autopilot active (move mouse or press a key to resume)";
    } else if (cost.mat > p.maxCargo) {
      autoBuyState.tip = `Cargo too small (${p.maxCargo}/${cost.mat}a)! Upgrade Cargo first!`;
    } else if (p.cargo >= p.maxCargo * 0.9) {
      autoBuyState.tip = "Cargo almost full — dock at Base or buy an upgrade!";
    } else {
      autoBuyState.tip = `Optimal next: ${nextLabel} (${cost.mat}a/${cost.pts}p/${cost.en}e)`;
    }

    if (ratio >= 1) {
      if (!autoBuyState.ready) {
        autoBuyState.ready = true;
        autoBuyState.countdown = 5.0; // 5 másodperces visszaszámláló
      } else {
        autoBuyState.countdown -= dt;
        if (autoBuyState.countdown <= 0) {
          acceptAutoBuy();
        }
      }
    } else {
      autoBuyState.ready = false;
      autoBuyState.countdown = 0;
    }
  }

  // ================= ELPUSZTULT HAJÓRONCSOK (BÁNYÁSZHATÓ, LASSAN SZÉTESIK ÉS FELROBBAN) =================
  function updateWrecks(dt, st) {
    if (!Array.isArray(st.wrecks)) return;
    for (let i = st.wrecks.length - 1; i >= 0; i--) {
      const w = st.wrecks[i];
      if (!w) { st.wrecks.splice(i, 1); continue; }
      w.life -= dt;
      w.hp -= 3.5 * dt; // Lassan szétesik
      // Közeli bányászat a roncsból
      for (const s of (st.ships || [])) {
        if (s && s.respawnTimer <= 0 && Math.hypot(s.x - w.x, s.y - w.y) < (s.miningRange || 190)) {
          w.hp -= 14 * dt;
          addShipCargo(s, 4.5 * dt);
          if (st.beams.length < 180 && Math.random() < dt * 6) {
            st.beams.push({ x1: s.x, y1: s.y, x2: w.x, y2: w.y, color: "#63e6be", life: 0.06 });
          }
        }
      }
      if (w.life <= 0 || w.hp <= 0) {
        // Felrobban, sebez a közelben és eltűnik
        root.spawnParticles(w.x, w.y, "#ff922b", 18, true, st);
        root.playExplosionSoundAt(w.x, w.y, true, st);
        for (const s of (st.ships || [])) {
          if (s && s.respawnTimer <= 0 && Math.hypot(s.x - w.x, s.y - w.y) < 135) {
            damageShip(s, 26, null, st);
          }
        }
        st.wrecks.splice(i, 1);
      }
    }
  }

  // ================= RITKA KRISTÁLY (MECCSENKÉNT 0 VAGY 1 ALKALOM, 10 MP UTÁN FELROBBAN) =================
  function updateCrystal(dt, st) {
    if (!st) return;
    if (st.crystalWillSpawn && !st.crystalSpawned && (st.matchTime || 0) >= (st.crystalSpawnAt || 45)) {
      st.crystalSpawned = true;
      const HX = (root.HALF_X || 4400) * 0.65;
      const HY = (root.HALF_Y || 2600) * 0.65;
      st.crystal = {
        x: root.rand(-HX, HX),
        y: root.rand(-HY, HY),
        radius: 13,
        life: 10.0,
        maxLife: 10.0
      };
      root.spawnParticles(st.crystal.x, st.crystal.y, "#66d9e8", 18, true, st);
      const p = root.getActivePlayerShip ? root.getActivePlayerShip(st) : st.ships[0];
      if (p) root.playToneAt(p.x, p.y, 520, 1040, 0.26, "sine", 0.05, true, 4000, st);
    }

    const cr = st.crystal;
    if (!cr) return;
    cr.life -= dt;
    if (cr.life <= 0) {
      root.spawnParticles(cr.x, cr.y, "#66d9e8", 24, true, st);
      root.playExplosionSoundAt(cr.x, cr.y, true, st);
      st.crystal = null;
      return;
    }

    for (const s of (st.ships || [])) {
      if (!s || s.respawnTimer > 0) continue;
      if (Math.hypot(s.x - cr.x, s.y - cr.y) < s.radius + cr.radius + 8) {
        const isLocalHuman = isBrowser && (s.isPlayer || s.id === st.myShipId);
        if (isLocalHuman && root.playerProfile) {
          root.playerProfile.crystals = (root.playerProfile.crystals || 0) + 1;
          if (root.saveEncryptedProfile) root.saveEncryptedProfile();
        } else if (!isBrowser && s.controlledBy) {
          st.netEvents = st.netEvents || [];
          st.netEvents.push({ kind: "crystalCollected", shipId: s.id });
        }
        s.points = (s.points || 0) + 60;
        root.spawnParticles(cr.x, cr.y, "#a5f3fc", 22, true, st);
        root.playToneAt(s.x, s.y, 660, 1320, 0.24, "triangle", 0.06, true, 3000, st);
        st.crystal = null;
        return;
      }
    }
  }

  // Offline főciklus hívása
  function updateOffline(dt) {
    const st = root.state;
    if (!st || root.menuOpen) return;
    stepSimulation(dt, st, null);
    processAutoUpgradeForPlayer(dt);
    if (isBrowser && root.syncHUD) root.syncHUD();
  }

  const exported = {
    addShipCargo, removeShipCargo,
    setSecondaryWeapon, setShipBaseTaxPct, switchShipClass,
    buyShipUpgrade, buyBaseUpgrade,
    buyAbility, assignAbility, getAbilityRevokeCost, revokeAbility, useAbility, useSpecialF, getShipSpecialFCd, startHomeRecall, getCloudDensityAt, updateAbilities,
    computeTeamCompositeScore, recordResult, finishMatch,
    updateMatchTimerAndJudge,
    damageNode, damageTurret, damageBase, damageKraken, damageShip,
    fireWeapon1, fireWeapon2, autoMineNearby,
    applyHumanInputToShip, stepSimulation, updateOffline, processAutoUpgradeForPlayer, acceptAutoBuy, rejectAutoBuy
  };

  Object.assign(root, exported);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
