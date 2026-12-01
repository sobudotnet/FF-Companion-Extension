const STORAGE_KEY = "fnfDiagnosticSession";
const MONITOR_CONFIG_KEY = "fnfMonitorConfig";
const MONITOR_STATE_KEY = "fnfMonitorState";
const MONITOR_ALARM_NAME = "fnf-monitor-recovery";
const MAX_PAGES = 40;
const MAX_NETWORK_RECORDS = 800;
const MAX_SESSION_CHARS = 5000000;
const RANDOMIZATION_PRESETS = Object.freeze({
  balanced: Object.freeze({
    randomSelection: true,
    avoidRecent: true,
    recentLimit: 3
  }),
  random: Object.freeze({
    randomSelection: true,
    avoidRecent: false,
    recentLimit: 0
  }),
  variety: Object.freeze({
    randomSelection: true,
    avoidRecent: true,
    recentLimit: 5
  })
});
const DEFAULT_MONITOR_CONFIG = Object.freeze({
  enabled: false,
  pool: "all",
  logins: [],
  randomizationPreset: "balanced",
  randomSelection: true,
  avoidRecent: true,
  recentLimit: 3,
  offlineGracePolls: 0
});

let sessionCache = null;
let monitorConfigCache = null;
let monitorStateCache = null;
let writeQueue = Promise.resolve();

function createSession() {
  return {
    version: 1,
    id: makeId(),
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    captureEnabled: false,
    pages: [],
    network: [],
    warnings: []
  };
}

function makeId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function getSession() {
  if (sessionCache) {
    return sessionCache;
  }

  const stored = await chrome.storage.local.get(STORAGE_KEY);
  sessionCache = stored[STORAGE_KEY] || createSession();
  return sessionCache;
}

function normalizeLogin(value) {
  const login = String(value == null ? "" : value).trim().toLowerCase();
  return /^[a-z0-9_]{1,50}$/.test(login) ? login : null;
}

function isLiveState(state) {
  return state === "live" || state === "online";
}

function inferRandomizationPreset(value) {
  if (!value || typeof value.randomizationPreset !== "undefined") {
    return value && value.randomizationPreset;
  }
  const randomSelection = value.randomSelection !== false;
  const avoidRecent = value.avoidRecent !== false;
  const recentLimit = Number.parseInt(value.recentLimit, 10) || 0;
  if (randomSelection && avoidRecent && recentLimit === 3) {
    return "balanced";
  }
  if (randomSelection && !avoidRecent && recentLimit === 0) {
    return "random";
  }
  if (randomSelection && avoidRecent && recentLimit === 5) {
    return "variety";
  }
  return "custom";
}

function normalizeMonitorConfig(value) {
  const source = value && typeof value === "object" ? value : {};
  const logins = Array.isArray(value && value.logins)
    ? [...new Set(value.logins.map(normalizeLogin).filter(Boolean))]
    : [];
  const pool = source.pool === "configured" ? "configured" : "all";
  const requestedPreset = inferRandomizationPreset(source);
  const randomizationPreset = Object.prototype.hasOwnProperty.call(RANDOMIZATION_PRESETS, requestedPreset)
    ? requestedPreset
    : "custom";
  const randomization = randomizationPreset === "custom"
    ? source
    : RANDOMIZATION_PRESETS[randomizationPreset];
  const recentLimit = Math.min(20, Math.max(0, Number.parseInt(randomization.recentLimit, 10) || 0));
  const offlineGracePolls = Math.min(5, Math.max(0, Number.parseInt(source.offlineGracePolls, 10) || 0));
  return {
    enabled: Boolean(source.enabled) && (pool === "all" || logins.length > 0),
    pool,
    logins,
    randomizationPreset,
    randomSelection: randomization.randomSelection !== false,
    avoidRecent: randomization.avoidRecent !== false,
    recentLimit,
    offlineGracePolls
  };
}

async function getMonitorConfig() {
  if (monitorConfigCache) {
    return monitorConfigCache;
  }

  const stored = await chrome.storage.local.get(MONITOR_CONFIG_KEY);
  monitorConfigCache = normalizeMonitorConfig({
    ...DEFAULT_MONITOR_CONFIG,
    ...(stored[MONITOR_CONFIG_KEY] || {})
  });
  return monitorConfigCache;
}

