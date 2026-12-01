## Load it
1. Open `chrome://extensions` or `edge://extensions`.
2. Enable Developer mode.
3. Choose Load unpacked and select the folder containing `manifest.json`.
4. Open or reload a logged-in `https://fangsandferns.com` page.
5. Click the extension toolbar icon to open settings.

## Configure monitoring
1. Open a logged-in Fangs & Ferns page once, then open the extension settings.
2. Select **All available partners** or **Configured partners only**. For the configured pool, enter `twitch_login` values from `GET /api/partners`, separated by commas or spaces.
3. Use the **Randomization** area. The default **Balanced** preset randomly selects a live partner and avoids the last three when other live choices exist. **Random** disables recent-history filtering, **Maximum variety** remembers five recent partners, and **Custom** exposes the individual controls. Set the offline grace checks separately if desired.
4. Click **Save settings**, then **Start monitor**. The extension creates or reuses one Fangs & Ferns partner page and keeps monitoring through the service worker. **Stop monitor** disables the controller and clears its recovery alarm.
<div align="center">

# F&F Companion

**Embedded stream monitoring for Fangs & Ferns.**

Keep a Fangs & Ferns partner stream open and switch automatically when the current partner goes offline. F&F Companion monitors the partner roster and always opens streams through the Fangs & Ferns embedded viewing page.

[![Version](https://img.shields.io/badge/version-0.2.0-2f6f63?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-MIT-2f6f63?style=flat-square)](LICENSE)
[![Manifest](https://img.shields.io/badge/manifest-V3-2f6f63?style=flat-square)](#permissions)
[![Chrome](https://img.shields.io/badge/Chrome-extension-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](#install)
[![Edge](https://img.shields.io/badge/Edge-extension-0078D7?style=flat-square&logo=microsoftedge&logoColor=white)](#install)

[Quick start](#quick-start) · [Install guide](#install) · [Configuration](#configure) · [How it works](#how-it-works) · [Permissions](#permissions)

[![GET STARTED](https://img.shields.io/badge/GET_STARTED-2f6f63?style=for-the-badge&logo=googlechrome&logoColor=white)](#quick-start)
[![OPEN FANGS %26 FERNS](https://img.shields.io/badge/OPEN_FANGS_%26_FERNS-435d5b?style=for-the-badge)](https://fangsandferns.com)

</div>

---

## Quick start

1. Load the project root as an unpacked extension in Chrome or Edge.
2. Open a logged-in Fangs & Ferns page.
3. Configure the partner pool and randomization behavior from the toolbar popup.
4. Save the settings and click **Start monitor**.

The monitor will keep one Fangs & Ferns partner page open and select an eligible live partner automatically.

## Overview

F&F Companion is a browser extension for Fangs & Ferns that keeps one partner page active while automatically selecting an eligible live partner. It is designed for users who want continuous viewing without manually checking the partner list or switching streams.

The viewing destination remains **Fangs & Ferns**. When a partner is selected, the extension opens that partner through the site's partner page and embedded player rather than navigating directly to Twitch.

### Features

- Monitor all available partners or a user-defined list of partner logins
- Select a live partner automatically when the current stream goes offline
- Choose between balanced, random, maximum-variety, and custom selection behavior
- Avoid recently watched partners when other live choices are available
- Configure how many offline checks are allowed before switching
- Recover the monitoring tab after a service-worker restart or accidental tab closure
- Use the in-page quick menu for status and common controls

## Install

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Microsoft Edge.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select the project root folder—the folder containing `manifest.json` and `src`.
5. Open or reload a logged-in `https://fangsandferns.com` page.

The extension will appear in the browser toolbar or extensions menu and is ready to configure.

## Configure

1. Open a logged-in Fangs & Ferns page.
2. Click the **F&F Companion** toolbar icon.
3. Choose a partner pool:
   - **All available partners** monitors every partner returned by Fangs & Ferns.
   - **Configured partners only** limits selection to the login names entered in the settings.
4. Enter partner login names manually, or click **Fetch available partners** to load the current list from Fangs & Ferns.
5. Select a randomization preset:
   - **Balanced** randomly selects a live partner and avoids the last three when other live choices exist.
   - **Random live partner** selects from any eligible live partner without recent-history filtering.
   - **Maximum variety** avoids the last five when other live choices exist.
   - **Custom** enables the individual random-selection and recent-history controls.
6. Set **Offline checks before switching** if you want to tolerate temporary offline results. A value of `0` switches immediately.
7. Click **Save settings**, then **Start monitor**.

## How it works

When monitoring starts, the extension creates or reuses a single Fangs & Ferns partner page. It periodically checks the available partner roster, identifies live partners that match the selected pool, and opens the selected partner through the F&F interface.

If the selected partner goes offline, the extension waits for the configured grace period and then chooses another eligible live partner. The monitor state is stored locally so the service worker can recover the monitoring tab when the browser or extension restarts.

The embedded player may receive a limited play-button attempt after a partner page opens. Player controls and activity remain visible to Fangs & Ferns and Twitch.

## Quick menu
The small bottom-right tab on Fangs & Ferns pages is a monitor quick menu. It provides the current monitor status, Start/Stop controls, partner-pool selection, and a randomization preset. Use the extension toolbar popup for configured login lists, recent-history length, offline grace, and other detailed settings.
The extension does not spoof trusted input, hide its activity, bypass site controls, or attempt to evade Fangs & Ferns or Twitch policies. Site and player activity remains visible to those services.

While viewing a Fangs & Ferns page, use the small bottom-right quick-menu tab to:

- See the current monitor status
- Start or stop monitoring
- Change the partner pool
- Change the randomization preset

Use the toolbar popup for configured partner logins, recent-history length, offline grace, and other detailed settings.

## Notes

- The extension requires an active, logged-in Fangs & Ferns session.
- Load the project root folder, not the `src` folder itself.
- Streams are opened through Fangs & Ferns' embedded partner page, not directly on Twitch.
- Closing the monitor tab does not permanently disable monitoring; the extension can recreate it while monitoring is enabled.

## Permissions

F&F Companion uses the following browser permissions:

- `storage` for monitor settings and local status
- `tabs` to create, reuse, and recover the Fangs & Ferns monitor tab
- `alarms` to periodically recover an enabled monitor
- Host access to Fangs & Ferns and the embedded Twitch player for partner monitoring and player interaction

## License

F&F Companion is distributed under the [MIT License](LICENSE).

