(() => {
  if (window.__fnfCompanionContentScript) {
    return;
  }
  window.__fnfCompanionContentScript = true;

  const NETWORK_EVENT = "fnf-companion-network";
  const CONTROL_EVENT = "fnf-companion-control";
  const MAX_HTML_CHARS = 180000;
  const MAX_TEXT_CHARS = 500;
  const MAX_CANDIDATES = 200;
  const MAX_LINKS = 300;
  const MAX_SCRIPTS = 200;
  const PARTNER_POLL_MS = 30000;
  const PARTNER_ACTIVATION_ATTEMPTS = 60;
  const PARTNER_ACTIVATION_INTERVAL_MS = 500;
  const SENSITIVE_NAME = /authorization|cookie|password|passwd|secret|token|session|csrf|xsrf|signature|access[-_]?key|refresh[-_]?key|private[-_]?key|api[-_]?key/i;
  const SENSITIVE_URL_PARAMETER = /authorization|cookie|password|passwd|secret|token|session|csrf|xsrf|signature|sig|access[-_]?key|refresh[-_]?key|private[-_]?key|api[-_]?key/i;
  const REDACTED = "[REDACTED]";

  let captureActive = false;
  let navigationNumber = 0;
  let lastUrl = location.href;
  let captureTimer = null;
  let captureInFlight = false;
  let networkCount = 0;
  let lastError = "";
  let monitorConfig = {
    enabled: false,
    pool: "all",
    logins: [],
    randomSelection: true,
    avoidRecent: true,
    recentLimit: 3,
    offlineGracePolls: 0
  };
  let monitorTimer = null;
  let monitorRequestInFlight = false;
  let monitorStatus = "Monitor off";
  let monitorError = "";
  let partnerActivationTimer = null;
  let partnerActivationComplete = false;
  let monitorTargetPartnerId = null;
  let controls;

  function cap(value, limit = MAX_TEXT_CHARS) {
    const text = String(value == null ? "" : value);
    if (text.length <= limit) {
      return text;
    }
    return `${text.slice(0, limit)}\n...[truncated ${text.length - limit} characters]`;
  }

  function safeUrl(value) {
    try {
      const url = new URL(String(value), location.href);
      for (const [name] of url.searchParams) {
        if (SENSITIVE_URL_PARAMETER.test(name)) {
          url.searchParams.set(name, REDACTED);
        }
      }
      return url.href;
    } catch (error) {
      return cap(value, 2000);
    }
  }

  function isLiveState(state) {
    return state === "live" || state === "online";
  }

  function redactText(value) {
    return cap(String(value == null ? "" : value)
      .replace(/(bearer\s+)[^\s,;]+/gi, `$1${REDACTED}`)
      .replace(/(basic\s+)[^\s,;]+/gi, `$1${REDACTED}`)
      .replace(/(["']?(?:authorization|cookie|set-cookie|password|passwd|secret|token|session|csrf|xsrf|signature)["']?\s*[:=]\s*["']?)[^"'&,\s}]+/gi, `$1${REDACTED}`), MAX_HTML_CHARS);
  }

  function send(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (response) => {
        if (chrome.runtime.lastError) {
          lastError = chrome.runtime.lastError.message;
          resolve({ ok: false, error: lastError });
          return;
        }
        resolve(response || { ok: false, error: "No response from service worker" });
      });
    });
  }

  function requestedPartnerId() {
    return monitorTargetPartnerId;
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
    const partnerId = requestedPartnerId();
    if (!partnerId) {
      return false;
    }
    const watchButton = document.querySelector(`[data-watch="${partnerId}"]`);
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
    if (!requestedPartnerId()) {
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
    const response = await fetch("/api/partners", {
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
        display_name: cap(partner.display_name, 200),
        live: {
          state: cap(live.state, 50),
          game: cap(live.game, 200),
          title: cap(live.title, 500)
        }
      };
    }).filter(Boolean);
  }

  function dispatchControl(action) {
    window.dispatchEvent(new CustomEvent(CONTROL_EVENT, {
      detail: JSON.stringify({ action })
    }));
  }

  function textOf(element) {
    return cap((element.textContent || "").replace(/\s+/g, " ").trim());
  }

  function attributesOf(element) {
    const result = {};
    for (const attribute of Array.from(element.attributes || [])) {
      const name = attribute.name.toLowerCase();
      if (name === "id" || name === "class" || name === "title" || name === "role" || name === "href" || name === "src" || name.startsWith("data-") || name.startsWith("aria-")) {
        result[name] = SENSITIVE_NAME.test(name)
          ? REDACTED
          : name === "href" || name === "src"
            ? safeUrl(attribute.value)
            : cap(attribute.value, 1000);
      }
    }
    return result;
  }

  function describeElement(element, includeHtml = true) {
    const result = {
      tag: element.tagName.toLowerCase(),
      text: textOf(element),
      attributes: attributesOf(element)
    };
    if (includeHtml) {
      result.outerHTML = redactText(element.outerHTML).slice(0, 4000);
    }
    return result;
  }

  function candidateElements() {
    const selector = [
      "h1", "h2", "h3", "h4", "h5", "h6",
      "[data-status]", "[data-state]", "[data-live]", "[data-online]", "[data-stream]",
      "[class*='live' i]", "[class*='online' i]", "[class*='stream' i]",
      "[id*='live' i]", "[id*='online' i]", "[id*='stream' i]",
      "[aria-label*='live' i]", "[aria-label*='online' i]", "[title*='live' i]", "[title*='online' i]"
    ].join(",");
    let elements;
    try {
      elements = Array.from(document.querySelectorAll(selector));
    } catch (error) {
      elements = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6,[data-status],[data-state]"));
    }

    const seen = new Set();
    return elements.filter((element) => {
      if (seen.has(element)) {
        return false;
      }
      seen.add(element);
      return true;
    }).slice(0, MAX_CANDIDATES).map((element) => describeElement(element));
  }

  function pageHtml() {
    if (!document.documentElement) {
      return "";
    }
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll("input, textarea").forEach((element) => {
      element.removeAttribute("value");
      if (element.tagName.toLowerCase() === "textarea") {
        element.textContent = "";
      }
    });
    clone.querySelectorAll("script:not([src])").forEach((element) => {
      element.textContent = "[inline script omitted from diagnostic export]";
    });
    return redactText(clone.outerHTML).slice(0, MAX_HTML_CHARS);
  }

  function bodyData() {
    const data = {};
    if (!document.body) {
      return data;
    }
    for (const attribute of Array.from(document.body.attributes)) {
      if (attribute.name === "class" || attribute.name === "id" || attribute.name.startsWith("data-") || attribute.name.startsWith("aria-")) {
        data[attribute.name] = SENSITIVE_NAME.test(attribute.name) ? REDACTED : cap(attribute.value, 1000);
      }
    }
    return data;
  }

  function pageLinks() {
    return Array.from(document.querySelectorAll("a[href]"), (element) => ({
      text: textOf(element),
      href: safeUrl(element.href),
      attributes: attributesOf(element)
    })).slice(0, MAX_LINKS);
  }

  function pageScripts() {
    return Array.from(document.scripts, (element) => ({
      src: element.src ? safeUrl(element.src) : null,
      type: cap(element.type, 100),
      async: Boolean(element.async),
      defer: Boolean(element.defer),
      inlineLength: element.src ? 0 : (element.textContent || "").length
    })).slice(0, MAX_SCRIPTS);
  }

  function resourceEntries() {
    return performance.getEntriesByType("resource")
      .map((entry) => ({
        name: safeUrl(entry.name),
        initiatorType: cap(entry.initiatorType, 100),
        durationMs: Math.round(entry.duration),
        transferSize: Number.isFinite(entry.transferSize) ? entry.transferSize : null,
        decodedBodySize: Number.isFinite(entry.decodedBodySize) ? entry.decodedBodySize : null
      }))
      .slice(-300);
  }

  async function capturePage(reason) {
    if (!captureActive || captureInFlight || !document.documentElement) {
      return;
    }
    captureInFlight = true;
    const page = {
      kind: "page",
      reason,
      navigationNumber,
      url: safeUrl(location.href),
      capturedAt: new Date().toISOString(),
      title: cap(document.title),
      bodyAttributes: bodyData(),
      headings: Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6"), (element) => describeElement(element, false)).slice(0, 100),
      liveAndStreamCandidates: candidateElements(),
      links: pageLinks(),
      scripts: pageScripts(),
      resources: resourceEntries(),
      html: pageHtml()
    };
    const result = await send({ type: "record-page", page });
    if (!result || result.ok === false) {
      lastError = result && result.error || "Could not save page capture";
    }
    captureInFlight = false;
    updateControls();
  }

  function schedulePageCapture(reason, delay = 1000) {
    if (!captureActive) {
      return;
    }
    window.clearTimeout(captureTimer);
    captureTimer = window.setTimeout(() => capturePage(reason), delay);
  }

  function handleNavigation(reason) {
    if (location.href === lastUrl) {
      return;
    }
    lastUrl = location.href;
    navigationNumber += 1;
    partnerActivationComplete = false;
    loadMonitorTarget();
    schedulePageCapture(reason, 1200);
  }

  function installNavigationHooks() {
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      history[method] = function fnfHistoryMethod() {
        const result = original.apply(this, arguments);
        window.setTimeout(() => handleNavigation(method), 0);
        return result;
      };
    }
    window.addEventListener("popstate", () => handleNavigation("popstate"));
    window.addEventListener("hashchange", () => handleNavigation("hashchange"));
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
      offlineGracePolls: Number.isInteger(config && config.offlineGracePolls) ? config.offlineGracePolls : 0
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
    monitorTimer = window.setInterval(pollPartners, PARTNER_POLL_MS);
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

  function setStatus(text, tone = "neutral") {
    if (!controls) {
      return;
    }
    controls.status.textContent = text;
    controls.status.dataset.tone = tone;
  }

  function updateControls() {
    if (!controls) {
      return;
    }
    controls.start.disabled = captureActive;
    controls.stop.disabled = !captureActive;
    controls.status.textContent = captureActive
      ? `Capturing${networkCount ? ` · ${networkCount} requests` : ""}`
      : "Capture stopped";
    controls.status.dataset.tone = lastError ? "error" : captureActive ? "active" : "neutral";
    controls.status.title = lastError || "";
    controls.monitor.textContent = monitorStatus;
    controls.monitor.dataset.tone = monitorError
      ? "error"
      : monitorStatus.startsWith("Live:") || monitorStatus.startsWith("Opened")
        ? "active"
        : "neutral";
    controls.monitor.title = monitorError || "";
  }

  async function startCapture() {
    lastError = "";
    const result = await send({ type: "start-session" });
    if (!result || result.ok === false) {
      lastError = result && result.error || "Could not start capture";
      updateControls();
      return;
    }
    captureActive = true;
    networkCount = 0;
    dispatchControl("start");
    updateControls();
    schedulePageCapture("capture-start", 600);
  }

  async function stopCapture() {
    captureActive = false;
    dispatchControl("stop");
    const result = await send({ type: "stop-session" });
    if (!result || result.ok === false) {
      lastError = result && result.error || "Could not stop capture";
    }
    updateControls();
  }

  async function clearCapture() {
    captureActive = false;
    dispatchControl("stop");
    const result = await send({ type: "clear-session" });
    networkCount = 0;
    lastError = result && result.ok === false ? result.error : "";
    updateControls();
  }

  async function downloadCapture() {
    if (captureActive) {
      await capturePage("before-export");
    }
    setStatus("Preparing download…");
    const result = await send({ type: "download-report" });
    if (!result || result.ok === false) {
      lastError = result && result.error || "Could not download report";
      updateControls();
      return;
    }
    setStatus("Report downloaded", "active");
    window.setTimeout(updateControls, 1800);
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
    host.id = "fnf-companion-diagnostics";
    host.style.cssText = "position:fixed;right:14px;bottom:14px;z-index:2147483647;";
    const shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .panel { display: flex; align-items: center; gap: 6px; padding: 8px; border: 1px solid rgba(180, 214, 199, .35); border-radius: 10px; background: #102427; box-shadow: 0 8px 26px rgba(0, 0, 0, .35); color: #e7f2eb; font: 12px/1.2 Arial, sans-serif; }
      button { border: 1px solid rgba(180, 214, 199, .4); border-radius: 6px; padding: 5px 8px; background: #1d3b3d; color: inherit; cursor: pointer; font: inherit; }
      button:hover:not(:disabled) { background: #285154; }
      button:disabled { cursor: default; opacity: .45; }
      .status { min-width: 105px; color: #b7c8bf; }
      .status[data-tone="active"] { color: #96e5ae; }
      .status[data-tone="error"] { color: #ffb0a7; }
      .monitor { min-width: 100px; color: #b7c8bf; }
      .monitor[data-tone="active"] { color: #96e5ae; }
      .monitor[data-tone="error"] { color: #ffb0a7; }
    `;
    const panel = document.createElement("div");
    panel.className = "panel";
    const monitor = document.createElement("span");
    monitor.className = "monitor";
    monitor.textContent = monitorStatus;
    const status = document.createElement("span");
    status.className = "status";
    status.textContent = "Capture stopped";
    const start = createButton("Start", startCapture);
    const stop = createButton("Stop", stopCapture);
    const download = createButton("Download", downloadCapture);
    const clear = createButton("Clear", clearCapture);
    panel.append(monitor, status, start, stop, download, clear);
    shadow.append(style, panel);
    document.documentElement.appendChild(host);
    controls = { host, monitor, status, start, stop, download, clear };
    updateControls();
  }

  window.addEventListener(NETWORK_EVENT, (event) => {
    if (!captureActive || typeof event.detail !== "string") {
      return;
    }
    try {
      const network = JSON.parse(event.detail);
      network.pageUrl = safeUrl(location.href);
      network.navigationNumber = navigationNumber;
      networkCount += 1;
      send({ type: "record-network", network }).then((result) => {
        if (result && result.ok === false) {
          lastError = result.error || "Could not save network capture";
          updateControls();
        }
      });
      updateControls();
    } catch (error) {
      lastError = `Invalid network event: ${cap(error && error.message || error)}`;
      updateControls();
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !["fetch-partners", "set-monitor-target"].includes(message.type)) {
      return false;
    }
    if (message.type === "set-monitor-target") {
      setMonitorTarget(message.partnerId);
      sendResponse({ ok: true });
      return false;
    }
    fetchAvailablePartners()
      .then((partners) => sendResponse({ ok: true, partners }))
      .catch((error) => sendResponse({ ok: false, error: error && error.message || String(error) }));
    return true;
  });

  function initialize() {
    createControls();
    installNavigationHooks();
    loadMonitorTarget();
    installMonitorConfigListener();
    loadMonitorConfig();
    send({ type: "get-status" }).then((result) => {
      captureActive = Boolean(result && result.captureEnabled);
      if (captureActive) {
        dispatchControl("start");
        schedulePageCapture("page-load", 1200);
      }
      updateControls();
    });
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => schedulePageCapture("dom-content-loaded", 900), { once: true });
    } else {
      schedulePageCapture("document-ready", 900);
    }
  }

  initialize();
})();
