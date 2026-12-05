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
  const monitorSettings = globalThis.FnfMonitorSettings;

  let monitorConfig = {
    enabled: false,
    pool: "all",
    logins: [],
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

  const send = monitorSettings.send;

  function normalizePollIntervalSeconds(value) {
    const seconds = Number.parseInt(value, 10);
    return Number.isInteger(seconds)
      && seconds >= PARTNER_POLL_MIN_SECONDS
      && seconds <= PARTNER_POLL_MAX_SECONDS
      ? seconds
      : DEFAULT_PARTNER_POLL_SECONDS;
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
    const wasEnabled = monitorConfig.enabled;
    monitorConfig = {
      enabled: Boolean(config && config.enabled),
      pool: config && config.pool === "configured" ? "configured" : "all",
      logins: Array.isArray(config && config.logins)
        ? [...new Set(config.logins.map((login) => String(login).trim().toLowerCase()).filter((login) => /^[a-z0-9_]{1,50}$/.test(login)))]
        : [],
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
    if (!wasEnabled) {
      pollPartners();
    }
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

  function updateControls() {
    window.dispatchEvent(new CustomEvent("fnf-companion-monitor-status", {
      detail: JSON.stringify({
        status: monitorStatus,
        error: monitorError,
        enabled: Boolean(monitorConfig.enabled)
      })
    }));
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
    installNavigationHooks();
    loadMonitorTarget();
    installMonitorConfigListener();
    loadMonitorConfig();
  }

  initialize();
})();
