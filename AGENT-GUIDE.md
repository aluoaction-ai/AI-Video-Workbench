# AI Video Workbench — Agent Architecture & Maintenance Guide (`AGENT-GUIDE`)

See [v2.3.8 changes](docs/v2.3.8.md). Keep video submissions behind explicit user confirmation. Remote history and agent tooling must stay read-only. Verify using scripts/verify-connection.mjs and scripts/smoke.mjs with --connect-238.

> **Target Audience**: AI Coding Agents (Antigravity, Claude Code, Codex, GPT Audit Agents) and Automated Workflows inspecting, maintaining, or extending this repository.
> **Version**: `2.3.8` | **Platform**: Windows x64 (`Electron 45` + `React 19` + `TypeScript` + `Vite 8`) | **Release & Update Repo**: `aluoaction-ai/AI-Video-Workbench` | **Maintainer Contact**: `aluo0625@qq.com`

---

## 1. System Purpose & Core Architecture

**AI Video Workbench** is a local-first Electron desktop studio for AI short-drama video production (Seedance 2.5, HappyWan, Wan 3.0, etc.). It integrates four core subsystems:

1. **Local Production Workspace**: Strict `EPXX/资产/` folder watching, extensionless asset names, deterministic asset role classification (`character | scene | prop | blocking | keyframe | voice`) with cross-episode manual role memory (`project.assetRoleMemory`), and zero-quota master script splitting across episodes.
2. **Multi-Provider LLM Prompting Center**:
   - **Local CLI Agents**: `Antigravity CLI` and `Codex CLI` managed via Windows DPAPI-encrypted account vault (`src/main/account-vault.ts`), plus 1-click switch/add to their official API key counterparts.
   - **Multi-Protocol HTTP API Center** (`src/api-presets.ts` + `src/main/api-protocols.ts`): Cherry Studio / CC-Switch style provider catalog covering **14 mainstream & open-source providers** (OpenAI/Codex API, Anthropic Claude, Google Gemini/Antigravity API, xAI Grok, DeepSeek, Volcengine Ark Seed, Alibaba DashScope Qwen, MiniMax, Zhipu GLM, Moonshot Kimi, SiliconFlow, OpenRouter, Local Ollama/LM Studio, Custom NewAPI/OneAPI Relay) across **4 full protocols**:
     - `openai` (`POST /chat/completions`)
     - `openai-responses` (`POST /responses` — native Codex / GPT-5 / o-series)
     - `anthropic` (`POST /messages`)
     - `gemini` (`POST /models/{model}:generateContent` & `:streamGenerateContent?alt=sse`)
   - **Safe Chrome Companion**: Direct `gemini-web` option in `AgentPane` opening safe Chromium companion to Gemini web.
3. **Multi-Tool Split Network Egress Monitor (Anti-Ban Account Isolation)**:
   - Designed specifically for creators whose CLI/web accounts must stay pinned to different network environments (e.g. **Codex CLI on US node**, **Antigravity CLI & Gemini Web on JP node**).
   - `src/network.ts` + `src/main/network.ts` + `src/renderer/network-badge.tsx` inspect the Windows registry system proxy, optional local `IPExitStabilizer` status (`http://127.0.0.1:19092/api/status`), and live per-domain HTTPS probes (`chatgpt.com/cdn-cgi/trace`, `cloudflare.com/cdn-cgi/trace`, `google.com/generate_204`) so users can hover/click the bottom status badge to verify each tool's real egress country, IP, latency, and pinned node without IP hopping (reducing account ban risk), and sync the workbench proxy with one click.
4. **DramaTV MCP Canvas Integration**: Native Streamable HTTP + OAuth 2.0 MCP client (`src/main/mcp.ts`, `src/main/mcp-oauth.ts`, `src/main/dramatv-mcp.ts`, `src/main/mcp-history.ts`) speaking DramaTV's 31-tool canvas protocol, with extensionless/fuzzy cloud-upload matching (`dramatv:syncCanvasBindings`) and 3-pane preview-to-storyboard-to-asset linkage (`dramatv:videoDetail`).

