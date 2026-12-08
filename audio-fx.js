// ============================================================================
// 2. MODUL: audio-fx.js — Web Audio API térbeli hanghatások, pattogásmentes
// fel/lekeverés (fade-in/fade-out), véletlenszerű háttérhangok mindig random visszhanggal
// Külön szabályozható: 1. Háttérhangok (bgVol 0..100%) | 2. Játékhangok (sfxVol 0..100%)
// ============================================================================
(function (root) {
  "use strict";

  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

  let audioCtx = null;
  let ambientStarted = false;
  let ambientGainNode = null;
  let ambientEchoBus = null;
  let echoDelayNode = null;
  let echoFeedbackNode = null;
  let subEventTimer = null;
  let explosionNoiseBuffer = null;
  let explosionSoundCooldown = 0;
  let alarmBeepCooldown = 0;

  function isSoundEnabled() {
    return !root.settings || root.settings.snd !== false;
  }

  function getBgVolFactor() {
    if (!isSoundEnabled()) return 0;
    const v = (root.settings && typeof root.settings.bgVol === "number") ? root.settings.bgVol : 80;
    return root.clamp(v, 0, 100) / 100;
  }

  function getSfxVolFactor() {
    if (!isSoundEnabled()) return 0;
    const v = (root.settings && typeof root.settings.sfxVol === "number") ? root.settings.sfxVol : 85;
    return root.clamp(v, 0, 100) / 100;
  }

  function updateAudioVolumes() {
    if (!isBrowser) return;
    try {
      if (ambientGainNode && audioCtx) {
        const bgF = getBgVolFactor();
        const targetVol = bgF > 0 ? Math.max(0.0001, 0.062 * bgF) : 0.0001;
        ambientGainNode.gain.setTargetAtTime(targetVol, audioCtx.currentTime, 0.08);
      }
    } catch (_) {}
  }

  // Kilépéskor kattanásmentes lehalkítás 0-ra, majd az AudioContext leállítása
  function fadeOutAndStopAudio() {
    if (!isBrowser) return;
    try {
      if (subEventTimer) { clearTimeout(subEventTimer); subEventTimer = null; }
      if (audioCtx && ambientGainNode) {
        const now = audioCtx.currentTime;
        ambientGainNode.gain.cancelScheduledValues(now);
        ambientGainNode.gain.setValueAtTime(Math.max(0.0001, ambientGainNode.gain.value), now);
        ambientGainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      }
      setTimeout(() => {
        try { if (audioCtx && audioCtx.state !== "closed") audioCtx.close().catch(() => {}); } catch (_) {}
      }, 240);
    } catch (_) {}
  }

  function getListenerShip() {
    const st = root.state;
    if (!st || !Array.isArray(st.ships) || !st.ships.length) return null;
    if (root.getActivePlayerShip) {
      const active = root.getActivePlayerShip(st);
      if (active) return active;
    }
    if (st.myShipId) {
      const mine = st.ships.find(s => s && s.id === st.myShipId);
      if (mine) return mine;
    }
    return st.ships[0] || null;
  }

  // Véletlenszerű visszhang-busz minden háttérhanghoz (minden alkalommal más késleltetés és visszhang-erősség)
  function getAmbientEchoDestination() {
    if (!audioCtx) return null;
    if (!ambientEchoBus) {
      ambientEchoBus = audioCtx.createGain();
      ambientEchoBus.gain.value = 1.0;

      echoDelayNode = audioCtx.createDelay(1.2);
      echoDelayNode.delayTime.value = 0.34;

      echoFeedbackNode = audioCtx.createGain();
      echoFeedbackNode.gain.value = 0.36;

      const echoFilter = audioCtx.createBiquadFilter();
      echoFilter.type = "lowpass";
      echoFilter.frequency.value = 650;

      ambientEchoBus.connect(audioCtx.destination);
      ambientEchoBus.connect(echoDelayNode);
      echoDelayNode.connect(echoFilter);
      echoFilter.connect(echoFeedbackNode);
      echoFeedbackNode.connect(echoDelayNode);
      echoFilter.connect(audioCtx.destination);
    }
    // Minden új háttérhangnál véletlenszerű visszhang-paraméterek
    try {
      const now = audioCtx.currentTime;
      echoDelayNode.delayTime.setTargetAtTime(root.rand(0.18, 0.58), now, 0.05);
      echoFeedbackNode.gain.setTargetAtTime(root.rand(0.22, 0.48), now, 0.05);
    } catch (_) {}
    return ambientEchoBus;
  }

  function ensureAudio() {
    if (!isBrowser) return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtx = new AC();
      }
      if (audioCtx && audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      if (audioCtx && !ambientStarted) {
        startAmbientSpaceHum();
      }
      updateAudioVolumes();
    } catch (_) {}
  }

  // Véletlenszerű vízhangeffekt: pattogásmentes fel/lekeverés + random sebesség/magasság/frekvencia + visszhang
  function playWaterDropFadeEffect() {
    const bgF = getBgVolFactor();
    if (!isBrowser || !audioCtx || bgF <= 0.001) return;
    if (audioCtx.state !== "running") return;
    try {
      const now = audioCtx.currentTime;
      const dur = root.rand(0.35, 0.72);
      const dest = getAmbientEchoDestination() || audioCtx.destination;

      const sr = audioCtx.sampleRate;
      const len = Math.floor(sr * dur);
      const buf = audioCtx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      let lp = 0;
      const modCycles = root.rand(7, 18);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Sima szinuszos fel- és lekeverés a puffer szélein is (zero-crossing), nincs pattogás
        const env = Math.sin(Math.min(1, t * 5) * Math.PI * 0.5) * Math.pow(1 - t, 1.9);
        const ripple = 0.6 + 0.4 * Math.sin(t * Math.PI * 2 * modCycles);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.84 + white * 0.16;
        data[i] = lp * env * ripple;
      }

      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = root.rand(0.78, 1.28);

      const bp = audioCtx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(root.rand(220, 720), now);
      bp.frequency.exponentialRampToValueAtTime(root.rand(105, 310), now + dur);
      bp.Q.value = root.rand(2.8, 6.8);

      const g = audioCtx.createGain();
      const peak = Math.max(0.0002, root.rand(0.018, 0.038) * bgF);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.045);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(bp);
      bp.connect(g);
      g.connect(dest);
      src.start(now);
      src.stop(now + dur + 0.04);

      if (Math.random() < 0.78) {
        const osc = audioCtx.createOscillator();
        const og = audioCtx.createGain();
        osc.type = "sine";
        const f0 = root.rand(260, 780);
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f0 * root.rand(0.48, 0.82), now + dur * 0.92);

        og.gain.setValueAtTime(0.0001, now);
        og.gain.linearRampToValueAtTime(Math.max(0.0002, peak * 0.42), now + 0.035);
        og.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.92);

        osc.connect(og);
        og.connect(dest);
        osc.start(now);
        osc.stop(now + dur + 0.03);
      }
    } catch (_) {}
  }

  // Tengeralattjáró-roppanás: pattogásmentes burkoló + random sebesség/magasság + visszhang
  function playSubmarineHullCreak() {
    const bgF = getBgVolFactor();
    if (!isBrowser || !audioCtx || bgF <= 0.001) return;
    if (audioCtx.state !== "running") return;
    try {
      const now = audioCtx.currentTime;
      const totalDur = root.rand(0.48, 1.45);
      const creakCount = root.randInt(2, 5);
      const dest = getAmbientEchoDestination() || audioCtx.destination;

      for (let i = 0; i < creakCount; i++) {
        const offset = i * root.rand(0.06, 0.24);
        const d = root.rand(0.16, 0.42);
        const t0 = now + offset;

        const osc = audioCtx.createOscillator();
        const mod = audioCtx.createOscillator();
        const modGain = audioCtx.createGain();
        const filter = audioCtx.createBiquadFilter();
        const gain = audioCtx.createGain();

        osc.type = Math.random() < 0.5 ? "sawtooth" : "triangle";
        const baseFreq = root.rand(36, 125);
        osc.frequency.setValueAtTime(baseFreq, t0);
        osc.frequency.exponentialRampToValueAtTime(Math.max(22, baseFreq * root.rand(0.50, 0.88)), t0 + d);

        mod.type = "sine";
        mod.frequency.setValueAtTime(root.rand(10, 42), t0);
        modGain.gain.setValueAtTime(root.rand(10, 38), t0);

        filter.type = "bandpass";
        filter.frequency.setValueAtTime(root.rand(85, 290), t0);
        filter.Q.value = root.rand(2.2, 5.8);

        const vol = Math.max(0.0002, root.rand(0.012, 0.030) * bgF);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(vol, t0 + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + d);

        mod.connect(modGain);
        modGain.connect(osc.frequency);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(dest);

        mod.start(t0);
        osc.start(t0);
        mod.stop(t0 + d + 0.04);
        osc.stop(t0 + d + 0.04);
      }

      if (Math.random() < 0.65) {
        const subOsc = audioCtx.createOscillator();
        const subGain = audioCtx.createGain();
        subOsc.type = "sine";
        subOsc.frequency.setValueAtTime(root.rand(32, 62), now);
        subOsc.frequency.exponentialRampToValueAtTime(root.rand(22, 40), now + totalDur);

        subGain.gain.setValueAtTime(0.0001, now);
        subGain.gain.linearRampToValueAtTime(Math.max(0.0002, 0.025 * bgF), now + 0.09);
        subGain.gain.exponentialRampToValueAtTime(0.0001, now + totalDur);

        subOsc.connect(subGain);
        subGain.connect(dest);
        subOsc.start(now);
        subOsc.stop(now + totalDur + 0.05);
      }
    } catch (_) {}
  }

  // Kozmikus szonár-visszhang
  function playCosmicSonarEcho() {
    const bgF = getBgVolFactor();
    if (!isBrowser || !audioCtx || bgF <= 0.001) return;
    if (audioCtx.state !== "running") return;
    try {
      const now = audioCtx.currentTime;
      const dur = root.rand(0.42, 0.85);
      const dest = getAmbientEchoDestination() || audioCtx.destination;
      const osc = audioCtx.createOscillator();
      const filter = audioCtx.createBiquadFilter();
      const g = audioCtx.createGain();

      osc.type = "sine";
      const f = root.rand(120, 340);
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * root.rand(0.62, 0.94), now + dur);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(root.rand(300, 560), now);

      const peak = Math.max(0.0002, root.rand(0.010, 0.024) * bgF);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(filter);
      filter.connect(g);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + dur + 0.04);
    } catch (_) {}
  }

  function scheduleNextAmbientEvent() {
    if (!isBrowser) return;
    if (subEventTimer) clearTimeout(subEventTimer);
    const nextDelayMs = root.randInt(600, 2500);
    subEventTimer = setTimeout(() => {
      try {
        if (audioCtx && audioCtx.state === "running" && getBgVolFactor() > 0.001) {
          const r = Math.random();
          if (r < 0.44) {
            playWaterDropFadeEffect();
            if (Math.random() < 0.45) setTimeout(playWaterDropFadeEffect, root.randInt(160, 380));
          } else if (r < 0.82) {
            playSubmarineHullCreak();
            if (Math.random() < 0.5) setTimeout(playWaterDropFadeEffect, root.randInt(140, 340));
          } else {
            playCosmicSonarEcho();
            if (Math.random() < 0.55) setTimeout(playSubmarineHullCreak, root.randInt(170, 420));
          }
        }
      } catch (_) {}
      scheduleNextAmbientEvent();
    }, nextDelayMs);
  }

  function startAmbientSpaceHum() {
    if (!isBrowser || ambientStarted || !audioCtx) return;
    try {
      const osc1 = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      const osc3 = audioCtx.createOscillator();
      const lfo = audioCtx.createOscillator();
      const lfoGain = audioCtx.createGain();
      const filter = audioCtx.createBiquadFilter();
      ambientGainNode = audioCtx.createGain();

      osc1.type = "sawtooth";
      osc1.frequency.value = root.rand(32, 40);
      osc2.type = "triangle";
      osc2.frequency.value = root.rand(50, 60);
      osc3.type = "sine";
      osc3.frequency.value = root.rand(24, 31);

      lfo.type = "sine";
      lfo.frequency.value = root.rand(0.10, 0.20);
      lfoGain.gain.value = 38;

      filter.type = "lowpass";
      filter.frequency.value = 105;
      filter.Q.value = 2.4;

      const bgF = getBgVolFactor();
      ambientGainNode.gain.setValueAtTime(0.0001, audioCtx.currentTime);
      ambientGainNode.gain.linearRampToValueAtTime(bgF > 0 ? Math.max(0.0001, 0.062 * bgF) : 0.0001, audioCtx.currentTime + 0.6);

      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      osc1.connect(filter);
      osc2.connect(filter);
      osc3.connect(filter);
      filter.connect(ambientGainNode);
      ambientGainNode.connect(audioCtx.destination);

      osc1.start();
      osc2.start();
      osc3.start();
      lfo.start();
      ambientStarted = true;

      scheduleNextAmbientEvent();
    } catch (_) {}
  }

  function getSpatialVolume(x, y, baseVol, maxHearDist = 1400) {
    const p = getListenerShip();
    if (!p) return 0;
    const d = Math.hypot((x || 0) - (p.x || 0), (y || 0) - (p.y || 0));
    if (d >= maxHearDist) return 0;
    const falloff = 1 - d / maxHearDist;
    return baseVol * falloff * falloff;
  }

  function playToneAt(x, y, freqStart, freqEnd, dur = 0.09, type = "sawtooth", baseVol = 0.04, forceFull = false, maxHearDist = 1400, customState = null) {
    const st = customState || root.state;
    if (!isBrowser) {
      if (st && Array.isArray(st.netEvents) && st.netEvents.length < 48) {
        st.netEvents.push({
          kind: "tone",
          x: Math.round(x || 0),
          y: Math.round(y || 0),
          freq: Math.round(freqStart || 440),
          endFreq: Math.round(freqEnd || freqStart || 440),
          dur: Number((dur || 0.09).toFixed(2)),
          type: type || "sawtooth",
          gainVal: Number((baseVol || 0.04).toFixed(3)),
          force: !!forceFull,
          maxDist: maxHearDist || 1400
        });
      }
      return;
    }
    const sfxF = getSfxVolFactor();
    if (sfxF <= 0.001) return;
    const vol = (forceFull ? baseVol : getSpatialVolume(x, y, baseVol, maxHearDist)) * sfxF;
    if (vol < 0.0008) return;
    try {
      ensureAudio();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, freqEnd), now + dur);
      // Pattogásmentes fel- és lekeverés (fade-in / fade-out)
      const atk = Math.min(0.015, dur * 0.25);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol, now + atk);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    } catch (_) {}
  }

  function getExplosionNoiseBuffer() {
    if (!audioCtx) return null;
    if (explosionNoiseBuffer) return explosionNoiseBuffer;
    const sr = audioCtx.sampleRate;
    const len = Math.floor(sr * 0.45);
    const buf = audioCtx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const fadeIn = Math.min(1, i / (sr * 0.012));
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.08 * white) / 1.08;
      data[i] = lastOut * 2.6 * fadeIn * Math.exp(-i / (sr * 0.14));
    }
    explosionNoiseBuffer = buf;
    return buf;
  }

  function playExplosionSoundAt(x, y, isLarge = false, customState = null) {
    const st = customState || root.state;
    if (!isBrowser) {
      if (st && Array.isArray(st.netEvents) && st.netEvents.length < 48) {
        st.netEvents.push({
          kind: "explosion",
          x: Math.round(x || 0),
          y: Math.round(y || 0),
          big: !!isLarge
        });
      }
      return;
    }
    const sfxF = getSfxVolFactor();
    if (sfxF <= 0.001 || explosionSoundCooldown > 0) return;
    const baseVol = isLarge ? 0.13 : 0.085;
    const vol = getSpatialVolume(x, y, baseVol, isLarge ? 1900 : 1400) * sfxF;
    if (vol < 0.001) return;
    explosionSoundCooldown = 0.045;
    try {
      ensureAudio();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const dur = isLarge ? 0.42 : 0.28;

      const noiseBuf = getExplosionNoiseBuffer();
      if (noiseBuf) {
        const noiseSrc = audioCtx.createBufferSource();
        noiseSrc.buffer = noiseBuf;
        const filter = audioCtx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(isLarge ? 320 : 440, now);
        filter.frequency.exponentialRampToValueAtTime(55, now + dur);

        const nGain = audioCtx.createGain();
        nGain.gain.setValueAtTime(0.0001, now);
        nGain.gain.linearRampToValueAtTime(vol, now + 0.012);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        noiseSrc.connect(filter);
        filter.connect(nGain);
        nGain.connect(audioCtx.destination);
        noiseSrc.start(now);
        noiseSrc.stop(now + dur + 0.03);
      }

      const sub = audioCtx.createOscillator();
      const sGain = audioCtx.createGain();
      sub.type = "sine";
      sub.frequency.setValueAtTime(isLarge ? 95 : 125, now);
      sub.frequency.exponentialRampToValueAtTime(28, now + dur);
      sGain.gain.setValueAtTime(0.0001, now);
      sGain.gain.linearRampToValueAtTime(vol * 0.9, now + 0.012);
      sGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      sub.connect(sGain);
      sGain.connect(audioCtx.destination);
      sub.start(now);
      sub.stop(now + dur + 0.03);
    } catch (_) {}
  }

  function tickAudioTimers(dt) {
    explosionSoundCooldown = Math.max(0, explosionSoundCooldown - dt);
    alarmBeepCooldown = Math.max(0, alarmBeepCooldown - dt);
  }

  function canPlayAlarmBeep() {
    if (alarmBeepCooldown <= 0) {
      alarmBeepCooldown = 1.0;
      return true;
    }
    return false;
  }

  function spawnParticles(x, y, color, count = 12, boom = false, customState = null) {
    const st = customState || root.state;
    if (!st) return;
    if (!isBrowser) {
      if (Array.isArray(st.netEvents) && st.netEvents.length < 48) {
        st.netEvents.push({
          kind: "particles",
          x: Math.round(x || 0),
          y: Math.round(y || 0),
          color: color || "#ffd43b",
          count: count || 12,
          shockwave: !!boom
        });
      }
      return;
    }
    if (!Array.isArray(st.particles)) return;
    if (boom && Array.isArray(st.shockwaves) && st.shockwaves.length < 60) {
      st.shockwaves.push({
        x, y, r: 4,
        maxR: 18 + count * 2.2,
        color,
        life: 0.32,
        maxLife: 0.32
      });
    }
    const n = boom ? Math.round(count * 1.6) : count;
    for (let i = 0; i < n; i++) {
      if (st.particles.length >= 600) break;
      const a = root.rand(0, Math.PI * 2);
      const sp = root.rand(30, boom ? 260 : 180);
      const lf = root.rand(0.22, boom ? 0.7 : 0.5);
      st.particles.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: lf,
        maxLife: lf,
        size: boom ? root.rand(1.8, 4.8) : root.rand(1.5, 3.2),
        color
      });
    }
  }

  function spawnPickups(x, y, count, matPer, ptsPer, customState = null) {
    const st = customState || root.state;
    if (!st || !Array.isArray(st.pickups)) return;
    for (let i = 0; i < count; i++) {
      if (st.pickups.length >= 180) break;
      const a = root.rand(0, Math.PI * 2);
      const sp = root.rand(25, 95);
      const lifeSec = root.rand(10, 30);
      st.pickups.push({
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        mat: matPer,
        pts: ptsPer,
        radius: 7,
        life: lifeSec,
        maxLife: lifeSec
      });
    }
  }

  if (isBrowser) {
    window.addEventListener("pointerdown", ensureAudio, { passive: true });
    window.addEventListener("pointermove", ensureAudio, { once: true, passive: true });
    window.addEventListener("touchstart", ensureAudio, { passive: true });
    window.addEventListener("keydown", ensureAudio, { passive: true });
    setTimeout(ensureAudio, 120);
  }

  const exported = {
    ensureAudio,
    fadeOutAndStopAudio,
    updateAudioVolumes,
    getBgVolFactor,
    getSfxVolFactor,
    startAmbientSpaceHum,
    playWaterDropFadeEffect,
    playSubmarineHullCreak,
    getSpatialVolume,
    playToneAt,
    playExplosionSoundAt,
    tickAudioTimers,
    canPlayAlarmBeep,
    spawnParticles,
    spawnPickups
  };

  Object.assign(root, exported);
  if (typeof module !== "undefined" && module.exports) {
    module.exports = exported;
  }
})(typeof window !== "undefined" ? window : globalThis);
