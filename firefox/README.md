# F&F Companion for Firefox

This folder is the separate Firefox build of F&F Companion. It is intentionally independent from the Chromium/Edge build in the repository root.

## Use the extension

1. Open a logged-in Fangs & Ferns page.
2. Click the **F&F Companion** toolbar icon.
3. Configure the partner pool and randomization behavior.
4. Save the settings and click **Toggle monitor**.

The extension always opens streams through the Fangs & Ferns partner page and embedded player.

## Build boundary

- Firefox users: load this `firefox` folder and its `manifest.json`.
- Chrome and Edge users: load the repository root folder and its root `manifest.json`.

Do not load the repository root in Firefox; the root files are the Chromium/Edge build filess.
