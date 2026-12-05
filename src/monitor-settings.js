(() => {
  const PRESET_OPTIONS = Object.freeze([
    Object.freeze({ value: "balanced", label: "Balanced (recommended)" }),
    Object.freeze({ value: "random", label: "Random live partner" }),
    Object.freeze({ value: "variety", label: "Maximum variety" }),
    Object.freeze({ value: "custom", label: "Custom" })
  ]);
  const PRESET_DESCRIPTIONS = Object.freeze({
    balanced: "Randomly chooses a live partner and avoids the last three when other live choices exist.",
    random: "Randomly chooses any eligible live partner without recent-history filtering.",
    variety: "Randomly chooses a live partner and avoids the last five when other live choices exist.",
    custom: "Use the controls below to define random selection and recent-history behavior."
  });
  const PRESET_VALUES = Object.freeze({
    balanced: Object.freeze({ randomSelection: true, avoidRecent: true, recentLimit: 3 }),
    random: Object.freeze({ randomSelection: true, avoidRecent: false, recentLimit: 0 }),
    variety: Object.freeze({ randomSelection: true, avoidRecent: true, recentLimit: 5 })
  });
  const VALID_PRESETS = new Set([...PRESET_OPTIONS.map((option) => option.value)]);

  function inferPreset(config) {
    const source = config && typeof config === "object" ? config : {};
    if (typeof source.randomizationPreset !== "undefined") {
      return VALID_PRESETS.has(source.randomizationPreset) ? source.randomizationPreset : "custom";
    }
    const randomSelection = source.randomSelection !== false;
    const avoidRecent = source.avoidRecent !== false;
    const recentLimit = Number.parseInt(source.recentLimit, 10) || 0;
    for (const [preset, values] of Object.entries(PRESET_VALUES)) {
      if (randomSelection === values.randomSelection
        && avoidRecent === values.avoidRecent
        && recentLimit === values.recentLimit) {
        return preset;
      }
    }
    return "custom";
  }

  function getPresetValues(preset) {
    return PRESET_VALUES[preset] || null;
  }

  function populatePresetSelect(select) {
    select.replaceChildren(...PRESET_OPTIONS.map(({ value, label }) => {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      return option;
    }));
  }

  function errorResult(error) {
    return { ok: false, error: error && error.message || String(error) };
  }

  function send(message) {
    if (typeof browser !== "undefined" && browser.runtime && typeof browser.runtime.sendMessage === "function") {
      try {
        return browser.runtime.sendMessage(message)
          .then((response) => response || { ok: false, error: "No response from service worker" })
          .catch(errorResult);
      } catch (error) {
        return Promise.resolve(errorResult(error));
      }
    }

    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const lastError = chrome.runtime.lastError;
          if (lastError) {
            resolve({ ok: false, error: lastError.message });
            return;
          }
          resolve(response || { ok: false, error: "No response from service worker" });
        });
      } catch (error) {
        resolve(errorResult(error));
      }
    });
  }

  globalThis.FnfMonitorSettings = Object.freeze({
    PRESET_DESCRIPTIONS,
    getPresetValues,
    inferPreset,
    populatePresetSelect,
    send,
    getConfig: () => send({ type: "get-monitor-config" }),
    saveConfig: (config) => send({ type: "save-monitor-config", config })
  });
})();
