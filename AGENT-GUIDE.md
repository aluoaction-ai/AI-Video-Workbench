# AI Video Workbench — Agent Architecture & Maintenance Guide (`AGENT-GUIDE`)

> **Target Audience**: AI Coding Agents (Antigravity, Claude Code, Codex, GPT Audit Agents) and Automated Workflows inspecting, maintaining, or extending this repository.  
> **Version**: `1.0.1` | **Platform**: Windows x64 (`Electron 45` + `React 19` + `TypeScript` + `Vite 8`) | **Release & Update Repo**: `aluoaction-ai/AI-Video-Workbench` | **Release Page**: https://aluoaction-ai.github.io/AI-Video-Workbench/ | **Maintainer Contact**: `aluo0625@qq.com`

---

## 1. System Purpose & Core Architecture

**AI Video Workbench** is a local-first Electron desktop studio for AI short-drama video production (Seedance 2.5 / 2.5 Flash / 2.0 Fast, HappyWan / HappyWan Prime, Wan 3.0, Kling 4.0, etc.). It connects **DramaTV / Dramaly Canvas MCP**, **Codex CLI & Antigravity CLI** (plus a 14-provider / 4-protocol HTTP API center and Gemini web companion), and **local short-drama project & asset directories** into a single workflow.

Key architectural invariants:
- Keep billable video submissions behind explicit user interaction (and default confirmation dialog).
- Keep remote history browsing and agent-exposed MCP tools strictly read-only.
- Keep `建框连线` / `空白建框` (`submit: false`) verbatim, linking existing canvas media only without implicit uploads or auto-submitting generation.

### Four Core Subsystems

1. **Local Production Workspace**:
   - Strict `EPXX/资产/` folder watching, extensionless asset names, deterministic 7-role asset classification (`character | scene | prop | blocking | keyframe | voice | video`) with cross-episode manual role memory (`project.assetRoleMemory`).
   - Zero-quota master script splitting across episodes (`.txt`, `.md`, `.docx`) with single-episode override backup and adjacent episode bridges.
   - Local episode clip preview (`src/main/episode-clips.ts`) with folder-pattern learning (`project.clipPattern`).
2. **Multi-Provider LLM Prompting Center**:
   - **Local CLI Agents**: `Antigravity CLI` and `Codex CLI` supporting shared system-login subscription tracking (`kind: 'shared'`) as well as isolated Windows DPAPI-encrypted accounts (`src/main/account-vault.ts`), official quota window polling (`src/renderer/quota-deck.tsx`), model catalog refresh, and 1-click official API pairing.
   - **Multi-Protocol HTTP API Center** (`src/api-presets.ts` + `src/main/api-protocols.ts`): 14 mainstream & open-source provider presets across **4 protocols** (`openai`, `openai-responses`, `anthropic`, `gemini`).
   - **Safe Chrome Companion**: Direct `gemini-web` side-by-side browser companion.
3. **Multi-Tool Split Network Egress Monitor**:
   - Per-tool local HTTP proxy ports (`config.cliPorts`: `codex`, `antigravity`, `update`) without modifying the Windows system proxy.
   - `src/network.ts` + `src/main/network.ts` + `src/renderer/network-badge.tsx` inspect the Windows registry system proxy, optional local `IPExitStabilizer` (`app-exit-router`) status, and live HTTPS probes so creators can verify split egress without IP hopping.
4. **DramaTV / Dramaly MCP Canvas & Read-Only Web Companion**:
   - Native Streamable HTTP / SSE / stdio MCP client (`src/main/mcp.ts`, `src/main/mcp-oauth.ts`, `src/main/dramatv-mcp.ts`, `src/main/mcp-history.ts`, `src/main/codex-import.ts`).
   - Staged multi-source draft preparation (`src/main/staged-draft.ts`) for >5 multimodal references with read-back verification.
   - Read-only Windows UI Automation companion (`src/main/drama-web.ts`, `src/main/web-sync.ts`, `src/web-draft.ts`, `src/renderer/credit-preview.tsx`) for reading foreground Dramaly balance/quotes, syncing domestic/overseas routes on explicitly prepared drafts, and filling >10,000-character verbatim prompts without ever triggering generation.

