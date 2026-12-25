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

**GeminiMux** turns your logged-in **Gemini web** accounts into one local **OpenAI/Anthropic-compatible
API** — pooled across accounts, with streaming, model fallback, best-of-N panels, multi-account
group chats, an MCP server, request logs, Discord alerts and auto-update. No Google API key needed.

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
- **OpenAI- & Anthropic-compatible gateway** at `http://127.0.0.1:8791/v1` — `/chat/completions`
  (JSON + SSE), `/messages` (Anthropic Messages API, so Claude Code-style clients work),
  `/responses` (OpenAI Responses API), best-of-N **Panel**, multi-account **Group Room**, usage,
  logs, `/metrics`. JSON mode via `response_format` (`json_object` / `json_schema`).
- **Dynamic model roster** — reads each account's engine `/v1/models` (ids + descriptions, aliases
  like `gemini-4-hydrogen` → `gemini-helium` filtered out); `GET /v1/models` and every UI picker
  reflect what the accounts can actually run, and unknown models get an instant 400
  `model_not_found` instead of a hang.
- **Model fallback chain** — if the requested model times out (60 s per model) or errors, the
  gateway retries `gemini-4-neon → gemini-4-carbon → gemini-helium` (filtered by key scope and the
  account roster); `gemini-auto` escalates Helium → Neon → Carbon. Account cooldowns scale with the
  failure type (timeout 45 s, 429 60 s, 5xx 20 s). Default model is now **gemini-4-neon**.
- **Account pinning** — send `X-GeminiMux-Account: <label|id>` to force one account (chat, messages,
  responses, panel, groupchat); unknown pins get 400 `account_not_found`.
- **Tool / function calling (prompt shim)** — OpenAI `tools` + `tool_choice` (`auto` / forced
  function / `none`) on `/chat/completions`, and Anthropic `tools` + `tool_choice` on `/messages`.
  The gateway frames a strict tool-call directive, parses `{"tool_calls":[...]}` from the model,
  returns standard `tool_calls` (OpenAI) or `tool_use` blocks (Anthropic), converts `role:"tool"`
  / `tool_result` history back into the prompt, and retries once when a forced call comes back as
  plain text. Streaming requests with tools get synthesized SSE chunks (`tool_calls` /
  `input_json_delta`). No native function-calling upstream — this is an emulation layer.
- **Arena + local Elo** — duel two models on the same prompt (e.g. Neon vs Helium), a judge model
  returns `{"winner":"A"|"B"|"draw","scoreA":…,"scoreB":…}` (parsed to JSON, regex fallback), Elo
  (K=24, start 1500) is stored in `vault.json` (`arena.ratings`), manual "pilih pemenang" fallback
  when the judge is ambiguous, leaderboard + last duels in the Arena modal.
- **Scale & remote** — **bind host** setting (`127.0.0.1` default, `0.0.0.0` for LAN/Tailscale;
  key auth stays on), **per-account request queue** (max 2 in flight per engine — engine capacity
  is 2; waiters are aborted on cancel), optional **response cache** for identical non-stream chat
  requests (`cacheTtlSec`, default 0/off; `x-geminimux-cache: hit`), `/metrics` now reports queue
  depth + cache entries.
- **API keys with control** — `gm_…` keys, per-hour / per-day limits (429 + `Retry-After`), and
  **scope**: restrict a key to specific models, accounts and endpoints (`chat`, `panel`, `group`).
  Edit label/limits/scope and **rotate** keys from Settings (old secret dies instantly).
- **Per-account default model** — used whenever a request doesn't name a model.
- **Observability** — **Logs** modal with a live (pushed) 100-entry request inspector, search
  filter, stats (requests, success %, avg, p95, per-account & per-model breakdown), JSON/CSV
  export, and the `engine.log` tail per account; 24-hour usage sparkline per key; `GET /metrics`
  JSON (uptime, pool, cooldowns, per-endpoint/model/account stats, memory).
- **Reliability** — engine watchdog with exponential backoff (5 s → 120 s) and recovery logging,
  error-type cooldowns, rotating `%APPDATA%\GeminiMux\app.log` (1 MB, plus crash handlers),
  live-tail `engine.log` in the Logs modal (1.5 s polling while **Live** is on).
- **Discord webhook alerts** — account logout, key at 80 % hourly limit, rate-limit hit, engine
  died / failed to start, gateway start failure. The webhook URL is now stored encrypted
  (Windows `safeStorage`) and never exported with the vault.
- **MCP server (stdio)** — zero-dependency bridge with `gemini_ask`, `gemini_panel`,
  `gemini_groupchat`, `gemini_models` and `gemini_logs` tools.
