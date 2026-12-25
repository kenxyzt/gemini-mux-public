# Changelog

All notable changes to GeminiMux. Format inspired by [Keep a Changelog](https://keepachangelog.com/);
versions follow [SemVer](https://semver.org/).

## [0.6.0] — 2026-12-25

### Added
- **Arena (model duel + local Elo)** — same prompt to 2 models in parallel (exact model, no fallback),
  judge model returns JSON winner (parsed + regex fallback), Elo K=24 stored in `vault.json`
  (`arena.ratings`), manual "pick winner / draw" when undecided, leaderboard + recent duels in the
  new Arena modal (topbar + Ctrl+K).
- **Tool / function calling shim** — OpenAI `tools`/`tool_choice` on `/chat/completions` and
  Anthropic `tools`/`tool_choice` on `/messages`; prompt directive injected into the last user
  message, `{"tool_calls":[...]}` parsing, `tool_calls` / `tool_use` responses, streaming
  synthesis (`openaiSse`, `anthropicToolSse`), `role:"tool"` / `tool_result` history conversion,
  forced-call retry when the model answers plain text.
- **Bind host setting** — `127.0.0.1` (default) or `0.0.0.0` (LAN/Tailscale) with gateway restart.
- **Per-account request queue** — max 2 in-flight engine requests per account (slot-based, abortable).
- **Response cache** — optional TTL cache for identical non-stream chat requests (`cacheTtlSec`,
  default 0 = off, `x-geminimux-cache: hit`, max 64 entries).
- **Live engine.log tail** — Logs modal polls `engine.log` every 1.5 s while **Live** is on.
- `/metrics` now includes `queue` (depth, maxPerAccount) and `cache` (entries, ttlSec).
- **Settings**: bind-host select + cache TTL field.

### Fixed
- Do not forward unknown request fields (`tools`, `tool_choice`, `response_format`, …) to the
  engine — the web model refused when it saw undeclared tools in the payload.
- e2e final state check waits for engine health (cookie-rotation resync restarts the sidecar).

## [0.5.0] — 2026-12-25

### Added
- **Dynamic model roster** — engine `/v1/models` (ids + descriptions) read per account after start;
  `GET /v1/models`, Playground/Panel/Group/Settings pickers use the real roster; aliases filtered;
  unknown model → instant 400 `model_not_found`.
- **Model fallback chain + escalation** — per-model 60 s timeout, retries `gemini-4-neon →
  gemini-4-carbon → gemini-helium` (filtered by scope + roster); `gemini-auto` = Helium → Neon →
  Carbon. Default model changed to **gemini-4-neon**; catalog re-ranked per AA Index v5.0.1.
- **Error-type cooldowns** (timeout 45 s / 429 60 s / 5xx 20 s / network 15 s) instead of flat 30 s.
- **Account pinning** via `X-GeminiMux-Account` header (chat, messages, responses, panel, group).
- **Anthropic-compatible `/v1/messages`** (`x-api-key`, non-stream + SSE `message_start` … `message_stop`).
- **OpenAI Responses API `/v1/responses`** (non-stream + SSE events).
- **JSON mode** — `response_format` (`json_object` / `json_schema`) injects a strict JSON system prompt.
- **`GET /metrics`** — uptime, pool, per-account cooldown, stats by endpoint/model/account, memory.
- **Key management** — edit label/limits/scope of existing keys (`keys:update`), rotate secret
  (`keys:rotate`, old key invalid immediately).
- **Logs** — live push via IPC, search filter, stats cards (success %, avg, p95), per-account &
  per-model breakdown, JSON/CSV export.
- **Playground** — history + prompt library persisted on-device, markdown rendering with copy-able
  code blocks, `Ctrl+Enter` to send.
- **Markdown rendering** in Playground / Panel / Group Room (code fences, lists, links via external
  browser, bold/italic/inline code).
- **Light theme "Paper"** (Settings → Tema) with measured contrast (all pairs ≥ 4.5).
- **Watchdog** — engine restart with exponential backoff (5 s → 120 s) + recovery log; rotating
  `app.log` (1 MB) and uncaught-exception handlers.
- **Encrypted Discord webhook** (safeStorage) — excluded from vault export.
- Account **tier + roster count** in sidebar (derived from the engine roster).
- **MCP** — new tools `gemini_groupchat`, `gemini_models`, `gemini_logs` (5 total).
- Tests: 20 unit, 9 MCP checks, 43 e2e live checks.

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
