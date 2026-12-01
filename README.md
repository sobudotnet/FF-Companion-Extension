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

## Quick menu
The small bottom-right tab on Fangs & Ferns pages is a monitor quick menu. It provides the current monitor status, Start/Stop controls, partner-pool selection, and a randomization preset. Use the extension toolbar popup for configured login lists, recent-history length, offline grace, and other detailed settings.
The extension does not spoof trusted input, hide its activity, bypass site controls, or attempt to evade Fangs & Ferns or Twitch policies. Site and player activity remains visible to those services.