### Architectural Principle: Zero-Quota Deterministic Routing
Never spend CLI/LLM tokens on deterministic tasks. The following MUST remain local code / direct MCP calls:
- Directory scanning, extensionless naming & flat asset filename classification (`projects.ts`, `episode-clips.ts`)
- Full-series script splitting (`content.ts: detectEpisodeRanges`)
- MCP config extraction from JSON/URL/command snippets (`mcp-config.ts`, `codex-import.ts`)
- Cloud-upload status matching, canvas permission checks, 4-layer deduplication/upload, model catalog queries, video status polling & preview streaming (`dramatv-mcp.ts`, `mcp-history.ts`, `remote-preview.ts`)
- Multi-tool network egress probing (`network.ts`) and read-only web quote inspection (`drama-web.ts`)

---

## 2. Source Code Map

```text
<repo-root>/
├── src/
│   ├── shared.ts                  # Canonical shared TS types (Config, Engine, EngineMode, Project, Segment, CanvasLink, CanvasRun, DramaPage, Appearance, WorkSpec)
│   ├── api-presets.ts             # 14 curated provider presets, 4-protocol catalog, smart URL normalizer (`resolveApiEndpoint`) & HTTPS validator (`validateApiBaseUrl`)
│   ├── network.ts                 # Multi-tool egress types (`MultiNetworkReport`, `ToolEgressEntry`) & IP masking
│   ├── remote.ts                  # RemoteRow / RemotePage / PreviewKind types
│   ├── theme.ts                   # 3 paired day/night skins (`dawn` / `forest` / `sand`) + WCAG 4.5:1 `validateSkin()`
│   ├── quota-window.ts            # Quota remaining % & reset window math
│   ├── video-copy.ts              # Multimodal prompt transmission copy builder & compact-copy helper (`promptLimit = 10000`)
│   ├── web-draft.ts               # Domestic/overseas web route helpers & quote/prompt verification (`verifyPrice`, `sameText`)
│   ├── main/
│   │   ├── main.ts                # Electron lifecycle, IPC registration (incl. allowlisted `api:openDocs`), BrowserWindow, tray/close behavior
│   │   ├── portable.ts            # Self-contained `portableRoot/data` layout, atomic writeJson/writeText, path containment (`managed`, `within`)
│   │   ├── config.ts              # `data/config.json` persistence, Windows DPAPI (`enc:v1:`) encryption for `engines[].key` & `cliKeys`, HTTPS validation
│   │   ├── api-protocols.ts       # Unified 4-protocol serializer, SSE/JSON parser, `<think>` splitter, bounded body reader (8 MiB), header sanitizer & secret redactor
│   │   ├── engines.ts             # One-shot `apiText`, `testEngine`, `discoverModels`, CLI exec
│   │   ├── agent-engine.ts        # Streaming `streamAgent` for all 4 HTTP protocols + Codex RPC/CLI + Antigravity ACP/CLI
│   │   ├── network.ts             # `networkClient(proxy)` + multi-tool split egress detection & optional stabilizer detection
│   │   ├── updates.ts             # `electron-updater` GitHub Releases updater (isolated `netSession` with proxy -> direct fallback, 6s startup check)
│   │   ├── release-info.ts        # GitHub Releases version comparator & pre-1.0 rollout filter
│   │   ├── projects.ts            # Project binding, strict EPXX/资产 scanning, extensionless names, 7 asset roles, cross-episode `assetRoleMemory`
│   │   ├── episode-clips.ts       # Local episode video discovery & learned folder-pattern rules (`clipPattern`)
│   │   ├── content.ts             # Master script splitter (`script:review`, `script:apply`), single-episode override, Skills
│   │   ├── dramatv-mcp.ts         # DramaTV MCP native adapter: 4-layer anti-dup upload, extensionless/fuzzy `syncCanvasBindings`, `videoDetail`, model sync, `arrange_canvas`, `groupByShot`
│   │   ├── staged-draft.ts        # Staged >5-source multimodal draft preparation & read-back verification
│   │   ├── drama-web.ts           # Read-only Windows UIA Dramaly balance/quote reader & prepared-draft route/long-prompt sync (never invokes Generate)
│   │   ├── web-sync.ts            # Prepared draft verification & retryable web sync coordinator
│   │   ├── production.ts          # Job execution (`canvas`, `batchCanvas`, `result`, `prompt`, `split`), strict anti-overwrite & model validation
│   │   ├── tasks.ts               # Multi-lane scheduler (`text: 3`, `canvas: 20`, `result: 8`), 180s canvas idle timeout, secret redaction
│   │   ├── mcp.ts                 # Streamable HTTP / SSE / stdio MCP transport, 150s call timeout
│   │   ├── mcp-oauth.ts           # OAuth 2.0 PKCE + localhost callback + DPAPI token storage (`data/mcp-oauth/`)
│   │   ├── mcp-config.ts          # Zero-quota local parser for pasted MCP JSON / URL / CLI commands
│   │   ├── codex-import.ts        # Read-only importer for `~/.codex/config.toml` MCP entries
│   │   ├── mcp-history.ts         # Read-only remote canvas browser (`history:*`), thumbnail tokens, `history:downloadMany`
│   │   ├── remote-preview.ts      # `workbench-media://remote/<token>` streaming proxy (Clash TUN compatible + ProxyAgent + Range support)
│   │   ├── assets.ts              # `workbench-media://` custom protocol handler (local/thumb/remote)
│   │   ├── account-vault.ts       # Windows DPAPI (`safeStorage`) CLI account vault (shared + isolated accounts)
│   │   └── tools.ts               # CLI detection, loginStatus, Node/Chrome/CLI maintenance
│   └── renderer/
│       ├── main.tsx               # Root App state, cloud-binding auto-sync, 3-pane video inspection linkage, confirmation modal
│       ├── project-ui.tsx         # Left pane: AssetLibrary (7 roles, cloud-uploaded icon, focus glow, lightbox) + ScriptReader
│       ├── production-ui.tsx      # Center Storyboard (`@` picker, verbatim/empty drafts, 20-seg batch submit) + Right Preview (web/local dual view, multi-select download)
│       ├── credit-preview.tsx     # Topbar balance & per-shot compact quote popover
│       ├── media-viewer.tsx       # Top-layer popup & fullscreen media viewer + zoomable image lightbox
│       ├── quota-deck.tsx         # Official Codex / Antigravity 5h & weekly quota dashboard
│       ├── prompt-mentions.tsx    # Inline `@[asset]` & `@AssetName` thumbnail chips + `@` quick asset picker
│       ├── network-badge.tsx      # Bottom-right multi-tool egress badge & popover with IP masking
│       ├── agent-pane.tsx         # Streaming prompt studio (CLI / 4-protocol APIs / `gemini-web`)
│       ├── connection-forms.tsx   # `EngineForm` (14 presets, 4 protocols, live URL preview) + `ServerForm`
│       ├── settings.tsx / settings-v2.tsx # Settings Center, PasteMcp, UpdatesPanel
│       ├── video-preset-bar.tsx / video-catalog.tsx # Dynamic canvas video model & preset bar
│       ├── theme-center.tsx       # 3 paired day/night themes, custom JSON themes, wallpaper & 60/120 FPS settings
│       ├── guide-modal.tsx        # 5-step interactive onboarding wizard
│       └── remote-history.tsx     # Read-only remote project/episode browser
├── scripts/
│   ├── bundle.mjs                 # esbuild bundler for main/preload/pdf-extract + icon.ico copy
│   ├── package.mjs                # electron-builder NSIS x64 installer + `latest.yml` builder
│   ├── verify-connection.mjs      # Connection, MCP config, theme, release-info & drama-web parser verification
│   ├── api-protocol-verify.mjs    # 4-protocol API + security verification suite
│   ├── defensive-regression.mjs   # Defensive MCP & production regression suite
│   └── smoke.mjs                  # Isolated Electron smoke test (`--connect-238`)
└── build/
    ├── icon.ico / icon.png        # App & installer icons
    └── workbench-installer.nsh    # Per-user NSIS script with data-preserving upgrade/uninstall
