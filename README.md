# GeminiMux

One local app for **multiple Gemini web accounts** — every account gets an isolated browser
session (`persist:gemini-<id>`), automatic pool routing, and one **OpenAI-compatible API
gateway** at `http://127.0.0.1:8791/v1` (chat + streaming, best-of-N Panel, Group Room) plus an
MCP server, tray icon, and installer.

Version `0.4.0` — Electron + React + TypeScript (`electron-vite`). Desktop shell patterned after
multi-account Electron apps (one `WebContentsView` per account); the Gemini engine is the Go
sidecar [`gemini-web2api`](https://github.com/ikhsan3adi/gemini-web2api) (one process per
account) whose cookies sync straight from the Electron session — no DPAPI/CDP hacks.

> Visual direction: **Workbench** (utility console — warm graphite + signal orange, mono
> labels, no gradients/glows). Tokens & design rationale live in [`DESIGN.md`](DESIGN.md).

## Features

- **Isolated accounts** — each account = its own `WebContentsView` + partition; log in to Google
  in a normal window. Email & login status are detected automatically; on logout you get a
  Windows notification + a **Log in again** button.
- **Cookie JSON import** — also accepts a Cookie-Editor export / legacy `cookie.json`.
- **Gateway pool** — accounts that are logged in and have API enabled join the pool:
  round-robin, automatic failover across up to 3 accounts, 30 s cooldown on errors, automatic
  cookie refresh + engine restart on upstream 401.
- **Cookies stay fresh** — accounts are probed in rotation every 12 s, and when the session
  cookie rotates (`1PSIDTS`) the engine is re-synced automatically while no request is running.
- **Per-bot API keys** — `gm_…` prefix, hash-only storage (secret encrypted via `safeStorage`),
  per-hour & per-day request limits (0 = unlimited) → 429 `key_rate_limited` /
  `key_daily_limited` + `Retry-After`.
- **Endpoints**: `GET /v1/models`, `POST /v1/chat/completions` (JSON + SSE streaming),
  `POST /v1/panel` (best-of-N + judge), `POST /v1/groupchat` (multi-account discussion +
  summary), `GET /v1/usage`, `GET /v1/logs`.
- **Per-key scope** — a key can be limited to specific models, accounts (label or id) and
  endpoints (`chat`, `panel`, `group`). Out-of-scope requests get 403 `model_not_allowed` /
  `endpoint_not_allowed`; `GET /v1/models` only lists models allowed by the key. Empty scope =
  full access.
- **Per-account default model** — Settings → *Model default per akun*; used whenever a request
  does not name a model (API `auto`, Playground "Auto", Panel/Group participants).
- **Request inspector & logs** — **Logs** modal shows the last 100 gateway requests (time,
  endpoint, key, model, account, ms, status/error) plus the `engine.log` tail per account and
  the roster summary line. Also available at `GET /v1/logs`.
- **24-hour usage sparkline** — per-key hourly buckets (kept 48 h) rendered as a small bar chart
  in Settings.
- **Discord webhook alerts** — notifications on account logout, key hitting 80% of its hourly
  limit, key rate-limit hits, engine died/failed to start, gateway start failure. Webhook URL
  + *Test notif* button in Settings.
- **Test connection** — Settings button that calls `/v1/models` with the first key and reports
  status, model count and latency.
- **Auto-update** — `electron-updater` checks GitHub Releases (`gemini-mux-public`); Settings →
  Update shows status with *Check update* / *Install & restart*.
- **Tray** — live tooltip + menu: gateway/account status lines, Open, Playground, Settings,
  Pause/Resume gateway, Quit.
- **UI**: account sidebar + engine status, **Console** (state-aware home: status strip, quick
  start checklist that flips to ✓ when done, curl example), **Playground** (multi-turn chat
  history + system prompt + live streaming + image attachments), **Panel** (up to 4 accounts,
  answers stream in one by one + judge), **Group Room** (up to 6 accounts, 1–4 rounds, live per
  turn), **Settings** (gateway port, autostart, temporary chat, Discord alerts, update, default
  model per account, API keys with scope + sparkline, vault export/import), **Search** `Ctrl+K`
  (jump to account / open a modal).
- **Stop mid-run** — **Stop** button in Playground / Panel / Group Room (`AbortController` per
  request → `run:cancel` IPC); partial output is kept ("Stopped").
- **Vault export/import** — passphrase-encrypted JSON (scrypt + AES-256-GCM): settings + API
  keys (secrets) + account list. Login sessions/cookies are **not** included. Import = merge
  (settings overwritten, missing keys/accounts added; keys verified by sha256).
- **Vision** (image attachments ≤4, resized to JPEG ≤1568 px) in Playground/Panel/Group Room —
  **but see the limitation note below**: image uploads to the `gemini-web2api` v1.5.0 engine are
  currently rejected upstream (`BardErrorInfo [1003]`).
