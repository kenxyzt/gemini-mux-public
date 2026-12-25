# Roadmap GeminiMux

## v0.6.0 — Arena, tool calling, scale & remote

Test status: `npm test` 25 unit + 9 MCP pass · `npm run test:e2e` **50/50 pass** (live) ·
`test:packaged` pass · `npm run dist` → `GeminiMux-Setup-0.6.0.exe`.

### A. Model Arena + local Elo
- [x] Duel 2 model (prompt sama, paralel, model persis tanpa fallback) + juri JSON
      (`buildArenaJudgePrompt`, `parseJudgeWinner` JSON + regex fallback)
- [x] `applyElo` / `eloUpdate` (K=24, start 1500; W/L/D, matches) disimpan di `vault.json` → `arena`
- [x] Keputusan manual (A / B / seri) buat match yang belum diputus (`arenaDecide`)
- [x] `ArenaModal`: pilih model A/B/juri, hasil + juri markdown, leaderboard Elo, duel terakhir

### B. Tool / function calling
- [x] Shim prompt: `normalizeTools` (OpenAI + Anthropic), `toolsInstruction` (directive ditempel di
      pesan user terakhir — system prompt doang gak nurut sama model web), `withToolsDirective`
      (termasuk mode `afterToolResult`)
- [x] `parseToolCalls` (fence / JSON biasa / arguments string / multi-call), `openAIToolHistory`
- [x] Response builder: `openaiToolResponse`, `openaiSse` (teks / tool_calls), `openaiTextResponse`,
      `anthropicToolResponse`, `anthropicToolSse` (`input_json_delta`), `anthropicToChat` dukung
      `tool_use` / `tool_result`
- [x] Forced call retry (`toolsRetryText`) kalau model balas teks biasa; payload ke engine dibersihin
      (jangan kirim `tools`/`tool_choice` asing — bikin model nolak)
- [ ] Native tools di `/v1/responses` & multi-turn tool loop otomatis di dalam gateway (sekarang
      client yang eksekusi tool, gateway cuma bolak-balik format)

### C. Skala & remote
- [x] **Bind host** `127.0.0.1` / `0.0.0.0` (Setting + restart gateway; auth API key tetap)
- [x] **Queue per akun** (slot max 2/engine, waiter abortable) + `queue` di `/metrics`
- [x] **Response cache** (`cacheTtlSec`, LRU 64, `x-geminimux-cache: hit`) + `cache` di `/metrics`
- [x] **Live tail engine.log** di Logs modal (polling 1.5 dtk selama Live nyala)

### D. Lain-lain
- [x] Settings: bind-host select, cache TTL, tema, webhook terenkripsi (dari 0.5.0)
- [ ] Vision workaround (masih `BardErrorInfo [1003]` di engine v1.5.0 — belum diakalin)
- [ ] App PIN lock, code signing (sertifikat), e2e vault dialog

## v0.5.0 — model intelligence, Anthropic/Responses compat, UI polish, reliability

Test status: `npm test` 20 unit + 9 MCP pass · `npm run test:e2e` **43/43 pass** (live) ·
`test:packaged` pass · `npm run dist` → `GeminiMux-Setup-0.5.0.exe`.

### A. Model intelligence & routing
- [x] **Dynamic roster per account** — `EngineManager.fetchRoster()` reads `/v1/models` after
      start; ids stored on `StoredAccount.models`; `GET /v1/models` + UI pickers use the roster;
      `rosterCanonical()` filters aliases; `assertModelKnown()` → 400 `model_not_found`
- [x] **Default model → `gemini-4-neon`**; catalog re-ranked per AA Index v5.0.1 (Neon 61 >
      Carbon 59–60 > Helium 55 > Argon 50); descriptions updated
- [x] **Fallback chain** — `modelChain()`: primary → `gemini-4-neon → gemini-4-carbon →
      gemini-helium`, filtered by scope + roster; `gemini-auto` expands to Helium → Neon → Carbon;
      60 s per-model timeout (was 120 s flat)
