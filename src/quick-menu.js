(() => {
  const SCRIPT_GUARD = "__fnfCompanionQuickMenuV4";
  const QUICK_MENU_HOST_ID = "fnf-companion-quick-menu-v4";
  const LEGACY_QUICK_MENU_HOST_IDS = [
    "fnf-companion-quick-menu",
    "fnf-companion-quick-menu-v2",
    "fnf-companion-quick-menu-v3"
  ];
  const MONITOR_CONFIG_KEY = "fnfMonitorConfig";
  const MONITOR_STATE_KEY = "fnfMonitorState";
  const MONITOR_STATUS_EVENT = "fnf-companion-monitor-status";
  const monitorSettings = globalThis.FnfMonitorSettings;

  function removeLegacyQuickMenus(root) {
    if (!root) {
      return;
    }
    if (root.nodeType === 1 && LEGACY_QUICK_MENU_HOST_IDS.includes(root.id)) {
      root.remove();
    }
    if (typeof root.querySelectorAll === "function") {
      const selector = LEGACY_QUICK_MENU_HOST_IDS.map((id) => `#${id}`).join(",");
      root.querySelectorAll(selector).forEach((host) => host.remove());
    }
  }

  function installLegacyMenuCleanup() {
    if (!document.documentElement) {
      window.setTimeout(installLegacyMenuCleanup, 50);
      return;
    }
    removeLegacyQuickMenus(document.documentElement);
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          removeLegacyQuickMenus(node);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  installLegacyMenuCleanup();

  if (window[SCRIPT_GUARD]) {
    return;
  }
  window[SCRIPT_GUARD] = true;

  let monitorConfig = {
    enabled: false,
    pool: "all",
    randomizationPreset: "balanced",
    randomSelection: true,
    avoidRecent: true,
    recentLimit: 3
  };
  let monitorStatus = "Monitor off";
  let monitorError = "";
  let quickSettingsError = "";
  let statusNotice = "";
  let statusNoticeTimer = null;
  let quickSettingsDirty = false;
  let quickSettingsSaving = false;
  let monitorActionInProgress = false;
  let controls = null;

  function updateControls() {
    if (!controls) {
      return;
    }
    controls.monitor.textContent = statusNotice
      || (quickSettingsError ? "Save failed" : quickSettingsDirty ? "Unsaved changes" : monitorStatus);
    controls.monitor.dataset.tone = statusNotice
      ? "active"
      : quickSettingsError || monitorError
        ? "error"
        : monitorStatus.startsWith("Watching") || monitorStatus.startsWith("Opened")
          ? "active"
          : "neutral";
    controls.monitor.title = quickSettingsError || monitorError || "";
    controls.toggle.setAttribute("aria-pressed", String(Boolean(monitorConfig.enabled)));
    if (!quickSettingsDirty) {
      controls.pool.value = monitorConfig.pool === "configured" ? "configured" : "all";
      controls.randomizationPreset.value = monitorSettings.inferPreset(monitorConfig);
    }
    controls.randomizationDescription.textContent = controls.randomizationPreset.value === "custom"
      ? "Custom randomization is managed in the toolbar popup."
      : monitorSettings.PRESET_DESCRIPTIONS[controls.randomizationPreset.value] || "";
    controls.pool.disabled = quickSettingsSaving || monitorActionInProgress;
    controls.randomizationPreset.disabled = quickSettingsSaving || monitorActionInProgress;
    controls.toggle.disabled = quickSettingsSaving || monitorActionInProgress;
    controls.save.disabled = quickSettingsSaving;
    controls.save.textContent = quickSettingsSaving ? "Saving…" : "Save quick settings";
    controls.menu.setAttribute("aria-expanded", String(controls.menuPanel.classList.contains("open")));
  }

  function clearStatusNotice() {
    if (statusNoticeTimer) {
      window.clearTimeout(statusNoticeTimer);
      statusNoticeTimer = null;
    }
    statusNotice = "";
  }

  function showSavedNotice() {
    clearStatusNotice();
    statusNotice = "Saved";
    statusNoticeTimer = window.setTimeout(() => {
      statusNotice = "";
      statusNoticeTimer = null;
      updateControls();
    }, 2000);
  }

  function resolveMonitorStatus(state) {
    const status = state && state.lastStatus || "";
    if (!status.startsWith("Settings saved;")) {
      return status || (monitorConfig.enabled ? "Monitoring partners" : "Monitor off");
    }
    if (!state.running || !monitorConfig.enabled) {
      return "Monitor off";
    }
    if (state.selectedLogin) {
      const partner = state.selectedDisplayName || state.selectedLogin;
      return state.selectedState === "live" || state.selectedState === "online"
        ? `Watching ${partner}`
        : `Waiting for ${partner} to return`;
    }
    return "Waiting for a live partner";
  }

  function isSpecificMonitorStatus(status) {
    return /^(Watching|Opened|Opening|Waiting for)\b/.test(status);
  }

  function applyMonitorSnapshot(config, state) {
    if (config && typeof config === "object") {
      monitorConfig = { ...monitorConfig, ...config };
    }
    if (state && typeof state === "object") {
      monitorStatus = resolveMonitorStatus(state);
      monitorError = state.lastError || "";
    } else if (!monitorConfig.enabled) {
      monitorStatus = "Monitor off";
      monitorError = "";
    }
    updateControls();
  }

  async function loadMonitorStatus() {
    const result = await monitorSettings.send({ type: "get-monitor-status" });
    if (!result || result.ok === false) {
      monitorError = result && result.error || "Could not load monitor status";
      monitorStatus = "Monitor error";
      updateControls();
      return;
    }
    applyMonitorSnapshot(result.config, result.state);
  }

  function installStorageListener() {
    const storage = typeof browser !== "undefined" && browser.storage
      ? browser.storage
      : chrome.storage;
    storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local") {
        return;
      }
      if (changes[MONITOR_CONFIG_KEY] && changes[MONITOR_CONFIG_KEY].newValue) {
        monitorConfig = { ...monitorConfig, ...changes[MONITOR_CONFIG_KEY].newValue };
      }
      if (changes[MONITOR_STATE_KEY] && changes[MONITOR_STATE_KEY].newValue) {
        const state = changes[MONITOR_STATE_KEY].newValue;
        monitorStatus = resolveMonitorStatus(state);
        monitorError = state.lastError || "";
      }
      updateControls();
    });
  }

  function installMonitorStatusListener() {
    window.addEventListener(MONITOR_STATUS_EVENT, (event) => {
      try {
        const detail = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail;
        if (detail && typeof detail.status === "string") {
          if (!(/^Monitoring\b/.test(detail.status) && isSpecificMonitorStatus(monitorStatus))) {
            monitorStatus = detail.status;
          }
          monitorError = detail.error || "";
          if (typeof detail.enabled === "boolean") {
            monitorConfig.enabled = detail.enabled;
          }
          updateControls();
        }
      } catch (error) {
        monitorError = "Could not read monitor status";
        updateControls();
      }
    });
  }

  async function saveQuickSettings() {
    if (quickSettingsSaving) {
      return;
    }
    clearStatusNotice();
    quickSettingsError = "";
    quickSettingsSaving = true;
    updateControls();
    try {
      const randomizationPreset = controls.randomizationPreset.value;
      const randomization = monitorSettings.getPresetValues(randomizationPreset);
      const result = await monitorSettings.saveConfig({
        pool: controls.pool.value,
        randomizationPreset,
        ...(randomization || {})
      });
      if (!result || result.ok === false) {
        throw new Error(result && result.error || "Could not save quick settings");
      }
      if (result.config) {
        monitorConfig = { ...monitorConfig, ...result.config };
      }
      quickSettingsDirty = false;
      controls.menuPanel.classList.remove("open");
      showSavedNotice();
    } catch (error) {
      quickSettingsError = error && error.message || String(error);
    } finally {
      quickSettingsSaving = false;
      updateControls();
    }
  }

  async function toggleMonitor() {
    if (monitorActionInProgress) {
      return;
    }
    clearStatusNotice();
    quickSettingsError = "";
    monitorActionInProgress = true;
    monitorError = "";
    updateControls();
    try {
      const result = await monitorSettings.send({ type: "toggle-monitor" });
      if (!result || result.ok === false) {
        throw new Error(result && result.error || "Could not toggle monitor");
      }
      applyMonitorSnapshot(result.config, result.state);
    } catch (error) {
      monitorError = error && error.message || String(error);
      monitorStatus = "Monitor action failed";
    } finally {
      monitorActionInProgress = false;
      updateControls();
    }
  }

  function createButton(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", action);
    return button;
  }

  function createControls() {
    if (!document.documentElement) {
      window.setTimeout(createControls, 50);
      return;
    }
    document.getElementById(QUICK_MENU_HOST_ID)?.remove();
    const host = document.createElement("div");
    host.id = QUICK_MENU_HOST_ID;
    host.style.cssText = "position:fixed;right:189px;bottom:5px;z-index:2147483647;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .wrap { position: relative; font: 12px/1.2 Arial, sans-serif; color: #e7f2eb; }
      .tab { display: flex; align-items: center; gap: 7px; padding: 7px 10px; border: 1px solid rgba(180, 214, 199, .35); border-radius: 10px; background: #102427; box-shadow: 0 8px 26px rgba(0, 0, 0, .35); }
      .menu { border: 0; margin: 0; padding: 0; width: 18px; height: 18px; background: transparent; color: inherit; cursor: pointer; font-size: 16px; line-height: 1; }
      .monitor { min-width: 115px; color: #b7c8bf; }
      .monitor[data-tone="active"] { color: #96e5ae; }
      .monitor[data-tone="error"] { color: #ffb0a7; }
      .panel { display: none; position: absolute; right: 0; bottom: calc(100% + 8px); width: 190px; padding: 10px; border: 1px solid rgba(180, 214, 199, .35); border-radius: 10px; background: #102427; box-shadow: 0 8px 26px rgba(0, 0, 0, .35); }
      .panel.open { display: grid; gap: 7px; }
      .panel button { border: 1px solid rgba(180, 214, 199, .4); border-radius: 6px; padding: 6px 8px; background: #1d3b3d; color: inherit; cursor: pointer; font: inherit; text-align: left; }
      .panel button:hover:not(:disabled) { background: #285154; }
      .panel button:disabled { cursor: default; opacity: .5; }
      .panel label { display: grid; gap: 4px; color: #b7c8bf; }
      .panel select { width: 100%; box-sizing: border-box; padding: 5px; border: 1px solid rgba(180, 214, 199, .4); border-radius: 6px; background: #0b1a1c; color: #e7f2eb; font: inherit; }
      .hint { color: #b7c8bf; font-size: 11px; line-height: 1.35; }
    `;
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    const tab = document.createElement("div");
    tab.className = "tab";
    const monitor = document.createElement("span");
    monitor.className = "monitor";
    const panel = document.createElement("div");
    panel.className = "panel";
    const menu = createButton("☰", () => {
      panel.classList.toggle("open");
      updateControls();
    });
    menu.className = "menu";
    menu.setAttribute("aria-label", "Open F&F Companion quick menu");
    menu.title = "F&F Companion quick menu";
    tab.append(menu, monitor);
    const toggle = createButton("Toggle monitor", toggleMonitor);
    const poolLabel = document.createElement("label");
    poolLabel.textContent = "Partner pool";
    const pool = document.createElement("select");
    pool.innerHTML = "<option value=\"all\">All available partners</option><option value=\"configured\">Configured partners only</option>";
    const markQuickSettingsDirty = () => {
      clearStatusNotice();
      quickSettingsError = "";
      quickSettingsDirty = true;
      monitorError = "";
      updateControls();
    };
    pool.addEventListener("change", markQuickSettingsDirty);
    poolLabel.append(pool);
    const randomizationLabel = document.createElement("label");
    randomizationLabel.textContent = "Randomization";
    const randomizationPreset = document.createElement("select");
    monitorSettings.populatePresetSelect(randomizationPreset);
    randomizationPreset.addEventListener("change", markQuickSettingsDirty);
    randomizationLabel.append(randomizationPreset);
    const randomizationDescription = document.createElement("div");
    randomizationDescription.className = "hint";
    const save = createButton("Save quick settings", saveQuickSettings);
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = "Use the toolbar icon to manage configured logins and custom settings.";
    panel.append(toggle, poolLabel, randomizationLabel, randomizationDescription, save, hint);
    wrap.append(tab, panel);
    shadow.append(style, wrap);
    document.documentElement.appendChild(host);
    controls = { host, menu, monitor, menuPanel: panel, toggle, pool, randomizationPreset, randomizationDescription, save };
    updateControls();
  }

  function initialize() {
    installStorageListener();
    installMonitorStatusListener();
    createControls();
    loadMonitorStatus();
  }

  initialize();
})();