- **MCP server** (`mcp/geminimux-mcp.mjs`) — stdio, zero-dependency: `gemini_ask` &
  `gemini_panel`.
- **Tray** (click to show/hide, Quit menu), Windows autostart, single-instance lock.
- **NSIS installer** (`npm run dist`) — engine sidecar bundled under `resources/engine`.

## Architecture

```
src/main/            Electron main
  vault.ts           vault.json (accounts, encrypted API keys, settings, stats) + safeStorage
  session.ts         probeLogin (ses.fetch with credentials include) + cookie JSON import
  engine.ts          EngineManager: one gemini-web2api sidecar per account (port 18081+), writes cookie.json,
                     re-syncs cookies while idle when 1PSIDTS rotates (60 s throttle)
  views.ts           AccountViews: one WebContentsView per account, bounds, overlay, reload, navigate
  gateway.ts         HTTP gateway (auth, rate limit, routing/failover, streaming relay, panel, group)
                     + chatStream (SSE for Playground) + event callbacks for panel/group
  core.ts            pure logic (cookie filter, rate limit, prompt builders, sseContentDeltas, models,
                     hourly stats, key scope + model resolution)
  alerts.ts          Discord webhook alerter (per-kind cooldown)
  vaultfile.ts       encrypted vault export/import (scrypt + AES-256-GCM)
  index.ts           window, IPC, tray, autostart, reconcile tick, cookie watch, logout notification,
                     auto-update wiring
src/preload/         contextBridge -> window.geminimux (invoke + onPlayEvent/onPanelEvent/onGroupEvent)
src/renderer/        React UI (Sidebar, TopBar, Modal, ImagePicker, QuickSwitcher, Playground/Panel/Group/Settings/AddAccount…)
src/shared/          types, api, models (model catalog + DEFAULT_MODEL = gemini-4-argon)
mcp/                 geminimux-mcp.mjs (stdio MCP bridge: gemini_ask, gemini_panel)
resources/engine/    gemini-web2api.exe (Go, MIT) + LICENSE
tests/               unit.test.mjs (9 core+vaultfile tests) · mcp.test.mjs (7 checks) · e2e.mjs (24 live CDP checks)
.github/workflows/   ci.yml (typecheck+test+build) · build-installer.yml (NSIS, release on tag v*)
```

Data dir: `%APPDATA%\GeminiMux` (override: `GEMINIMUX_DATA_DIR` — when set, Electron's `userData`
moves too, so tests/demos are fully isolated). Contents:
`vault.json`, `engines\<accountId>\{config.json,cookie.json,engine.log}`.
**`cookie.json` is that account's Google session — never share it.**

## Run

```bash
npm install
# if npm blocks electron's postinstall: node node_modules/electron/install.js
npm run dev        # dev (electron-vite)
npm run build      # bundle to out/
npm start          # preview the build
npm run dist       # NSIS installer -> dist/GeminiMux-Setup-0.3.0.exe
```

## Usage

1. **Add Account** → enter a name → *Create account & open login window* → sign in to Google in
   that window. (Or use the **Import cookie JSON** tab.) Once logged in, status turns Online and
   the engine starts (`Engine :18081` in the top bar). If an account logs out: you get a
   notification → click the account → **Log in again**.
2. **Settings → Gateway API keys** → *Create new key* → copy the `gm_…`.
3. Point any OpenAI-compatible client at `http://127.0.0.1:8791/v1`:

```python
from openai import OpenAI
client = OpenAI(base_url="http://127.0.0.1:8791/v1", api_key="gm_...")
r = client.chat.completions.create(model="gemini-4-argon", messages=[{"role": "user", "content": "hi"}])
print(r.choices[0].message.content)
```

```bash
curl http://127.0.0.1:8791/v1/models -H "Authorization: Bearer gm_..."
curl http://127.0.0.1:8791/v1/chat/completions -H "Authorization: Bearer gm_..." -H "Content-Type: application/json" \
  -d '{"model":"gemini-4-argon","messages":[{"role":"user","content":"hi"}]}'
```

Panel & Group Room are also available over HTTP:

```bash
curl http://127.0.0.1:8791/v1/panel -H "Authorization: Bearer gm_..." -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Explain REST vs GraphQL briefly"}],"accounts":["Akun 1"],"judge":true}'

curl http://127.0.0.1:8791/v1/groupchat -H "Authorization: Bearer gm_..." -H "Content-Type: application/json" \
  -d '{"topic":"Best web framework for beginners?","accounts":["Akun 1"],"rounds":2,"summarize":true}'
```

Sending images (vision) over the API — use OpenAI-style content parts:

```json
{"model":"gemini-4-argon","messages":[{"role":"user","content":[
  {"type":"text","text":"What is in this image?"},
  {"type":"image_url","image_url":{"url":"data:image/jpeg;base64,..."}}
]}]}
```

Models: `gemini-4-argon` (default, Pro), `gemini-4-neon`, `gemini-4-carbon` (Ultra),
`gemini-3.1-pro`, `gemini-helium`, `gemini-flash-lite`, `gemini-3.5-flash-thinking`, `gemini-auto`.
Free accounts are routed automatically to the free-tier model. Note: `gemini-auto` can hang
(>100 s) — that's why the default is `gemini-4-argon` and the gateway enforces timeouts
(75 s non-stream / 120 s HTTP chat → failover or a clear error).

## MCP server (stdio)

`mcp/geminimux-mcp.mjs` exposes two tools:

- `gemini_ask { prompt, system?, model?, images? }` → `/v1/chat/completions` (one account from the pool).
- `gemini_panel { prompt, system?, accounts?, judge?, model? }` → `/v1/panel` (best-of-N + judge).

Env: `GEMINIMUX_KEY` (required), `GEMINIMUX_URL` (default `http://127.0.0.1:8791/v1`),
`GEMINIMUX_MODEL` (default `gemini-4-argon`).

Example MCP client config (Claude Desktop / Cursor / any MCP-capable client):

```json
{
  "mcpServers": {
    "geminimux": {
      "command": "node",
      "args": ["path/to/gemini-mux/mcp/geminimux-mcp.mjs"],
      "env": { "GEMINIMUX_KEY": "gm_...", "GEMINIMUX_URL": "http://127.0.0.1:8791/v1" }
    }
  }
}
```

Manual test: `npm run mcp` (line-delimited JSON-RPC over stdin/stdout).

## Security & limitations

- This is **unofficial** (reverse-engineered Gemini web endpoints): it can break whenever Google
  changes anything, and it sits in a ToS grey area. Don't hammer it with heavy/parallel load.
- Flip an account's **API** toggle to take it out of the pool (e.g. an account you want to keep
  personal).
- Gateway chats use the engine's `session_enabled` → conversations show up in Gemini web history
  (unless the **temporary chat** toggle in Settings is on).
- Panel / Group Room = multiple real requests to those accounts (Panel: 1 request per account +
  1 judge; Group Room: accounts × rounds + 1 summary).
- Imported static cookies go stale quickly (`1PSIDTS` rotates); accounts logged in directly in
  the app window last longest.
- **Vision is not working yet**: as of Dec 24 2026, sending images to the `gemini-web2api` v1.5.0
  sidecar is always rejected upstream with `BardErrorInfo [1003]` (tried argon / helium / 3.1-pro
  / neon; text-only works fine). The attachment UI and `image_url` data-URL format are ready —
  once the engine/upstream is fixed it should work without app changes.
- The Discord webhook URL is stored in `vault.json` (plain) — treat it like a secret; anyone
  with the URL can post to that channel.
- Auto-update works only in the packaged installer build and pulls releases from the public
  repo `kenxyzt/gemini-mux-public` (first install after 0.4.0 must be manual).
- Not there yet (see `docs/ROADMAP.md`): full auto re-login, per-account quotas, MCP over
  SSE/HTTP, light theme (dark-only app).

## Tests

- `npm test` — 13 unit tests for `core.ts` (stats, hourly series, scope, model resolution,
  models filter) + `vaultfile.ts` (encrypt/decrypt, export/import) + `alerts.ts` (webhook POST,
  cooldown) + 7 MCP protocol checks (`tests/mcp.test.mjs`).
- `npm run test:e2e` — 32 live checks: launch app (temp data dir + own gateway port), cookie
  import, healthy engine, non-stream chat + SSE, usage, Playground streaming over IPC,
  **cancelRun** mid-flight, MCP `gemini_ask` through the gateway, Panel via UI (including judge),
  Group Room, 429 rate limit, per-key scope enforcement (403 endpoint/model + filtered
  `/v1/models`), Logs modal (inspector + engine log), Settings (new sections + sparkline),
  `testGateway`, Quick Switcher, per-account default model, screenshots to `tests/e2e-shots/`.
  Requires `E2E_COOKIE_JSON` pointing to a cookie JSON export of the test account (fresh cookie
  — refresh first if stale); optional `E2E_EMAIL` asserts the detected account email.
- `npm run test:packaged` — smoke test for `dist/win-unpacked/GeminiMux.exe`.
- GitHub Actions: `ci.yml` (typecheck + test + build) & `build-installer.yml` (NSIS + latest.yml
  + blockmap; release on tag `v*`).

## Credits

- Engine: [ikhsan3adi/gemini-web2api](https://github.com/ikhsan3adi/gemini-web2api) (MIT).
- Design direction: see [`DESIGN.md`](DESIGN.md).
