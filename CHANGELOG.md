# Changelog

All notable changes to GeminiMux. Format inspired by [Keep a Changelog](https://keepachangelog.com/);
versions follow [SemVer](https://semver.org/).

## [0.4.0] — 2026-12-24

### Added
- **Logs modal** — request inspector (last 100 gateway requests: time, endpoint, key, model,
  account, ms, status, stream flag) + per-account `engine.log` tail + roster summary line.
  Also `GET /v1/logs`.
- **24-hour usage sparkline** per API key in Settings (hourly buckets, kept 48 h).
- **Per-key scope** — restrict a key to models / accounts / endpoints (`chat`, `panel`, `group`);
  403 `model_not_allowed` / `endpoint_not_allowed`; `/v1/models` filtered by scope.
- **Per-account default model** — used when a request omits the model (Settings picker).
- **Discord webhook alerts** — account logout, key at 80% hourly limit, rate-limit hit, engine
  died / failed to start, gateway start failure; test button in Settings.
- **Playground multi-turn** — chat history, optional system prompt, streaming + image
  attachments on the new message.
- **Test connection** button in Settings (`/v1/models` with the first key).
- **Auto-update** via `electron-updater` (GitHub Releases of the public repo); Settings → Update.
- **Tray** — live tooltip/menu: status lines, Open, Playground, Settings, Pause/Resume gateway.
- `color-scheme: dark` so native checkboxes/selects render dark.

## [0.3.0] — 2026-12-24

### Added
- **"Workbench" UI redesign** — warm graphite + signal orange palette, mono labels, flat
  surfaces, no gradients/glows; Console home with status strip, state-aware checklist and curl
  example. See `DESIGN.md`.
- **Stop mid-run** — Stop button in Playground / Panel / Group Room; partial output kept.
- **Quick switcher** `Ctrl+K` — jump to an account or open any modal.
- **Encrypted vault export/import** — scrypt + AES-256-GCM, passphrase-protected.
- **MCP `gemini_panel`** — best-of-N via MCP.
- Image attachments in Group Room.

## [0.2.0] — 2026-12-24

### Added
- **Playground streaming** (SSE deltas over IPC) and **live Panel / Group Room** updates.
- **Vision attachments** in Playground & Panel (UI ready; upstream engine currently rejects
  image uploads with `BardErrorInfo [1003]`).
- Logout detection + Windows notification + **Log in again** button.
- **Proactive cookie resync** when the session cookie rotates (`1PSIDTS`) while idle.
- **Temporary chat** toggle (engine config).
- **Stdio MCP server** (`gemini_ask`).
- **GitHub Actions** — CI + Build Installer workflows; GitHub Release with installer.

## [0.1.0] — 2026-12-24

### Added
- Initial release: Electron + React + TypeScript app with isolated `WebContentsView` per
  Gemini web account, Go sidecar (`gemini-web2api`) per account, OpenAI-compatible gateway
  (`/v1/models`, `/v1/chat/completions` JSON + SSE, `/v1/panel`, `/v1/groupchat`, `/v1/usage`),
  API keys with per-hour/per-day limits, round-robin pool + failover, tray, autostart, NSIS
  installer.