- [x] **Error-type cooldowns** — timeout 45 s, 429 60 s, 5xx 20 s, network 15 s
- [x] **Account pinning** — `X-GeminiMux-Account` header (chat, messages, responses, panel, group)
- [x] **Account tier & roster count** — `accountTierFromRoster()` shown in sidebar / Settings

### B. API compatibility & integrations
- [x] **Anthropic `/v1/messages`** — `x-api-key` auth, system blocks, image blocks, non-stream JSON
      and SSE (`message_start`, `content_block_delta`, `message_delta`, `message_stop`)
- [x] **OpenAI `/v1/responses`** — string/array input, `instructions`, non-stream + SSE events
- [x] **JSON mode** — `response_format` json_object / json_schema
- [x] **`GET /metrics`** — JSON monitoring snapshot
- [x] **MCP** — `gemini_groupchat`, `gemini_models`, `gemini_logs` added (5 tools total)

### C. UI/UX & observability
- [x] **Markdown rendering** (Playground, Panel, Group Room) with copy buttons + external links
- [x] **Playground history + prompt library** persisted in localStorage
- [x] **Logs live push**, search filter, stats (success %, avg, p95), breakdown per account/model,
      JSON/CSV export
- [x] **Key scope editor + rotate** for existing keys
- [x] **Light theme "Paper"** with measured contrast (all pairs ≥ 4.5)
- [x] Account tier pill + model count in sidebar

### D. Reliability & security
- [x] **Engine watchdog** with exponential backoff (5 s → 120 s) + `app.log` (1 MB rotate) and
      crash handlers
- [x] **Encrypted Discord webhook** (safeStorage) — excluded from vault export
- [ ] Code signing — needs a certificate (kept as a manual step)
- [ ] App PIN lock — deferred (safeStorage webhook hardening shipped instead)

## v0.4.0 — observability, key scopes, Discord alerts, multi-turn Playground, auto-update

Test status: `npm test` 13 unit + 7 MCP pass · `npm run test:e2e` **32/32 pass** (live) ·
`test:packaged` pass · `npm run dist` → `GeminiMux-Setup-0.4.0.exe`.

### New in v0.4.0
- [x] **Request inspector** — gateway keeps a 100-entry ring buffer (endpoint, key, model,
      account, ms, status, stream flag, error); `GET /v1/logs` + **Logs** modal in the UI
- [x] **Engine log viewer** — tail `engine.log` per account in the Logs modal, plus roster
      summary parsed from the `Discovered …` line
- [x] **24-hour usage sparkline** — hourly buckets stored in `KeyStat.hours` (pruned to 48 h);
      `hourlySeries()` feeds a small bar chart per key in Settings
- [x] **Per-key scope** — models / accounts / endpoints (`chat`, `panel`, `group`);
      403 `model_not_allowed` / `endpoint_not_allowed`; `/v1/models` filtered by scope
- [x] **Per-account default model** — `defaultModel` on accounts; used when a request omits the
      model (API auto, Playground Auto, Panel/Group); Settings picker per account
- [x] **Discord webhook alerts** — logout, 80% hourly limit, limit hit, engine died / failed
      start, gateway start failure; test button; webhook stored in vault settings
- [x] **Playground multi-turn** — chat history (user/assistant turns), optional system prompt,
      streaming + image attachments on the new message
- [x] **Test connection** — Settings → *Test koneksi* calls `/v1/models` with the first key
- [x] **Auto-update** — `electron-updater` (publish config → `kenxyzt/gemini-mux-public`),
      Settings → Update with status + check/install; CI now uploads `latest.yml` + blockmap
- [x] **Tray** — live tooltip/menu (gateway + accounts status, Open, Playground, Settings,
      Pause/Resume gateway, Quit)
