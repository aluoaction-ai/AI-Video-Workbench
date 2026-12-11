# AI Video Workbench — Agent Architecture & Maintenance Guide (`AGENT-GUIDE`)

> **Target Audience**: AI Coding Agents (Antigravity, Claude Code, Codex, GPT Audit Agents) and Automated Workflows inspecting, maintaining, or extending this repository.  
> **Version**: `2.3.6` | **Platform**: Windows x64 (`Electron 45` + `React 19` + `TypeScript` + `Vite 8`) | **Release & Update Repo**: `aluoaction-ai/AI-Video-Workbench`

---

## 1. System Purpose & Core Architecture

**AI Video Workbench** is a local-first Electron desktop studio for AI short-drama video production (Seedance 2.5, HappyWan, Wan 3.0, etc.). It bridges three worlds:

1. **Local Production Workspace**: Strict `EPXX/资产/` folder watching, deterministic asset role classification (`character | scene | prop | blocking | keyframe | voice`), and zero-quota master script splitting across episodes.
2. **LLM Prompting Engines**: Local CLI agents (`Antigravity CLI`, `Codex CLI`) managed via DPAPI-encrypted account vault (`src/main/account-vault.ts`), plus generic OpenAI / Anthropic / Gemini HTTP APIs.
3. **DramaTV MCP Canvas Integration**: Native Streamable HTTP + OAuth 2.0 MCP client (`src/main/mcp.ts`, `src/main/mcp-oauth.ts`, `src/main/dramatv-mcp.ts`, `src/main/mcp-history.ts`) speaking DramaTV's 31-tool canvas protocol.

### Architectural Principle: Zero-Quota Deterministic Routing
Never spend CLI/LLM tokens on deterministic tasks. The following MUST remain local code / direct MCP calls:
- Directory scanning & flat asset filename classification (`projects.ts`)
- Full-series script splitting (`content.ts: detectEpisodeRanges`)
- MCP config extraction from JSON/URL/command snippets (`mcp-config.ts`)
- Canvas permission checks, asset deduplication/upload, model contract queries, video status polling & preview streaming (`dramatv-mcp.ts`, `mcp-history.ts`, `remote-preview.ts`)

---

## 2. Source Code Map

```text
workspace/
├── src/
│   ├── shared.ts                  # Canonical shared TS types (Config, Project, Segment, CanvasLink, CanvasRun, Appearance, WorkSpec)
│   ├── remote.ts                  # RemoteRow / RemotePage / PreviewKind types
│   ├── theme.ts                   # 5 built-in skins (3 light: paper/porcelain/matcha + 2 dark: mocha/obsidian) + WCAG 4.5:1 validateSkin()
│   ├── quota-window.ts            # Quota remaining % & reset window math
│   ├── main/
│   │   ├── main.ts                # Electron lifecycle, IPC registration, BrowserWindow, tray/close behavior
│   │   ├── portable.ts            # Self-contained `portableRoot/data` layout, atomic writeJson/writeText, path containment (`managed`, `within`)
│   │   ├── config.ts              # `data/config.json` persistence, validation, appearance sanitization
│   │   ├── projects.ts            # Project binding, strict EPXX/资产 scanning, canonical EPXX normalization, seriesScripts + adjacent bridges
│   │   ├── content.ts             # Master script splitter (`script:review`, `script:apply`), single-episode override (`script:overrideEpisode`), Skills
│   │   ├── dramatv-mcp.ts         # DramaTV 31-tool native adapter: 4-layer anti-dup upload, batch import_media, arrange_canvas, groupByShot, parseMcpModels
│   │   ├── production.ts          # Job execution (`canvas`, `batchCanvas`, `result`, `prompt`, `split`), strict anti-overwrite & model validation, local video export
│   │   ├── tasks.ts               # Multi-lane scheduler (`text: 3`, `canvas: 20`, `result: 8`), 180s canvas idle timeout, secret redaction
│   │   ├── mcp.ts                 # Streamable HTTP / SSE / stdio MCP transport, `toStandardResponse` (undici -> Web Response), 150s call timeout
│   │   ├── mcp-oauth.ts           # OAuth 2.0 PKCE + localhost callback + DPAPI token storage (`data/mcp-oauth/`)
│   │   ├── mcp-config.ts          # Zero-quota local parser for pasted MCP JSON / URL / CLI commands
│   │   ├── mcp-history.ts         # Read-only remote canvas browser (`history:*`), thumbnail token registration, `history:downloadMany`
│   │   ├── remote-preview.ts      # `workbench-media://remote/<token>` streaming proxy (Clash TUN 198.18.0.0/15 compatible + ProxyAgent + Range support)
│   │   ├── assets.ts              # `workbench-media://` custom protocol handler (local/thumb/remote)
│   │   ├── account-vault.ts       # Windows DPAPI (`safeStorage`) CLI account vault
│   │   ├── tools.ts               # CLI detection, loginStatus, Node/Chrome/CLI maintenance
│   │   └── agent-engine.ts        # CLI/API streaming execution & model discovery
│   └── renderer/
│       ├── main.tsx               # Root App state, auto-upload/batch-upload hooks, draft flushing, workspace layout
│       ├── project-ui.tsx         # Left pane: AssetLibrary (16:9 contain thumbnails, lightbox zoom, category select-all) + ScriptReader (bridges, override)
│       ├── production-ui.tsx      # Center Storyboard (single & batch 20-seg submit) + Right Preview (adaptive portrait/landscape player, list/grid, multi-select download)
│       ├── video-preset-bar.tsx   # Compact bottom-opening horizontal 2-column preset popover (persisted per-project + global, Seedance 4–30s / HappyWan 2–45s)
│       ├── workflow.tsx           # CanvasDialog (asset wiring, remote asset picker, @[图片N] preview) + ModelChooser + SkillManager
│       ├── guide-modal.tsx        # 5-step interactive onboarding wizard (`motion/react`) + `HelpTip`
│       ├── settings.tsx           # Settings center (instant bound CLI status `已接入/已断开` + background probe)
│       ├── theme-center.tsx       # 3 light + 2 dark theme swatches + visual 5-icon quota picker + wallpaper controls
│       ├── workspace-chrome.tsx   # Dock, ViewSwitch, AppearanceForm (includes 思源宋体), QuotaGlyph & QuotaBadge
│       ├── remote-history.tsx     # Read-only remote project/episode browser + archived project ID/URL direct-open
│       ├── studio.css / styles.css# Design tokens, responsive layouts, GPU-accelerated transitions
├── scripts/
│   ├── bundle.mjs                 # esbuild bundler for main/preload/pdf-extract + icon.ico copy
│   ├── package.mjs                # electron-builder NSIS x64 clean installer builder
│   ├── defensive-regression.mjs   # 15 deterministic automated defensive regression tests (isolated temp dir + fake HTTP MCP servers)
│   └── smoke.mjs                  # Electron startup smoke check
└── build/
    ├── icon.ico                   # App & installer icon
    └── workbench-installer.nsh    # Per-user NSIS script with environment check & clean uninstall