- **Vault export/import** — passphrase-encrypted (scrypt + AES-256-GCM) backup of settings, keys and
  the account list. Login sessions/cookies are never exported.
- **Auto-update** — `electron-updater` checks GitHub Releases; status + one-click install in
  Settings. First install is the NSIS installer, afterwards updates come in-app.
- **Workbench UI** — dark console aesthetic (warm graphite + signal orange, mono labels, no
  gradients) plus a measured **Paper light theme** (Settings → Tema; all text pairs ≥ 4.5 contrast),
  quick switcher `Ctrl+K`, **markdown rendering** (code blocks with copy button, lists, links) in
  Playground/Panel/Group, persistent Playground history + prompt library (saved on-device),
  account tier & roster count in the sidebar, Stop buttons, live tray menu, temporary-chat toggle.
  `DESIGN.md` has the full token spec for both themes.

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
| `GET` | `/models` | model list from the live account roster (filtered by key scope) |
| `POST` | `/chat/completions` | chat completion, JSON or SSE (`"stream": true`), `response_format` JSON mode, model fallback |
| `POST` | `/messages` | **Anthropic Messages API** (`x-api-key`, non-stream + SSE events, `tools`/`tool_use`) |
| `POST` | `/responses` | **OpenAI Responses API** (non-stream + SSE events; no tools yet) |
| `POST` | `/panel` | best-of-N: one prompt → up to 4 accounts + judge |
| `POST` | `/groupchat` | multi-account discussion (rounds) + summary |
| `GET` | `/usage` | per-key limits and pool status |
| `GET` | `/logs` | last 100 gateway requests |
| `GET` | `/metrics` (no `/v1`) | JSON health/metrics: uptime, pool, cooldowns, queue depth, cache entries, stats per endpoint/model/account |

Optional header on any request: `X-GeminiMux-Account: <label|id>` to pin one account.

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

**Models** (ranking by Artificial Analysis Index v5.0.1, Dec 2026): **`gemini-4-neon`** (default,
AA 61 — best overall & coding agent), `gemini-4-carbon` (AA 59–60 — long-context / deep agentic),
`gemini-helium` (AA 55 — fast & cheap, formerly Hydrogen), `gemini-4-argon` (AA 50 — first-gen
frontier), `gemini-3.1-pro`, `gemini-3.5-flash-thinking`, `gemini-flash-lite`, `gemini-auto`.
`GET /v1/models` lists what your accounts' rosters actually expose (legacy `3.6/3.7/3.8-flash` are
served by Helium). Per-model timeout is 60 s, then the fallback chain takes over; accounts cool down
45 s after a timeout, 60 s after a 429, 20 s after a 5xx.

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
- `gemini_groupchat { topic, accounts?, rounds?, summarize?, model? }` → `/v1/groupchat`.
- `gemini_models {}` → `/v1/models` (roster + descriptions).
- `gemini_logs {}` → `/v1/logs` (recent gateway requests).

Env: `GEMINIMUX_KEY` (required), `GEMINIMUX_URL` (default `http://127.0.0.1:8791/v1`),
`GEMINIMUX_MODEL` (default `gemini-4-neon`). Manual test: `npm run mcp`.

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
- **Gateway** — auth, rate limit, scope checks, account pinning, model validation + fallback chain,
  cooldowns, OpenAI/Anthropic/Responses adapters, SSE relay, request inspector, `/metrics`.
- **EngineManager** — one `gemini-web2api` sidecar per account (loopback ports 18081+), health
  checks, roster fetch (`/v1/models`), cookie resync while idle, log tailing, watchdog backoff.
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
  code-signed installer, app PIN lock. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Tests

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript, strict |
| `npm test` | 25 unit tests (`core`: stats, scope, model chain, roster, Anthropic/Responses conversion, JSON mode, CSV, Elo/judge parse, tool-call parse & directive, tool history, tool response builders; `vaultfile`; `alerts`) + 9 MCP protocol checks |
| `npm run test:e2e` | 50 live checks over CDP: cookie import, engine health, chat + SSE, streaming, cancel, MCP, Panel UI, Group Room, rate limit, key scope 403s, dynamic roster + model validation, account pinning, `/v1/messages`, `/v1/responses`, JSON mode, `/metrics`, key update/rotate, response cache, OpenAI & Anthropic tool calling (forced call + tool result), Arena + Elo, bind-host switch, Logs (live + stats), Settings, testGateway, quick switcher. Needs `E2E_COOKIE_JSON` (fresh cookie JSON export) |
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