- [x] **UI**: `color-scheme: dark` for native controls (checkboxes/selects render dark)
- [x] Tests: 4 new unit suites (stats hours, scope/resolveModel, modelsPayload filter, alerts
      webhook via local HTTP server) + 8 new e2e checks (scope 403s, Logs modal, Settings,
      testGateway, Quick Switcher, default model)
- [x] **Repo presentation** — banner, sanitized demo screenshots (`tests/docs-shots.mjs`),
      architecture diagram, badges, `LICENSE`, `CHANGELOG.md`, GitHub topics, README rewrite

## v0.3.0 — "Workbench" UI redesign + stop run, quick switcher, vault, MCP panel

Test status: `npm test` 9 unit + 7 MCP pass · `npm run test:e2e` **24/24 pass** (live) ·
`test:packaged` pass · `npm run dist` → `GeminiMux-Setup-0.3.0.exe`.

### New in v0.3.0
- [x] **Anti-AI-slop UI redesign** — `DESIGN.md` "Workbench" direction: warm graphite palette +
  signal orange (not indigo/violet), no gradient/glow/blur, uppercase mono labels, 3–6px radii.
  Home screen is now an operational **Console**: status strip, state-aware quick-start checklist
  (✓ when done), curl example + copy buttons (the copy-key button only appears when a key
  exists). Modals, result cards, toasts, image picker all restyled with the same tokens.
- [x] **Stop mid-run** — `AbortController` per `requestId` (`runAborts` in main, `run:cancel`
  IPC); **Stop** button in Playground/Panel/Group Room; partial output is kept (Playground:
  partial `text` + "Stopped" status; Panel/Group: answers already completed).
- [x] **Quick switcher `Ctrl+K`** — search & jump to an account or open Playground/Panel/Group
  Room/Settings/Add Account (arrow keys ↑↓ + Enter).
- [x] **Vault export/import** — AES-256-GCM + scrypt passphrase; contents: settings, API keys
  (plain inside the encrypted file, hash verified on import), account list without
  sessions/cookies. Import merge: settings overwritten, new keys/accounts added (no duplicates).
- [x] **MCP `gemini_panel`** — best-of-N via MCP; per-account output + judge.
- [x] **Image attachments in Group Room** — `group(images?)` injects image_url into every turn.
- [x] Tests: vaultfile unit tests (roundtrip + export/import + reject wrong hash), MCP 2 tools,
  e2e `cancelRun` check.
- [x] Known limitation: engine v1.5.0 rejects image uploads upstream (`BardErrorInfo [1003]`) —
  see README; UI is ready, waiting on engine/upstream.

## v0.2.0 — streaming, vision, cookie resilience, MCP, CI

Test status: `npm test` 7 unit + 6 MCP pass · `npm run test:e2e` **23/23 pass** (live, temp data
dir, gateway port 18791) · `test:packaged` pass · `npm run dist` → `GeminiMux-Setup-0.2.0.exe`.

### New in v0.2.0
- [x] **Playground streaming** — `Gateway.chatStream` (sidecar SSE → `sseContentDeltas` in core →
  `play:event` delta) + UI renders the answer live with a caret
- [x] **Live Panel** — each account's answer appears as soon as it finishes (`panel:event`
  answer/judge)
- [x] **Live Group Room** — each turn appears immediately (`group:event` turn/final)
- [x] **Vision / image attachments** in Playground & Panel (max 4, JPEG resize ≤1568 px,
  data URL → `image_url`), `ImagePicker` component — UI works; **upload to engine is rejected
  upstream with 1003** (see v0.3.0 note)
- [x] **Logout detection + Windows notification** (`Notification`) + **Log in again** button in
  TopBar
- [x] **Proactive cookie resync** — `session.cookies 'changed'` (1PSIDTS) → EngineManager
  refresh while gateway is idle (60 s throttle); gateway has an `isIdle()` counter