async function saveMonitorConfig(value) {
  const current = await getMonitorConfig();
  const state = await getMonitorState();
  monitorConfigCache = normalizeMonitorConfig({ ...current, ...(value || {}) });
  monitorStateCache = {
    ...state,
    running: state.running && monitorConfigCache.enabled,
    selectedLogin: null,
    selectedPartnerId: null,
    selectedState: "offline",
    selectedAt: null,
    offlinePolls: 0,
    lastError: "",
    lastStatus: state.running && monitorConfigCache.enabled
      ? "Settings saved; waiting for partner data"
      : "Stopped"
  };
  await chrome.storage.local.set({
    [MONITOR_CONFIG_KEY]: monitorConfigCache,
    [MONITOR_STATE_KEY]: monitorStateCache
  });
  if (!monitorStateCache.running) {
    await chrome.alarms.clear(MONITOR_ALARM_NAME);
  } else {
    await chrome.alarms.create(MONITOR_ALARM_NAME, { periodInMinutes: 0.5 });
  }
  return monitorConfigCache;
}

function createMonitorState() {
  return {
    running: false,
    monitorTabId: null,
    selectedLogin: null,
    selectedPartnerId: null,
    selectedState: "offline",
    selectedAt: null,
    offlinePolls: 0,
    recentLogins: [],
    lastStatus: "Stopped",
    lastError: ""
  };
}

async function getMonitorState() {
  if (monitorStateCache) {
    return monitorStateCache;
  }

  const stored = await chrome.storage.local.get(MONITOR_STATE_KEY);
  const saved = stored[MONITOR_STATE_KEY] && typeof stored[MONITOR_STATE_KEY] === "object"
    ? stored[MONITOR_STATE_KEY]
    : {};
  monitorStateCache = {
    ...createMonitorState(),
    ...saved,
    recentLogins: Array.isArray(saved.recentLogins) ? saved.recentLogins : []
  };
  return monitorStateCache;
}

function persistMonitorState() {
  return chrome.storage.local.set({ [MONITOR_STATE_KEY]: monitorStateCache });
}

function partnerWatchUrl() {
  return "https://fangsandferns.com/partners/";
}

function isFangsTab(tab) {
  return /^https:\/\/(?:www\.)?fangsandferns\.com\//i.test(String(tab && tab.url || ""));
}

async function findStoredMonitorTab() {
  const state = await getMonitorState();
  if (Number.isInteger(state.monitorTabId)) {
    try {
      const tab = await chrome.tabs.get(state.monitorTabId);
      if (tab && isFangsTab(tab)) {
        return tab;
      }
    } catch (error) {
      // The tab may have been closed while the service worker was asleep.
    }
  }

  const tabs = await chrome.tabs.query({
    url: [
      "https://fangsandferns.com/partners/*",
      "https://www.fangsandferns.com/partners/*"
    ]
  });
  return tabs.find((tab) => Number.isInteger(tab.id)) || null;
}

async function ensureMonitorTab(partnerId = null) {
  const normalizedPartnerId = partnerId == null ? null : Number(partnerId);
  if (normalizedPartnerId !== null && (!Number.isInteger(normalizedPartnerId) || normalizedPartnerId <= 0)) {
    throw new Error("The partner response did not contain a valid partner ID");
  }

  const state = await getMonitorState();
  let tab = await findStoredMonitorTab();
  const targetUrl = partnerWatchUrl();

  if (!tab) {
    tab = await chrome.tabs.create({
      url: targetUrl,
      active: true
    });
  } else if (tab.url !== targetUrl) {
    tab = await chrome.tabs.update(tab.id, {
      url: targetUrl,
      active: true
    });
  }

  if (!Number.isInteger(tab && tab.id)) {
    throw new Error("Could not create or reuse the Fangs & Ferns monitor tab");
  }

  if (state.monitorTabId !== tab.id) {
    state.monitorTabId = tab.id;
    await persistMonitorState();
  }
  await sendMonitorTarget(tab.id, normalizedPartnerId);
  return tab;
}

async function sendMonitorTarget(tabId, partnerId) {
  if (!Number.isInteger(tabId)) {
    return false;
  }
  try {
    const result = await chrome.tabs.sendMessage(tabId, {
      type: "set-monitor-target",
      partnerId: Number.isInteger(partnerId) && partnerId > 0 ? partnerId : null
    });
    return Boolean(result && result.ok);
  } catch (error) {
    return false;
  }
}