```

---

## 3. DramaTV MCP 31-Tool Contract & Integration Matrix

| Category | Integrated Tools | Notes / Known Platform Constraints |
| :--- | :--- | :--- |
| **Auth & Discovery** | `whoami`, `list_projects`, `list_episodes`, `list_canvases`, `inspect_canvas` | `list_projects` only accepts `category: personal\|team`, `keyword`, `page`, `size` (no `archived` filter; archived projects require manual ID/URL open). None return member edit role directly. |
| **Nodes & Models** | `search_nodes`, `get_node_detail`, `list_models` | `list_models` for `happywan`/`happywan-prime` returns empty `parameters` and puts range in `inputConstraints.durationRanges: "2-45"` & `audioMax: 10` — `parseMcpModels()` expands this automatically. |
| **Media Import** | `import_media` (single & batch `items`) | Gateway `/canvas-agent/mcp` rejects HTTP POST > ~10–15 MB with **HTTP 413**. `hashLocalAsset()` computes `contentHash` on original bytes, then in-memory compresses `>5 MB` images via `nativeImage.toJPEG(92)` (disk file untouched). Batch chunks capped at `≤4 items / ≤6 MB base64` with automatic per-item fallback. |
| **Video Generation** | `generate_video`, `batch_generate_video`, `connect_nodes`, `batch_connect_nodes` | **Strict invariant**: NEVER pass `canvasNodeId` on new/retry generation — always create a brand-new window. Response IDs may appear in `data.createdNodes[].entityId` or `data.affectedNodeIds[]` (`extractNodeId` / `extractBatchNodeIds`). |
| **Status & Tracking** | `await_generation`, `get_generation_status` | `await_generation` blocks up to 50s/call (`maxBlockSeconds: 30` used here); `tasks.ts` `canvasIdleTimeout = 180s` > `mcp.ts` single call timeout `150s`. |
| **Canvas Organize** | `arrange_canvas` (`topological`), `create_group`, `update_group` | Groups ungrouped `videoGenerator` nodes matching `镜XX` into shot groups without disturbing existing groups. |
| **Unsupported by MCP** | *(no `delete_node`, no `disconnect_nodes`, no `cancel_generation`)* | `dramatv:deleteNode` checks tool list dynamically and returns `{ deletedRemote: false, supported: false }` safely. |

---

## 4. Non-Negotiable Defensive Invariants (Verified by `scripts/defensive-regression.mjs`)

Any agent modifying this codebase MUST run `node scripts/defensive-regression.mjs` and keep **15 / 15 PASS**:

1. **Local vs Remote Delete Separation**: `result:flag('delete')` makes 0 remote calls; `dramatv:deleteNode` requires exact `remoteServerId + projectId + canvasId + nodeId` match and rejects legacy records lacking `remoteServerId`.
2. **Non-Destructive Episode Normalization**: `projects:list` is strictly read-only; normalization preserves conflicting scripts (archived in history), preserves conflicting segments, and preserves non-numeric custom episode IDs (e.g. `EP01-Director`).
3. **No Input-Media Harvesting on Failed Generations**: `inspectDramaTvGeneration()` checks `failed: ['nodeId']` BEFORE `extractDramaTvTargetMedia()`, which ONLY reads explicit output fields and never scans `inputs`.
4. **Zero Target-Window Overwrite & Read-Only Polling Guard**: `assertNoTargetOverwrite()` rejects `canvasNodeId` / `targetNodeId` / `overwriteNodeId`; `assertReadOnlyResultTool()` rejects write tools in polling paths.
5. **Pre-Billing Semantic Validation**: `validateDramaTvGenerationRequest()` validates `inputMode` counts, duplicate remote node bindings, audio compatibility, and model allowlists before calling billable tools.
6. **Ambiguity Refusal**: `resolveEpisodeCanvasLink()` refuses to guess when multiple remote projects or duplicate episode numbers exist.
7. **Timeout Ordering**: `tasks.ts` `canvasIdleTimeout (180s)` MUST strictly exceed `mcp.ts` `callTool` timeout (`150s`).
8. **4-Layer Anti-Duplicate Asset Upload (`ensureDramaTvAssetUploaded` / `ensureDramaTvAssetsBatchUploaded`)**:
   - Layer 0: Main-process single-flight Promise lock (`inFlightCanvasUploads` keyed by `contentHash` & `assetPath`).
   - Layer 1: Local binding lookup by `assetPath` OR `contentHash` + live `verifyDramaTvNodes` (aborts on network error — NEVER blindly uploads).
   - Layer 2: Server-side `search_nodes(query)` lookup (reuses whenever `matches.length >= 1` to prevent snowball duplication; aborts on search error).
   - Layer 3: Content-based `idempotencyKey = 'wb-' + sha256(projectId:canvasId:contentHash)`.
9. **Concurrency Lanes**: `tasks.ts` separates `text: 3`, `canvas: 20`, `result: 8` so video tracking never blocks submitting new segments or downloading results.
10. **Remote Streaming Proxy Compatibility**: `remote-preview.ts` MUST NOT block `198.18.0.0/15` (Windows Clash/Mihomo TUN Fake-IP subnet) and MUST honor `getConfig().proxy` via `undici.ProxyAgent`.

---

## 5. Build, Verification & Release Commands (Windows PowerShell 5.1)

```powershell
# 1. Typecheck + Bundle (main/preload/renderer)
Set-Location d:\AI_Video_Workbench\workspace
npm.cmd run check
npm.cmd run build

