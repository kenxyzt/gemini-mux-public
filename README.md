<p align="center">
  <img src="docs/assets/banner.svg" alt="GeminiMux — multiple Gemini web accounts behind one OpenAI-compatible local gateway" width="100%">
</p>

<p align="center">
  <a href="https://github.com/kenxyzt/gemini-mux-public/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/kenxyzt/gemini-mux-public?style=flat-square&labelColor=15161a&color=ff6a3d"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-5fd08a?style=flat-square&labelColor=15161a"></a>
  <a href="https://github.com/kenxyzt/gemini-mux-public/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/kenxyzt/gemini-mux-public/ci.yml?style=flat-square&labelColor=15161a&label=ci"></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-2c2f36?style=flat-square&labelColor=15161a">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-45-2c2f36?style=flat-square&labelColor=15161a">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-stdio-ff6a3d?style=flat-square&labelColor=15161a">
</p>

**GeminiMux** turns your logged-in **Gemini web** accounts into one local **OpenAI-compatible API** —
pooled across accounts, with streaming, best-of-N panels, multi-account group chats, an MCP server,
request logs, Discord alerts and auto-update. No Google API key needed.

Each account gets its own isolated browser session (`WebContentsView`) and its own Go sidecar
([`gemini-web2api`](https://github.com/ikhsan3adi/gemini-web2api)); cookies sync straight from the
Electron session, so there's no browser-DB decryption or CDP hack.

> ⚠️ **Unofficial.** It drives the Gemini web app through reverse-engineered endpoints. It can break
> when Google changes things, and it sits in a ToS grey area — keep it local and don't hammer it.

## Screenshots

| Console — status strip, state-aware checklist, curl example | Panel — best-of-N across accounts + judge |
| --- | --- |
| ![Console](docs/assets/console.png) | ![Panel](docs/assets/panel.png) |
| **Logs** — request inspector + per-account engine log | **Settings** — API keys, scope, 24 h sparkline, vault |
| ![Logs](docs/assets/logs.png) | ![Settings](docs/assets/settings.png) |

## Features

- **Account pool** — isolated session per account, login in a normal Google window; email/status
  detected automatically; logout detection with a Windows notification + *Log in again* button.
  Round-robin pool with failover, 30 s cooldown on errors, automatic cookie refresh + engine restart
  on upstream 401, and proactive cookie resync when `1PSIDTS` rotates while idle.
- **OpenAI-compatible gateway** at `http://127.0.0.1:8791/v1` — chat (JSON + SSE streaming),
  best-of-N **Panel**, multi-account **Group Room**, usage, logs. Works with any OpenAI SDK client.
- **API keys with control** — `gm_…` keys, per-hour / per-day limits (429 + `Retry-After`), and
  **scope**: restrict a key to specific models, accounts and endpoints (`chat`, `panel`, `group`).
- **Per-account default model** — used whenever a request doesn't name a model.
- **Observability** — **Logs** modal with a 100-entry request inspector (time, endpoint, key, model,
  account, ms, status) and the `engine.log` tail per account; 24-hour usage sparkline per key.
- **Discord webhook alerts** — account logout, key at 80 % hourly limit, rate-limit hit, engine
  died / failed to start, gateway start failure.
- **MCP server (stdio)** — zero-dependency bridge with `gemini_ask` and `gemini_panel` tools.
- **Vault export/import** — passphrase-encrypted (scrypt + AES-256-GCM) backup of settings, keys and
  the account list. Login sessions/cookies are never exported.
- **Auto-update** — `electron-updater` checks GitHub Releases; status + one-click install in
  Settings. First install is the NSIS installer, afterwards updates come in-app.
- **Workbench UI** — dark console aesthetic (warm graphite + signal orange, mono labels, no
  gradients), quick switcher `Ctrl+K`, Playground with multi-turn chat, Stop buttons for running
  requests, live tray menu, temporary-chat toggle, `DESIGN.md` with the full token spec.

## Quick start

**Install (Windows 10/11):** download the latest `GeminiMux-Setup-*.exe` from
[Releases](https://github.com/kenxyzt/gemini-mux-public/releases/latest) and run it.

1. **Add Account** → name it → sign in to Google in the window that opens.
2. **Settings → Gateway API keys** → *Create new key* → copy the `gm_…` key.
3. Point any OpenAI-compatible client at `http://127.0.0.1:8791/v1`:

```python
from openai import OpenAI
client = OpenAI(base_url="http://127.0.0.1:8791/v1", api_key="gm_...")
r = client.chat.completions.create(model="gemini-4-argon", messages=[{"role": "user", "content": "hi"}])
print(r.choices[0].message.content)
```

**From source** (Node 24, Windows):

```bash
npm install
npm run build      # bundle to out/
npm start          # run the built app
npm run dist       # NSIS installer -> dist/GeminiMux-Setup-<version>.exe
```

## API

Base URL `http://127.0.0.1:8791/v1`, auth `Authorization: Bearer gm_…`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/models` | model list (filtered by key scope) |
| `POST` | `/chat/completions` | chat completion, JSON or SSE (`"stream": true`) |
| `POST` | `/panel` | best-of-N: one prompt → up to 4 accounts + judge |
| `POST` | `/groupchat` | multi-account discussion (rounds) + summary |
| `GET` | `/usage` | per-key limits and pool status |
| `GET` | `/logs` | last 100 gateway requests |

<details>
<summary><b>curl examples</b> (chat, panel, group chat)</summary>

```bash
curl http://127.0.0.1:8791/v1/chat/completions -H "Authorization: Bearer gm_..." -H "Content-Type: application/json" \
  -d '{"model":"gemini-4-argon","messages":[{"role":"user","content":"hi"}]}'

curl http://127.0.0.1:8791/v1/panel -H "Authorization: Bearer gm_..." -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"Explain REST vs GraphQL briefly"}],"accounts":["Akun 1"],"judge":true}'

curl http://127.0.0.1:8791/v1/groupchat -H "Authorization: Bearer gm_..." -H "Content-Type: application/json" \
  -d '{"topic":"Best web framework for beginners?","accounts":["Akun 1"],"rounds":2,"summarize":true}'
```

</details>

**Models:** `gemini-4-argon` (default, Pro), `gemini-4-neon`, `gemini-4-carbon` (Ultra),
`gemini-3.1-pro`, `gemini-helium`, `gemini-flash-lite`, `gemini-3.5-flash-thinking`, `gemini-auto`.
Free accounts are routed to the best model their tier allows. `gemini-auto` can hang (>100 s) — the
default is `gemini-4-argon`, and the gateway enforces timeouts (75 s non-stream / 120 s HTTP chat)
with failover.

**Key scope example** — create a key limited to one model and chat-only:

```jsonc
// Settings → API key gateway → Scope model: gemini-helium · Endpoint: chat
// Then out-of-scope calls get a clear 403:
{ "error": { "message": "model_not_allowed: model \"gemini-4-argon\" gak diizinkan buat key \"studio\"",
             "type": "model_not_allowed" } }
```

## MCP server (stdio)

`mcp/geminimux-mcp.mjs` exposes two tools:

- `gemini_ask { prompt, system?, model?, images? }` → `/v1/chat/completions` (one account from the pool).
- `gemini_panel { prompt, system?, accounts?, judge?, model? }` → `/v1/panel` (best-of-N + judge).

Env: `GEMINIMUX_KEY` (required), `GEMINIMUX_URL` (default `http://127.0.0.1:8791/v1`),
`GEMINIMUX_MODEL` (default `gemini-4-argon`). Manual test: `npm run mcp`.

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

## Architecture

![Architecture](docs/assets/architecture.svg)

- **Renderer (React)** — Console, Playground, Panel, Group Room, Logs, Settings, `Ctrl+K` switcher.
- **Gateway** — auth, rate limit, scope checks, failover pool, SSE relay, request inspector.
- **EngineManager** — one `gemini-web2api` sidecar per account (loopback ports 18081+), health
  checks, cookie resync while idle, log tailing.
- **Session · AccountViews** — `persist:gemini-<id>` partition + `WebContentsView` per account;
  login probe via `ses.fetch` with credentials; cookie export to the sidecar.
- **Vault** — `%APPDATA%\GeminiMux\vault.json` (accounts, encrypted API keys via `safeStorage`,
  settings, stats). `GEMINIMUX_DATA_DIR` overrides the data dir (and Electron `userData`).

Data dir layout: `vault.json`, `engines\<accountId>\{config.json,cookie.json,engine.log}`.
**`cookie.json` is that account's Google session — never share it.**

## Security & limitations

- This is **unofficial**; endpoints may break at any time. Use at your own risk, keep it on
  `127.0.0.1`, don't run heavy parallel load.
- Flip an account's **API** toggle to keep it out of the pool. Imported static cookies go stale
  quickly (`1PSIDTS` rotates); accounts logged in directly in the app window last longest.
- Gateway chats appear in Gemini web history unless **temporary chat** is enabled in Settings.
- Panel / Group Room = real requests: Panel is 1 request per account + 1 judge; Group Room is
  accounts × rounds + 1 summary.
- **Vision is not working yet**: as of Dec 24 2026, image uploads to the `gemini-web2api` v1.5.0
  sidecar are rejected upstream (`BardErrorInfo [1003]`; text-only works). The attachment UI and
  `image_url` data-URL format are ready for when the engine/upstream is fixed.
- The Discord webhook URL is stored in `vault.json` (plain) — treat it as a secret.
- Auto-update works only in the packaged installer build and pulls releases from this public repo
  (install 0.4.0 manually once; later updates arrive in-app).
- Not there yet: full auto re-login, per-account quotas from the web page, MCP over HTTP/SSE,
  light theme (dark-only app). See [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Tests

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript, strict |
| `npm test` | 13 unit tests (`core`, `vaultfile`, `alerts`) + 7 MCP protocol checks |
| `npm run test:e2e` | 32 live checks over CDP: cookie import, engine health, chat + SSE, streaming, cancel, MCP, Panel UI, Group Room, rate limit, key scope 403s, Logs, Settings, testGateway, quick switcher. Needs `E2E_COOKIE_JSON` (fresh cookie JSON export) |
| `npm run test:packaged` | smoke test of the packaged `GeminiMux.exe` |
| `node tests/docs-shots.mjs` | regenerates the README screenshots from the built renderer with demo data |

GitHub Actions: [`ci.yml`](.github/workflows/ci.yml) (typecheck + test + build) and
[`build-installer.yml`](.github/workflows/build-installer.yml) (NSIS + `latest.yml` + blockmap;
publishes a GitHub Release on `v*` tags).

## Roadmap & changelog

- [`docs/ROADMAP.md`](docs/ROADMAP.md) — what shipped in each version and what's next.
- [`CHANGELOG.md`](CHANGELOG.md) — release notes.
- [`DESIGN.md`](DESIGN.md) — the "Workbench" visual direction (palette, contrast numbers, anti-slop
  checklist).

## Credits

- Engine: [ikhsan3adi/gemini-web2api](https://github.com/ikhsan3adi/gemini-web2api) (MIT).
- UI/icons/fonts: [IBM Plex](https://github.com/IBM/plex) (OFL) via Fontsource.

## License

[MIT](LICENSE) © 2026 kenxyzt