async function getMonitorTarget(sender) {
  const config = await getMonitorConfig();
  const state = await getMonitorState();
  const senderTabId = sender && sender.tab && sender.tab.id;
  if (!Number.isInteger(state.monitorTabId) || senderTabId !== state.monitorTabId) {
    return { ok: true, running: false, partnerId: null };
  }
  return {
    ok: true,
    running: Boolean(config.enabled && state.running),
    partnerId: config.enabled && state.running && Number.isInteger(state.selectedPartnerId)
      ? state.selectedPartnerId
      : null
  };
}

async function fetchPartnersFromTab() {
  const tabs = await chrome.tabs.query({
    url: [
      "https://fangsandferns.com/*",
      "https://www.fangsandferns.com/*"
    ]
  });
  let lastError = "No responding Fangs & Ferns tab was found";

  for (const tab of tabs) {
    if (!Number.isInteger(tab.id)) {
      continue;
    }
    try {
      const result = await chrome.tabs.sendMessage(tab.id, { type: "fetch-partners" });
      if (result && result.ok) {
        return result;
      }
      lastError = result && result.error || lastError;
    } catch (error) {
      lastError = error && error.message || lastError;
    }
  }

  throw new Error(`${lastError}. Open or reload a logged-in Fangs & Ferns page first.`);
}

function normalizeRosterPartner(value) {
  const source = value && typeof value === "object" ? value : {};
  const login = normalizeLogin(source.twitch_login || source.login);
  const id = Number(source.id);
  if (!login || !Number.isInteger(id) || id <= 0) {
    return null;
  }
  const live = source.live && typeof source.live === "object" ? source.live : source;
  return {
    id,
    login,
    displayName: String(source.display_name || source.displayName || login).slice(0, 200),
    state: String(live.state || "").trim().toLowerCase(),
    title: String(live.title || "").slice(0, 500),
    game: String(live.game || "").slice(0, 200)
  };
}

function selectedPartnerMatches(partner, state) {
  return Boolean(partner && (
    partner.login === state.selectedLogin ||
    partner.id === Number(state.selectedPartnerId)
  ));
}

