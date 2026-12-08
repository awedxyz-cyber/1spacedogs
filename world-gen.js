// ============================================================================
// 3. MODUL: world-gen.js — Véletlenszerű naprendszer, bázisok, hajók, drónok, Kraken
// Inicializálja a window.state állapotot offline és online szerver módban is.
// ============================================================================
(function (root) {
  "use strict";

  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

  // ================= ASZTEROIDA SOKSZÖG ALAKZAT =================
  function createAsteroidShape(radius) {
    const vertices = root.randInt(7, 13);
    const shape = [];
    for (let i = 0; i < vertices; i++) {
      const ang = (i / vertices) * Math.PI * 2;
      const factor = root.rand(0.68, 1.28);
      shape.push({ ang, r: radius * factor });
    }
    return shape;
  }

  // ================= ÚJRATERMELŐDŐ BÁNYÁSZOBJEKTUM BELÉPTETÉSE (PÁLYÁN KÍVÜLRŐL BEFELÉ) =================
  function placeNodeEnteringSystem(n) {
    const HX = root.HALF_X || 4400;
    const HY = root.HALF_Y || 2600;
    const side = root.randInt(0, 3);
    const margin = root.rand(90, 210);
    let sx = 0, sy = 0;
    if (side === 0) { sx = root.rand(-HX + 150, HX - 150); sy = -HY - margin; }
    else if (side === 1) { sx = HX + margin; sy = root.rand(-HY + 150, HY - 150); }
    else if (side === 2) { sx = root.rand(-HX + 150, HX - 150); sy = HY + margin; }
    else { sx = -HX - margin; sy = root.rand(-HY + 150, HY - 150); }

    const targetX = root.rand(-HX * 0.65, HX * 0.65);
    const targetY = root.rand(-HY * 0.65, HY * 0.65);
    const ang = Math.atan2(targetY - sy, targetX - sx) + root.rand(-0.22, 0.22);
    const sp = n.type === "asteroid" ? root.rand(24, 76) : root.rand(14, 34);

    n.x = sx;
    n.y = sy;
    n.vx = Math.cos(ang) * sp;
    n.vy = Math.sin(ang) * sp;
    n.hp = n.maxHp;
    n.respawnTimer = 0;
    n.dropCooldown = 0;
    if (n.type === "asteroid") n.shape = createAsteroidShape(n.radius);
  }

  // ================= FŐBÁZIS LÉTREHOZÁSA ÉS STATISZTIKÁI =================
  function ensureBaseBonus(b) {
    if (!b.bonus) {
      b.bonus = { hp: 0, armor: 0, storage: 0, energy: 0, fuel: 0 };
    }
    return b.bonus;
  }

  function applyBaseUpgradeBonus(b, key) {
    ensureBaseBonus(b);
    const lvl = (b.levels && b.levels[key]) || 1;
    const roll = root.rollUpgradeGain || ((g) => g);
    if (key === "hp") b.bonus.hp += Math.round(roll(320, lvl));
    else if (key === "armor") b.bonus.armor += Math.round(roll(150, lvl));
    else if (key === "storage") b.bonus.storage += Math.round(roll(140, lvl));
    else if (key === "energy") b.bonus.energy += Math.round(roll(140, lvl));
    else if (key === "fuel") b.bonus.fuel += Math.round(roll(140, lvl));
  }

  function recalcBaseStats(b, fill = false) {
    if (!b || !b.levels) return;
    const bn = ensureBaseBonus(b);
    const prevHp = b.maxHp || 1800;
    const prevAr = b.maxArmor || 520;
    // A bázisok erősödnek a fejlesztésekkel, de elpusztíthatók maradnak (nem sebezhetetlenek)
    b.maxHp = 1800 + (bn.hp || 0);
    b.maxArmor = 520 + (bn.armor || 0);
    b.maxStorage = 400 + (bn.storage || 0);
    b.maxEnergy = 500 + (bn.energy || 0);
    b.maxFuel = 500 + (bn.fuel || 0);
    if (fill) {
      b.hp = b.maxHp;
      b.armor = b.maxArmor;
    } else {
      b.hp = root.clamp(b.hp + Math.max(0, b.maxHp - prevHp), 0, b.maxHp);
      b.armor = root.clamp(b.armor + Math.max(0, b.maxArmor - prevAr), 0, b.maxArmor);
    }
  }

  function createBase(team, name, x, y) {
    const b = {
      team, name, x, y,
      vx: 0, vy: 0, radius: 56, mass: 500, immovable: true,
      levels: { hp: 1, armor: 1, storage: 1, energy: 1, fuel: 1 },
      bonus: { hp: 0, armor: 0, storage: 0, energy: 0, fuel: 0 },
      maxHp: 1800, hp: 1800,
      maxArmor: 520, armor: 520,
      maxStorage: 400, materials: 120, buildMaterials: 80,
      maxEnergy: 500, energy: 300,
      maxFuel: 500, fuel: 220,
      points: 50,
      underAttackTimer: 0,
      noMatAlertTimer: 0,
      droneBuildCd: root.rand(5, 11),
      autoUpgradeCd: root.rand(2.5, 5.5),
      fireCd: root.rand(0.2, 0.8),
      dropCooldown: 0
    };
    recalcBaseStats(b, true);
    return b;
  }

  // ================= DRÓN LÉTREHOZÁSA =================
  function createDrone(team, x, y) {
    return {
      team, x, y,
      vx: root.rand(-20, 20), vy: root.rand(-20, 20),
      radius: 7, mass: 0.7,
      hp: 65, maxHp: 65,
      cargo: 0, maxCargo: 16,
      aiTimer: root.rand(0.2, 0.8),
      target: null
    };
  }

  // ================= HAJÓ LÉTREHOZÁSA ÉS STATISZTIKÁI =================
  function ensureShipBonus(s) {
    if (!s.bonus) {
      s.bonus = {
        hp: 0, armor: 0, fuel: 0, energy: 0, regen: 0,
        w1: 0, w2: 0, speed: 0, thrust: 0, mining: 0, miningRange: 0, cargo: 0
      };
    }
    return s.bonus;
  }

  function applyShipUpgradeBonus(s, key) {
    ensureShipBonus(s);
    const lvl = (s.levels && s.levels[key]) || 1;
    const roll = root.rollUpgradeGain || ((g) => g);
    if (key === "hp") s.bonus.hp += Math.round(roll(45, lvl));
    else if (key === "armor") s.bonus.armor += Math.round(roll(35, lvl));
    else if (key === "fuel") s.bonus.fuel += Math.round(roll(35, lvl));
    else if (key === "energy") s.bonus.energy += Math.round(roll(35, lvl));
    else if (key === "regen") s.bonus.regen += Number(roll(2.2, lvl).toFixed(2));
    else if (key === "w1") s.bonus.w1 += Number(roll(4.0, lvl).toFixed(2));
    else if (key === "w2") s.bonus.w2 += Number(roll(6.5, lvl).toFixed(2));
    else if (key === "speed") {
      s.bonus.speed += Math.round(roll(35, lvl));
      s.bonus.thrust += Math.round(roll(32, lvl));
    } else if (key === "mining") {
      s.bonus.mining += Math.round(roll(14, lvl));
      s.bonus.miningRange += Math.round(roll(16, lvl));
    } else if (key === "cargo") {
      s.bonus.cargo += Math.round(roll(30, lvl));
    }
  }

  function recalcShipStats(s, fill = false) {
    if (!s || !s.levels) return;
    const cls = root.SHIP_CLASSES[s.shipClass] || root.SHIP_CLASSES.fighter;
    const bn = ensureShipBonus(s);
    const prevMaxHp = s.maxHp;
    const prevMaxAr = s.maxArmor;
    const prevMaxFu = s.maxFuel;
    const prevMaxEn = s.maxEnergy;

    s.radius = cls.radius;
    s.mass = cls.mass;

    s.maxHp = Math.round((180 + (bn.hp || 0)) * cls.hpMult);
    s.maxArmor = Math.round((100 + (bn.armor || 0)) * cls.armorMult);
    s.maxFuel = Math.round((100 + (bn.fuel || 0)) * (cls.fuelMult || 1));
    s.maxEnergy = Math.round((140 + (bn.energy || 0)) * (cls.energyMult || 1));
    s.regenRate = (3.5 + (bn.regen || 0)) * cls.regenMult;

    s.w1Dmg = (15 + (bn.w1 || 0)) * cls.dmgMult;
    s.w2Dmg = (26 + (bn.w2 || 0)) * cls.dmgMult;
    s.w1Interval = 0.24 * cls.reloadMult;
    s.w2Interval = 0.75 * cls.reloadMult;
    s.w1Range = 450 * cls.rangeMult;
    s.w2Range = 330 * cls.rangeMult;

    s.maxSpeed = (290 + (bn.speed || 0)) * cls.speedMult;
    s.thrustBase = (280 + (bn.thrust || 0)) * cls.thrustMult;

    s.miningDps = 38 + (bn.mining || 0);
    s.miningRange = (190 + (bn.miningRange || 0)) * cls.rangeMult;

    s.maxCargo = (cls.baseCargo || 55) + (bn.cargo || 0);
    s.cargo = root.clamp(s.materials || 0, 0, s.maxCargo);
    s.materials = s.cargo;

    if (fill) {
      s.hp = s.maxHp;
      s.armor = s.maxArmor;
      s.fuel = s.maxFuel;
      s.energy = s.maxEnergy;
    } else {
      s.hp = root.clamp(s.hp + Math.max(0, s.maxHp - prevMaxHp), 0, s.maxHp);
      s.armor = root.clamp(s.armor + Math.max(0, s.maxArmor - prevMaxAr), 0, s.maxArmor);
      s.fuel = root.clamp(s.fuel + Math.max(0, s.maxFuel - prevMaxFu), 0, s.maxFuel);
      s.energy = root.clamp(s.energy + Math.max(0, s.maxEnergy - prevMaxEn), 0, s.maxEnergy);
    }
  }

  function createShip(id, team, shipClass, x, y, isPlayer = false) {
    const levels = { hp: 1, armor: 1, w1: 1, w2: 1, regen: 1, fuel: 1, energy: 1, speed: 1, mining: 1, cargo: 1, aimAssist: 0 };
    const bonus = { hp: 0, armor: 0, fuel: 0, energy: 0, regen: 0, w1: 0, w2: 0, speed: 0, thrust: 0, mining: 0, miningRange: 0, cargo: 0 };
    const w2Pool = ["twin", "seeker", "beam", "spark"];
    const s = {
      id, team, shipClass, isPlayer,
      controlledBy: null, // Online játékos socket ID-ja (ha null, akkor AI irányítja)
      pilotName: "",      // Élő játékos neve (ha üres/null, akkor AI)
      w2Type: isPlayer ? "twin" : w2Pool[root.randInt(0, w2Pool.length - 1)],
      switchCount: 0,
      kills: 0,
      deaths: 0,
      x, y, vx: 0, vy: 0, angle: team === "blue" ? 0 : Math.PI,
      radius: 12, mass: 1.4,
      levels,
      bonus,
      maxHp: 120, hp: 120,
      maxArmor: 80, armor: 80,
      maxFuel: 100, fuel: 100,
      maxEnergy: 100, energy: 100,
      regenRate: 4,
      w1Dmg: 16, w1Cd: 0, w1Interval: 0.24, w1Range: 440,
      w2Dmg: 28, w2Cd: 0, w2Interval: 0.75, w2Range: 340,
      maxSpeed: 290, thrustBase: 280, throttle: 1.0,
      miningDps: 38, miningRange: 190,
      maxCargo: 55, cargo: 45,
      points: 10, materials: 45,
      baseTaxPct: isPlayer ? ((root.settings && root.settings.baseTaxPct) || 25) : (root.randInt(2, 20) * 5),
      dockedAtBase: true, // Kezdéskor a bázis mellett indul, így csak akkor von le újra, ha kirepül és visszadokkol
      respawnTimer: 0, waitingForBuildMat: false, baseDepositCd: 0,
      aiTimer: root.rand(0.2, 0.8), aiTarget: null, miningBeamTarget: null, dropCooldown: 0,
      abil: {}, abilCd: {}, slotQ: null, slotE: null,
      fCd: 0, fLevel: 1, fUses: 0, dashT: 0, stunT: 0, lightningT: 0, tankAuraT: 3.0, escortCd: 0,
      recallCd: 0, recallChannelT: 0, fogRevealT: 0,
      cloakT: 0, shieldT: 0, shieldHp: 0, shieldMax: 1, shieldHit: 0, armorHit: 0,
      aiAbT: undefined, aiBuyT: undefined, dmgBoostT: 0, dmgMult: 1, helpT: 0, helpX: 0, helpY: 0
    };
    recalcShipStats(s, true);
    return s;
  }

  // ================= KRAKEN ÓRIÁSSZÖRNY LÉTREHOZÁSA =================
  function spawnKraken(customState = null) {
    const st = customState || root.state;
    if (!st) return;
    const HALF = root.HALF || 2200;
    const side = root.randInt(0, 3);
    let x = 0, y = 0;
    if (side === 0) { x = root.rand(-HALF + 300, HALF - 300); y = -HALF + 140; }
    else if (side === 1) { x = HALF - 140; y = root.rand(-HALF + 300, HALF - 300); }
    else if (side === 2) { x = root.rand(-HALF + 300, HALF - 300); y = HALF - 140; }
    else { x = -HALF + 140; y = root.rand(-HALF + 300, HALF - 300); }

    st.kraken = {
      x, y, vx: 0, vy: 0, radius: 42, mass: 45, immovable: false,
      hp: 1400, maxHp: 1400, attackCd: 1.0, tentaclePhase: 0, aiTimer: 0.4,
      targetPos: { x: root.rand(-600, 600), y: root.rand(-600, 600) }
    };
    const minionCount = root.randInt(1, 3);
    st.krakenMinions = Array.from({ length: minionCount }, (_, idx) => ({
      x: x + Math.cos(idx * 2.1) * 80,
      y: y + Math.sin(idx * 2.1) * 80,
      vx: 0, vy: 0, radius: 14, hp: 160, maxHp: 160,
      phase: root.rand(0, Math.PI * 2), attackCd: root.rand(0.5, 1.5)
    }));
    root.spawnParticles(x, y, "#da77f2", 26, true, st);
    root.playToneAt(x, y, 150, 75, 0.35, "sawtooth", 0.06, true, 2500);
  }

  // ================= NAPRENDSZER GENERÁLÁSA =================
  function generateSolarSystem(options = {}) {
    const HALF = root.HALF || 2200;
    const HALF_X = root.HALF_X || 4400;
    const HALF_Y = root.HALF_Y || 2600;
    const baseDuration = options.baseDuration || root.BASE_MATCH_DURATION || (root.settings.minutes * 60) || 180;
    const maxDuration = options.maxDuration || root.MAX_MATCH_DURATION || (baseDuration + 120);

    // Színesebb sötét űr-árnyalatok véletlenszerűen minden naprendszer generálásnál (nem tiszta fekete!)
    const bgThemes = [
      { bg: "#110926", fogMid: "rgba(18, 10, 42, 0.36)", fogOut: "rgba(11, 6, 26, 0.76)", neb1: "rgba(155, 80, 255, 0.17)", neb2: "rgba(65, 130, 255, 0.14)", neb3: "rgba(255, 90, 190, 0.12)" },
      { bg: "#071829", fogMid: "rgba(7, 25, 45, 0.36)",  fogOut: "rgba(4, 15, 28, 0.76)",  neb1: "rgba(40, 175, 255, 0.17)", neb2: "rgba(0, 230, 190, 0.14)",  neb3: "rgba(110, 100, 255, 0.12)" },
      { bg: "#210a18", fogMid: "rgba(36, 10, 26, 0.36)", fogOut: "rgba(22, 6, 16, 0.76)", neb1: "rgba(255, 75, 125, 0.17)", neb2: "rgba(185, 65, 240, 0.14)", neb3: "rgba(255, 145, 65, 0.12)" },
      { bg: "#08201c", fogMid: "rgba(8, 34, 30, 0.36)",  fogOut: "rgba(5, 21, 18, 0.76)",  neb1: "rgba(45, 225, 165, 0.16)", neb2: "rgba(60, 150, 245, 0.14)", neb3: "rgba(170, 235, 95, 0.11)" },
      { bg: "#1f1208", fogMid: "rgba(33, 19, 8, 0.36)",  fogOut: "rgba(21, 12, 5, 0.76)",  neb1: "rgba(255, 145, 55, 0.17)", neb2: "rgba(235, 75, 90, 0.14)",  neb3: "rgba(140, 95, 245, 0.12)" },
      { bg: "#0b132b", fogMid: "rgba(11, 20, 46, 0.36)", fogOut: "rgba(7, 12, 29, 0.76)", neb1: "rgba(85, 140, 255, 0.17)", neb2: "rgba(190, 95, 255, 0.14)", neb3: "rgba(65, 225, 225, 0.12)" },
      { bg: "#1a0b24", fogMid: "rgba(28, 11, 38, 0.36)", fogOut: "rgba(17, 7, 24, 0.76)", neb1: "rgba(220, 85, 255, 0.17)", neb2: "rgba(255, 100, 140, 0.14)", neb3: "rgba(80, 165, 255, 0.12)" }
    ];
    const theme = bgThemes[root.randInt(0, bgThemes.length - 1)];

    const starColor = ["#ffd43b", "#ffa94d", "#74c0fc", "#ff8787"][root.randInt(0, 3)];
    const star = {
      x: root.rand(-350, 350), y: root.rand(-350, 350),
      radius: root.rand(95, 135), color: starColor,
      vx: 0, vy: 0, mass: 99999, immovable: true
    };

    const planets = [];
    const pCount = root.randInt(3, 6);
    for (let i = 0; i < pCount; i++) {
      const ang = root.rand(0, Math.PI * 2);
      const radDist = root.rand(520, 1750);
      const pRadius = root.rand(34, 72);
      planets.push({
        x: star.x + Math.cos(ang) * radDist,
        y: star.y + Math.sin(ang) * radDist,
        radius: pRadius,
        color: ["#4c6ef5", "#2b8a3e", "#c92a2a", "#ae3ec9", "#15aabf", "#d9480f"][i % 6],
        vx: 0, vy: 0, mass: pRadius * 12, immovable: true,
        hp: pRadius * 25, maxHp: pRadius * 25, dropCooldown: 0
      });
    }

    const nebulae = Array.from({ length: 16 }, (_, idx) => ({
      x: root.rand(-HALF * 0.85, HALF * 0.85),
      y: root.rand(-HALF * 0.85, HALF * 0.85),
      radius: root.rand(240, 520),
      layer: idx % 2, // 2 réteg a szereplők szintje alatt (0 = távolabbi, 1 = közelebbi)
      color: idx % 3 === 0 ? theme.neb1 : (idx % 3 === 1 ? theme.neb2 : theme.neb3)
    }));

    // Magasabb réteg a kamera előtt: nagyobb, sűrűbb, szép átmenetű (élmentes) ködfelhők, amiben el lehet bújni
    const fgCloudColors = [
      "rgba(135, 95, 225, 0.34)",
      "rgba(60, 165, 235, 0.34)",
      "rgba(220, 95, 160, 0.30)",
      "rgba(65, 200, 165, 0.30)",
      "rgba(225, 160, 80, 0.30)"
    ];
    const fgCount = root.randInt(5, 10);
    const foregroundClouds = Array.from({ length: fgCount }, () => {
      const col = fgCloudColors[root.randInt(0, fgCloudColors.length - 1)];
      const lobes = Array.from({ length: root.randInt(3, 5) }, () => ({
        ox: root.rand(-190, 190),
        oy: root.rand(-140, 140),
        rx: root.rand(260, 520),
        ry: root.rand(180, 360),
        rot: root.rand(0, Math.PI)
      }));
      return {
        x: root.rand(-HALF_X * 0.85, HALF_X * 0.85),
        y: root.rand(-HALF_Y * 0.85, HALF_Y * 0.85),
        color: col,
        lobes
      };
    });

    // Vízszintesen ovális, 2x nagyobb naprendszerhez igazított bázisok, tornyok és objektumok
    const blueBase = createBase("blue", "Blue Main Base", -3300 + root.rand(-220, 220), root.rand(-700, 700));
    const redBase = createBase("red", "Red Main Base", 3300 + root.rand(-220, 220), root.rand(-700, 700));

    const turrets = [];
    const turretSpots = [
      { x: -1750, y: -1150 }, { x: -1750, y: 1150 }, { x: 0, y: 0 },
      { x: 1750, y: -1150 }, { x: 1750, y: 1150 }
    ];
    for (let i = 0; i < 5; i++) {
      const spot = turretSpots[i];
      turrets.push({
        id: i + 1, x: spot.x + root.rand(-220, 220), y: spot.y + root.rand(-220, 220),
        vx: 0, vy: 0, radius: 28, mass: 80, immovable: true,
        owner: null, captureProgress: 0, fireCd: root.rand(0.2, 1.0),
        hp: 400, maxHp: 400, dropCooldown: 0, cargo: 0, maxCargo: 120
      });
    }

    // Bányászható tárgyak: a játék kezdete előtt már vannak a pályán belül is,
    // de a játék kezdete után (kibányászás vagy kilépés után) már csak a pályán kívül keletkeznek és befelé mozognak.
    const nodes = [];
    for (let i = 0; i < 65; i++) {
      const type = i < 42 ? "asteroid" : (i < 54 ? "container" : "wreck");
      let x = root.rand(-HALF + 220, HALF - 220);
      let y = root.rand(-HALF + 220, HALF - 220);
      if (Math.hypot(x - star.x, y - star.y) < star.radius + 120) x += 450;
      if (Math.hypot(x - blueBase.x, y - blueBase.y) < 160) x += 260;
      if (Math.hypot(x - redBase.x, y - redBase.y) < 160) x -= 260;

      const radius = type === "asteroid" ? root.rand(13, 34) : root.rand(14, 21);
      const speedRange = type === "asteroid" ? root.rand(18, 72) : root.rand(10, 28);
      const moveAng = root.rand(0, Math.PI * 2);
      const maxHp = type === "asteroid" ? Math.round(radius * 3.2) : (type === "container" ? root.randInt(40, 70) : root.randInt(70, 120));

      nodes.push({
        id: i + 1, type, x, y,
        vx: Math.cos(moveAng) * speedRange, vy: Math.sin(moveAng) * speedRange,
        radius, mass: Math.max(1.2, (radius * radius) / 140), immovable: false,
        rot: root.rand(0, Math.PI * 2), rotSpeed: root.rand(-1.4, 1.4),
        shape: type === "asteroid" ? createAsteroidShape(radius) : null,
        hp: maxHp, maxHp,
        rewardMat: type === "container" ? root.randInt(18, 32) : (type === "wreck" ? root.randInt(15, 28) : Math.max(8, Math.round(radius * 0.7))),
        rewardPts: type === "wreck" ? 25 : (type === "container" ? 20 : 12),
        respawnTimer: 0, dropCooldown: 0
      });
    }

    // 3 rétegű, 3D parallax hatású háttércsillagok (0 = távoli, 1 = középső, 2 = közeli)
    const starColorPalette = ["#ffffff", "#d0ebff", "#fff3bf", "#ffc9c9", "#e5dbff", "#c3fae8", "#ffd8a8"];
    const bgStars = Array.from({ length: 760 }, (_, idx) => {
      const layer = idx % 3;
      return {
        x: root.rand(-HALF_X, HALF_X),
        y: root.rand(-HALF_Y, HALF_Y),
        layer,
        size: layer === 0 ? root.rand(1.2, 2.2) : (layer === 1 ? root.rand(1.8, 3.1) : root.rand(2.4, 4.2)),
        alpha: layer === 0 ? root.rand(0.45, 0.75) : (layer === 1 ? root.rand(0.65, 0.9) : root.rand(0.8, 1.0)),
        color: starColorPalette[root.randInt(0, starColorPalette.length - 1)]
      };
    });

    const rosterClasses = ["fighter", "fighter", "cruiser", "battleship", "tank"];
    const ships = [];
    for (let i = 0; i < 5; i++) {
      ships.push(createShip("B" + (i + 1), "blue", i === 0 ? "fighter" : rosterClasses[i], blueBase.x + 95, blueBase.y + (i - 2) * 55, !options.isServer && i === 0));
    }
    for (let i = 0; i < 5; i++) {
      ships.push(createShip("R" + (i + 1), "red", rosterClasses[i], redBase.x - 95, redBase.y + (i - 2) * 55, false));
    }

    const drones = [
      createDrone("blue", blueBase.x + 40, blueBase.y - 40),
      createDrone("blue", blueBase.x + 40, blueBase.y + 40),
      createDrone("red", redBase.x - 40, redBase.y - 40),
      createDrone("red", redBase.x - 40, redBase.y + 40)
    ];

    const newState = {
      isOnline: !!options.isOnline,
      myShipId: options.myShipId || "B1",
      baseDuration,
      maxDuration,
      theme, nebulae, foregroundClouds,
      star, planets, bgStars,
      bases: { blue: blueBase, red: redBase },
      turrets, nodes, ships, drones,
      pickups: [], meteors: [], meteorCd: root.rand(16, 32),
      convoys: [], convoyCd: root.rand(18, 34), krakenMinions: [], minionSpawnCd: root.rand(18, 36), wrecks: [],
      crystal: null, crystalWillSpawn: Math.random() < 0.5, crystalSpawnAt: root.rand(25, 110), crystalSpawned: false,
      projectiles: [], beams: [], particles: [], shockwaves: [], flashes: [],
      netEvents: [],
      kraken: null, krakenSpawnCd: root.rand(16, 28),
      balanceCd: 3.0,
      matchTime: 0,
      targetDuration: baseDuration,
      nextJudgeTime: baseDuration,
      judgeNote: `Judge: verdict at ${root.fmtClock(baseDuration)} (total score)`,
      timeAlarmText: "",
      teamKills: { blue: 0, red: 0 },
      teamDeaths: { blue: 0, red: 0 },
      turretHoldTime: { blue: 0, red: 0 },
      history: [{ t: 0, bScore: 0, rScore: 0, bHp: 100, rHp: 100, bKills: 0, rKills: 0 }],
      historyCd: 0,
      gameOver: null,
      winnerTeam: null,
      endReason: "",
      postMatchRemaining: 0,
      time: 0,
      started: !!options.started
    };

    if (!options.returnOnly) {
      root.state = newState;
      if (isBrowser) {
        const ov = document.getElementById("overlay");
        if (ov) ov.classList.remove("show");
      }
    }
    return newState;
  }

  // Segédfüggvény az aktív játékos hajó lekéréséhez (offline: B1, online: myShipId)
  function getActivePlayerShip(customState = null) {
    const st = customState || root.state;
    if (!st || !Array.isArray(st.ships) || !st.ships.length) return null;
    if (st.isOnline && st.myShipId) {
      const found = st.ships.find(s => s && s.id === st.myShipId);
      if (found) return found;
    }
    return st.ships.find(s => s && s.isPlayer) || st.ships[0] || null;
  }

  const exported = {
    createAsteroidShape,
    placeNodeEnteringSystem,
    createBase,
    recalcBaseStats,
    applyBaseUpgradeBonus,
    createDrone,
    createShip,
    recalcShipStats,
    applyShipUpgradeBonus,
    spawnKraken,
    generateSolarSystem,
    getActivePlayerShip
  };

  Object.assign(root, exported);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
