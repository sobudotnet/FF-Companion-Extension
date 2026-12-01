(() => {
  if (window.__fnfCompanionPlayerClicker) {
    return;
  }
  window.__fnfCompanionPlayerClicker = true;

  const PLAY_BUTTON_SELECTOR = 'button[data-a-target="player-play-pause-button"]';
  const RETRY_INTERVAL_MS = 1000;
  const MAX_CLICK_ATTEMPTS = 3;
  const MAX_RUNTIME_MS = 60000;

  let clickAttempts = 0;
  let lastClickAt = 0;
  let retryTimer = null;
  let stopTimer = null;
  let observer = null;

  function isPaused(button) {
    const state = String(button.getAttribute("data-a-player-state") || "").toLowerCase();
    const label = String(button.getAttribute("aria-label") || "").toLowerCase();
    return state === "paused" || label.startsWith("play");
  }

  function stop() {
    if (retryTimer) {
      window.clearInterval(retryTimer);
      retryTimer = null;
    }
    if (stopTimer) {
      window.clearTimeout(stopTimer);
      stopTimer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function tryToPlay() {
    const button = document.querySelector(PLAY_BUTTON_SELECTOR);
    if (!button) {
      return;
    }
    if (!isPaused(button)) {
      stop();
      return;
    }
    if (clickAttempts >= MAX_CLICK_ATTEMPTS || Date.now() - lastClickAt < RETRY_INTERVAL_MS) {
      return;
    }

    clickAttempts += 1;
    lastClickAt = Date.now();
    button.click();
  }

  observer = new MutationObserver(tryToPlay);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-label", "data-a-player-state"]
  });

  retryTimer = window.setInterval(tryToPlay, RETRY_INTERVAL_MS);
  stopTimer = window.setTimeout(stop, MAX_RUNTIME_MS);
  tryToPlay();
})();