function chooseLivePartner(partners, config, state) {
  const allowedLogins = new Set(config.logins);
  const livePartners = partners.filter((partner) => {
    return isLiveState(partner.state) && (config.pool === "all" || allowedLogins.has(partner.login));
  });
  if (livePartners.length === 0) {
    return null;
  }

  let candidates = livePartners;
  if (config.avoidRecent && config.recentLimit > 0) {
    const recent = new Set(state.recentLogins.slice(0, config.recentLimit));
    const notRecent = livePartners.filter((partner) => !recent.has(partner.login));
    if (notRecent.length > 0) {
      candidates = notRecent;
    }
  }

  if (!config.randomSelection) {
    return candidates[0];
  }
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function rememberPartner(state, login) {
  state.recentLogins = [login, ...state.recentLogins.filter((item) => item !== login)].slice(0, 20);
}

function setSelectedPartner(state, partner) {
  state.selectedLogin = partner.login;
  state.selectedPartnerId = partner.id;
  state.selectedState = partner.state || "live";
  state.selectedDisplayName = partner.displayName;
  state.selectedTitle = partner.title;
  state.selectedGame = partner.game;
  state.selectedAt = new Date().toISOString();
}

async function handlePartnerRoster(message, sender) {
  const config = await getMonitorConfig();
  const state = await getMonitorState();
  if (!config.enabled || !state.running) {
    return { ok: true, ignored: true };
  }
  if (Number.isInteger(state.monitorTabId) && sender && sender.tab && sender.tab.id !== state.monitorTabId) {
    return { ok: true, ignored: true };
  }

  const partners = [...new Map(
    (Array.isArray(message.partners) ? message.partners : [])
      .map(normalizeRosterPartner)
      .filter(Boolean)
      .map((partner) => [partner.login, partner])
  ).values()];
  const allowedLogins = new Set(config.logins);
  const current = partners.find((partner) => {
    const allowed = config.pool === "all" || allowedLogins.has(partner.login);
    return allowed && selectedPartnerMatches(partner, state);
  });
  const now = new Date().toISOString();
  state.lastRosterAt = now;
  state.lastError = "";

  if (current && isLiveState(current.state)) {
    state.offlinePolls = 0;
    setSelectedPartner(state, current);
    state.lastStatus = `Watching ${current.displayName}`;
    await persistMonitorState();
    await ensureMonitorTab(current.id);
    return { ok: true, selected: current.login, live: true };
  }

  if (state.selectedLogin) {
    state.offlinePolls += 1;
  } else {
    state.offlinePolls = 0;
  }
  if (state.selectedLogin && state.offlinePolls <= config.offlineGracePolls) {
    state.selectedState = current ? current.state : "offline";
    state.lastStatus = `Waiting for ${state.selectedDisplayName || state.selectedLogin} to return`;
    await persistMonitorState();
    return { ok: true, selected: state.selectedLogin, live: false, waiting: true };
  }

  const next = chooseLivePartner(partners, config, state);
  if (!next) {
    state.selectedState = "offline";
    state.lastStatus = "Waiting for a live partner";
    await persistMonitorState();
    if (!state.selectedLogin) {
      await ensureMonitorTab();
    }
    return { ok: true, live: false, waiting: true };
  }

  rememberPartner(state, next.login);
  state.offlinePolls = 0;
  setSelectedPartner(state, next);
  state.lastStatus = `Opening ${next.displayName}`;
  await persistMonitorState();
  await ensureMonitorTab(next.id);
  return { ok: true, selected: next.login, live: true, opened: true };
}

async function startMonitor() {
  const config = await getMonitorConfig();
  if (config.pool === "configured" && config.logins.length === 0) {
    throw new Error("Add at least one configured partner or use the all-partners pool");
  }

  monitorConfigCache = { ...config, enabled: true };
  await chrome.storage.local.set({ [MONITOR_CONFIG_KEY]: monitorConfigCache });
  const state = await getMonitorState();
  state.running = true;
  state.selectedLogin = null;
  state.selectedPartnerId = null;
  state.selectedState = "offline";
  state.selectedAt = null;
  state.offlinePolls = 0;
  state.lastError = "";
  state.lastStatus = "Starting monitor";
  await persistMonitorState();
  await chrome.alarms.create(MONITOR_ALARM_NAME, { periodInMinutes: 0.5 });
  await ensureMonitorTab();
  return { ok: true, config: monitorConfigCache, state };
}

async function stopMonitor() {
  const config = await getMonitorConfig();
  monitorConfigCache = { ...config, enabled: false };
  await chrome.storage.local.set({ [MONITOR_CONFIG_KEY]: monitorConfigCache });
  await chrome.alarms.clear(MONITOR_ALARM_NAME);
  const state = await getMonitorState();
  state.running = false;
  state.selectedState = "offline";
  state.offlinePolls = 0;
  state.lastStatus = "Stopped";
  state.lastError = "";
  await persistMonitorState();
  return { ok: true, config: monitorConfigCache, state };
}

async function recoverMonitor() {
  const config = await getMonitorConfig();
  if (!config.enabled) {
    return { ok: true, running: false };
  }
  const state = await getMonitorState();
  state.running = true;
  state.lastError = "";
  state.lastStatus = state.selectedLogin ? `Recovering ${state.selectedDisplayName || state.selectedLogin}` : "Recovering monitor";
  await persistMonitorState();
  await chrome.alarms.create(MONITOR_ALARM_NAME, { periodInMinutes: 0.5 });
  await ensureMonitorTab(state.selectedPartnerId);
  return { ok: true, running: true, state };
}

async function getMonitorStatus() {
  return {
    ok: true,
    config: await getMonitorConfig(),
    state: await getMonitorState()
  };
}

function persistSession() {
  return chrome.storage.local.set({ [STORAGE_KEY]: sessionCache });
}

function queue(work) {
  const result = writeQueue.then(work, work);
  writeQueue = result.catch(() => undefined);
  return result;
}

function senderContext(sender) {
  return {
    tabId: Number.isInteger(sender && sender.tab && sender.tab.id) ? sender.tab.id : null,
    tabUrl: sender && sender.tab && sender.tab.url ? sender.tab.url : null
  };
}

function appendBounded(items, value, limit) {
  items.push(value);
  if (items.length > limit) {
    items.splice(0, items.length - limit);
  }
}

function trimToStorageBudget() {
  while (JSON.stringify(sessionCache).length > MAX_SESSION_CHARS && sessionCache.network.length > 1) {
    sessionCache.network.shift();
  }
  while (JSON.stringify(sessionCache).length > MAX_SESSION_CHARS && sessionCache.pages.length > 1) {
    sessionCache.pages.shift();
  }
}

function addWarning(message) {
  appendBounded(sessionCache.warnings, {
    at: new Date().toISOString(),
    message: String(message).slice(0, 500)
  }, 50);
}

async function recordPage(message, sender) {
  await getSession();
  appendBounded(sessionCache.pages, {
    ...message.page,
    capturedAt: message.page && message.page.capturedAt || new Date().toISOString(),
    source: senderContext(sender)
  }, MAX_PAGES);
  trimToStorageBudget();
  sessionCache.updatedAt = new Date().toISOString();
  await persistSession();
  return { ok: true, pages: sessionCache.pages.length };
}

async function recordNetwork(message, sender) {
  await getSession();
  appendBounded(sessionCache.network, {
    ...message.network,
    capturedAt: message.network && message.network.capturedAt || new Date().toISOString(),
    source: senderContext(sender)
  }, MAX_NETWORK_RECORDS);
  trimToStorageBudget();
  sessionCache.updatedAt = new Date().toISOString();
  await persistSession();
  return { ok: true, network: sessionCache.network.length };
}

async function resetSession(captureEnabled = false) {
  sessionCache = createSession();
  sessionCache.captureEnabled = captureEnabled;
  await persistSession();
  return { ok: true, session: sessionCache };
}

async function setCaptureEnabled(captureEnabled) {
  await getSession();
  sessionCache.captureEnabled = Boolean(captureEnabled);
  sessionCache.updatedAt = new Date().toISOString();
  await persistSession();
  return { ok: true, captureEnabled: sessionCache.captureEnabled };
}

async function report() {
  await getSession();
  return {
    exportedAt: new Date().toISOString(),
    extension: {
      name: "F&F Companion",
      version: "0.2.0"
    },
    session: sessionCache
  };
}

function downloadReport(reportData) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const json = JSON.stringify(reportData, null, 2);
  const url = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;

  return chrome.downloads.download({
    url,
    filename: `fnf-diagnostics-${stamp}.json`,
    saveAs: true,
    conflictAction: "uniquify"
  });
}