### Architectural Principle: Zero-Quota Deterministic Routing
Never spend CLI/LLM tokens on deterministic tasks. The following MUST remain local code / direct MCP calls:
- Directory scanning, extensionless naming & flat asset filename classification (`projects.ts`)
- Full-series script splitting (`content.ts: detectEpisodeRanges`)
- MCP config extraction from JSON/URL/command snippets (`mcp-config.ts`)
- Cloud-upload status matching, canvas permission checks, 4-layer deduplication/upload, model contract queries, video status polling & preview streaming (`dramatv-mcp.ts`, `mcp-history.ts`, `remote-preview.ts`)
- Multi-tool network egress probing (`network.ts`)

---

## 2. Source Code Map

```text
workspace/
├── src/
│   ├── shared.ts                  # Canonical shared TS types (Config, Engine, EngineMode, Project, Segment, CanvasLink, CanvasRun, Appearance, WorkSpec)
│   ├── api-presets.ts             # 14 curated provider presets, 4-protocol catalog, Cherry Studio/CC-Switch URL normalizer (`resolveApiEndpoint`) & HTTPS validator (`validateApiBaseUrl`)
│   ├── network.ts                 # Multi-tool egress types (`MultiNetworkReport`, `ToolEgressEntry`) & country display helpers
│   ├── remote.ts                  # RemoteRow / RemotePage / PreviewKind types
│   ├── theme.ts                   # 5 built-in skins (3 light: paper/porcelain/matcha + 2 dark: mocha/obsidian) + WCAG 4.5:1 validateSkin()
│   ├── quota-window.ts            # Quota remaining % & reset window math
│   ├── main/
│   │   ├── main.ts                # Electron lifecycle, IPC registration (incl. allowlisted `api:openDocs`), BrowserWindow, tray/close behavior
│   │   ├── portable.ts            # Self-contained `portableRoot/data` layout, atomic writeJson/writeText, path containment (`managed`, `within`)
│   │   ├── config.ts              # `data/config.json` persistence, Windows DPAPI (`enc:v1:`) encryption for `engines[].key` & `cliKeys`, HTTPS validation, appearance sanitization
│   │   ├── api-protocols.ts       # Unified 4-protocol serializer, SSE/JSON parser, `<think>` splitter, bounded body reader (8 MiB), header sanitizer & secret redactor
│   │   ├── engines.ts             # One-shot `apiText`, `testEngine` (with latency & protocol), `discoverModels` (live `/models` + curated preset fallback), CLI exec
│   │   ├── agent-engine.ts        # Streaming `streamAgent` for all 4 HTTP protocols + Codex RPC/CLI + Antigravity ACP/CLI + auto effort/stream compatibility fallback
│   │   ├── network.ts             # `networkClient(proxy)` + multi-tool split egress detection (`networkDetails`, registry proxy, stabilizer, per-domain probes)
│   │   ├── updates.ts             # `electron-updater` GitHub Releases updater (proxy-synced `netSession`, 6s silent startup check)
│   │   ├── projects.ts            # Project binding, strict EPXX/资产 scanning, extensionless names, cross-episode `assetRoleMemory`, seriesScripts + adjacent bridges
│   │   ├── content.ts             # Master script splitter (`script:review`, `script:apply`), single-episode override (`script:overrideEpisode`), Skills
│   │   ├── dramatv-mcp.ts         # DramaTV 31-tool native adapter: 4-layer anti-dup upload, extensionless/fuzzy `syncCanvasBindings`, `videoDetail`, batch `import_media`, `arrange_canvas`, `groupByShot`
│   │   ├── production.ts          # Job execution (`canvas`, `batchCanvas`, `result`, `prompt`, `split`), strict anti-overwrite & model validation, local video export
│   │   ├── tasks.ts               # Multi-lane scheduler (`text: 3`, `canvas: 20`, `result: 8`), 180s canvas idle timeout, secret redaction
│   │   ├── mcp.ts                 # Streamable HTTP / SSE / stdio MCP transport, `toStandardResponse` (undici -> Web Response), 150s call timeout
│   │   ├── mcp-oauth.ts           # OAuth 2.0 PKCE + localhost callback + DPAPI token storage (`data/mcp-oauth/`)
│   │   ├── mcp-config.ts          # Zero-quota local parser for pasted MCP JSON / URL / CLI commands
│   │   ├── mcp-history.ts         # Read-only remote canvas browser (`history:*`), thumbnail token registration, `history:downloadMany`
│   │   ├── remote-preview.ts      # `workbench-media://remote/<token>` streaming proxy (Clash TUN 198.18.0.0/15 compatible + ProxyAgent + Range support)
│   │   ├── assets.ts              # `workbench-media://` custom protocol handler (local/thumb/remote)
│   │   ├── account-vault.ts       # Windows DPAPI (`safeStorage`) CLI account vault
│   │   └── tools.ts               # CLI detection, loginStatus, Node/Chrome/CLI maintenance
│   └── renderer/
│       ├── main.tsx               # Root App state, auto-upload/batch-upload hooks, cloud-binding auto-sync, 3-pane video inspection linkage
│       ├── project-ui.tsx         # Left pane: AssetLibrary (16:9 contain, cloud-uploaded icon, focus glow, selected-first sort, lightbox) + ScriptReader
│       ├── production-ui.tsx      # Center Storyboard (`AutoTextarea`, `@` picker, inline chips, 20-seg batch submit) + Right Preview (adaptive portrait/landscape, narrow-hide thumbs, multi-select download)
│       ├── prompt-mentions.tsx    # DramaTV-style inline `@[asset]` & `@AssetName` thumbnail chips + `@` quick asset picker popup
│       ├── network-badge.tsx      # Bottom-right multi-tool split egress badge & hover/click popover card with 1-click proxy sync
│       ├── agent-pane.tsx         # Streaming prompt studio (CLI / 4-protocol APIs / `gemini-web` safe browser)
│       ├── connection-forms.tsx   # `EngineForm` (14 presets, 4 protocols, live resolved URL preview, direct/proxy switch, model chips, custom headers) + `ServerForm`
│       ├── settings.tsx           # Settings Center: Multi-Provider API Center gallery + CLI/API dual-mode cards + Updates panel (`aluo0625@qq.com`)
│       ├── video-preset-bar.tsx   # Compact bottom-opening horizontal 2-column preset popover (persisted per-project + global, Seedance 4–30s / HappyWan 2–45s)
│       ├── workflow.tsx           # CanvasDialog + ModelChooser (preset-aware + live `/models`) + SkillManager
│       ├── guide-modal.tsx        # 5-step interactive onboarding wizard (`motion/react`) + `HelpTip`
│       ├── theme-center.tsx       # 3 light + 2 dark theme swatches + visual 5-icon quota picker + wallpaper controls
│       ├── workspace-chrome.tsx   # Dock, ViewSwitch, AppearanceForm (includes 思源宋体), QuotaGlyph & QuotaBadge
│       ├── remote-history.tsx     # Read-only remote project/episode browser + archived project ID/URL direct-open
│       └── studio.css / styles.css# Design tokens, responsive layouts, GPU-accelerated transitions
├── scripts/
│   ├── bundle.mjs                 # esbuild bundler for main/preload/pdf-extract + icon.ico copy
│   ├── package.mjs                # electron-builder NSIS x64 clean installer + `latest.yml` builder
│   ├── api-protocol-verify.mjs    # 9 end-to-end 4-protocol + security verification tests (real local HTTP mock servers + DPAPI mock)
│   ├── defensive-regression.mjs   # 16 deterministic automated defensive regression tests (isolated temp dir + fake HTTP MCP servers)
│   └── smoke.mjs                  # Electron startup smoke check
└── build/
    ├── icon.ico                   # App & installer icon
    └── workbench-installer.nsh    # Per-user NSIS script with environment check & data-preserving uninstall