# 2. Run all 15 deterministic defensive regression tests (isolated temp dir, zero user data touched)
node scripts/defensive-regression.mjs

# 3. Build clean Windows NSIS x64 installer (zero user data bundled)
node scripts/package.mjs
# Output: d:\AI_Video_Workbench\workspace\release\AI-Video-Workbench-Setup-2.3.5-x64.exe

# 4. Silent isolated test install & uninstall (for CI / agent verification)
Start-Process -FilePath "release\AI-Video-Workbench-Setup-2.3.5-x64.exe" -ArgumentList "/S", "/D=C:\AI_Video_Workbench_CleanTest" -Wait
Start-Process -FilePath "C:\AI_Video_Workbench_CleanTest\Uninstall AI Video Workbench.exe" -ArgumentList "/S" -Wait
```

---

## 6. Privacy & Packaging Checklist for Agents

Before cutting any public release:
- Confirm `scripts/package.mjs` ONLY packages `dist/**/*` and `package.json` (`data/` is NEVER bundled).
- Run a grep across `src/` to verify no personal paths, project IDs, API keys, or OAuth tokens exist.
- Verify `defaultConfig.hasCompletedOnboarding === false` so fresh installs launch into the 5-step interactive `WorkbenchGuide`.
- Never commit `release/*.exe`, `*.zip`, `data/`, or `.build-cache/` into Git history (attach installers/ZIPs to **GitHub Releases** instead).