```

---

## 3. Multi-Protocol API Engine & Security Invariants

Any agent modifying `src/api-presets.ts`, `src/main/api-protocols.ts`, `src/main/config.ts`, `src/main/engines.ts`, or `src/main/agent-engine.ts` MUST run `node scripts/api-protocol-verify.mjs` and keep all checks passing:

1. **4 Supported Protocols** (`EngineMode`): `openai` (`/chat/completions`), `openai-responses` (`/responses`), `anthropic` (`/messages`), `gemini` (`/models/{model}:generateContent` & `:streamGenerateContent?alt=sse`).
2. **Smart URL Normalization (`resolveApiEndpoint`)**: Trailing `#` disables automatic path appending; accidental endpoint suffixes are stripped; custom versioned paths are preserved; bare origins append `/v1` (or `/v1beta` for Gemini).
3. **API Security Hardening**:
   - **Encryption at Rest**: `engines[].key` and `cliKeys` encrypted via Electron `safeStorage` (`enc:v1:<base64>`).
   - **HTTPS Remote Enforcement**: `validateApiBaseUrl()` rejects remote plaintext `http://` and embedded credentials; plaintext `http://` is only allowed for loopback (`127.0.0.1`, `localhost`, `::1`).
   - **Per-Engine Routing & Bounded Reads**: Independent `direct` / `proxy` routing, `8 MiB` response cap, header sanitization, secret redaction, and allowlisted `api:openDocs`.

