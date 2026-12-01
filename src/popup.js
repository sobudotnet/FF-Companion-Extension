const form = document.getElementById("settings-form");
const loginsInput = document.getElementById("logins");
const poolInput = document.getElementById("pool");
const randomizationPresetInput = document.getElementById("randomization-preset");
const presetDescription = document.getElementById("preset-description");
const randomSelectionInput = document.getElementById("random-selection");
const avoidRecentInput = document.getElementById("avoid-recent");
const recentLimitInput = document.getElementById("recent-limit");
const randomizationToggle = document.getElementById("randomization-toggle");
const randomizationPanel = document.getElementById("randomization-panel");
const offlineGraceInput = document.getElementById("offline-grace");
const fetchPartnersButton = document.getElementById("fetch-partners");
const startMonitorButton = document.getElementById("start-monitor");
const stopMonitorButton = document.getElementById("stop-monitor");
const status = document.getElementById("status");
const versionLabel = document.getElementById("version");

const PRESET_DESCRIPTIONS = {
  balanced: "Randomly chooses a live partner and avoids the last three when other live choices exist.",
  random: "Randomly chooses any eligible live partner without recent-history filtering.",
  variety: "Randomly chooses a live partner and avoids the last five when other live choices exist.",
  custom: "Use the controls below to define random selection and recent-history behavior."
};

const PRESET_VALUES = {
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

function setRandomizationExpanded(expanded) {
  randomizationToggle.setAttribute("aria-expanded", String(expanded));
  randomizationPanel.setAttribute("aria-hidden", String(!expanded));
  randomizationPanel.classList.toggle("open", expanded);
  randomizationPanel.inert = !expanded;
}

randomizationToggle.addEventListener("click", () => {
  const expanded = randomizationToggle.getAttribute("aria-expanded") === "true";
  setRandomizationExpanded(!expanded);
});

setRandomizationExpanded(false);
versionLabel.textContent = `Version ${chrome.runtime.getManifest().version}`;

function updatePresetDescription() {
  presetDescription.textContent = PRESET_DESCRIPTIONS[randomizationPresetInput.value] || PRESET_DESCRIPTIONS.custom;
}

function applyPreset(preset) {
  const values = PRESET_VALUES[preset];
  if (!values) {
    updatePresetDescription();
    return;
  }
  randomSelectionInput.checked = values.randomSelection;
  avoidRecentInput.checked = values.avoidRecent;
  recentLimitInput.value = values.recentLimit;
  updatePresetDescription();
}

function inferPreset(config) {
  if (["balanced", "random", "variety", "custom"].includes(config.randomizationPreset)) {
    return config.randomizationPreset;
  }
  if (config.randomSelection !== false && config.avoidRecent !== false && config.recentLimit === 3) {
    return "balanced";
  }
  return "custom";
}

function showStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}

function parseLogins(value) {
  const values = value
    .split(/[\s,]+/)
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean);
  const invalid = values.filter((login) => !/^[a-z0-9_]{1,50}$/.test(login));
  if (invalid.length > 0) {
    throw new Error(`Invalid login: ${invalid[0]}`);
  }
  return [...new Set(values)];
}

async function loadSettings() {
  const result = await send({ type: "get-monitor-config" });
  if (!result || result.ok === false) {
    showStatus(result && result.error || "Could not load settings", true);
    return;
  }
  loginsInput.value = (result.config.logins || []).join(", ");
  poolInput.value = result.config.pool === "configured" ? "configured" : "all";
  randomizationPresetInput.value = inferPreset(result.config);
  randomSelectionInput.checked = result.config.randomSelection !== false;
  avoidRecentInput.checked = result.config.avoidRecent !== false;
  recentLimitInput.value = Number.isInteger(result.config.recentLimit) ? result.config.recentLimit : 3;
  offlineGraceInput.value = Number.isInteger(result.config.offlineGracePolls) ? result.config.offlineGracePolls : 0;
  updatePresetDescription();
  const stateResult = await send({ type: "get-monitor-status" });
  if (stateResult && stateResult.ok && stateResult.state) {
    showStatus(stateResult.state.lastStatus || "Ready");
  }
}

fetchPartnersButton.addEventListener("click", async () => {
  fetchPartnersButton.disabled = true;
  showStatus("Fetching available partners…");
  try {
    const result = await send({ type: "fetch-partners" });
    if (!result || result.ok === false) {
      throw new Error(result && result.error || "Could not fetch partners");
    }
    const logins = [...new Set((result.partners || [])
      .map((partner) => String(partner.twitch_login || "").trim().toLowerCase())
      .filter((login) => /^[a-z0-9_]{1,50}$/.test(login)))];
    if (logins.length === 0) {
      throw new Error("No partners were returned");
    }
    loginsInput.value = logins.join(", ");
    showStatus(`Loaded ${logins.length} partner${logins.length === 1 ? "" : "s"}; click Save settings`);
  } catch (error) {
    showStatus(error.message || String(error), true);
  } finally {
    fetchPartnersButton.disabled = false;
  }
});

randomizationPresetInput.addEventListener("change", () => {
  applyPreset(randomizationPresetInput.value);
});

for (const input of [randomSelectionInput, avoidRecentInput, recentLimitInput]) {
  input.addEventListener("input", () => {
    if (randomizationPresetInput.value !== "custom") {
      randomizationPresetInput.value = "custom";
      updatePresetDescription();
    }
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const logins = parseLogins(loginsInput.value);
    if (poolInput.value === "configured" && logins.length === 0) {
      throw new Error("Enter at least one configured partner or use the all-partners pool");
    }
    const recentLimit = Math.min(20, Math.max(0, Number.parseInt(recentLimitInput.value, 10) || 0));
    const offlineGracePolls = Math.min(5, Math.max(0, Number.parseInt(offlineGraceInput.value, 10) || 0));
    const preset = randomizationPresetInput.value;
    const result = await send({
      type: "save-monitor-config",
      config: {
        pool: poolInput.value,
        logins,
        randomizationPreset: preset,
        randomSelection: randomSelectionInput.checked,
        avoidRecent: avoidRecentInput.checked,
        recentLimit,
        offlineGracePolls
      }
    });
    if (!result || result.ok === false) {
      throw new Error(result && result.error || "Could not save settings");
    }
    loginsInput.value = logins.join(", ");
    recentLimitInput.value = recentLimit;
    offlineGraceInput.value = offlineGracePolls;
    randomizationPresetInput.value = preset;
    updatePresetDescription();
    showStatus("Settings saved");
  } catch (error) {
    showStatus(error.message || String(error), true);
  }
});

startMonitorButton.addEventListener("click", async () => {
  startMonitorButton.disabled = true;
  showStatus("Starting monitor…");
  try {
    const result = await send({ type: "start-monitor" });
    if (!result || result.ok === false) {
      throw new Error(result && result.error || "Could not start monitor");
    }
    showStatus(result.state && result.state.lastStatus || "Monitor started");
  } catch (error) {
    showStatus(error.message || String(error), true);
  } finally {
    startMonitorButton.disabled = false;
  }
});

stopMonitorButton.addEventListener("click", async () => {
  stopMonitorButton.disabled = true;
  showStatus("Stopping monitor…");
  try {
    const result = await send({ type: "stop-monitor" });
    if (!result || result.ok === false) {
      throw new Error(result && result.error || "Could not stop monitor");
    }
    showStatus("Monitor stopped");
  } catch (error) {
    showStatus(error.message || String(error), true);
  } finally {
    stopMonitorButton.disabled = false;
  }
});

loadSettings();
