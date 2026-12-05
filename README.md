<div align="center">

# F&F Companion (Accessibility Assistant)
*Community Made*
**Embedded stream monitoring for Fangs & Ferns.**

Keep a Fangs & Ferns partner stream open and switch automatically when the current partner goes offline. F&F Companion monitors the partner roster and keeps **you** *in the loop*.

[![Version](https://img.shields.io/badge/version-0.2.4-2f6f63?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-MIT-2f6f63?style=flat-square)](LICENSE)
[![Manifest](https://img.shields.io/badge/manifest-V3-2f6f63?style=flat-square)](#permissions)
[![Chrome](https://img.shields.io/badge/Chrome-extension-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](#install)
[![Edge](https://img.shields.io/badge/Edge-extension-0078D7?style=flat-square&logo=microsoftedge&logoColor=white)](#install)
[![Firefox](https://img.shields.io/badge/Firefox-extension-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white)](#firefox)

[Quick start](#quick-start) · [Install guide](#install) · [Firefox](#firefox) · [Configuration](#configure) · [How it works](#how-it-works) · [Permissions](#permissions)

[![GET STARTED](https://img.shields.io/badge/GET_STARTED-2f6f63?style=for-the-badge&logo=googlechrome&logoColor=white)](#quick-start)
[![OPEN FANGS %26 FERNS](https://img.shields.io/badge/OPEN_FANGS_%26_FERNS-435d5b?style=for-the-badge)](https://fangsandferns.com)
[![VIDEO TUTORIAL](https://img.shields.io/badge/VIDEO_TUTORIAL-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/NfQUROBeBuY)
[![DOCS](https://img.shields.io/badge/DOCS-435d5b?style=for-the-badge)](https://docs.google.com/document/d/1EU6SbUSxs9jwtVmuY7AayoAzYX469T8VAHP-6oHgKFE/edit?usp=sharing)
</div>

---

## Quick start

1. Load the project root as an unpacked extension in Chrome or the Firefox directory as an temp addon.
2. Open a logged-in Fangs & Ferns page.
3. Configure the partner pool and randomization behavior from the toolbar popup.
4. Save the settings and click **Toggle monitor**.

The monitor will keep one Fangs & Ferns partner page open and select an eligible live partner automatically.

## Overview

F&F Companion is a browser extension for Fangs & Ferns that keeps one partner page active while automatically selecting an eligible live partner. It is designed for users who want continuous viewing without manually checking the partner list or switching streams.

The viewing destination remains **Fangs & Ferns**. When a partner is selected, the extension opens that partner through the site's partner page and embedded player.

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

Alternatively, you can also view some more info on how to use the extension in the [F&F Companion Docs](https://docs.google.com/document/d/18-HEAlA0p8y6CbMDd3_QuOhlBuJMp_KjkCDW9PnzTPc/edit?usp=sharing)

The extension will appear in the browser toolbar or extensions menu and is ready to configure.

## Firefox

Firefox has a separate build in the [`firefox/`](firefox/) folder. Do not load the repository root in Firefox; the root `manifest.json` is the Chromium/Edge build.

❗**DISCLAIMER**:❗
since Mozilla doesn't allow "unsigned" extensions, 
closing firefox will also remove the extension from 
loading upon next launch. I am in the process of 
uploading it to the mozilla add-ons store, for ease of use,
and user comfort.


To load the Firefox build temporarily:

1. Open `about:debugging` in Firefox.
2. Select **This Firefox**.
3. Click **Load Temporary Add-on...**.
4. Select [`firefox/manifest.json`](firefox/manifest.json).

See [`firefox/README.md`](firefox/README.md) for Firefox-specific installation and signing notes. Chrome and Edge users should continue loading the repository root as described above.

Alternatively, you can also view some more info on how to use the extension in the [F&F Companion Docs](https://docs.google.com/document/d/18-HEAlA0p8y6CbMDd3_QuOhlBuJMp_KjkCDW9PnzTPc/edit?usp=sharing)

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
7. Click **Save settings**, then **Toggle monitor**.

## How it works

When monitoring starts, the extension creates or reuses a single Fangs & Ferns partner page. It periodically checks the available partner roster, identifies live partners that match the selected pool, and opens the selected partner through the F&F interface.

If the selected partner goes offline, the extension waits for the configured grace period and then chooses another eligible live partner. The monitor state is stored locally so the service worker can recover the monitoring tab when the browser or extension restarts.

The embedded player may receive a limited play-button attempt after a partner page opens. Player controls and activity remain visible to Fangs & Ferns and Twitch.

## Quick menu

While viewing a Fangs & Ferns page, use the small bottom-right quick-menu tab to:

- See the current monitor status
- Toggle monitoring on or off
- Change the partner pool

Use the toolbar popup for randomization presets, configured partner logins, recent-history length, offline grace, and other detailed settings. Save partner-pool changes with **Save quick settings**.

## Notes
- [Dev Recommendation] Use a browser you don't use for anything else, this makes the extension less problematic when you need to use your browser. as it   will enforce the stream page any time the monitor is switched on. 
- The extension requires an active, logged-in Fangs & Ferns session.
- Load the project root folder, not the `src` folder itself.
- Streams are opened through Fangs & Ferns' embedded partner page, not directly on Twitch.
- Closing the monitor tab does not permanently disable monitoring; the extension can recreate it while monitoring is enabled.

## Permissions

F&F Companion uses the following browser permissions:

- `storage` for monitor settings and local status
- `tabs` to create, reuse, and recover the Fangs & Ferns monitor tab
- `alarms` to periodically recover an enabled monitor



## License



F&F Companion is distributed under the [MIT License](LICENSE).