- [x] **Temporary chat toggle** in Settings (engine config `temporary_chats`, restarts all engines)
- [x] **Stdio MCP server** `mcp/geminimux-mcp.mjs` — tool `gemini_ask {prompt, system?, model?,
  images?}`; `tests/mcp.test.mjs` 6 checks; e2e check (MCP `gemini_ask` → `MCP-OK`)
- [x] **GitHub Actions CI** (`.github/workflows/ci.yml`: typecheck + test + build) &
  **Build Installer** (`.github/workflows/build-installer.yml`: NSIS, artifact upload, release
  on tag `v*`)
- [x] **GitHub repo** with CI + Build Installer workflows (branch `main`, private)
- [x] Data-dir isolation: `GEMINIMUX_DATA_DIR` now also moves Electron `userData`
  (single-instance lock & cache safe for parallel tests alongside the real app)
- [x] Engine port starts from a random base (18081–18380) to avoid multi-instance collisions

## v0.1.0 — foundation (done)

- [x] Electron + React + TS scaffold (`electron-vite`), PNG+ICO icons, single-instance lock, tray,
  autostart
- [x] `vault.json` in `%APPDATA%\GeminiMux` + `GEMINIMUX_DATA_DIR` override
- [x] Gateway API keys `gm_…` (sha256 hash + `safeStorage` secret) + per-hour & per-day limits +
  429 + `Retry-After`
- [x] Static model catalog (`src/shared/models.ts`), default `gemini-4-argon`
- [x] Accounts: `WebContentsView` per account (`persist:gemini-<id>`), `probeLogin` via
  `ses.fetch(credentials:'include')`, cookie JSON import, account deletion, `allowApi` toggle
- [x] `EngineManager`: one `gemini-web2api.exe` sidecar per account, cookie export from Electron
  session, health check, refresh + retry on upstream 401
- [x] Gateway `127.0.0.1:8791/v1`: `/v1/models`, `/v1/chat/completions` (JSON + SSE), `/v1/panel`,
  `/v1/groupchat`, `/v1/usage`, `/healthz`; round-robin + 3-account failover + cooldown
- [x] UI: Sidebar, TopBar, Hub, Add Account/Playground/Panel/Group Room/Settings modals, toasts,
  overlay
- [x] `npm run dist` → `dist\GeminiMux-Setup-0.1.0.exe`; packaged app smoke test

## Deliberately not done yet (next candidates)

- [ ] **Full auto re-login** — currently only logout detection + notification + manual Log in
      again button
- [ ] **Per-account quota from the web page** — tier is currently inferred from the roster
      (carbon → ultra, neon/argon → pro); real quota numbers still unread
- [ ] **Working vision** — wait for `gemini-web2api` upload fix (1003); watch for new engine
      releases
- [ ] **MCP over HTTP/SSE** (currently stdio); maybe `gemini_groupchat` tool
- [ ] **Code signing** installer (fewer SmartScreen warnings)
- [ ] **E2E UI**: vault export/import (native dialogs need stubs), Playground multi-turn modal
- [ ] **Live log push for engine.log** (request inspector is live; engine tail still pull)

## Architecture decisions

- **Engine = Go sidecar per account, not a TS reimplementation of the Gemini protocol.** The
  protocol (batchexecute, BL, XSRF, model routing, tool-call emulation) is already proven in
  `gemini-web2api`; Electron focuses on accounts/sessions/gateway/UI. If ever needed, the engine
  can be swapped for a TS transport without changing the `gateway.ts` contract.
- **Cookies sync from the Electron session** (`session.cookies`), not decrypted from a browser DB.
- **`gemini-auto` avoided as default** — observed: non-stream requests sometimes hang >100 s;
  `gemini-4-argon` is consistently 3–9 s.
- **Tests/e2e always use a temp `GEMINIMUX_DATA_DIR` + their own gateway port** (default 18791)
  so they can safely run alongside a real installed instance (`%APPDATA%\GeminiMux`, port 8791).
