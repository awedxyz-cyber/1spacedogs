// ============================================================================
// 4. MODUL: physics-collision.js — Dinamikus körkörös ütközés, visszapattanás, portál helyellenőrzés
// Offline és online (Node.js szerver) oldalon is azonos fizikát biztosít.
// ============================================================================
(function (root) {
  "use strict";

  function getCollisionRadius(obj) {
    if (!obj) return 10;
    const r = obj.radius || 10;
    // A hajók fizikai széle a kör alakú szaggatott páncélgyűrű (R * 1.45)
    if (obj.shipClass || typeof obj.maxArmor === "number") {
      return r * 1.45;
    }
    return r;
  }

  // ================= KÖRKÖRÖS, TÖMEGALAPÚ ÜTKÖZÉSFELOLDÁS =================
  function resolveCircleCollision(a, b, restitution = 0.65) {
    if (!a || !b) return null;
    const dx = (b.x || 0) - (a.x || 0);
    const dy = (b.y || 0) - (a.y || 0);
    const d = Math.hypot(dx, dy);
    const minDist = getCollisionRadius(a) + getCollisionRadius(b);
    if (d <= 0.0001 || d >= minDist) return null;

    const nx = dx / d, ny = dy / d;
    const overlap = minDist - d;
    const invA = a.immovable ? 0 : (1 / Math.max(0.1, a.mass || 1));
    const invB = b.immovable ? 0 : (1 / Math.max(0.1, b.mass || 1));
    const invSum = invA + invB;
    if (invSum <= 0) return null;

    // Pozíció szétválasztás tömegarányosan
    a.x -= nx * overlap * (invA / invSum);
    a.y -= ny * overlap * (invA / invSum);
    b.x += nx * overlap * (invB / invSum);
    b.y += ny * overlap * (invB / invSum);

    // Impulzus alapú visszapattanás
    const rvx = (b.vx || 0) - (a.vx || 0);
    const rvy = (b.vy || 0) - (a.vy || 0);
    const relNormal = rvx * nx + rvy * ny;
    if (relNormal < 0) {
      const j = (-(1 + restitution) * relNormal) / invSum;
      if (!a.immovable) {
        a.vx = (a.vx || 0) - j * invA * nx;
        a.vy = (a.vy || 0) - j * invA * ny;
      }
      if (!b.immovable) {
        b.vx = (b.vx || 0) + j * invB * nx;
        b.vy = (b.vy || 0) + j * invB * ny;
      }
      return Math.abs(relNormal);
    }
    return 0;
  }

  // ================= PORTÁL / UGRÁS SZABAD HELY ELLENŐRZÉS =================
  function portalSpotFree(x, y, r, self, customState = null) {
    const st = customState || root.state;
    if (!st || !st.star || !st.bases) return false;
    const HX = (root.HALF_X || 4400) - 60;
    const HY = (root.HALF_Y || 2600) - 60;

    if ((x * x) / (HX * HX) + (y * y) / (HY * HY) > 1) return false;
    if (Math.hypot(x - st.star.x, y - st.star.y) < st.star.radius + r + 20) return false;
    for (const pl of (st.planets || [])) {
      if (Math.hypot(x - pl.x, y - pl.y) < pl.radius + r + 20) return false;
    }
    for (const k of ["blue", "red"]) {
      const b = st.bases[k];
      if (b && Math.hypot(x - b.x, y - b.y) < b.radius + r + 20) return false;
    }
    for (const t of (st.turrets || [])) {
      if (Math.hypot(x - t.x, y - t.y) < t.radius + r + 20) return false;
    }
    for (const n of (st.nodes || [])) {
      if (n.respawnTimer <= 0 && Math.hypot(x - n.x, y - n.y) < n.radius + r + 10) return false;
    }
    for (const s of (st.ships || [])) {
      if (s !== self && s.respawnTimer <= 0 && Math.hypot(x - s.x, y - s.y) < getCollisionRadius(s) + r + 15) return false;
    }
    if (st.kraken && Math.hypot(x - st.kraken.x, y - st.kraken.y) < st.kraken.radius + r + 30) return false;
    return true;
  }

  const exported = {
    resolveCircleCollision,
    portalSpotFree
  };

  Object.assign(root, exported);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