```

---

## 3. Multi-Protocol API Engine & Security Invariants

Any agent modifying `src/api-presets.ts`, `src/main/api-protocols.ts`, `src/main/config.ts`, `src/main/engines.ts`, or `src/main/agent-engine.ts` MUST run `node scripts/api-protocol-verify.mjs` and keep **9 / 9 PASS**:

1. **4 Supported Protocols** (`EngineMode`):
   - `openai`: `POST {base}/chat/completions`, `Authorization: Bearer <key>`, supports `reasoning_content` / `reasoning` + stateful `<think>...</think>` tag splitting + `image_url` base64 multimodal.
   - `openai-responses`: `POST {base}/responses`, `Authorization: Bearer <key>`, supports `input_text` / `input_image`, `reasoning: { effort, summary: 'auto' }`, SSE `response.output_text.delta` / `response.reasoning_summary_text.delta` + `response.completed` fallback, and auto effort-compatibility retry on HTTP 400/422.
   - `anthropic`: `POST {base}/messages`, `x-api-key` + `anthropic-version: 2023-06-01`, strictly separates `thinking` / `thinking_delta` from `text` / `text_delta`, supports `base64` image source blocks.
   - `gemini`: `POST {base}/models/{model}:generateContent` (and `:streamGenerateContent?alt=sse`), `x-goog-api-key`, strictly separates `part.thought === true` from final text, supports `inlineData` image blocks.
2. **Smart URL Normalization (`resolveApiEndpoint`)**:
   - Trailing `#` disables automatic path appending (Cherry Studio escape hatch).
   - Accidental endpoint suffixes (`/chat/completions`, `/responses`, `/messages`, `/models`) are stripped before composing the route so paths never double.
   - Versioned custom paths (`/api/v3`, `/api/paas/v4`, `/compatible-mode/v1`, `/v1beta/openai`) are preserved verbatim; `/anthropic` appends `/v1`; bare origins append `/v1` (or `/v1beta` for Gemini).