---

## 4. DramaTV MCP & Defensive Invariants

Any agent modifying MCP, draft sync, or production code MUST run `node scripts/verify-connection.mjs` and `node scripts/defensive-regression.mjs`:

| Invariant | Enforcement Point |
| :--- | :--- |
| **Local vs Remote Delete Separation** | `result:flag('delete')` makes 0 remote calls; `dramatv:deleteNode` requires exact `remoteServerId + projectId + canvasId + nodeId` match. |
| **Verbatim Drafts & Existing Links Only** | `submit: false` drafts use exact user prompt text, never auto-upload local files, and never invoke Generate on the webpage (`drama-web.ts`). |
| **No Input-Media Harvesting on Failed Generations** | `inspectDramaTvGeneration()` checks failed status before reading output fields and never scans `inputs`. |
| **Zero Target-Window Overwrite & Read-Only Polling** | `assertNoTargetOverwrite()` rejects overwrite targets; `assertReadOnlyResultTool()` rejects write tools in polling paths. |
| **Pre-Billing Semantic Validation** | `validateDramaTvGenerationRequest()` validates `inputMode` counts, duplicate nodes, audio compatibility, and model allowlists before billable calls. |
| **Timeout Ordering** | `tasks.ts` `canvasIdleTimeout (180s)` MUST strictly exceed `mcp.ts` `callTool` timeout (`150s`). |
| **4-Layer Anti-Duplicate Asset Upload** | Single-flight Promise lock → local `contentHash` + live node verification → server extensionless/fuzzy `search_nodes` → content-based `idempotencyKey`. Over-5MB PNGs compressed in memory via `nativeImage.toJPEG(92)`. |
| **Concurrency Lanes** | `tasks.ts` separates `text: 3`, `canvas: 20`, `result: 8`. |
| **Remote Streaming Proxy Compatibility** | `remote-preview.ts` allows Clash/Mihomo TUN `198.18.0.0/15` while blocking private/link-local SSRF targets and honoring `config.proxy`. |

---

## 5. Build, Verification & Release Commands (Windows PowerShell 5.1)

```powershell
# 1. Install, Typecheck & Bundle
npm.cmd ci
npm.cmd run check
npm.cmd run build

# 2. Run automated verification suites (all isolated, no live billing)
node scripts/verify-connection.mjs
node scripts/api-protocol-verify.mjs
node scripts/defensive-regression.mjs
node scripts/smoke.mjs dev --connect-238

# 3. Build Windows NSIS x64 installer + latest.yml (zero user data bundled)
node scripts/package.mjs
```

---

## 6. Privacy & Packaging Checklist for Agents

Before cutting any public release:
- Confirm `scripts/package.mjs` ONLY packages `dist/**/*` and `package.json` (`data/` is NEVER bundled).
- Verify no personal local paths, project IDs, API keys, or OAuth tokens exist in `src/` or `docs/`.
- Verify `defaultConfig.hasCompletedOnboarding === false` so fresh installs launch into the 5-step interactive `WorkbenchGuide`.
- Attach `AI-Video-Workbench-Setup-<ver>-x64.exe`, `AI-Video-Workbench-<ver>-source.zip`, `latest.yml`, and `SHA256SUMS.txt` to **GitHub Releases** (`aluoaction-ai/AI-Video-Workbench`) — never commit binaries or `data/` to Git.
