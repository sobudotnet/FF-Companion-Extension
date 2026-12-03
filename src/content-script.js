(() => {
  if (window.__fnfCompanionMonitorScript) {
    return;
  }
  window.__fnfCompanionMonitorScript = true;

  const PARTNER_POLL_MIN_SECONDS = 50;
  const PARTNER_POLL_MAX_SECONDS = 140;
  const DEFAULT_PARTNER_POLL_SECONDS = 90;
  const PARTNER_ACTIVATION_ATTEMPTS = 60;
  const PARTNER_ACTIVATION_INTERVAL_MS = 500;

  let monitorConfig = {
    enabled: false,
    pool: "all",
    logins: [],
    randomSelection: true,
    avoidRecent: true,
    recentLimit: 3,
    offlineGracePolls: 0,
    pollIntervalSeconds: DEFAULT_PARTNER_POLL_SECONDS
  };
  let monitorTimer = null;
  let monitorRequestInFlight = false;
  let monitorStatus = "Monitor off";
  let monitorError = "";
  let partnerActivationTimer = null;
  let partnerActivationComplete = false;
  let monitorTargetPartnerId = null;
  let controls = null;

  const RANDOMIZATION_PRESETS = {
    balanced: { randomSelection: true, avoidRecent: true, recentLimit: 3 },
    random: { randomSelection: true, avoidRecent: false, recentLimit: 0 },
    variety: { randomSelection: true, avoidRecent: true, recentLimit: 5 }
  };

  function send(message) {
    try {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(response || { ok: false, error: "No response from service worker" });
        });
      });
    } catch (error) {
      return Promise.resolve({ ok: false, error: error && error.message || String(error) });
    }
  }

  function normalizePollIntervalSeconds(value) {
    const seconds = Number.parseInt(value, 10);
    return Number.isInteger(seconds)
      && seconds >= PARTNER_POLL_MIN_SECONDS
      && seconds <= PARTNER_POLL_MAX_SECONDS
      ? seconds
      : DEFAULT_PARTNER_POLL_SECONDS;
  }

  function saveQuickSettings() {
    const preset = controls.preset.value;
    const values = RANDOMIZATION_PRESETS[preset];
    send({
      type: "save-monitor-config",
      config: {
        pool: controls.pool.value,
        randomizationPreset: preset,
        ...(values || {})
      }
    }).then((result) => {
      if (!result || result.ok === false) {
        monitorError = result && result.error || "Could not save quick settings";
        updateControls();
        return;
      }
      applyMonitorConfig(result.config);
      monitorStatus = "Quick settings saved";
      updateControls();
    });
  }

  function clearPartnerActivationTimer() {
    if (partnerActivationTimer) {
      window.clearInterval(partnerActivationTimer);
      partnerActivationTimer = null;
    }
  }

  function setMonitorTarget(partnerId) {
    const value = Number(partnerId);
    const normalized = Number.isInteger(value) && value > 0 ? String(value) : null;
    if (monitorTargetPartnerId === normalized && (normalized === null || partnerActivationTimer || partnerActivationComplete)) {
      return;
    }
    clearPartnerActivationTimer();
    monitorTargetPartnerId = normalized;
    partnerActivationComplete = false;
    installRequestedPartnerActivation();
  }

  function activateRequestedPartner() {
    if (partnerActivationComplete) {
      return true;
    }
    if (!monitorTargetPartnerId) {
      return false;
    }
    const watchButton = document.querySelector(`[data-watch="${monitorTargetPartnerId}"]`);
    if (!watchButton) {
      return false;
    }
    partnerActivationComplete = true;
    watchButton.click();
    monitorStatus = "Watching on F&F";
    updateControls();
    return true;
  }

  function installRequestedPartnerActivation() {
    if (!monitorTargetPartnerId) {
      return;
    }
    clearPartnerActivationTimer();
    let attempts = 0;
    const attempt = () => {
      attempts += 1;
      if (activateRequestedPartner() || attempts >= PARTNER_ACTIVATION_ATTEMPTS) {
        clearPartnerActivationTimer();
      }
    };
    attempt();
    if (!partnerActivationComplete) {
      partnerActivationTimer = window.setInterval(attempt, PARTNER_ACTIVATION_INTERVAL_MS);
    }
  }

  async function loadMonitorTarget() {
    const result = await send({ type: "get-monitor-target" });
    if (result && result.ok) {
      setMonitorTarget(result.partnerId);
    }
  }

  async function fetchAvailablePartners() {
    const apiUrl = new URL("/api/partners", window.location.href).href;
    const response = await fetch(apiUrl, {
      cache: "no-store",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    if (!response.ok) {
      throw new Error(`/api/partners returned HTTP ${response.status}`);
    }
    const data = await response.json();
    const partners = Array.isArray(data && data.partners) ? data.partners : [];
    return partners.map((partner) => {
      const login = String(partner.twitch_login || "").trim().toLowerCase();
      if (!/^[a-z0-9_]{1,50}$/.test(login)) {
        return null;
      }
      const live = partner.live && typeof partner.live === "object" ? partner.live : {};
      return {
        id: Number.isFinite(partner.id) ? partner.id : null,
        twitch_login: login,
        display_name: String(partner.display_name || "").slice(0, 200),
        live: {
          state: String(live.state || "").slice(0, 50),
          game: String(live.game || "").slice(0, 200),
          title: String(live.title || "").slice(0, 500)
        }
      };
    }).filter(Boolean);
  }

  function applyMonitorConfig(config) {
    monitorConfig = {
      enabled: Boolean(config && config.enabled),
      pool: config && config.pool === "configured" ? "configured" : "all",
      logins: Array.isArray(config && config.logins)
        ? [...new Set(config.logins.map((login) => String(login).trim().toLowerCase()).filter((login) => /^[a-z0-9_]{1,50}$/.test(login)))]
        : [],
      randomSelection: !config || config.randomSelection !== false,
      avoidRecent: !config || config.avoidRecent !== false,
      recentLimit: Number.isInteger(config && config.recentLimit) ? config.recentLimit : 3,
      offlineGracePolls: Number.isInteger(config && config.offlineGracePolls) ? config.offlineGracePolls : 0,
      pollIntervalSeconds: normalizePollIntervalSeconds(config && config.pollIntervalSeconds)
    };
    if (monitorTimer) {
      window.clearInterval(monitorTimer);
      monitorTimer = null;
    }
    monitorError = "";
    if (!monitorConfig.enabled || (monitorConfig.pool === "configured" && monitorConfig.logins.length === 0)) {
      monitorStatus = "Monitor off";
      updateControls();
      return;
    }
    monitorStatus = monitorConfig.pool === "all"
      ? "Monitoring all partners"
      : `Monitoring ${monitorConfig.logins.length} configured partner${monitorConfig.logins.length === 1 ? "" : "s"}`;
    monitorTimer = window.setInterval(pollPartners, monitorConfig.pollIntervalSeconds * 1000);
    pollPartners();
    updateControls();
  }

  async function loadMonitorConfig() {
    const result = await send({ type: "get-monitor-config" });
    if (!result || result.ok === false) {
      monitorError = result && result.error || "Could not load monitor settings";
      monitorStatus = "Monitor error";
      updateControls();
      return;
    }
    applyMonitorConfig(result.config);
  }

  async function pollPartners() {
    if (!monitorConfig.enabled || (monitorConfig.pool === "configured" && monitorConfig.logins.length === 0) || monitorRequestInFlight) {
      return;
    }
    const configAtStart = monitorConfig;
    monitorRequestInFlight = true;
    try {
      const partners = await fetchAvailablePartners();
      const result = await send({ type: "partner-roster", partners });
      if (!result || result.ok === false) {
        throw new Error(result && result.error || "Could not process partner roster");
      }
      if (configAtStart !== monitorConfig) {
        return;
      }
      monitorError = "";
      monitorStatus = result.selected
        ? result.opened ? `Opened ${result.selected}` : `Watching ${result.selected}`
        : result.waiting ? "Waiting for a live partner" : "Monitoring partners";
    } catch (error) {
      if (configAtStart === monitorConfig) {
        monitorError = error && error.message || String(error);
        monitorStatus = "Monitor error";
      }
    } finally {
      monitorRequestInFlight = false;
      updateControls();
    }
  }

  function installMonitorConfigListener() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && changes.fnfMonitorConfig) {
        applyMonitorConfig(changes.fnfMonitorConfig.newValue);
      }
    });
  }

  function sendMonitorAction(type) {
    send({ type }).then((result) => {
      if (!result || result.ok === false) {
        const action = type === "toggle-monitor" ? "toggle" : type.replace("-monitor", "");
        monitorError = result && result.error || `Could not ${action} monitor`;
        updateControls();
        return;
      }
      if (result.config) {
        applyMonitorConfig(result.config);
      }
      if (result.state && result.state.lastStatus) {
        monitorStatus = result.state.lastStatus;
      }
      updateControls();
    });
  }

  function updateControls() {
    if (!controls) {
      return;
    }
    controls.monitor.textContent = monitorStatus;
    controls.monitor.dataset.tone = monitorError
      ? "error"
      : monitorStatus.startsWith("Watching") || monitorStatus.startsWith("Opened")
        ? "active"
        : "neutral";
    controls.monitor.title = monitorError || "";
    controls.toggle.textContent = "Toggle monitor";
    controls.toggle.setAttribute("aria-pressed", String(Boolean(monitorConfig.enabled)));
    controls.pool.value = monitorConfig.pool;
    controls.preset.value = monitorConfig.randomizationPreset || "balanced";
    controls.menu.setAttribute("aria-expanded", String(controls.menuPanel.classList.contains("open")));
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
    const host = document.createElement("div");
    host.id = "fnf-companion-quick-menu";
    host.style.cssText = "position:fixed;right:139px;bottom:5px;z-index:2147483647;";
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
    `;
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    const tab = document.createElement("div");
    tab.className = "tab";
    const monitor = document.createElement("span");
    monitor.className = "monitor";
    monitor.textContent = monitorStatus;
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
    const toggle = createButton("Toggle monitor", () => sendMonitorAction("toggle-monitor"));
    toggle.setAttribute("aria-pressed", "false");
    const poolLabel = document.createElement("label");
    poolLabel.textContent = "Partner pool";
    const pool = document.createElement("select");
    pool.innerHTML = "<option value=\"all\">All available partners</option><option value=\"configured\">Configured partners only</option>";
    pool.addEventListener("change", saveQuickSettings);
    poolLabel.append(pool);
    const presetLabel = document.createElement("label");
    presetLabel.textContent = "Randomization";
    const preset = document.createElement("select");
    preset.innerHTML = "<option value=\"balanced\">Balanced</option><option value=\"random\">Random live partner</option><option value=\"variety\">Maximum variety</option>";
    preset.addEventListener("change", saveQuickSettings);
    presetLabel.append(preset);
    const save = createButton("Save quick settings", saveQuickSettings);
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = "Use the toolbar icon for configured partner logins and advanced settings.";
    panel.append(toggle, poolLabel, presetLabel, save, hint);
    wrap.append(tab, panel);
    shadow.append(style, wrap);
    document.documentElement.appendChild(host);
    controls = { host, menu, monitor, menuPanel: panel, toggle, pool, preset };
    updateControls();
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !["fetch-partners", "set-monitor-target"].includes(message.type)) {
      return false;
    }
    if (message.type === "set-monitor-target") {
      setMonitorTarget(message.partnerId);
      sendResponse({ ok: true });
      return false;
    }
    const response = fetchAvailablePartners()
      .then((partners) => ({ ok: true, partners }))
      .catch((error) => ({ ok: false, error: error && error.message || String(error) }));
    response.then(sendResponse);
    return true;
  });

  function handleNavigation() {
    partnerActivationComplete = false;
    loadMonitorTarget();
  }

  function installNavigationHooks() {
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      history[method] = function fnfHistoryMethod() {
        const result = original.apply(this, arguments);
        window.setTimeout(handleNavigation, 0);
        return result;
      };
    }
    window.addEventListener("popstate", handleNavigation);
    window.addEventListener("hashchange", handleNavigation);
  }

  function initialize() {
    createControls();
    installNavigationHooks();
    loadMonitorTarget();
    installMonitorConfigListener();
    loadMonitorConfig();
  }

  initialize();
})();