3. **API Security Hardening**:
   - **Encryption at Rest**: `config.ts` encrypts `engines[].key` and `cliKeys` via Electron `safeStorage.encryptString` (`enc:v1:<base64>`) on write and decrypts transparently on read. Plaintext keys MUST NEVER be written to disk when DPAPI is available.
   - **HTTPS Remote Enforcement**: `validateApiBaseUrl()` rejects remote plaintext `http://` URLs and URL-embedded credentials (`user:pass@`). Plaintext `http://` is permitted ONLY for loopback hosts (`127.0.0.1`, `localhost`, `::1` — e.g. Ollama / LM Studio).
   - **Per-Engine Routing**: `engine.network === 'direct'` passes `''` to `networkClient()` (bypassing proxy for domestic CN & local APIs), while `'proxy'` inherits `config.proxy`.
   - **Bounded Reads & Header Sanitization**: `readBoundedText()` caps response bodies at `8 MiB`; `sanitizeCustomHeaders()` strips CRLF/control chars and blocks hop-by-hop/host override headers (`Host`, `Content-Length`, `Transfer-Encoding`).
   - **Secret Redaction**: `redactSecrets()` and `formatApiError()` strip configured keys, proxy URLs, `Bearer ...`, `sk-...`, `sk-ant-...`, `AIza...`, and `xai-...` from every error message and diagnostic log.
   - **Allowlisted Docs Opener**: `api:openDocs` IPC handler ONLY opens HTTPS URLs strictly registered in `apiPresetById[id].docsUrl`.

---

## 4. DramaTV MCP 31-Tool Contract & Defensive Invariants

Any agent modifying MCP or production code MUST run `node scripts/defensive-regression.mjs` and keep **16 / 16 PASS**:

| Invariant | Enforcement Point |
| :--- | :--- |
| **Local vs Remote Delete Separation** | `result:flag('delete')` makes 0 remote calls; `dramatv:deleteNode` requires exact `remoteServerId + projectId + canvasId + nodeId` match and rejects legacy records lacking `remoteServerId`. |
| **Non-Destructive Episode Normalization** | `projects:list` is strictly read-only; preserves conflicting scripts (in history), conflicting segments, and custom episode IDs (`EP01-Director`). |
| **No Input-Media Harvesting on Failed Generations** | `inspectDramaTvGeneration()` checks `failed: ['nodeId']` BEFORE `extractDramaTvTargetMedia()`, which ONLY reads explicit output fields and never scans `inputs`. |
| **Zero Target-Window Overwrite & Read-Only Polling** | `assertNoTargetOverwrite()` rejects `canvasNodeId` / `targetNodeId` / `overwriteNodeId`; `assertReadOnlyResultTool()` rejects write tools in polling paths. |
| **Pre-Billing Semantic Validation** | `validateDramaTvGenerationRequest()` checks `inputMode` counts, duplicate remote nodes, audio compatibility, and model allowlists before calling billable tools. |
| **Ambiguity Refusal** | `resolveEpisodeCanvasLink()` refuses to guess when multiple remote projects or duplicate episode numbers exist. |
| **Timeout Ordering** | `tasks.ts` `canvasIdleTimeout (180s)` MUST strictly exceed `mcp.ts` `callTool` timeout (`150s`). |
| **4-Layer Anti-Duplicate Asset Upload** | Single-flight Promise lock → local path/`contentHash` + live `verifyDramaTvNodes` → server `search_nodes(query)` (extensionless + fuzzy title match) → content-based `idempotencyKey`. Over-5MB PNGs compressed in-memory via `nativeImage.toJPEG(92)` without touching disk. |
| **Concurrency Lanes** | `tasks.ts` separates `text: 3`, `canvas: 20`, `result: 8` so video tracking never blocks submitting new segments or downloading results. |
| **Remote Streaming Proxy Compatibility** | `remote-preview.ts` MUST NOT block `198.18.0.0/15` (Windows Clash/Mihomo TUN Fake-IP subnet) and MUST honor `getConfig().proxy` via `undici.ProxyAgent`. |

---

## 5. Build, Verification & Release Commands (Windows PowerShell 5.1)

```powershell
# 1. Typecheck + Bundle (main/preload/renderer)
Set-Location d:\AI_Video_Workbench\workspace
npm.cmd run check
npm.cmd run build

# 2. Run ALL 9 4-protocol API + security tests AND ALL 16 defensive regression tests
node scripts/api-protocol-verify.mjs
node scripts/defensive-regression.mjs

# 3. Build clean Windows NSIS x64 installer + latest.yml (zero user data bundled)
node scripts/package.mjs
# Output: d:\AI_Video_Workbench\workspace\release\AI-Video-Workbench-Setup-2.3.8-x64.exe
#         d:\AI_Video_Workbench\workspace\release\latest.yml
```

---

## 6. Privacy & Packaging Checklist for Agents

Before cutting any public release:
- Confirm `scripts/package.mjs` ONLY packages `dist/**/*` and `package.json` (`data/` is NEVER bundled).
- Verify no personal paths, project IDs, API keys, or OAuth tokens exist in `src/` or `docs/`.
- Verify `defaultConfig.hasCompletedOnboarding === false` so fresh installs launch into the 5-step interactive `WorkbenchGuide`.
- Attach `AI-Video-Workbench-Setup-<ver>-x64.exe`, `latest.yml`, and `AI-Video-Workbench-v<ver>-win-x64.zip` to **GitHub Releases** (`aluoaction-ai/AI-Video-Workbench`) so in-app `electron-updater` auto-updates seamlessly — never commit binaries or `data/` into Git history, and do not clutter the user's Desktop with release packages.
