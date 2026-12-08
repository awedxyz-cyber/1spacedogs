// ============================================================================
// 9/A. MODUL: clientmain.js — Kliens főciklus, menüvezérlés és eseményfigyelők
// Kezeli a főmenüt (Offline 1-5p, Online SpaceDogs 1-5p, Előzmények), a 15 mp-es
// eredményhirdetési visszaszámlálót, a billentyűzet/egér bemenetet és a főciklust.
// ============================================================================
(function (root) {
  "use strict";

  if (typeof window === "undefined" || typeof document === "undefined") return;

  root.menuOpen = true;
  root.BASE_MATCH_DURATION = (root.settings.minutes || 5) * 60;
  root.MAX_MATCH_DURATION = root.BASE_MATCH_DURATION + 120;

  // ================= MENÜ NÉZETEK ÉS VEZÉRLÉS =================
  function refreshProfileUI() {
    if (root.loadEncryptedProfile) root.loadEncryptedProfile();
    const prof = root.playerProfile || { name: root.settings.playerName || "Pilot", level: 1, wins: 0, losses: 0 };
    const lvlEl = document.getElementById("prof-level-badge");
    const wlEl = document.getElementById("prof-wl-stats");
    const inpEl = document.getElementById("inp-profile-name");
    const onlineNameEl = document.getElementById("inp-player-name");
    if (lvlEl) lvlEl.textContent = `Level ${prof.level}`;
    if (wlEl) wlEl.textContent = `Wins: ${prof.wins || 0} | Losses: ${prof.losses || 0} | 💎 Crystals: ${prof.crystals || 0}`;
    if (inpEl && document.activeElement !== inpEl) inpEl.value = prof.name || "Pilot";
    if (onlineNameEl && document.activeElement !== onlineNameEl) onlineNameEl.value = prof.name || "Pilot";
    const selAuto = document.getElementById("sel-prof-autoupg");
    if (selAuto) selAuto.value = prof.autoUpgradeMode || "manual";
    const selPri = document.getElementById("sel-prof-priority");
    if (selPri) selPri.value = prof.priorityType || "upgrade";
    const selCls = document.getElementById("sel-prof-class");
    const selW2 = document.getElementById("sel-prof-w2");
    const selOffCls = document.getElementById("sel-off-class");
    const selOffW2 = document.getElementById("sel-off-w2");
    const selOnCls = document.getElementById("sel-on-class");
    const selOnW2 = document.getElementById("sel-on-w2");
    const selQ = document.getElementById("sel-prof-q");
    const selE = document.getElementById("sel-prof-e");
    if (selCls) selCls.value = prof.preferredClass || "";
    if (selW2) selW2.value = prof.preferredW2 || "";
    if (selOffCls) selOffCls.value = prof.preferredClass || "";
    if (selOffW2) selOffW2.value = prof.preferredW2 || "";
    if (selOnCls) selOnCls.value = prof.preferredClass || "";
    if (selOnW2) selOnW2.value = prof.preferredW2 || "";
    if (selQ) selQ.value = prof.preferredQ || "";
    if (selE) selE.value = prof.preferredE || "";
    renderProfilePlanList();
  }

  function renderProfilePlanList() {
    const box = document.getElementById("prof-plan-list");
    if (!box || !root.playerProfile) return;
    box.innerHTML = "";
    const plan = Array.isArray(root.playerProfile.upgradePlan) ? root.playerProfile.upgradePlan : [];
    plan.forEach((key, idx) => {
      const def = (root.SHIP_UPGRADE_DEFS || []).find(d => d.key === key);
      const row = document.createElement("div");
      row.style.cssText = "display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.06); padding:3px 6px; border-radius:4px; font-size:11px;";
      const lbl = document.createElement("span");
      lbl.textContent = `${idx + 1}. ${def ? def.label : key}`;
      const upBtn = document.createElement("button");
      upBtn.className = "btn";
      upBtn.textContent = "↑";
      upBtn.disabled = idx === 0;
      upBtn.onclick = () => {
        if (idx <= 0) return;
        const tmp = plan[idx - 1];
        plan[idx - 1] = plan[idx];
        plan[idx] = tmp;
        root.settings.upgradePlan = plan.slice();
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        renderProfilePlanList();
      };
      row.append(lbl, upBtn);
      box.appendChild(row);
    });
  }

  function showMenuView(name) {
    for (const id of ["menu-main", "menu-offline", "menu-online", "menu-last", "menu-profile", "menu-setup"]) {
      const el = document.getElementById(id);
      if (el) el.style.display = (id === name) ? "block" : "none";
    }
    if (name === "menu-profile") {
      refreshProfileUI();
    }
    if (name === "menu-last") {
      const list = root.loadHist();
      const w = list.filter(g => g.win).length;
      const sumEl = document.getElementById("last-sum");
      if (sumEl) {
        sumEl.textContent = list.length
          ? "Last " + list.length + " games — Wins: " + w + " | Losses: " + (list.length - w) + " | Win rate: " + Math.round((w / list.length) * 100) + "%"
          : "";
      }
      root.drawHistoryChart(document.getElementById("chart-hist"));
    }
  }

  function clearInputState() {
    for (const k of Object.keys(root.keys)) root.keys[k] = false;
    root.mouse.downLeft = false;
    root.mouse.downRight = false;
    if (root.touchControls) {
      root.touchControls.moveX = 0;
      root.touchControls.moveY = 0;
      root.touchControls.fire1 = false;
      root.touchControls.fire2 = false;
    }
  }

  function openMenu() {
    clearInputState();
    root.menuOpen = true;
    root.uiEditMode = false;
    document.body.classList.remove("ui-edit-mode");
    const menuEl = document.getElementById("menu");
    if (menuEl) menuEl.classList.add("show");
    const resumeBtn = document.getElementById("m-resume");
    if (resumeBtn) {
      resumeBtn.style.display = (root.state && !root.state.gameOver && root.state.started) ? "block" : "none";
    }
    showMenuView("menu-main");
  }

  function closeMenu() {
    root.menuOpen = false;
    root.uiEditMode = false;
    document.body.classList.remove("ui-edit-mode");
    const menuEl = document.getElementById("menu");
    if (menuEl && menuEl.classList) menuEl.classList.remove("show");
  }

  // Options / UI Szerkesztő mód megnyitása a főmenüből (a játék áll, de az összes UI panel látszik és szerkeszthető)
  let selectedEditPanelId = null;

  function openUiEditorMode() {
    root.menuOpen = true;
    root.uiEditMode = true;
    const menuEl = document.getElementById("menu");
    if (menuEl) menuEl.classList.remove("show");
    const edBar = document.getElementById("ui-editor-bar");
    if (edBar) edBar.classList.remove("minimized");
    document.body.classList.add("ui-edit-mode");
    if (root.syncHUD) root.syncHUD();
    if (root.drawTouchJoysticks) root.drawTouchJoysticks();
  }

  function closeUiEditorMode() {
    root.uiEditMode = false;
    selectedEditPanelId = null;
    document.querySelectorAll(".ui-widget.selected-widget").forEach(el => el.classList.remove("selected-widget"));
    document.body.classList.remove("ui-edit-mode");
    openMenu();
  }

  // Teljes képernyő (Fullscreen) váltása PC-n és mobilon a böngésző fejlécének eltüntetéséhez
  function toggleFullscreen(forceEnter = false) {
    try {
      const doc = document;
      const el = doc.documentElement;
      const isFs = !!(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (!isFs) {
        if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
        else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      } else if (!forceEnter) {
        if (doc.exitFullscreen) doc.exitFullscreen().catch(() => {});
        else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
      }
      setTimeout(() => { if (root.resize) root.resize(); }, 150);
    } catch (_) {}
  }

  function ensureAutoFullscreen() {
    if (root.settings && root.settings.autoFullscreen !== false) {
      toggleFullscreen(true);
    }
  }
  // Mindig automatikusan teljes képernyőre vált az első érintésre vagy kattintásra (ha az autoFullscreen be van kapcsolva)
  window.addEventListener("pointerdown", () => {
    if (!root.uiEditMode) ensureAutoFullscreen();
  }, { passive: true });

  function startOffline() {
    try {
      if (root.disconnectOnline) root.disconnectOnline();
      root.BASE_MATCH_DURATION = (root.settings.minutes || 5) * 60;
      root.MAX_MATCH_DURATION = root.BASE_MATCH_DURATION + 120;
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      root.generateSolarSystem({
        isOnline: false,
        baseDuration: root.BASE_MATCH_DURATION,
        maxDuration: root.MAX_MATCH_DURATION,
        started: true
      });
      closeMenu();
      if (root.ensureAudio) root.ensureAudio();
    } catch (err) {
      if (root.showError) root.showError(err && err.message ? err.message : String(err));
    }
  }

  function exitPostMatchToMenu() {
    const ov = document.getElementById("overlay");
    if (ov) ov.classList.remove("show");
    if (root.state && root.state.isOnline) {
      root.disconnectOnline();
      root.generateSolarSystem({ isOnline: false, started: false });
    } else if (root.state) {
      root.state.started = false;
    }
    openMenu();
  }

  // ================= MENÜ ÉS HUD GOMBOK FELÉPÍTÉSE =================
  (function buildMenuAndHUDButtons() {
    const timeRow = document.getElementById("opt-time");
    const diffRow = document.getElementById("opt-diff");
    const onlineTimeRow = document.getElementById("opt-online-time");
    const onlineTeamRow = document.getElementById("opt-online-team");
    const inpUrl = document.getElementById("inp-server-url");
    if (inpUrl) inpUrl.value = root.settings.serverUrl || "";
    const inpName = document.getElementById("inp-player-name");
    if (inpName) {
      inpName.value = (root.playerProfile && root.playerProfile.name) || root.settings.playerName || "Pilot";
      inpName.addEventListener("input", () => {
        const clean = (inpName.value.trim() || "Pilot").slice(0, 18);
        root.settings.playerName = clean;
        if (root.playerProfile) root.playerProfile.name = clean;
        if (root.saveEncryptedProfile) root.saveEncryptedProfile();
      });
    }
    refreshProfileUI();

    const tBtns = [], dBtns = [], otBtns = [], teamBtns = [];
    const teamDefs = [
      { key: "auto", label: "Automatikus" },
      { key: "blue", label: "Blue Team" },
      { key: "red", label: "Red Team" }
    ];

    const refresh = () => {
      tBtns.forEach((b, i) => b.classList.toggle("sel", root.TIME_OPTS[i] === root.settings.minutes));
      otBtns.forEach((b, i) => b.classList.toggle("sel", root.TIME_OPTS[i] === root.settings.minutes));
      dBtns.forEach((b, i) => b.classList.toggle("sel", i === root.settings.diff));
      teamBtns.forEach((b, i) => b.classList.toggle("sel", teamDefs[i].key === root.settings.onlineTeam));
      const descEl = document.getElementById("diff-desc");
      if (descEl) descEl.textContent = root.D().desc;
    };

    root.TIME_OPTS.forEach(m => {
      const b = document.createElement("button");
      b.textContent = m + " min";
      b.onclick = () => { root.settings.minutes = m; refresh(); };
      tBtns.push(b);
      if (timeRow) timeRow.appendChild(b);

      const ob = document.createElement("button");
      ob.textContent = m + " min";
      ob.onclick = () => { root.settings.minutes = m; refresh(); };
      otBtns.push(ob);
      if (onlineTimeRow) onlineTimeRow.appendChild(ob);
    });

    root.DIFFS.forEach((d, i) => {
      const b = document.createElement("button");
      b.textContent = d.name;
      b.onclick = () => { root.settings.diff = i; refresh(); };
      dBtns.push(b);
      if (diffRow) diffRow.appendChild(b);
    });

    teamDefs.forEach(td => {
      const b = document.createElement("button");
      b.textContent = td.label;
      b.onclick = () => { root.settings.onlineTeam = td.key; refresh(); };
      teamBtns.push(b);
      if (onlineTeamRow) onlineTeamRow.appendChild(b);
    });

    refresh();

    // Főmenü navigáció
    document.getElementById("m-offline").onclick = () => { refresh(); showMenuView("menu-offline"); };
    document.getElementById("m-online").onclick = () => {
      refresh();
      showMenuView("menu-online");
      if (root.openOnlineLobby) root.openOnlineLobby();
    };
    const mProfileBtn = document.getElementById("m-profile");
    if (mProfileBtn) {
      mProfileBtn.onclick = () => {
        refreshProfileUI();
        const msg = document.getElementById("prof-save-msg");
        if (msg) msg.textContent = "";
        showMenuView("menu-profile");
      };
    }
    const mProfileSaveBtn = document.getElementById("m-profile-save");
    if (mProfileSaveBtn) {
      mProfileSaveBtn.onclick = () => {
        const inp = document.getElementById("inp-profile-name");
        const cleanName = ((inp && inp.value) || "").trim().slice(0, 18) || "Pilot";
        if (root.playerProfile) root.playerProfile.name = cleanName;
        root.settings.playerName = cleanName;
        if (root.saveEncryptedProfile) root.saveEncryptedProfile();
        else root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        const p = root.getActivePlayerShip && root.getActivePlayerShip();
        if (p) p.pilotName = cleanName;
        refreshProfileUI();
        const msg = document.getElementById("prof-save-msg");
        if (msg) msg.textContent = "✔ Profile & name encrypted and saved!";
      };
    }
    const mBackProfileBtn = document.getElementById("m-back-profile");
    if (mBackProfileBtn) {
      mBackProfileBtn.onclick = () => showMenuView("menu-main");
    }
    const selAutoUpg = document.getElementById("sel-prof-autoupg");
    if (selAutoUpg) {
      selAutoUpg.addEventListener("change", () => {
        if (root.playerProfile) root.playerProfile.autoUpgradeMode = selAutoUpg.value;
        root.settings.autoUpgradeMode = selAutoUpg.value;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      });
    }
    [
      ["sel-prof-class", "preferredClass"],
      ["sel-prof-w2", "preferredW2"],
      ["sel-off-class", "preferredClass"],
      ["sel-off-w2", "preferredW2"],
      ["sel-on-class", "preferredClass"],
      ["sel-on-w2", "preferredW2"],
      ["sel-prof-q", "preferredQ"],
      ["sel-prof-e", "preferredE"]
    ].forEach(([elId, prop]) => {
      const el = document.getElementById(elId);
      if (el) {
        el.addEventListener("change", () => {
          if (root.playerProfile) root.playerProfile[prop] = el.value;
          root.settings[prop] = el.value;
          if (prop === "preferredClass") root.settings.queuedClass = el.value;
          if (prop === "preferredW2") root.settings.queuedW2 = el.value;
          root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
          syncProfileUI();
        });
      }
    });

    // Setup (Billentyűkiosztás) menü
    const KEYBIND_LABELS = [
      { id: "up", label: "Move Up" },
      { id: "down", label: "Move Down" },
      { id: "left", label: "Move Left" },
      { id: "right", label: "Move Right" },
      { id: "fire2", label: "Secondary Weapon (W2)" },
      { id: "abilQ", label: "Ability Q" },
      { id: "abilE", label: "Ability E" },
      { id: "abilF", label: "Special Ship Ability (F)" },
      { id: "fullHub", label: "Full Transparent UI (Max)" },
      { id: "popShip", label: "Popup: Ship Upgrades" },
      { id: "popBase", label: "Popup: Base Upgrades" },
      { id: "popType", label: "Popup: Ship Type" },
      { id: "popWeapon", label: "Popup: Weapon Type" },
      { id: "popAbil", label: "Popup: Abilities" }
    ];
    let listeningBindId = null;

    function renderSetupKeys() {
      const box = document.getElementById("setup-keys-list");
      if (!box) return;
      box.innerHTML = "";
      const kb = root.settings.keybinds || root.DEFAULT_KEYBINDS || {};
      KEYBIND_LABELS.forEach(item => {
        const row = document.createElement("div");
        row.style.cssText = "display:flex; justify-content:space-between; align-items:center; background:rgba(255,255,255,0.06); padding:4px 8px; border-radius:5px; font-size:11px;";
        const lbl = document.createElement("span");
        lbl.textContent = item.label;
        const btn = document.createElement("button");
        btn.className = "btn";
        btn.style.minWidth = "96px";
        btn.textContent = listeningBindId === item.id ? "Press a key..." : (kb[item.id] || "—");
        btn.style.borderColor = listeningBindId === item.id ? "#ffd43b" : "";
        btn.onclick = () => {
          listeningBindId = item.id;
          renderSetupKeys();
        };
        row.append(lbl, btn);
        box.appendChild(row);
      });
    }

    window.addEventListener("blur", clearInputState);
    window.addEventListener("keydown", e => {
      if (!listeningBindId) return;
      e.preventDefault();
      e.stopPropagation();
      root.settings.keybinds = root.settings.keybinds || Object.assign({}, root.DEFAULT_KEYBINDS);
      root.settings.keybinds[listeningBindId] = e.code;
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      listeningBindId = null;
      renderSetupKeys();
    }, true);

    const mSetupBtn = document.getElementById("m-setup");
    if (mSetupBtn) {
      mSetupBtn.onclick = () => {
        listeningBindId = null;
        renderSetupKeys();
        showMenuView("menu-setup");
      };
    }
    const mSetupReset = document.getElementById("m-setup-reset");
    if (mSetupReset) {
      mSetupReset.onclick = () => {
        root.settings.keybinds = Object.assign({}, root.DEFAULT_KEYBINDS);
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        renderSetupKeys();
      };
    }
    const mBackSetup = document.getElementById("m-back-setup");
    if (mBackSetup) {
      mBackSetup.onclick = () => { listeningBindId = null; showMenuView("menu-main"); };
    }
    const btnPlanReset = document.getElementById("btn-prof-plan-reset");
    if (btnPlanReset) {
      btnPlanReset.onclick = () => {
        const defOrder = (root.SHIP_UPGRADE_DEFS || []).map(d => d.key);
        if (root.playerProfile) root.playerProfile.upgradePlan = defOrder.slice();
        root.settings.upgradePlan = defOrder.slice();
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        renderProfilePlanList();
      };
    }

    // Kilépéskor automatikus profil- és névmentés
    window.addEventListener("beforeunload", () => {
      if (root.saveEncryptedProfile) root.saveEncryptedProfile();
    });

    // 15 mp inaktivitás figyelése: ha nincs billentyű/egér/touch aktivitás, az AI átveszi az irányítást
    root.manualAiToggle = false;
    root.lastUserInputTime = performance.now();
    const markUserActive = () => { root.lastUserInputTime = performance.now(); };
    window.addEventListener("keydown", markUserActive, { passive: true });
    window.addEventListener("mousedown", markUserActive, { passive: true });
    window.addEventListener("mousemove", markUserActive, { passive: true });
    window.addEventListener("touchstart", markUserActive, { passive: true });
    root.isPlayerIdleAi = () => !!root.manualAiToggle || (performance.now() - (root.lastUserInputTime || 0)) > 15000;

    function refreshHubAiBtn() {
      const btn = document.getElementById("btn-hub-ai-mode");
      const dot = document.getElementById("hub-ai-dot");
      const lbl = document.getElementById("hub-ai-lbl");
      const on = !!root.manualAiToggle;
      if (dot) {
        dot.style.background = on ? "#ff4d4f" : "#868e96";
        dot.style.boxShadow = on ? "0 0 8px #ff4d4f" : "none";
      }
      if (lbl) lbl.textContent = on ? "AI: ON" : "AI: OFF";
      if (btn) {
        btn.style.borderColor = on ? "#ff6b6b" : "#495057";
        btn.style.background = on ? "rgba(160, 25, 35, 0.45)" : "";
      }
    }
    const btnHubAi = document.getElementById("btn-hub-ai-mode");
    if (btnHubAi) {
      btnHubAi.onclick = () => {
        root.manualAiToggle = !root.manualAiToggle;
        refreshHubAiBtn();
        if (root.state && root.state.isOnline && root.sendNetAction) {
          root.sendNetAction({ type: "setManualAi", enabled: root.manualAiToggle });
        }
        if (root.syncHUD) root.syncHUD();
      };
    }
    refreshHubAiBtn();

    const mOptBtn = document.getElementById("m-options");
    if (mOptBtn) mOptBtn.onclick = openUiEditorMode;
    const exitEd1 = document.getElementById("btn-exit-uiedit");
    const exitEdTop = document.getElementById("btn-exit-uiedit-top");
    if (exitEd1) exitEd1.onclick = closeUiEditorMode;
    if (exitEdTop) exitEdTop.onclick = closeUiEditorMode;

    // UI Szerkesztő panel elrejtése / megjelenítése gomb (hogy ne takarja ki az UI elemeket szerkesztéskor)
    const edBar = document.getElementById("ui-editor-bar");
    const btnToggleEd = document.getElementById("btn-toggle-edpanel");
    const btnHideEd = document.getElementById("btn-hide-edpanel");
    if (btnToggleEd && edBar) {
      btnToggleEd.onclick = () => edBar.classList.toggle("minimized");
    }
    if (btnHideEd && edBar) {
      btnHideEd.onclick = () => edBar.classList.add("minimized");
    }

    // Teljes képernyő beállítás csak az UI Beállítóban (Options)
    const btnFs2 = document.getElementById("btn-ed-fullscreen");
    const btnAutoFs = document.getElementById("btn-ed-autofs");
    function refreshAutoFsBtn() {
      if (!btnAutoFs) return;
      const on = root.settings.autoFullscreen !== false;
      btnAutoFs.textContent = on ? "Always: ON" : "Always: OFF";
      btnAutoFs.style.background = on ? "#2b6a3e" : "#5a2328";
      btnAutoFs.style.borderColor = on ? "#51e07f" : "#ff8787";
    }
    refreshAutoFsBtn();
    if (btnAutoFs) {
      btnAutoFs.onclick = () => {
        root.settings.autoFullscreen = !(root.settings.autoFullscreen !== false);
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        refreshAutoFsBtn();
        if (root.settings.autoFullscreen) toggleFullscreen(true);
      };
    }
    if (btnFs2) btnFs2.onclick = () => toggleFullscreen(false);
    document.getElementById("m-last").onclick = () => showMenuView("menu-last");
    // Exit gomb: kapcsolat bontása, majd az ablak bezárása (ha a böngésző nem engedi, üres oldalra lép)
    const mExitBtn = document.getElementById("m-exit");
    if (mExitBtn) {
      mExitBtn.onclick = () => {
        try { if (root.fadeOutAndStopAudio) root.fadeOutAndStopAudio(); } catch (_) {}
        try { if (root.disconnectOnline) root.disconnectOnline(); } catch (_) {}
        setTimeout(() => {
          try { window.close(); } catch (_) {}
          window.location.href = "about:blank";
        }, 280);
      };
    }
    document.getElementById("m-start").onclick = startOffline;
    document.getElementById("m-online-start").onclick = () => root.startOnlineMatch();
    document.getElementById("m-online-leave").onclick = () => root.disconnectOnline();
    document.getElementById("m-back1").onclick = () => showMenuView("menu-main");
    document.getElementById("m-back-online").onclick = () => {
      if (!root.isOnlineActive || !root.isOnlineActive()) root.disconnectOnline();
      showMenuView("menu-main");
    };
    document.getElementById("m-back2").onclick = () => showMenuView("menu-main");
    document.getElementById("m-resume").onclick = () => {
      clearInputState();
      if (root.state && root.state.isOnline && root.isOnlineActive && !root.isOnlineActive() && root.startOnlineMatch) {
        root.startOnlineMatch();
        return;
      }
      closeMenu();
    };
    document.getElementById("m-clear").onclick = () => { root.saveHist([]); showMenuView("menu-last"); };

    document.getElementById("btn-menu").onclick = openMenu;
    document.getElementById("btn-report-menu").onclick = () => {
      const ov = document.getElementById("overlay");
      if (ov) ov.classList.remove("show");
      openMenu();
    };
    document.getElementById("btn-report-exit").onclick = exitPostMatchToMenu;

    // Többujjas érintőképernyő-biztos gombkezelő (joystick nyomvatartása közben is azonnal reagál, dupla kattintás nélkül!)
    function bindMultiTouchBtn(el, fn) {
      if (!el || typeof fn !== "function") return;
      el.style.touchAction = "none";
      let lastAct = 0;
      const run = (e) => {
        if (root.uiEditMode) return;
        if (e) {
          e.preventDefault();
          e.stopPropagation();
        }
        const now = Date.now();
        if (now - lastAct < 220) return;
        lastAct = now;
        fn(e);
      };
      el.addEventListener("pointerdown", run);
      el.onclick = run;
    }

    // 1. Gomb: a 3 nézettípus váltása (Normal -> Mini -> Max)
    let savedPrevUiMode = "normal";
    const btnCycleView = document.getElementById("btn-cycle-view");
    const updateCycleBtnLabel = () => {
      if (!btnCycleView) return;
      const hubEl = document.getElementById("full-hub-overlay");
      const isMax = hubEl && hubEl.classList.contains("show");
      const cur = isMax ? "Max" : (root.uiMode === "mobmini" || root.uiMode === "mini" ? "Mini" : "Normal");
      const txt = btnCycleView.querySelector(".dock-txt");
      if (txt) txt.textContent = cur;
    };
    bindMultiTouchBtn(btnCycleView, () => {
      const hubEl = document.getElementById("full-hub-overlay");
      const isMax = hubEl && hubEl.classList.contains("show");
      if (root.uiMode === "off") root.setUiMode("normal");
      if (isMax) {
        hubEl.classList.remove("show");
        setUiStyle("normal");
      } else if (root.uiMode === "mobmini" || root.uiMode === "mini") {
        if (hubEl) {
          hubEl.classList.add("show");
          if (root.syncHUD) root.syncHUD();
        }
      } else {
        setUiStyle("mini");
      }
      updateCycleBtnLabel();
    });

    // 2. Gomb: None mód Be/Ki (megtisztítja a képernyőt minden UI-tól és popupoktól, majd visszaállítja)
    bindMultiTouchBtn(document.getElementById("btn-mode-off"), () => {
      const hubEl = document.getElementById("full-hub-overlay");
      const popEl = document.getElementById("bottom-popup");
      if (root.uiMode === "off") {
        root.setUiMode(savedPrevUiMode || "normal");
      } else {
        savedPrevUiMode = (root.uiMode && root.uiMode !== "off") ? root.uiMode : "normal";
        if (hubEl) hubEl.classList.remove("show");
        if (popEl) popEl.classList.remove("show");
        root.setUiMode("off");
      }
      updateCycleBtnLabel();
    });

    bindMultiTouchBtn(document.getElementById("btn-mode-mini"), () => setUiStyle("mini"));
    const btnMobMini = document.getElementById("btn-mode-mobmini");
    if (btnMobMini) bindMultiTouchBtn(btnMobMini, () => setUiStyle("mini"));
    bindMultiTouchBtn(document.getElementById("btn-mode-normal"), () => setUiStyle("normal"));
    bindMultiTouchBtn(document.getElementById("btn-home-recall"), () => {
      if (root.startHomeRecall) root.startHomeRecall(root.getActivePlayerShip());
    });
    bindMultiTouchBtn(document.getElementById("btn-menu"), openMenu);

    // Fejlődési mód váltó gomb (M = Manual, P = Plan, C = Cheapest, R = Random, mindegyik más színű!)
    const AUTO_MODES = [
      { key: "manual", letter: "M", col: "#adb5bd", bg: "rgba(40,48,62,0.85)" },
      { key: "plan", letter: "P", col: "#51e07f", bg: "rgba(24,82,48,0.9)" },
      { key: "cheapest", letter: "C", col: "#ffd43b", bg: "rgba(92,72,18,0.9)" },
      { key: "random", letter: "R", col: "#da77f2", bg: "rgba(78,28,96,0.9)" }
    ];
    const btnAutoCycle = document.getElementById("btn-auto-cycle");
    function refreshAutoCycleBtn() {
      if (!btnAutoCycle || !root.playerProfile) return;
      const curKey = root.playerProfile.autoUpgradeMode || "manual";
      const def = AUTO_MODES.find(m => m.key === curKey) || AUTO_MODES[0];
      btnAutoCycle.innerHTML = `<span style="color:${def.col}; font-weight:900;">${def.letter}</span><span class="dock-txt">Auto</span>`;
      btnAutoCycle.style.borderColor = def.col;
      btnAutoCycle.style.background = def.bg;
    }
    refreshAutoCycleBtn();
    root.refreshAutoCycleBtn = refreshAutoCycleBtn;
    bindMultiTouchBtn(btnAutoCycle, () => {
      if (!root.playerProfile) return;
      const cur = root.playerProfile.autoUpgradeMode || "manual";
      const idx = AUTO_MODES.findIndex(m => m.key === cur);
      const next = AUTO_MODES[(idx + 1) % AUTO_MODES.length];
      root.playerProfile.autoUpgradeMode = next.key;
      root.settings.autoUpgradeMode = next.key;
      if (root.saveEncryptedProfile) root.saveEncryptedProfile();
      else root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      refreshAutoCycleBtn();
    });
    const btnStyleIcon = document.getElementById("btn-style-icon");
    const btnStyleLarge = document.getElementById("btn-style-large");
    if (btnStyleIcon) btnStyleIcon.onclick = () => setUiStyle("icon");
    if (btnStyleLarge) btnStyleLarge.onclick = () => setUiStyle("large");
    // UI beállító és menü gyorsgombok (alsó sáv + fejléc)
    const btnDockUiEdit = document.getElementById("btn-dock-uiedit");
    if (btnDockUiEdit) btnDockUiEdit.onclick = openUiEditorMode;
    const btnQuickMenu = document.getElementById("btn-quick-menu");
    const btnQuickUiEdit = document.getElementById("btn-quick-uiedit");
    if (btnQuickMenu) btnQuickMenu.onclick = openMenu;
    if (btnQuickUiEdit) btnQuickUiEdit.onclick = openUiEditorMode;
    // Fejléc gombok csak akkor látszanak, ha nincs teljes képernyő
    function refreshFsClass() {
      const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
      document.body.classList.toggle("not-fs", !isFs);
    }
    document.addEventListener("fullscreenchange", refreshFsClass);
    document.addEventListener("webkitfullscreenchange", refreshFsClass);
    refreshFsClass();

    // Teljes képernyős áttetsző vezérlőpult (Ki/Be gomb + áttetszőség csúszka)
    const hubOverlay = document.getElementById("full-hub-overlay");
    const btnFullHub = document.getElementById("btn-full-hub");
    const btnCloseHub = document.getElementById("btn-close-hub");
    const inpHubOp = document.getElementById("inp-hub-opacity");
    const hubOpVal = document.getElementById("hub-op-val");

    function applyHubOpacity(pct) {
      const clean = root.clamp(Math.round(Number(pct) || 78), 20, 98);
      root.settings.hubOpacity = clean;
      if (hubOpVal) hubOpVal.textContent = clean + "%";
      if (inpHubOp && document.activeElement !== inpHubOp) inpHubOp.value = String(clean);
      if (hubOverlay) hubOverlay.style.background = `rgba(8, 14, 28, ${(clean / 100).toFixed(2)})`;
    }
    applyHubOpacity(root.settings.hubOpacity || 78);

    if (inpHubOp) {
      inpHubOp.addEventListener("input", () => {
        applyHubOpacity(inpHubOp.value);
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      });
    }
    function toggleFullHub(force) {
      if (!hubOverlay) return;
      const show = typeof force === "boolean" ? force : !hubOverlay.classList.contains("show");
      hubOverlay.classList.toggle("show", show);
      if (btnFullHub) btnFullHub.classList.toggle("active-mode", show);
      if (show && root.syncHUD) root.syncHUD();
    }
    if (btnFullHub) btnFullHub.onclick = () => toggleFullHub();
    if (btnCloseHub) btnCloseHub.onclick = () => toggleFullHub(false);

    const hubThrInp = document.getElementById("hub-inp-thr");
    if (hubThrInp) {
      hubThrInp.addEventListener("input", () => {
        const p = root.getActivePlayerShip();
        if (p) {
          p.throttle = root.clamp(Math.round(Number(hubThrInp.value) || 100) / 100, 0.2, 1.0);
          root.syncHUD();
        }
      });
    }
    const hubTaxInp = document.getElementById("hub-inp-tax");
    if (hubTaxInp) {
      hubTaxInp.addEventListener("input", () => {
        const p = root.getActivePlayerShip();
        if (p && root.setShipBaseTaxPct) {
          root.setShipBaseTaxPct(p, hubTaxInp.value);
          root.syncHUD();
        }
      });
    }

    // 1. Alsó Fejlesztések ikonsáv felugró (Popup) ablakai:
    // 🔧 Hajó fejlesztés | ⚙️ Bázis fejlesztés | 🚀 Hajótípus | 🔫 Fegyvertípus | ✨ Képességek
    const bottomPopup = document.getElementById("bottom-popup");
    const popupTitle = document.getElementById("popup-title");
    const secShip = document.getElementById("upg-list-ship");
    const secBase = document.getElementById("upg-list-base");
    const secShipType = document.getElementById("upg-list-shiptype");
    const secWeapon = document.getElementById("upg-list-weapon");
    const secAbil = document.getElementById("upg-list-abil");
    const popBtns = {
      ship: document.getElementById("btn-pop-ship"),
      base: document.getElementById("btn-pop-base"),
      shiptype: document.getElementById("btn-pop-shiptype"),
      weapon: document.getElementById("btn-pop-weapon"),
      abil: document.getElementById("btn-pop-abil")
    };
    let activePopupTab = null;

    function toggleBottomPopup(tabName) {
      if (!bottomPopup) return;
      if (!tabName || activePopupTab === tabName) {
        activePopupTab = null;
        bottomPopup.classList.remove("show");
      } else {
        activePopupTab = tabName;
        bottomPopup.classList.add("show");
        if (secShip) secShip.style.display = tabName === "ship" ? "block" : "none";
        if (secBase) secBase.style.display = tabName === "base" ? "block" : "none";
        if (secShipType) secShipType.style.display = tabName === "shiptype" ? "block" : "none";
        if (secWeapon) secWeapon.style.display = tabName === "weapon" ? "block" : "none";
        if (secAbil) secAbil.style.display = tabName === "abil" ? "block" : "none";
        if (popupTitle) {
          const titles = {
            ship: "🔧 Ship Upgrades (1–0)",
            base: "⚙️ Base Upgrade & Cargo %",
            shiptype: "🚀 Ship Type Selection",
            weapon: "🔫 2nd Weapon Type Selection",
            abil: "✨ Abilities (Q / E)"
          };
          popupTitle.textContent = titles[tabName] || "Upgrades";
        }
      }
      for (const [k, b] of Object.entries(popBtns)) {
        if (b) b.classList.toggle("active-mode", activePopupTab === k);
      }
    }

    if (popBtns.ship) bindMultiTouchBtn(popBtns.ship, () => toggleBottomPopup("ship"));
    if (popBtns.base) bindMultiTouchBtn(popBtns.base, () => toggleBottomPopup("base"));
    if (popBtns.shiptype) bindMultiTouchBtn(popBtns.shiptype, () => toggleBottomPopup("shiptype"));
    if (popBtns.weapon) bindMultiTouchBtn(popBtns.weapon, () => toggleBottomPopup("weapon"));
    if (popBtns.abil) bindMultiTouchBtn(popBtns.abil, () => toggleBottomPopup("abil"));
    const btnClosePop = document.getElementById("btn-close-popup");
    if (btnClosePop) bindMultiTouchBtn(btnClosePop, () => toggleBottomPopup(null));

    // 2. fegyver és hajóosztály gombok (joystick közben is érinthetőek!)
    bindMultiTouchBtn(document.getElementById("btn-w2-twin"), () => root.setSecondaryWeapon(root.getActivePlayerShip(), "twin"));
    bindMultiTouchBtn(document.getElementById("btn-w2-seeker"), () => root.setSecondaryWeapon(root.getActivePlayerShip(), "seeker"));
    bindMultiTouchBtn(document.getElementById("btn-w2-beam"), () => root.setSecondaryWeapon(root.getActivePlayerShip(), "beam"));
    const btnW2Spark = document.getElementById("btn-w2-spark");
    if (btnW2Spark) bindMultiTouchBtn(btnW2Spark, () => root.setSecondaryWeapon(root.getActivePlayerShip(), "spark"));

    bindMultiTouchBtn(document.getElementById("btn-sw-fighter"), () => root.selectOrQueueShipClass("fighter"));
    bindMultiTouchBtn(document.getElementById("btn-sw-cruiser"), () => root.selectOrQueueShipClass("cruiser"));
    bindMultiTouchBtn(document.getElementById("btn-sw-battleship"), () => root.selectOrQueueShipClass("battleship"));
    const btnSwTank = document.getElementById("btn-sw-tank");
    if (btnSwTank) bindMultiTouchBtn(btnSwTank, () => root.selectOrQueueShipClass("tank"));
    const btnSwCarrier = document.getElementById("btn-sw-carrier");
    if (btnSwCarrier) bindMultiTouchBtn(btnSwCarrier, () => root.selectOrQueueShipClass("carrier"));

    const hubAutoSel = document.getElementById("hub-sel-autoupg");
    if (hubAutoSel) {
      hubAutoSel.addEventListener("change", () => {
        if (root.playerProfile) root.playerProfile.autoUpgradeMode = hubAutoSel.value;
        root.settings.autoUpgradeMode = hubAutoSel.value;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      });
    }

    // Bázis rakomány-átadás százalék csúszka (10-100%, dokkolásonkénti levonás)
    const taxSlider = document.getElementById("inp-base-tax");
    const taxValEl = document.getElementById("v-tax-pct");
    if (taxSlider) {
      taxSlider.value = String(root.settings.baseTaxPct || 25);
      if (taxValEl) taxValEl.textContent = taxSlider.value + "%";
      taxSlider.addEventListener("input", () => {
        const val = root.clamp(Math.round(Number(taxSlider.value) || 25), 10, 100);
        if (taxValEl) taxValEl.textContent = val + "%";
        const p = root.getActivePlayerShip();
        if (p && root.setShipBaseTaxPct) root.setShipBaseTaxPct(p, val);
      });
    }

    // Oldalsó vizuális Q és E gombokra kattintás
    const qBox = document.getElementById("qe-box-q");
    const btnAutoY = document.getElementById("btn-auto-y");
    const btnAutoX = document.getElementById("btn-auto-x");
    if (btnAutoY) btnAutoY.onclick = () => { if (root.acceptAutoBuy) root.acceptAutoBuy(); };
    if (btnAutoX) btnAutoX.onclick = () => { if (root.rejectAutoBuy) root.rejectAutoBuy(); };

    const hubSaveProf = document.getElementById("hub-btn-save-prof");
    if (hubSaveProf) {
      hubSaveProf.onclick = () => {
        if (root.saveEncryptedProfile) root.saveEncryptedProfile();
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        const t = hubSaveProf.textContent;
        hubSaveProf.textContent = "✔ Saved";
        setTimeout(() => { hubSaveProf.textContent = t; }, 1200);
      };
    }
    const hubPriSel = document.getElementById("hub-sel-priority");
    if (hubPriSel) {
      hubPriSel.addEventListener("change", () => {
        if (root.playerProfile) root.playerProfile.priorityType = hubPriSel.value;
        root.settings.priorityType = hubPriSel.value;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      });
    }
    const profPriSel = document.getElementById("sel-prof-priority");
    if (profPriSel) {
      profPriSel.addEventListener("change", () => {
        if (root.playerProfile) root.playerProfile.priorityType = profPriSel.value;
        root.settings.priorityType = profPriSel.value;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      });
    }

    const fBox = document.getElementById("qe-box-f");
    if (fBox) {
      fBox.style.touchAction = "none";
      fBox.addEventListener("pointerdown", e => {
        if (root.uiEditMode) return;
        e.preventDefault();
        e.stopPropagation();
        if (root.ensureAudio) root.ensureAudio();
        if (root.useSpecialF) root.useSpecialF(root.getActivePlayerShip());
      });
    }
    // F, Y, X gombok (többujjas érintés alatt is működnek)
    bindMultiTouchBtn(document.getElementById("btn-auto-y"), () => { if (root.acceptAutoBuy) root.acceptAutoBuy(); });
    bindMultiTouchBtn(document.getElementById("btn-auto-x"), () => { if (root.rejectAutoBuy) root.rejectAutoBuy(); });
    const eBox = document.getElementById("qe-box-e");
    // Q / E képesség gombok: pointerdown-ra aktiválnak (külön ujjal is működik, miközben a joystick / irányítás tart,
    // a click esemény többujjas érintésnél megbízhatatlan). Szerkesztő módban nem aktiválnak.
    function bindAbilityBox(box, slot) {
      if (!box) return;
      box.style.touchAction = "none";
      box.addEventListener("pointerdown", e => {
        if (root.uiEditMode || root.menuOpen) return;
        e.preventDefault();
        e.stopPropagation();
        root.useAbility(root.getActivePlayerShip(), slot);
      });
    }
    bindAbilityBox(qBox, "Q");
    bindAbilityBox(eBox, "E");

    // ================= MOZGATHATÓ, MÉRETEZHETŐ, FORGATHATÓ (↔/↕) ÉS KI/BEKAPCSOLHATÓ UI PANELEK =================
    const UI_PANEL_DEFS = [
      { id: "center-top",      label: "Top Balance Bar & Time",         canOrient: true,  defaultOrient: "horiz" },
      { id: "hud",             label: "Top Left Health/Armor Bars",    canOrient: true,  defaultOrient: "vert" },
      { id: "minimap-wrap",    label: "Top Right Minimap",           canOrient: false, defaultOrient: "vert" },
      { id: "top-bar",         label: "Top Right Base & Alert Info",   canOrient: true,  defaultOrient: "vert" },
      { id: "qe-side-panel",   label: "Right Side Q / E Buttons",        canOrient: true,  defaultOrient: "vert" },
      { id: "upg-dock-bar",    label: "1. Bottom Upgrade Icon Bar (🔧⚙️🚀🔫)", canOrient: true, defaultOrient: "horiz" },
      { id: "ui-mode-bar",     label: "2. Bottom UI & Menu Icon Bar (🎛📱🚫☰)",  canOrient: true, defaultOrient: "horiz" },
      { id: "joy-left-panel",  label: "Left Mobile Joystick (Move)",     canOrient: false, defaultOrient: "vert" },
      { id: "joy-right-panel", label: "Right Mobile Joystick (Aim+Fire)",   canOrient: false, defaultOrient: "vert" }
    ];
    const UI_PANEL_IDS = UI_PANEL_DEFS.map(d => d.id);
    let uiLayout = {};
    try {
      uiLayout = JSON.parse(root.lsGet("spacedogs5v5_uilayout") || "{}") || {};
    } catch (_) {
      uiLayout = {};
    }

    function saveUiLayout() {
      root.lsSet("spacedogs5v5_uilayout", JSON.stringify(uiLayout));
    }

    function selectEditPanel(id) {
      selectedEditPanelId = id;
      UI_PANEL_IDS.forEach(pid => {
        const el = document.getElementById(pid);
        if (el) el.classList.toggle("selected-widget", pid === id);
      });
      // Ha ki volt kapcsolva (rejtve volt) vagy a mobil joystickot jelölték ki, automatikusan láthatóvá tesszük, hogy felugorjon és mozgatható legyen!
      if (id) {
        uiLayout[id] = uiLayout[id] || {};
        if (uiLayout[id].hidden) {
          uiLayout[id].hidden = false;
          saveUiLayout();
        }
        if ((id === "joy-left-panel" || id === "joy-right-panel") && !document.body.classList.contains("touch-on")) {
          root.settings.touchMode = "on";
          root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
          updateTouchModeState();
        }
        applyPanelLayout(id);
      }
      renderEditorPanelsList();
    }

    function applyGlobalUiStyle() {
      const op = root.clamp(Number(root.settings.uiOpacity) || 85, 25, 100);
      const bStyle = root.settings.barStyle || "icons";
      const dStyle = root.settings.dockStyle || "icon";
      document.body.classList.toggle("bar-style-icons", bStyle === "icons");
      document.body.classList.toggle("bar-style-dots", bStyle === "dots");
      document.body.classList.toggle("bar-style-compact", bStyle === "compact");
      document.body.classList.toggle("dock-style-icon", dStyle === "icon");
      document.body.classList.toggle("dock-style-neon", dStyle === "neon");
      document.body.classList.toggle("dock-style-pill", dStyle === "pill");

      // Globális UI stílus (normál | ikonos | nagy | mini) minden elemre
      const uStyle = ["normal", "icon", "large", "mini"].includes(root.settings.uiStyle) ? root.settings.uiStyle : "normal";
      ["normal", "icon", "large", "mini"].forEach(s => document.body.classList.toggle("uistyle-" + s, uStyle === s));
      const selUiStyle = document.getElementById("ed-sel-uistyle");
      if (selUiStyle && document.activeElement !== selUiStyle) selUiStyle.value = uStyle;
      const uiOn = root.uiMode !== "off";
      [["btn-mode-normal", "normal"], ["btn-style-icon", "icon"], ["btn-style-large", "large"], ["btn-mode-mobmini", "mini"]].forEach(([bid, s]) => {
        const b = document.getElementById(bid);
        if (b) b.classList.toggle("active-mode", uiOn && uStyle === s);
      });

      // Célzó gyűrűk (jobb joystick) külön állítható mérete
      const a1 = root.clamp(Number(root.settings.aimW1) || 0.56, 0.25, 0.80);
      const a2 = root.clamp(Number(root.settings.aimW2) || 0.82, Math.min(0.95, a1 + 0.08), 0.95);
      root.AIM_ZONE_W1 = a1;
      root.AIM_ZONE_W2 = a2;
      const a1v = document.getElementById("ed-aim1-val");
      const a2v = document.getElementById("ed-aim2-val");
      const a1i = document.getElementById("ed-inp-aim1");
      const a2i = document.getElementById("ed-inp-aim2");
      if (a1v) a1v.textContent = Math.round(a1 * 100) + "%";
      if (a2v) a2v.textContent = Math.round(a2 * 100) + "%";
      if (a1i && document.activeElement !== a1i) a1i.value = String(Math.round(a1 * 100));
      if (a2i && document.activeElement !== a2i) a2i.value = String(Math.round(a2 * 100));
      if (root.drawTouchJoysticks) root.drawTouchJoysticks();

      const alertW = root.clamp(Math.round(Number(root.settings.alertW) || 170), 90, 420);
      const alertH = root.clamp(Math.round(Number(root.settings.alertH) || 24), 16, 80);
      document.documentElement.style.setProperty("--alert-w", alertW + "px");
      document.documentElement.style.setProperty("--alert-h", alertH + "px");
      const awv = document.getElementById("ed-alert-w-val");
      const ahv = document.getElementById("ed-alert-h-val");
      const awi = document.getElementById("ed-inp-alert-w");
      const ahi = document.getElementById("ed-inp-alert-h");
      if (awv) awv.textContent = alertW + "px";
      if (ahv) ahv.textContent = alertH + "px";
      if (awi && document.activeElement !== awi) awi.value = String(alertW);
      if (ahi && document.activeElement !== ahi) ahi.value = String(alertH);

      const topBarEl = document.getElementById("top-bar");
      if (topBarEl) {
        topBarEl.classList.toggle("swap-lr", !!root.settings.baseInfoSwapLR);
        topBarEl.classList.toggle("stack-tb", !!root.settings.baseInfoStackTB);
        topBarEl.classList.toggle("swap-tb", !!root.settings.baseInfoSwapTB);
      }
      const btnSwapLR = document.getElementById("btn-baseinfo-swap-lr");
      const btnSwapTB = document.getElementById("btn-baseinfo-swap-tb");
      if (btnSwapLR) {
        btnSwapLR.style.background = root.settings.baseInfoSwapLR ? "#2b6a3e" : "";
        btnSwapLR.style.borderColor = root.settings.baseInfoSwapLR ? "#51e07f" : "";
      }
      if (btnSwapTB) {
        const tbLabel = !root.settings.baseInfoStackTB ? "⇅ Top/Bottom: Off" : (root.settings.baseInfoSwapTB ? "⇅ Alerts Top" : "⇅ Data Top");
        btnSwapTB.textContent = tbLabel;
        btnSwapTB.style.background = root.settings.baseInfoStackTB ? "#2b6a3e" : "";
        btnSwapTB.style.borderColor = root.settings.baseInfoStackTB ? "#51e07f" : "";
      }
      const biScale = Math.round(((uiLayout["top-bar"] && uiLayout["top-bar"].scale) || 1) * 100);
      const biScaleVal = document.getElementById("ed-baseinfo-scale-val");
      const biScaleInp = document.getElementById("ed-inp-baseinfo-scale");
      if (biScaleVal) biScaleVal.textContent = biScale + "%";
      if (biScaleInp && document.activeElement !== biScaleInp) biScaleInp.value = String(biScale);

      const opValEl = document.getElementById("ed-ui-op-val");
      const opInpEl = document.getElementById("ed-inp-ui-opacity");
      const selStyle = document.getElementById("ed-sel-barstyle");
      const selDock = document.getElementById("ed-sel-dockstyle");
      if (opValEl) opValEl.textContent = op + "%";
      if (opInpEl && document.activeElement !== opInpEl) opInpEl.value = String(op);
      if (selStyle && document.activeElement !== selStyle) selStyle.value = bStyle;
      if (selDock && document.activeElement !== selDock) selDock.value = dStyle;

      const bgV = root.clamp(Math.round(typeof root.settings.bgVol === "number" ? root.settings.bgVol : 80), 0, 100);
      const sfxV = root.clamp(Math.round(typeof root.settings.sfxVol === "number" ? root.settings.sfxVol : 85), 0, 100);
      const bgLbl = document.getElementById("ed-bgvol-val");
      const bgInp = document.getElementById("ed-inp-bgvol");
      const sfxLbl = document.getElementById("ed-sfxvol-val");
      const sfxInp = document.getElementById("ed-inp-sfxvol");
      if (bgLbl) bgLbl.textContent = bgV + "%";
      if (bgInp && document.activeElement !== bgInp) bgInp.value = String(bgV);
      if (sfxLbl) sfxLbl.textContent = sfxV + "%";
      if (sfxInp && document.activeElement !== sfxInp) sfxInp.value = String(sfxV);
      if (root.updateAudioVolumes) root.updateAudioVolumes();

      const zVal = Number(root.settings.cameraZoom) || 0;
      const zLbl = document.getElementById("ed-zoom-val");
      const zInp = document.getElementById("ed-inp-zoom");
      if (zLbl) {
        const effZ = root.getCameraZoom ? root.getCameraZoom() : 0.85;
        zLbl.textContent = zVal === 0 ? `Auto (${Math.round(effZ * 100)}%)` : `${Math.round(zVal * 100)}%`;
      }
      if (zInp && document.activeElement !== zInp) {
        const effZ = root.getCameraZoom ? root.getCameraZoom() : 0.85;
        zInp.value = String(Math.round((zVal || effZ) * 100));
      }

      UI_PANEL_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.opacity = (op / 100).toFixed(2);
      });
    }

    function applyPanelLayout(id) {
      const el = document.getElementById(id);
      if (!el) return;
      const def = UI_PANEL_DEFS.find(d => d.id === id);
      const cfg = uiLayout[id] || {};
      const isHidden = !!cfg.hidden;
      el.style.display = isHidden ? "none" : "";

      const orient = cfg.orient || (def ? def.defaultOrient : "vert");
      el.classList.toggle("orient-horiz", orient === "horiz");
      el.classList.toggle("orient-vert", orient === "vert");

      if (typeof cfg.left === "number" && typeof cfg.top === "number") {
        let posL = cfg.left, posT = cfg.top;
        // Auto UI: a mentett hely a képernyő arányában követi a méretváltozást (forgatás, teljes képernyő)
        if (root.settings.autoUi !== false && typeof cfg.fx === "number" && typeof cfg.fy === "number") {
          posL = cfg.fx * window.innerWidth;
          posT = cfg.fy * window.innerHeight;
        }
        el.style.left = root.clamp(posL, 0, Math.max(0, window.innerWidth - 36)) + "px";
        el.style.top = root.clamp(posT, 0, Math.max(0, window.innerHeight - 24)) + "px";
        el.style.right = "auto";
        el.style.bottom = "auto";
      } else {
        el.style.left = "";
        el.style.top = "";
        el.style.right = "";
        el.style.bottom = "";
      }

      const sc = root.clamp(Number(cfg.scale) || 1, 0.55, 2.2) * getAutoUiScale();
      if (typeof cfg.left === "number") {
        el.style.transformOrigin = "top left";
        el.style.transform = sc === 1 ? "none" : `scale(${sc})`;
      } else if (id === "center-top") {
        el.style.transformOrigin = "top center";
        el.style.transform = `translateX(-50%) scale(${sc})`;
      } else if (id === "ui-mode-bar" || id === "upg-dock-bar") {
        el.style.transformOrigin = "bottom center";
        el.style.transform = `translateX(-50%) scale(${sc})`;
      } else if (id === "qe-side-panel") {
        el.style.transformOrigin = "right center";
        el.style.transform = `translateY(-50%) scale(${sc})`;
      } else {
        const isRight = (id === "top-bar" || id === "minimap-wrap" || id === "joy-right-panel");
        const isBottom = (id === "joy-left-panel" || id === "joy-right-panel");
        el.style.transformOrigin = `${isBottom ? "bottom" : "top"} ${isRight ? "right" : "left"}`;
        el.style.transform = sc === 1 ? "" : `scale(${sc})`;
      }
    }

    // ================= AUTO UI: a készülék képernyőjéhez igazított méret és elhelyezés =================
    // Kis képernyőn (telefon) az elemek arányosan kisebbek, és egyik elem sem lóghat ki a képernyőről.
    function getAutoUiScale() {
      if (root.settings.autoUi === false) return 1;
      const shortSide = Math.min(window.innerWidth, window.innerHeight);
      return Math.round(root.clamp(shortSide / 520, 0.62, 1) * 100) / 100;
    }

    // Ha egy látható elem kilóg a képernyőről, visszatoljuk (beállítás és játék közben is!)
    function fitPanelIntoViewport(id) {
      const el = document.getElementById(id);
      if (!el || el.style.display === "none") return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const W = window.innerWidth, H = window.innerHeight, m = 2;
      let dx = 0, dy = 0;
      if (r.right > W - m) dx = (W - m) - r.right;
      if (r.left + dx < m) dx = m - r.left;
      if (r.bottom > H - m) dy = (H - m) - r.bottom;
      if (r.top + dy < m) dy = m - r.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      uiLayout[id] = uiLayout[id] || {};
      uiLayout[id].left = Math.round(root.clamp(r.left + dx, m, Math.max(m, W - r.width - m)));
      uiLayout[id].top = Math.round(root.clamp(r.top + dy, m, Math.max(m, H - r.height - m)));
      uiLayout[id].fx = uiLayout[id].left / Math.max(1, W);
      uiLayout[id].fy = uiLayout[id].top / Math.max(1, H);
      applyPanelLayout(id);
    }
    root.clampAllUiPanels = () => UI_PANEL_IDS.forEach(fitPanelIntoViewport);

    function applyAllPanelsLayout() {
      UI_PANEL_IDS.forEach(applyPanelLayout);
      applyGlobalUiStyle();
      renderEditorPanelsList();
      refreshAutoUiBtn();
      // Az elrendezés után (következő képkockában) ellenőrizzük, hogy minden elem látszik-e
      requestAnimationFrame(() => UI_PANEL_IDS.forEach(fitPanelIntoViewport));
    }

    // Auto UI ki/be kapcsoló gomb
    function refreshAutoUiBtn() {
      const b = document.getElementById("btn-ed-autoui");
      if (!b) return;
      const on = root.settings.autoUi !== false;
      b.textContent = on ? "Auto UI: ON" : "Auto UI: OFF";
      b.style.background = on ? "#2b6a3e" : "#5a2328";
      b.style.borderColor = on ? "#51e07f" : "#ff8787";
    }
    const btnAutoUi = document.getElementById("btn-ed-autoui");
    if (btnAutoUi) {
      btnAutoUi.onclick = () => {
        root.settings.autoUi = !(root.settings.autoUi !== false);
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        applyAllPanelsLayout();
      };
    }

    function reloadSavedUiLayout() {
      try {
        uiLayout = JSON.parse(root.lsGet("spacedogs5v5_uilayout") || "{}") || {};
      } catch (_) {
        uiLayout = {};
      }
    }

    // Képernyőméret / forgatás / teljes képernyő változáskor újra betöltjük a mentett elrendezést és igazítjuk az UI-t
    let autoUiTimer = null;
    function scheduleAutoUiRefit() {
      clearTimeout(autoUiTimer);
      autoUiTimer = setTimeout(() => {
        reloadSavedUiLayout();
        applyAllPanelsLayout();
      }, 180);
    }
    window.addEventListener("resize", scheduleAutoUiRefit);
    window.addEventListener("orientationchange", scheduleAutoUiRefit);
    document.addEventListener("fullscreenchange", scheduleAutoUiRefit);
    document.addEventListener("webkitfullscreenchange", scheduleAutoUiRefit);

    function adjustPanelScale(id, dir) {
      uiLayout[id] = uiLayout[id] || {};
      const cur = Number(uiLayout[id].scale) || 1;
      uiLayout[id].scale = Math.round(root.clamp(cur + dir * 0.12, 0.55, 2.2) * 100) / 100;
      selectEditPanel(id);
      applyPanelLayout(id);
      saveUiLayout();
      renderEditorPanelsList();
    }

    function togglePanelOrientation(id) {
      const def = UI_PANEL_DEFS.find(d => d.id === id);
      if (!def || !def.canOrient) return;
      uiLayout[id] = uiLayout[id] || {};
      const cur = uiLayout[id].orient || def.defaultOrient;
      uiLayout[id].orient = cur === "horiz" ? "vert" : "horiz";
      selectEditPanel(id);
      applyPanelLayout(id);
      saveUiLayout();
      renderEditorPanelsList();
    }

    function togglePanelVisible(id, visible) {
      uiLayout[id] = uiLayout[id] || {};
      uiLayout[id].hidden = !visible;
      if (visible) selectedEditPanelId = id;
      UI_PANEL_IDS.forEach(pid => {
        const el = document.getElementById(pid);
        if (el) el.classList.toggle("selected-widget", pid === selectedEditPanelId);
      });
      applyPanelLayout(id);
      saveUiLayout();
      renderEditorPanelsList();
    }

    function resetAllPanelsLayout() {
      uiLayout = {};
      root.settings.uiOpacity = 85;
      root.settings.bgVol = 80;
      root.settings.sfxVol = 85;
      root.settings.barStyle = "icons";
      root.settings.dockStyle = "icon";
      root.settings.uiStyle = "normal";
      root.settings.aimW1 = 0.56;
      root.settings.aimW2 = 0.82;
      root.settings.cameraZoom = 0;
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      saveUiLayout();
      // Minden UI elem újra látszik (nézetmód: normál), alap helyen, méretben
      root.setUiMode("normal");
      applyAllPanelsLayout();
    }

    // Globális UI stílus váltása (normál / ikonos / nagy / mini) – minden elemre egyszerre
    function setUiStyle(style) {
      root.settings.uiStyle = ["normal", "icon", "large", "mini"].includes(style) ? style : "normal";
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      // A mini stílus a meglévő mobil-mini nézetmódot használja, a többi normál nézet
      root.setUiMode(root.settings.uiStyle === "mini" ? "mobmini" : "normal");
      applyGlobalUiStyle();
    }

    // Menthető saját UI beállítás (elrendezés + stílus + áttetszőség + gyűrűméretek)
    const CUSTOM_UI_KEY = "spacedogs5v5_uilayout_custom";
    function saveCustomUi() {
      const pack = {
        layout: uiLayout,
        uiOpacity: root.settings.uiOpacity,
        bgVol: root.settings.bgVol,
        sfxVol: root.settings.sfxVol,
        uiStyle: root.settings.uiStyle,
        barStyle: root.settings.barStyle,
        dockStyle: root.settings.dockStyle,
        aimW1: root.settings.aimW1,
        aimW2: root.settings.aimW2
      };
      root.lsSet(CUSTOM_UI_KEY, JSON.stringify(pack));
      const b = document.getElementById("btn-ui-save-custom");
      if (b) { const t = b.textContent; b.textContent = "✔ Saved"; setTimeout(() => { b.textContent = t; }, 1200); }
    }
    function loadCustomUi() {
      let pack = null;
      try { pack = JSON.parse(root.lsGet(CUSTOM_UI_KEY) || "null"); } catch (_) { pack = null; }
      const b = document.getElementById("btn-ui-load-custom");
      if (!pack || typeof pack !== "object") {
        if (b) { const t = b.textContent; b.textContent = "Nothing saved"; setTimeout(() => { b.textContent = t; }, 1200); }
        return;
      }
      uiLayout = (pack.layout && typeof pack.layout === "object") ? pack.layout : {};
      ["uiOpacity", "bgVol", "sfxVol", "uiStyle", "barStyle", "dockStyle", "aimW1", "aimW2"].forEach(k => {
        if (pack[k] !== undefined) root.settings[k] = pack[k];
      });
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      saveUiLayout();
      root.setUiMode(root.settings.uiStyle === "mini" ? "mobmini" : "normal");
      applyAllPanelsLayout();
    }

    function renderEditorPanelsList() {
      const box = document.getElementById("ed-panels-list");
      if (!box) return;
      box.innerHTML = "";
      UI_PANEL_DEFS.forEach(def => {
        const cfg = uiLayout[def.id] || {};
        const visible = !cfg.hidden;
        const scPct = Math.round((Number(cfg.scale) || 1) * 100);
        const orient = cfg.orient || def.defaultOrient;
        const isSel = selectedEditPanelId === def.id;

        const row = document.createElement("div");
        row.className = "ed-row" + (isSel ? " selected-row" : "");

        const lbl = document.createElement("label");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = visible;
        cb.onchange = e => {
          e.stopPropagation();
          togglePanelVisible(def.id, cb.checked);
        };
        const txt = document.createElement("span");
        txt.textContent = `${isSel ? "★ " : ""}${def.label} (${scPct}%)`;
        txt.onclick = e => {
          e.preventDefault();
          e.stopPropagation();
          selectEditPanel(def.id);
        };
        lbl.append(cb, txt);

        const bBox = document.createElement("div");
        bBox.style.cssText = "display:flex; gap:3px;";

        if (def.canOrient) {
          const bOr = document.createElement("button");
          bOr.className = "btn";
          bOr.title = "Horizontal / Vertical toggle";
          bOr.textContent = orient === "horiz" ? "↔ Horiz." : "↕ Vert.";
          bOr.onclick = () => togglePanelOrientation(def.id);
          bBox.appendChild(bOr);
        }

        const bMin = document.createElement("button");
        bMin.className = "btn";
        bMin.textContent = "−";
        bMin.onclick = () => adjustPanelScale(def.id, -1);
        const bPlus = document.createElement("button");
        bPlus.className = "btn";
        bPlus.textContent = "+";
        bPlus.onclick = () => adjustPanelScale(def.id, 1);
        bBox.append(bMin, bPlus);

        row.append(lbl, bBox);
        box.appendChild(row);
      });
    }

    document.querySelectorAll("[data-orient-panel]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const pid = btn.getAttribute("data-orient-panel");
        togglePanelOrientation(pid);
      });
    });

    const zoomInpEl = document.getElementById("ed-inp-zoom");
    const zoomAutoBtn = document.getElementById("btn-zoom-auto");
    if (zoomInpEl) {
      zoomInpEl.addEventListener("input", () => {
        root.settings.cameraZoom = root.clamp(Number(zoomInpEl.value) / 100, 0.5, 1.25);
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        applyGlobalUiStyle();
      });
    }
    if (zoomAutoBtn) {
      zoomAutoBtn.onclick = () => {
        root.settings.cameraZoom = 0;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        applyGlobalUiStyle();
      };
    }

    const opInpEl = document.getElementById("ed-inp-ui-opacity");
    if (opInpEl) {
      opInpEl.addEventListener("input", () => {
        root.settings.uiOpacity = root.clamp(Math.round(Number(opInpEl.value) || 85), 25, 100);
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        applyGlobalUiStyle();
      });
    }

    // 1. Háttérhangok (alaphangok, zúgás) és 2. Játékhangok (lövés, bázis jelzés, robbanások) +/- és csúszka vezérlés
    function setBgVol(val) {
      root.settings.bgVol = root.clamp(Math.round(Number(val)), 0, 100);
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      root.ensureAudio();
      if (root.updateAudioVolumes) root.updateAudioVolumes();
      applyGlobalUiStyle();
    }
    function setSfxVol(val) {
      root.settings.sfxVol = root.clamp(Math.round(Number(val)), 0, 100);
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      root.ensureAudio();
      if (root.updateAudioVolumes) root.updateAudioVolumes();
      applyGlobalUiStyle();
      const p = root.getActivePlayerShip && root.getActivePlayerShip();
      if (p && root.playToneAt) root.playToneAt(p.x, p.y, 480, 660, 0.07, "triangle", 0.04, true);
    }

    const bgInpEl = document.getElementById("ed-inp-bgvol");
    const bgMinBtn = document.getElementById("btn-bgvol-minus");
    const bgPlusBtn = document.getElementById("btn-bgvol-plus");
    if (bgInpEl) bgInpEl.addEventListener("input", () => setBgVol(bgInpEl.value));
    if (bgMinBtn) bgMinBtn.onclick = () => setBgVol((typeof root.settings.bgVol === "number" ? root.settings.bgVol : 80) - 10);
    if (bgPlusBtn) bgPlusBtn.onclick = () => setBgVol((typeof root.settings.bgVol === "number" ? root.settings.bgVol : 80) + 10);

    const sfxInpEl = document.getElementById("ed-inp-sfxvol");
    const sfxMinBtn = document.getElementById("btn-sfxvol-minus");
    const sfxPlusBtn = document.getElementById("btn-sfxvol-plus");
    if (sfxInpEl) sfxInpEl.addEventListener("input", () => setSfxVol(sfxInpEl.value));
    if (sfxMinBtn) sfxMinBtn.onclick = () => setSfxVol((typeof root.settings.sfxVol === "number" ? root.settings.sfxVol : 85) - 10);
    if (sfxPlusBtn) sfxPlusBtn.onclick = () => setSfxVol((typeof root.settings.sfxVol === "number" ? root.settings.sfxVol : 85) + 10);

    const selStyle = document.getElementById("ed-sel-barstyle");
    if (selStyle) {
      selStyle.addEventListener("change", () => {
        root.settings.barStyle = selStyle.value;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        applyGlobalUiStyle();
      });
    }

    const selDock = document.getElementById("ed-sel-dockstyle");
    if (selDock) {
      selDock.addEventListener("change", () => {
        root.settings.dockStyle = selDock.value;
        root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
        applyGlobalUiStyle();
      });
    }

    document.querySelectorAll("[data-scale-panel]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const pid = btn.getAttribute("data-scale-panel");
        const dir = Number(btn.getAttribute("data-scale-dir")) || 1;
        adjustPanelScale(pid, dir);
      });
    });

    const btnSmaller = document.getElementById("btn-ui-smaller");
    const btnBigger = document.getElementById("btn-ui-bigger");
    const btnReset = document.getElementById("btn-ui-reset");
    if (btnSmaller) btnSmaller.onclick = () => UI_PANEL_IDS.forEach(id => adjustPanelScale(id, -1));
    if (btnBigger) btnBigger.onclick = () => UI_PANEL_IDS.forEach(id => adjustPanelScale(id, 1));
    if (btnReset) btnReset.onclick = resetAllPanelsLayout;

    // Globális UI stílus választó, gyűrűméret csúszkák, saját mentés/betöltés
    const selUiStyleEl = document.getElementById("ed-sel-uistyle");
    if (selUiStyleEl) selUiStyleEl.addEventListener("change", () => setUiStyle(selUiStyleEl.value));
    const aim1El = document.getElementById("ed-inp-aim1");
    const aim2El = document.getElementById("ed-inp-aim2");
    if (aim1El) aim1El.addEventListener("input", () => {
      root.settings.aimW1 = root.clamp(Number(aim1El.value) / 100, 0.25, 0.80);
      if (root.settings.aimW2 < root.settings.aimW1 + 0.08) root.settings.aimW2 = Math.min(0.95, root.settings.aimW1 + 0.08);
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      applyGlobalUiStyle();
    });
    if (aim2El) aim2El.addEventListener("input", () => {
      root.settings.aimW2 = root.clamp(Number(aim2El.value) / 100, 0.40, 0.95);
      if (root.settings.aimW1 > root.settings.aimW2 - 0.08) root.settings.aimW1 = Math.max(0.25, root.settings.aimW2 - 0.08);
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      applyGlobalUiStyle();
    });
    const alertWEl = document.getElementById("ed-inp-alert-w");
    const alertHEl = document.getElementById("ed-inp-alert-h");
    if (alertWEl) alertWEl.addEventListener("input", () => {
      root.settings.alertW = root.clamp(Math.round(Number(alertWEl.value) || 170), 90, 420);
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      applyGlobalUiStyle();
    });
    if (alertHEl) alertHEl.addEventListener("input", () => {
      root.settings.alertH = root.clamp(Math.round(Number(alertHEl.value) || 24), 16, 80);
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      applyGlobalUiStyle();
      requestAnimationFrame(() => fitPanelIntoViewport("top-bar"));
    });
    const biScaleEl = document.getElementById("ed-inp-baseinfo-scale");
    if (biScaleEl) biScaleEl.addEventListener("input", () => {
      uiLayout["top-bar"] = uiLayout["top-bar"] || {};
      uiLayout["top-bar"].scale = root.clamp(Number(biScaleEl.value) / 100, 0.6, 1.7);
      saveUiLayout();
      applyPanelLayout("top-bar");
      applyGlobalUiStyle();
      requestAnimationFrame(() => fitPanelIntoViewport("top-bar"));
    });
    const btnSwapLREl = document.getElementById("btn-baseinfo-swap-lr");
    if (btnSwapLREl) btnSwapLREl.onclick = () => {
      root.settings.baseInfoSwapLR = !root.settings.baseInfoSwapLR;
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      applyGlobalUiStyle();
      requestAnimationFrame(() => fitPanelIntoViewport("top-bar"));
    };
    const btnSwapTBEl = document.getElementById("btn-baseinfo-swap-tb");
    if (btnSwapTBEl) btnSwapTBEl.onclick = () => {
      if (!root.settings.baseInfoStackTB) {
        root.settings.baseInfoStackTB = true;
        root.settings.baseInfoSwapTB = false;
      } else if (!root.settings.baseInfoSwapTB) {
        root.settings.baseInfoSwapTB = true;
      } else {
        root.settings.baseInfoStackTB = false;
        root.settings.baseInfoSwapTB = false;
      }
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      applyGlobalUiStyle();
      requestAnimationFrame(() => fitPanelIntoViewport("top-bar"));
    };
    const btnSaveCustom = document.getElementById("btn-ui-save-custom");
    const btnLoadCustom = document.getElementById("btn-ui-load-custom");
    if (btnSaveCustom) btnSaveCustom.onclick = saveCustomUi;
    if (btnLoadCustom) btnLoadCustom.onclick = loadCustomUi;

    // Fogantyúval (⠿) vagy UI Szerkesztő módban magára az UI elemre kattintva is húzható
    let dragState = null;
    document.querySelectorAll("[data-panel]").forEach(panel => {
      panel.addEventListener("pointerdown", e => {
        const isHandle = !!(e.target && e.target.closest(".ui-panel-handle"));
        if (!isHandle && !root.uiEditMode) return;
        // Szerkesztő módban a panel gombjain is megfogható és húzható az elem (csak a fogantyú saját gombjai működnek)
        if (e.target && e.target.tagName === "BUTTON" && (!root.uiEditMode || e.target.closest(".ui-panel-handle"))) return;
        const pid = panel.getAttribute("data-panel");
        selectEditPanel(pid);
        const rect = panel.getBoundingClientRect();
        dragState = {
          pid,
          panel,
          startX: e.clientX,
          startY: e.clientY,
          origLeft: rect.left,
          origTop: rect.top
        };
        e.preventDefault();
        e.stopPropagation();
      });
    });

    window.addEventListener("pointermove", e => {
      if (!dragState) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      const r = dragState.panel.getBoundingClientRect();
      const maxL = Math.max(2, window.innerWidth - (r.width || 60) - 2);
      const maxT = Math.max(2, window.innerHeight - (r.height || 40) - 2);
      uiLayout[dragState.pid] = uiLayout[dragState.pid] || {};
      uiLayout[dragState.pid].left = Math.round(root.clamp(dragState.origLeft + dx, 2, maxL));
      uiLayout[dragState.pid].top = Math.round(root.clamp(dragState.origTop + dy, 2, maxT));
      uiLayout[dragState.pid].fx = uiLayout[dragState.pid].left / Math.max(1, window.innerWidth);
      uiLayout[dragState.pid].fy = uiLayout[dragState.pid].top / Math.max(1, window.innerHeight);
      applyPanelLayout(dragState.pid);
    });

    window.addEventListener("pointerup", () => {
      if (dragState) {
        fitPanelIntoViewport(dragState.pid);
        saveUiLayout();
        dragState = null;
      }
    });

    // A nézetmód váltása után a stílusgombok aktív állapotát is frissítjük
    const origSetUiMode = root.setUiMode;
    root.setUiMode = function (mode) {
      origSetUiMode(mode);
      applyGlobalUiStyle();
    };

    applyAllPanelsLayout();

    // Új naprendszer / Újraindítás gombok (Online módban tiltva!)
    const handleNewSystem = () => {
      if (root.state && root.state.isOnline) return;
      root.generateSolarSystem({
        isOnline: false,
        baseDuration: root.BASE_MATCH_DURATION,
        maxDuration: root.MAX_MATCH_DURATION,
        started: true
      });
    };
    document.getElementById("btn-new-sys").onclick = handleNewSystem;
    document.getElementById("btn-restart").onclick = handleNewSystem;
  })();

  // ================= BILLENTYŰZET, EGÉR ÉS MOBIL MULTI-TOUCH JOYSTICK VEZÉRLÉS =================
  root.keys = {};
  const cv = document.getElementById("game");
  root.mouse = {
    x: cv ? cv.width / 2 : 400,
    y: cv ? cv.height / 2 : 300,
    downLeft: false,
    downRight: false,
    useMouseAim: true
  };

  // Mobil / Érintőképernyő állapot és 2 virtuális joystick
  root.touchControls = {
    enabled: false,
    detectedTouchDevice: false,
    left: { active: false, pointerId: null, nx: 0, ny: 0, dist: 0 },
    right: { active: false, pointerId: null, nx: 0, ny: 0, dist: 0, lastDist: 0.7, angle: 0, hasAngle: false, fire1: false, fire2: false }
  };

  function detectIsTouchDevice() {
    try {
      if ((navigator.maxTouchPoints || 0) > 0) return true;
      if ("ontouchstart" in window) return true;
      if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) return true;
      if (/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent || "")) return true;
    } catch (_) {}
    return false;
  }

  root.touchControls.detectedTouchDevice = detectIsTouchDevice();
  // Ha érintőképernyős eszközön indul először, és még nincs elmentett uiMode, automatikusan a Mobil Mini módot aktiváljuk
  if (root.touchControls.detectedTouchDevice && !root.lsGet("spacedogs5v5_settings") && Math.min(window.innerWidth, window.innerHeight) < 600) {
    root.settings.uiMode = "mobmini";
    root.settings.uiStyle = "mini";
  }
  // Régi mentésnél a mobil-mini nézet egyben a Mini stílus
  if (root.settings.uiMode === "mobmini" && root.settings.uiStyle === "normal") root.settings.uiStyle = "mini";
  root.setUiMode(root.settings.uiMode || "normal");

  function updateTouchModeState() {
    const mode = (root.settings && root.settings.touchMode) || "auto";
    const isOn = mode === "on" ? true : (mode === "off" ? false : root.touchControls.detectedTouchDevice);
    root.touchControls.enabled = isOn;
    document.body.classList.toggle("touch-on", isOn);

    const btn = document.getElementById("btn-touch-toggle");
    if (btn) {
      const modeTxt = mode === "auto" ? `Auto(${isOn ? "ON" : "OFF"})` : (mode === "on" ? "ON" : "OFF");
      btn.textContent = `Joy: ${modeTxt}`;
      btn.classList.toggle("active-mode", isOn);
    }
    if (root.drawTouchJoysticks) root.drawTouchJoysticks();
  }

  // Ha az eszközön tényleges touch esemény történik és "auto" módban vagyunk, azonnal bekapcsoljuk
  window.addEventListener("touchstart", () => {
    if (!root.touchControls.detectedTouchDevice) {
      root.touchControls.detectedTouchDevice = true;
      updateTouchModeState();
    }
  }, { passive: true });

  const touchToggleBtn = document.getElementById("btn-touch-toggle");
  if (touchToggleBtn) {
    touchToggleBtn.onclick = () => {
      const cur = (root.settings && root.settings.touchMode) || "auto";
      const next = cur === "auto" ? "on" : (cur === "on" ? "off" : "auto");
      root.settings.touchMode = next;
      root.lsSet("spacedogs5v5_settings", JSON.stringify(root.settings));
      updateTouchModeState();
    };
  }
  updateTouchModeState();

  // Virtuális joystick pointer eseménykezelő (Multi-touch: bal és jobb ujj egyszerre!)
  function bindJoystickCanvas(canvasId, side) {
    const jCv = document.getElementById(canvasId);
    if (!jCv) return;

    function updateFromClientXY(clientX, clientY) {
      const rect = jCv.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxR = Math.max(24, rect.width * 0.41);
      const dx = clientX - cx;
      const dy = clientY - cy;
      const rawDist = Math.hypot(dx, dy);
      const normDist = root.clamp(rawDist / maxR, 0, 1);
      const ang = rawDist > 0.001 ? Math.atan2(dy, dx) : 0;
      const nx = Math.cos(ang) * normDist;
      const ny = Math.sin(ang) * normDist;

      if (side === "left") {
        const L = root.touchControls.left;
        L.nx = nx;
        L.ny = ny;
        L.dist = normDist;
      } else {
        const R = root.touchControls.right;
        R.nx = nx;
        R.ny = ny;
        R.dist = normDist;
        R.lastDist = Math.max(0.25, normDist);
        if (normDist > 0.06) {
          R.angle = ang;
          R.hasAngle = true;
          root.mouse.useMouseAim = false;
        }
        const zW1 = root.AIM_ZONE_W1 || 0.40;
        const zW2 = root.AIM_ZONE_W2 || 0.74;
        // 1. kör (<0.40): csak céloz | 2. kör (>=0.40): W1 lő | 3. kör (>=0.74): W1 + W2 lő
        R.fire1 = normDist >= zW1;
        R.fire2 = normDist >= zW2;
      }
      if (root.drawTouchJoysticks) root.drawTouchJoysticks();
    }

    function releaseStick() {
      if (side === "left") {
        const L = root.touchControls.left;
        L.active = false;
        L.pointerId = null;
        L.nx = 0;
        L.ny = 0;
        L.dist = 0;
      } else {
        const R = root.touchControls.right;
        R.active = false;
        R.pointerId = null;
        R.nx = 0;
        R.ny = 0;
        R.dist = 0;
        R.fire1 = false;
        R.fire2 = false;
      }
      if (root.drawTouchJoysticks) root.drawTouchJoysticks();
    }

    jCv.addEventListener("pointerdown", e => {
      e.preventDefault();
      e.stopPropagation();
      root.ensureAudio();
      const stick = side === "left" ? root.touchControls.left : root.touchControls.right;
      stick.active = true;
      stick.pointerId = e.pointerId;
      try { jCv.setPointerCapture(e.pointerId); } catch (_) {}
      updateFromClientXY(e.clientX, e.clientY);
    });

    jCv.addEventListener("pointermove", e => {
      const stick = side === "left" ? root.touchControls.left : root.touchControls.right;
      if (!stick.active || stick.pointerId !== e.pointerId) return;
      e.preventDefault();
      updateFromClientXY(e.clientX, e.clientY);
    });

    jCv.addEventListener("pointerup", e => {
      const stick = side === "left" ? root.touchControls.left : root.touchControls.right;
      if (stick.pointerId !== e.pointerId) return;
      e.preventDefault();
      releaseStick();
    });

    jCv.addEventListener("pointercancel", e => {
      const stick = side === "left" ? root.touchControls.left : root.touchControls.right;
      if (stick.pointerId !== e.pointerId) return;
      releaseStick();
    });
  }

  bindJoystickCanvas("joy-left-canvas", "left");
  bindJoystickCanvas("joy-right-canvas", "right");

  // Egységes bemenet-lekérdező függvény (PC billentyűzet/egér + Mobil bal/jobb joystick)
  function getLocalControlInput(ship) {
    if (!ship) return null;
    const cw = cv ? cv.width : 800;
    const ch = cv ? cv.height : 600;
    const camX = ship.x - cw / 2;
    const camY = ship.y - ch / 2;
    const keys = root.keys || {};
    const tc = root.touchControls;

    let ax = 0, ay = 0;
    const kb = (root.settings && root.settings.keybinds) || root.DEFAULT_KEYBINDS || {};
    if (keys[kb.up || "KeyW"] || keys["ArrowUp"]) ay -= 1;
    if (keys[kb.down || "KeyS"] || keys["ArrowDown"]) ay += 1;
    if (keys[kb.left || "KeyA"] || keys["ArrowLeft"]) ax -= 1;
    if (keys[kb.right || "KeyD"] || keys["ArrowRight"]) ax += 1;

    let throttle = ship.throttle || 1.0;
    if (tc && tc.enabled && tc.left.active && tc.left.dist > 0.08) {
      ax = tc.left.nx;
      ay = tc.left.ny;
      throttle = root.clamp(Math.round(Math.max(0.2, tc.left.dist) * 20) / 20, 0.2, 1.0);
    }

    let angle = ship.angle || 0;
    if (tc && tc.enabled && (tc.right.active || (!root.mouse.useMouseAim && tc.right.hasAngle))) {
      angle = tc.right.angle;
    } else {
      // Kamera zoom figyelembevételével számoljuk az egér célzási szögét (a hajó mindig a képernyő közepén van)
      angle = Math.atan2(root.mouse.y - ch / 2, root.mouse.x - cw / 2);
    }

    const fire1 = !!(root.mouse.downLeft || (tc && tc.enabled && tc.right.active && tc.right.fire1));
    const kb2 = (root.settings && root.settings.keybinds) || root.DEFAULT_KEYBINDS || {};
    const fire2 = !!(root.mouse.downRight || keys[kb2.fire2 || "Space"] || (tc && tc.enabled && tc.right.active && tc.right.fire2));

    return { angle, ax, ay, throttle, fire1, fire2 };
  }
  root.getLocalControlInput = getLocalControlInput;

  window.addEventListener("keydown", e => {
    root.keys[e.code] = true;

    if (e.code === "Escape" && !e.repeat) {
      const hubEl = document.getElementById("full-hub-overlay");
      const popEl = document.getElementById("bottom-popup");
      if (hubEl && hubEl.classList.contains("show")) {
        hubEl.classList.remove("show");
      } else if (popEl && popEl.classList.contains("show")) {
        popEl.classList.remove("show");
      } else if (root.uiEditMode) {
        closeUiEditorMode();
      } else {
        // Ha nincs megnyitott lebegő UI, váltás tálcás mód és teljes képernyő között
        toggleFullscreen(false);
      }
      return;
    }

    if (e.repeat || !root.state || root.state.gameOver || root.menuOpen) return;

    const p = root.getActivePlayerShip();
    const kb = (root.settings && root.settings.keybinds) || root.DEFAULT_KEYBINDS || {};
    if (e.code === (kb.abilQ || "KeyQ")) root.useAbility(p, "Q");
    else if (e.code === (kb.abilE || "KeyE")) root.useAbility(p, "E");
    else if (e.code === (kb.abilF || "KeyF")) { if (root.useSpecialF) root.useSpecialF(p); }
    else if (e.code === "KeyH") { if (root.startHomeRecall) root.startHomeRecall(p); }
    else if (e.code === "KeyY") { if (root.acceptAutoBuy) root.acceptAutoBuy(); }
    else if (e.code === "KeyX") {
      // Az X gomb bezárja a megnyitott lebegő UI-kat; ha nincs nyitva, elutasítja az auto-buy-t
      const hubEl = document.getElementById("full-hub-overlay");
      const popEl = document.getElementById("bottom-popup");
      if (hubEl && hubEl.classList.contains("show")) hubEl.classList.remove("show");
      else if (popEl && popEl.classList.contains("show")) popEl.classList.remove("show");
      else if (root.uiEditMode) closeUiEditorMode();
      else if (root.rejectAutoBuy) root.rejectAutoBuy();
    }
    else if (e.code === (kb.fullHub || "Tab")) {
      e.preventDefault();
      const b = document.getElementById("btn-full-hub");
      if (b) b.click();
    } else if (e.code === (kb.popShip || "KeyZ")) { const b = document.getElementById("btn-pop-ship"); if (b) b.click(); }
    else if (e.code === (kb.popBase || "KeyX")) { const b = document.getElementById("btn-pop-base"); if (b) b.click(); }
    else if (e.code === (kb.popType || "KeyC")) { const b = document.getElementById("btn-pop-shiptype"); if (b) b.click(); }
    else if (e.code === (kb.popWeapon || "KeyV")) { const b = document.getElementById("btn-pop-weapon"); if (b) b.click(); }
    else if (e.code === (kb.popAbil || "KeyB")) { const b = document.getElementById("btn-pop-abil"); if (b) b.click(); }

    const numMap = {
      Digit1: "hp", Digit2: "armor", Digit3: "w1", Digit4: "w2",
      Digit5: "regen", Digit6: "fuel", Digit7: "energy", Digit8: "speed", Digit9: "mining", Digit0: "cargo"
    };
    if (numMap[e.code]) root.buyShipUpgrade(numMap[e.code], p);
  });

  window.addEventListener("keyup", e => {
    root.keys[e.code] = false;
  });

  if (cv) {
    cv.addEventListener("mousemove", e => {
      root.mouse.x = e.clientX;
      root.mouse.y = e.clientY;
      root.mouse.useMouseAim = true;
    });
    cv.addEventListener("mousedown", e => {
      if (e.button === 0) root.mouse.downLeft = true;
      if (e.button === 2) root.mouse.downRight = true;
    });
    cv.addEventListener("mouseup", e => {
      if (e.button === 0) root.mouse.downLeft = false;
      if (e.button === 2) root.mouse.downRight = false;
    });
    cv.addEventListener("wheel", e => {
      e.preventDefault();
      const player = root.getActivePlayerShip();
      if (!player) return;
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      player.throttle = root.clamp(Math.round((player.throttle + delta) * 10) / 10, 0.2, 1.0);
    }, { passive: false });
    cv.addEventListener("contextmenu", e => e.preventDefault());
  }

  // Kezdeti naprendszer generálása a háttérhez
  root.generateSolarSystem({ isOnline: false, started: false });

  // ================= FŐ JÁTÉKCIKLUS (ANIMATION FRAME) =================
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;

    try {
      const st = root.state;
      if (st && st.isOnline) {
        root.updateOnlineClientSmooth(dt);
      } else {
        root.updateOffline(dt);
        // Offline módban is nyitva marad a meccs végi eredménytáblázat, amíg a játékos be nem zárja
        if (st && st.gameOver) {
          root.syncHUD();
        }
      }
    } catch (err) {
      root.showError(err && err.message ? err.message : String(err));
    }

    try {
      root.draw();
    } catch (err) {
      try {
        if (root.ctx) {
          root.ctx.globalCompositeOperation = "source-over";
          root.ctx.globalAlpha = 1;
          root.ctx.setLineDash([]);
        }
      } catch (_) {}
      root.showError(err && err.message ? err.message : String(err));
    }

    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  Object.assign(root, {
    openMenu,
    closeMenu,
    startOffline,
    exitPostMatchToMenu
  });
})(typeof window !== "undefined" ? window : globalThis);
