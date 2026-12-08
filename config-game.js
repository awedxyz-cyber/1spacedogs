// ============================================================================
// 2. MODUL: config-game.js — Konfiguráció, hajóosztályok, fejlesztések, képességek
// Böngészőben (window) és Node.js szerveren (global / module.exports) is működik.
// ============================================================================
(function (root) {
  "use strict";

  // ================= VILÁG ÉS IDŐ ALAPÉRTÉKEK =================
  // Vízszintesen ovális, kétszer nagyobb naprendszer (HALF_X = 4400, HALF_Y = 2600)
  const HALF_X = 4400;
  const HALF_Y = 2600;
  const WORLD_SIZE = HALF_X * 2;
  const HALF = HALF_X;
  const FIXED_ONLINE_ROOM = "SpaceDogs";
  const POST_MATCH_MAX_SEC = 15; // Eredményhirdetés max 15 másodperc

  // Játékidő opciók: 1-től 5 percig a főmenüben
  const TIME_OPTS = [5, 10, 15, 20, 25, 30];

  // ================= NEHÉZSÉGI SZINTEK =================
  const DIFFS = [
    {
      name: "Easy",
      taken: 0.75,
      redDmg: 0.8,
      aiRate: 1.6,
      aiSkip: 0.6,
      desc: "The enemy is weaker and uses abilities less often; the blue team takes less damage."
    },
    {
      name: "Normal",
      taken: 1,
      redDmg: 1,
      aiRate: 1,
      aiSkip: 0.35,
      desc: "Balanced battle."
    },
    {
      name: "Hard",
      taken: 1.3,
      redDmg: 1.25,
      aiRate: 0.6,
      aiSkip: 0.15,
      desc: "The enemy is stronger, upgrades faster and uses its abilities more cleverly."
    }
  ];

  // ================= 3 HAJÓTÍPUS OSZTÁLYOK (+ LÁTÓTÁVOLSÁG 800–1100) =================
  // Egyensúly: Vadász = gyors (látótáv: 800) | Cirkáló = univerzális (látótáv: 920) | Anyahajó = lassú tank (látótáv: 1050)
  // Torony látótáv: 880 | Főbázis látótáv: 1100
  const VISION_RANGES = {
    fighter: 800,
    cruiser: 920,
    battleship: 1050,
    carrier: 900,
    turret: 880,
    base: 1100
  };

  function getEntityVisionRange(entity) {
    if (!entity) return 800;
    if (entity.shipClass && VISION_RANGES[entity.shipClass]) return VISION_RANGES[entity.shipClass];
    if (entity.maxStorage) return VISION_RANGES.base; // Főbázis
    if (entity.captureProgress !== undefined) return VISION_RANGES.turret; // Lőtorony
    return 800;
  }

  const SHIP_CLASSES = {
    fighter: {
      name: "Fighter", sizeTier: 1, radius: 12, mass: 1.4, vision: 800,
      speedMult: 1.25, thrustMult: 1.3, dmgMult: 0.65, rangeMult: 0.8,
      regenMult: 1.25, reloadMult: 1.0, hpMult: 0.8, armorMult: 0.6, baseCargo: 55,
      fuelMult: 1.0, fuelUse: 0.8, energyMult: 0.9
    },
    cruiser: {
      name: "Cruiser", sizeTier: 2, radius: 16, mass: 2.7, vision: 920,
      speedMult: 0.8, thrustMult: 0.85, dmgMult: 1.15, rangeMult: 1.0,
      regenMult: 1.0, reloadMult: 1.25, hpMult: 1.35, armorMult: 1.3, baseCargo: 95,
      fuelMult: 1.2, fuelUse: 1.0, energyMult: 1.0
    },
    battleship: {
      name: "Battleship", sizeTier: 3, radius: 26, mass: 5.4, vision: 1050,
      speedMult: 0.5, thrustMult: 0.58, dmgMult: 2.2, rangeMult: 1.3,
      regenMult: 0.6, reloadMult: 2.0, hpMult: 2.2, armorMult: 2.0, baseCargo: 160,
      fuelMult: 1.6, fuelUse: 1.5, energyMult: 1.3
    },
    tank: {
      name: "Tank", sizeTier: 3, radius: 22, mass: 6.2, vision: 980,
      speedMult: 0.42, thrustMult: 0.48, dmgMult: 1.45, rangeMult: 1.0,
      regenMult: 1.1, reloadMult: 1.45, hpMult: 2.6, armorMult: 3.0, baseCargo: 140,
      fuelMult: 1.5, fuelUse: 1.3, energyMult: 1.2
    },
    carrier: {
      name: "Transporter", sizeTier: 2, radius: 18, mass: 3.4, vision: 900,
      speedMult: 0.92, thrustMult: 0.95, dmgMult: 0.85, rangeMult: 0.95,
      regenMult: 1.05, reloadMult: 1.1, hpMult: 1.45, armorMult: 1.5, baseCargo: 180,
      fuelMult: 1.4, fuelUse: 0.9, energyMult: 1.1
    }
  };

  // ================= HAJÓ FEJLESZTÉSEK (1-0) =================
  const SHIP_UPGRADE_DEFS = [
    { key: "hp", label: "1. Health", baseMat: 25, stepMat: 15, basePts: 5, stepPts: 5, baseEn: 10, stepEn: 5 },
    { key: "armor", label: "2. Armor", baseMat: 25, stepMat: 15, basePts: 5, stepPts: 5, baseEn: 10, stepEn: 5 },
    { key: "w1", label: "3. Weapon 1", baseMat: 30, stepMat: 20, basePts: 8, stepPts: 6, baseEn: 15, stepEn: 8 },
    { key: "w2", label: "4. Weapon 2", baseMat: 35, stepMat: 20, basePts: 10, stepPts: 8, baseEn: 18, stepEn: 8 },
    { key: "regen", label: "5. Regeneration", baseMat: 25, stepMat: 15, basePts: 5, stepPts: 5, baseEn: 12, stepEn: 6 },
    { key: "fuel", label: "6. Fuel", baseMat: 20, stepMat: 15, basePts: 5, stepPts: 4, baseEn: 10, stepEn: 5 },
    { key: "energy", label: "7. Energia", baseMat: 20, stepMat: 15, basePts: 5, stepPts: 4, baseEn: 10, stepEn: 5 },
    { key: "speed", label: "8. Speed", baseMat: 25, stepMat: 15, basePts: 6, stepPts: 5, baseEn: 12, stepEn: 6 },
    { key: "mining", label: "9. Mining", baseMat: 25, stepMat: 15, basePts: 6, stepPts: 5, baseEn: 12, stepEn: 6 },
    { key: "cargo", label: "0. Cargo", baseMat: 20, stepMat: 14, basePts: 5, stepPts: 4, baseEn: 10, stepEn: 5 },
    { key: "aimAssist", label: "🎯 Aim Assist", baseMat: 28, stepMat: 18, basePts: 8, stepPts: 6, baseEn: 14, stepEn: 7 }
  ];

  // ================= BÁZIS FEJLESZTÉSEK =================
  const BASE_UPGRADE_DEFS = [
    { key: "hp", label: "Base Health", baseMat: 40, stepMat: 25, basePts: 10, stepPts: 8, baseEn: 30, stepEn: 15 },
    { key: "armor", label: "Base Armor", baseMat: 40, stepMat: 25, basePts: 10, stepPts: 8, baseEn: 30, stepEn: 15 },
    { key: "storage", label: "Base Storage", baseMat: 35, stepMat: 20, basePts: 8, stepPts: 6, baseEn: 25, stepEn: 12 },
    { key: "energy", label: "Base Energy", baseMat: 35, stepMat: 20, basePts: 8, stepPts: 6, baseEn: 25, stepEn: 12 },
    { key: "fuel", label: "Base Fuel", baseMat: 35, stepMat: 20, basePts: 8, stepPts: 6, baseEn: 25, stepEn: 12 }
  ];

  // ================= AKTÍV KÉPESSÉGEK (Q / E) =================
  const ABIL = {
    help:   { name: "Help",     desc: "Teammates come to your position, sound + map flash", cd: L => 28 - 2 * L },
    cloak:  { name: "Cloak",  desc: "Invisible to enemies, -50% damage taken",                         cd: L => 32 - 2 * L },
    portal: { name: "Portal",       desc: "Jump toward the cursor to a free spot",                  cd: L => 20 - 2 * L },
    shield: { name: "Shield",        desc: "Extra visible shield",                                    cd: L => 26 - 2 * L },
    heal:   { name: "Heal",    desc: "Team +50% max health over a larger range",               cd: L => 38 - 3 * L },
    dmg:    { name: "Extra Damage", desc: "Increased damage for a while",                             cd: L => 30 - 2 * L }
  };
  const ABIL_KEYS = Object.keys(ABIL);
  const ABIL_MAX = 5;

  // ================= SEGÉDFÜGGVÉNYEK ÉS ÁRSZÁMÍTÁSOK =================
  function rand(min, max) { return min + Math.random() * (max - min); }
  function randInt(min, max) { return Math.floor(rand(min, max + 1)); }
  function dist(a, b) {
    if (!a || !b) return Infinity;
    return Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0));
  }
  function clamp(v, lo, hi) {
    const num = Number.isFinite(v) ? v : lo;
    return Math.max(lo, Math.min(hi, num));
  }
  function fmtClock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function abilCost(L) {
    return { mat: 25 + 20 * L, pts: 6 + 5 * L, en: 10 + 5 * L };
  }

  function ownedAbils(ship) {
    if (!ship || !ship.abil) return [];
    return ABIL_KEYS.filter(k => (ship.abil[k] || 0) > 0);
  }

  function getShipSwitchCost(ship, targetClass) {
    const cls = SHIP_CLASSES[targetClass] || SHIP_CLASSES.fighter;
    const tierFactor = cls.sizeTier;
    const switchFactor = 1 + ((ship && ship.switchCount) || 0) * 0.75;
    return {
      mat: Math.round(25 * tierFactor * switchFactor),
      pts: Math.round(6 * tierFactor * switchFactor),
      en: Math.round(15 * tierFactor * switchFactor)
    };
  }

  function getShipUpgradeCost(ship, key) {
    const def = SHIP_UPGRADE_DEFS.find(d => d.key === key) || SHIP_UPGRADE_DEFS[0];
    const lvl = ((ship && ship.levels && ship.levels[key]) || 1) - 1;
    // Minél nagyobb a fejlesztési szint, annál gyorsabban drágul
    const growth = Math.pow(1.42, lvl) + lvl * lvl * 0.28;
    return {
      mat: Math.round(def.baseMat * growth),
      pts: Math.round(def.basePts * growth),
      en: Math.round(def.baseEn * (1 + lvl * 0.55 + Math.pow(1.22, lvl) - 1))
    };
  }

  function getBaseUpgradeCost(base, key) {
    const def = BASE_UPGRADE_DEFS.find(d => d.key === key) || BASE_UPGRADE_DEFS[0];
    const lvl = ((base && base.levels && base.levels[key]) || 1) - 1;
    const growth = Math.pow(1.46, lvl) + lvl * lvl * 0.32;
    return {
      mat: Math.round(def.baseMat * growth),
      pts: Math.round(def.basePts * growth),
      en: Math.round(def.baseEn * (1 + lvl * 0.6 + Math.pow(1.25, lvl) - 1))
    };
  }

  // Csökkenő hozadék + kis véletlenszerű szerencse faktor (0.82x .. 1.24x) minden fejlesztésnél
  function rollUpgradeGain(baseGain, currentLevel) {
    const lvl = Math.max(1, Number(currentLevel) || 1);
    const diminishing = 1 / (1 + (lvl - 1) * 0.34);
    const luck = 0.82 + Math.random() * 0.42;
    return baseGain * diminishing * luck;
  }

  function fuelEmpty(s) {
    if (!s) return false;
    if (s.fuel <= 0.05) s.fuelEmpty = true;
    else if (s.fuelEmpty && s.fuel >= s.maxFuel * 0.1) s.fuelEmpty = false;
    return !!s.fuelEmpty;
  }

  function slowFactor(s) {
    if (!s) return 1;
    let f = 1;
    if (fuelEmpty(s)) f *= 0.28;
    if (s.energy <= 0.5) f *= 0.8;
    return f;
  }

  function fuelUseOf(s) {
    return (SHIP_CLASSES[s && s.shipClass] || SHIP_CLASSES.fighter).fuelUse || 1;
  }

  function w1EnergyCost(s) {
    return 2.2 + 1.2 * (SHIP_CLASSES[s && s.shipClass] || SHIP_CLASSES.fighter).dmgMult;
  }

  function getEnergyFireFactor(ship) {
    if (!ship) return { rateMult: 1.0, dmgMult: 1.0, low: false };
    const ratio = (ship.energy || 0) / Math.max(1, ship.maxEnergy || 100);
    if (ratio <= 0) return { rateMult: 0.25, dmgMult: 0.45, low: true };
    if (ratio < 0.15) return { rateMult: 0.45, dmgMult: 0.7, low: true };
    return { rateMult: 1.0, dmgMult: 1.0, low: false };
  }

  // ================= BEÁLLÍTÁSOK ÉS HELYI TÁROLÓ (LOCALSTORAGE) =================
  const DEFAULT_KEYBINDS = {
    up: "KeyW",
    down: "KeyS",
    left: "KeyA",
    right: "KeyD",
    fire2: "Space",
    abilQ: "KeyQ",
    abilE: "KeyE",
    abilF: "KeyF",
    fullHub: "Tab",
    popShip: "KeyZ",
    popBase: "KeyX",
    popType: "KeyC",
    popWeapon: "KeyV",
    popAbil: "KeyB"
  };

  const settings = {
    minutes: 5,
    diff: 1,
    snd: true,
    bgVol: 80,         // Háttérhangok (alaphangok, zúgás, tengeralattjáró-roppanás, vízhang) 0..100%
    sfxVol: 85,        // Játékhangok (lövés, bázis jelzés, robbanások és a többi) 0..100%
    keybinds: Object.assign({}, DEFAULT_KEYBINDS),
    onlineTeam: "auto",
    serverUrl: "",
    playerName: "Pilot",
    baseTaxPct: 25,
    touchMode: "auto", // "auto" | "on" | "off"
    uiMode: "normal",  // "normal" | "mobmini" | "mini" | "off"
    hubOpacity: 78,    // Teljes képernyős áttetsző panel láthatósága (20..98%)
    uiOpacity: 85,     // Játék közbeni HUD elemek általános áttetszősége (25..100%)
    barStyle: "icons", // "icons" | "dots" | "compact" | "full"
    dockStyle: "icon", // "icon" (csak kis ikonok) | "pill" (ikon + rövid címke) | "neon" (kerek neon gombok)
    autoFullscreen: true, // Mindig automatikus teljes képernyő érintésre/kattintásra
    uiStyle: "normal", // Globális UI stílus minden elemre: "normal" | "icon" (ikonos) | "large" (nagy) | "mini"
    autoUi: true,      // Auto UI: a készülék képernyőméretéhez igazítja az UI méretét és helyét
    aimW1: 0.56,       // Jobb joystick belső (célzó) gyűrű mérete (0.25 .. 0.80)
    aimW2: 0.82,       // Jobb joystick középső (W1 tűz) gyűrű mérete (0.40 .. 0.95)
    cameraZoom: 0,     // 0 = automatikus (PC: 0.95, Mobil: 0.72), egyébként 0.50 .. 1.30
    queuedClass: "",   // Bázisra érve automatikusan erre a hajóosztályra vált
    queuedW2: ""       // Kijelölt 2. fegyver
  };

  function D(customDiff) {
    const idx = typeof customDiff === "number" ? customDiff : settings.diff;
    return DIFFS[idx] || DIFFS[1];
  }

  let histMem = [];
  function lsGet(k) {
    try { return root.localStorage ? root.localStorage.getItem(k) : null; } catch (_) { return null; }
  }
  function lsSet(k, v) {
    try { if (root.localStorage) root.localStorage.setItem(k, v); } catch (_) {}
  }
  function loadHist() {
    const raw = lsGet("spacedogs5v5_hist");
    if (raw) {
      try {
        const a = JSON.parse(raw);
        if (Array.isArray(a)) return a;
      } catch (_) {}
    }
    return histMem.slice();
  }
  function saveHist(list) {
    histMem = list.slice();
    lsSet("spacedogs5v5_hist", JSON.stringify(list));
  }

  // ================= TITKOSÍTOTT JÁTÉKOS PROFIL (NÉV + SZINT MENTÉSE A GÉPEN) =================
  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";
  const PROFILE_KEY = "spacedogs5v5_profile_enc";
  const PROFILE_SECRET = "SD5v5_CosmicVault_2026_Key#91";

  function xorCipher(str, secret) {
    let out = "";
    for (let i = 0; i < str.length; i++) {
      out += String.fromCharCode(str.charCodeAt(i) ^ secret.charCodeAt(i % secret.length));
    }
    return out;
  }

  function computeProfileHash(name, level) {
    const raw = `${name}|${level}|${PROFILE_SECRET}`;
    let h = 2166136261 >>> 0;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16);
  }

  function encodeProfilePayload(obj) {
    try {
      const cleanName = String(obj.name || "Pilot").trim().slice(0, 18) || "Pilot";
      const cleanLevel = Math.round(Number(obj.level) || 1);
      const payload = JSON.stringify({
        n: cleanName,
        l: cleanLevel,
        w: Math.max(0, Math.round(Number(obj.wins) || 0)),
        lo: Math.max(0, Math.round(Number(obj.losses) || 0)),
        cr: Math.max(0, Math.round(Number(obj.crystals) || 0)),
        aum: obj.autoUpgradeMode || "manual",
        up: Array.isArray(obj.upgradePlan) ? obj.upgradePlan : [],
        pc: obj.preferredClass || "",
        pw2: obj.preferredW2 || "",
        pq: obj.preferredQ || "",
        pe: obj.preferredE || "",
        pt: obj.priorityType || "upgrade",
        po: Array.isArray(obj.priorityOrder) ? obj.priorityOrder : ["ship", "upgrade", "ability", "weapon"],
        s: computeProfileHash(cleanName, cleanLevel)
      });
      const xored = xorCipher(encodeURIComponent(payload), PROFILE_SECRET);
      if (typeof btoa === "function") return btoa(xored);
      if (typeof Buffer !== "undefined") return Buffer.from(xored, "binary").toString("base64");
    } catch (_) {}
    return "";
  }

  function decodeProfilePayload(encStr) {
    if (!encStr || typeof encStr !== "string") return null;
    try {
      let xored = "";
      if (typeof atob === "function") xored = atob(encStr);
      else if (typeof Buffer !== "undefined") xored = Buffer.from(encStr, "base64").toString("binary");
      const jsonStr = decodeURIComponent(xorCipher(xored, PROFILE_SECRET));
      const data = JSON.parse(jsonStr);
      if (!data || typeof data.n !== "string" || typeof data.l !== "number") return null;
      if (data.s !== computeProfileHash(data.n, data.l)) return null;
      return {
        name: data.n.trim().slice(0, 18) || "Pilot",
        level: Math.round(data.l),
        wins: Math.max(0, Math.round(Number(data.w) || 0)),
        losses: Math.max(0, Math.round(Number(data.lo) || 0)),
        crystals: Math.max(0, Math.round(Number(data.cr) || 0)),
        autoUpgradeMode: data.aum || "manual",
        upgradePlan: Array.isArray(data.up) && data.up.length ? data.up : null,
        preferredClass: data.pc || "",
        preferredW2: data.pw2 || "",
        preferredQ: data.pq || "",
        preferredE: data.pe || "",
        priorityType: data.pt || "upgrade",
        priorityOrder: Array.isArray(data.po) && data.po.length ? data.po : null
      };
    } catch (_) {
      return null;
    }
  }

  const playerProfile = {
    name: "Pilot",
    level: 1,
    wins: 0,
    losses: 0,
    crystals: 0,
    autoUpgradeMode: "manual", // "manual" | "plan" | "cheapest" | "random"
    upgradePlan: ["hp", "armor", "w1", "w2", "regen", "fuel", "energy", "speed", "mining", "cargo", "aimAssist"],
    preferredClass: "",
    preferredW2: "",
    preferredQ: "",
    preferredE: "",
    priorityType: "upgrade", // "upgrade" | "ship" | "weapon" | "ability"
    priorityOrder: ["ship", "upgrade", "ability", "weapon"]
  };

  function saveEncryptedProfile() {
    if (!isBrowser) return;
    playerProfile.name = String(playerProfile.name || "Pilot").trim().slice(0, 18) || "Pilot";
    playerProfile.level = Math.round(Number(playerProfile.level) || 1);
    const enc = encodeProfilePayload(playerProfile);
    if (enc) lsSet(PROFILE_KEY, enc);
    if (settings) {
      settings.playerName = playerProfile.name;
      lsSet("spacedogs5v5_settings", JSON.stringify(settings));
    }
  }

  function loadEncryptedProfile() {
    if (!isBrowser) return playerProfile;
    const raw = lsGet(PROFILE_KEY);
    const decoded = decodeProfilePayload(raw);
    if (decoded) {
      playerProfile.name = decoded.name;
      playerProfile.level = decoded.level;
      playerProfile.wins = decoded.wins;
      playerProfile.losses = decoded.losses;
      playerProfile.crystals = decoded.crystals || 0;
      if (decoded.autoUpgradeMode) playerProfile.autoUpgradeMode = decoded.autoUpgradeMode;
      if (decoded.upgradePlan) playerProfile.upgradePlan = decoded.upgradePlan;
      playerProfile.preferredClass = decoded.preferredClass || "";
      playerProfile.preferredW2 = decoded.preferredW2 || "";
      playerProfile.preferredQ = decoded.preferredQ || "";
      playerProfile.preferredE = decoded.preferredE || "";
      if (decoded.priorityType) playerProfile.priorityType = decoded.priorityType;
      if (decoded.priorityOrder) playerProfile.priorityOrder = decoded.priorityOrder;
    } else {
      saveEncryptedProfile();
    }
    return playerProfile;
  }

  // Győzelem esetén +1 szint, vereség esetén -1 szint (titkosítva mentve)
  function updateProfileOnMatchEnd(didWin) {
    if (!isBrowser) return playerProfile;
    loadEncryptedProfile();
    if (didWin) {
      playerProfile.level = (playerProfile.level || 1) + 1;
      playerProfile.wins = (playerProfile.wins || 0) + 1;
    } else {
      playerProfile.level = (playerProfile.level || 1) - 1;
      playerProfile.losses = (playerProfile.losses || 0) + 1;
    }
    saveEncryptedProfile();
    return playerProfile;
  }

  (function loadSettings() {
    try {
      const o = JSON.parse(lsGet("spacedogs5v5_settings") || "null");
      if (o && TIME_OPTS.includes(o.minutes)) settings.minutes = o.minutes;
      if (o && DIFFS[o.diff]) settings.diff = o.diff;
      if (o && typeof o.snd === "boolean") settings.snd = o.snd;
      if (o && typeof o.bgVol === "number") settings.bgVol = clamp(Math.round(o.bgVol), 0, 100);
      if (o && typeof o.sfxVol === "number") settings.sfxVol = clamp(Math.round(o.sfxVol), 0, 100);
      if (o && o.keybinds && typeof o.keybinds === "object") {
        settings.keybinds = Object.assign({}, DEFAULT_KEYBINDS, o.keybinds);
      }
      if (o && ["manual", "plan", "cheapest", "random"].includes(o.autoUpgradeMode)) {
        playerProfile.autoUpgradeMode = o.autoUpgradeMode;
      }
      if (o && Array.isArray(o.upgradePlan) && o.upgradePlan.length) {
        playerProfile.upgradePlan = o.upgradePlan.slice();
      }
      if (o && typeof o.preferredClass === "string") playerProfile.preferredClass = o.preferredClass;
      if (o && typeof o.preferredW2 === "string") playerProfile.preferredW2 = o.preferredW2;
      if (o && typeof o.preferredQ === "string") playerProfile.preferredQ = o.preferredQ;
      if (o && typeof o.preferredE === "string") playerProfile.preferredE = o.preferredE;
      if (o && ["upgrade", "ship", "weapon", "ability"].includes(o.priorityType)) {
        playerProfile.priorityType = o.priorityType;
      }
      if (o && Array.isArray(o.priorityOrder) && o.priorityOrder.length) {
        playerProfile.priorityOrder = o.priorityOrder.slice();
      }
      if (o && ["auto", "blue", "red"].includes(o.onlineTeam)) settings.onlineTeam = o.onlineTeam;
      if (o && typeof o.serverUrl === "string") settings.serverUrl = o.serverUrl;
      if (o && typeof o.playerName === "string" && o.playerName.trim()) settings.playerName = o.playerName.trim().slice(0, 18);
      if (o && typeof o.baseTaxPct === "number" && o.baseTaxPct >= 10 && o.baseTaxPct <= 100) settings.baseTaxPct = Math.round(o.baseTaxPct);
      if (o && ["auto", "on", "off"].includes(o.touchMode)) settings.touchMode = o.touchMode;
      if (o && ["normal", "mobmini", "mini", "off"].includes(o.uiMode)) settings.uiMode = o.uiMode;
      if (o && typeof o.hubOpacity === "number") settings.hubOpacity = clamp(Math.round(o.hubOpacity), 20, 98);
      if (o && typeof o.uiOpacity === "number") settings.uiOpacity = clamp(Math.round(o.uiOpacity), 25, 100);
      if (o && ["icons", "dots", "compact", "full"].includes(o.barStyle)) settings.barStyle = o.barStyle;
      if (o && ["icon", "pill", "neon"].includes(o.dockStyle)) settings.dockStyle = o.dockStyle;
      if (o && typeof o.autoFullscreen === "boolean") settings.autoFullscreen = o.autoFullscreen;
      if (o && ["normal", "icon", "large", "mini"].includes(o.uiStyle)) settings.uiStyle = o.uiStyle;
      if (o && typeof o.autoUi === "boolean") settings.autoUi = o.autoUi;
      if (o && typeof o.aimW1 === "number") settings.aimW1 = clamp(o.aimW1, 0.25, 0.80);
      if (o && typeof o.aimW2 === "number") settings.aimW2 = clamp(o.aimW2, 0.40, 0.95);
      if (o && typeof o.cameraZoom === "number") settings.cameraZoom = clamp(o.cameraZoom, 0, 1.35);
      if (o && typeof o.queuedClass === "string") settings.queuedClass = o.queuedClass;
      if (o && typeof o.queuedW2 === "string") settings.queuedW2 = o.queuedW2;
    } catch (_) {}
    if (isBrowser) {
      loadEncryptedProfile();
      if (playerProfile.name && playerProfile.name !== "Pilot") {
        settings.playerName = playerProfile.name;
      } else if (settings.playerName && settings.playerName !== "Pilot") {
        playerProfile.name = settings.playerName;
        saveEncryptedProfile();
      }
    }
  })();

  function showError(msg) {
    if (!isBrowser) return;
    try {
      const b = document.getElementById("err-banner");
      if (b) {
        b.style.display = "block";
        b.textContent = "Error: " + msg;
      }
    } catch (_) {}
  }

  // Globális exportálás
  const exported = {
    WORLD_SIZE, HALF, HALF_X, HALF_Y, FIXED_ONLINE_ROOM, POST_MATCH_MAX_SEC,
    TIME_OPTS, DIFFS, VISION_RANGES, getEntityVisionRange, SHIP_CLASSES, SHIP_UPGRADE_DEFS, BASE_UPGRADE_DEFS,
    ABIL, ABIL_KEYS, ABIL_MAX,
    rand, randInt, dist, clamp, fmtClock,
    abilCost, ownedAbils, getShipSwitchCost, getShipUpgradeCost, getBaseUpgradeCost, rollUpgradeGain,
    playerProfile, saveEncryptedProfile, loadEncryptedProfile, updateProfileOnMatchEnd,
    DEFAULT_KEYBINDS,
    fuelEmpty, slowFactor, fuelUseOf, w1EnergyCost, getEnergyFireFactor,
    settings, D, lsGet, lsSet, loadHist, saveHist, showError
  };

  Object.assign(root, exported);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