chrome.runtime.onInstalled.addListener(() => {
  queue(async () => {
    await getSession();
    await persistSession();
    await getMonitorConfig();
    await getMonitorState();
  });
});

chrome.runtime.onStartup.addListener(() => {
  queue(() => recoverMonitor().catch(() => undefined));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === MONITOR_ALARM_NAME) {
    queue(() => recoverMonitor().catch(() => undefined));
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  queue(async () => {
    const state = await getMonitorState();
    if (state.monitorTabId !== tabId) {
      return;
    }
    state.monitorTabId = null;
    state.lastStatus = state.running ? "Monitor tab closed; recovering" : "Stopped";
    await persistMonitorState();
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  let operation;
  switch (message.type) {
    case "start-session":
      operation = () => resetSession(true);
      break;
    case "clear-session":
      operation = () => resetSession();
      break;
    case "stop-session":
      operation = () => setCaptureEnabled(false);
      break;
    case "get-status":
      operation = async () => {
        await getSession();
        return { ok: true, captureEnabled: Boolean(sessionCache.captureEnabled) };
      };
      break;
    case "get-monitor-config":
      operation = async () => ({ ok: true, config: await getMonitorConfig() });
      break;
    case "save-monitor-config":
      operation = async () => ({ ok: true, config: await saveMonitorConfig(message.config) });
      break;
    case "start-monitor":
      operation = startMonitor;
      break;
    case "stop-monitor":
      operation = stopMonitor;
      break;
    case "get-monitor-status":
      operation = getMonitorStatus;
      break;
    case "get-monitor-target":
      operation = () => getMonitorTarget(sender);
      break;
    case "partner-roster":
      operation = () => handlePartnerRoster(message, sender);
      break;
    case "fetch-partners":
      operation = () => fetchPartnersFromTab();
      break;
    case "record-page":
      operation = () => recordPage(message, sender);
      break;
    case "record-network":
      operation = () => recordNetwork(message, sender);
      break;
    case "get-report":
      operation = () => report();
      break;
    case "download-report":
      operation = async () => {
        const data = await report();
        await downloadReport(data);
        return { ok: true };
      };
      break;
    default:
      return false;
  }

  queue(operation)
    .then(sendResponse)
    .catch((error) => {
      if (!sessionCache) {
        sessionCache = createSession();
      }
      addWarning(error && error.message || error);
      sendResponse({ ok: false, error: String(error && error.message || error) });
    });

  return true;
});
