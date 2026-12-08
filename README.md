# ownbrowser

![An agent driving Chrome through ownbrowser: typing todos, checking them off, switching filters](docs/demo.gif)

*An AI agent driving a headless Chrome profile through ownbrowser's MCP tools (`chrome_keyboard`, `chrome_click_element`) — the cursor is the built-in `chrome_demo_cursor` overlay, recorded with `chrome_gif_recorder`.*

A local MCP (Model Context Protocol) server that lets AI coding agents (Claude Code, Codex, etc.) drive real Chrome browsers on macOS — with no cloud service, no account, and no third-party extension store.

We built it to run a small online business with AI agents: checking seller dashboards, ad managers, customer-support inboxes and our own storefronts every day, from several agent sessions at once.

## What it does

- **44 tools over stdio JSON-RPC (35 browser + 9 desktop)** — navigate, read the page as an accessibility-style tree, click/type by element ref, fill forms, upload files, take screenshots, record tabs/windows, run Lighthouse, mobile emulation, network & console capture.
- **Two ways to reach a browser**
  - *Direct*: dedicated headless Chrome profiles (`u0`–`u9`, CDP on `127.0.0.1:9500+n`) that the agent can start on demand (`up.sh`).
  - *Relay*: a small MV3 extension (`ext/`) that bridges your everyday logged-in Chrome through `chrome.debugger`, so agents can work in sessions you are already signed into.
- **Hub for many agents** (`mcp/hub.mjs`) — one long-running WebSocket hub on `127.0.0.1:9520`; every agent session connects as a client and shares the same extension. Agent connections are token-protected, web origins are rejected, tab events are routed only to the session that owns the tab.
- **Doesn't steal focus by default** — tabs an agent works on are moved to background windows so the human using the Mac is not interrupted (tools like `chrome_switch_tab` bring a tab forward only when asked).
- **Secret masking** — values that look like passwords/tokens are masked in tool output.
- **Desktop & recording** — optional native window recording via ScreenCaptureKit (`rec/obrec.swift`).

## Layout

```
mcp/server.mjs    stdio JSON-RPC entry (initialize, tools/list, tools/call)
mcp/tools.mjs     tool names + JSON Schemas
mcp/chrome.mjs    tool implementations (tabs, DOM, input, screenshots, lighthouse, tracing…)
mcp/backends.mjs  DirectBackend (CDP) / RelayBackend (extension)
mcp/hub.mjs       shared relay hub for multiple sessions
mcp/page.js       in-page helper (element refs, tree snapshot, fill)
mcp/desktop.mjs   optional desktop automation wrapper
mcp/record.mjs    tab (CDP screencast) / window (ScreenCaptureKit) recording
ext/              MV3 relay extension
rec/obrec.swift   window recorder source
up.sh             start a dedicated headless Chrome profile
```

## Quick start

```bash
npm install
# register with Claude Code
claude mcp add ownbrowser -- node "$(pwd)/mcp/server.mjs"
```

The server finds its own folder, so you can clone it anywhere (or set `OB_ROOT`). Runtime files go to `data/` (hub token), `logs/` and `mcp/.tmp/` inside that folder — all git-ignored.

Optional: load `ext/` as an unpacked extension in Chrome to let agents use your normal browser. The extension reads the Chrome profile's e-mail (`identity.email`) only to label browsers in `chrome_list_browsers`; it is sent to the local hub on 127.0.0.1 and nowhere else.

Optional: build the window recorder with `swiftc -O rec/obrec.swift -o rec/obrec`.

Environment variables: `OB_DEFAULT_BROWSER` (e.g. `u8`), `OB_NO_RELAY=1` (direct only), `OB_RELAY_PORT` (default 9520; the extension is fixed to 9520 — change the first line of `ext/background.js` too if you move it), `OB_ROOT`, `OB_FFMPEG`, `OB_HUB_TOKEN_FILE` (point every clone to the same file if you run copies from several folders on one port), `OB_RELAY_ALLOW_ANY`, `OB_EXTRA_ARGS` (extra Chrome flags for `up.sh`), `OB_AGENT_DESKTOP` (path to an external `agent-desktop` CLI used by the `desktop_*` tools).

Requirements: macOS, Node 22+, Google Chrome. Optional: `ffmpeg` (GIF / recording), Xcode command-line tools (window recorder), an `agent-desktop` CLI (desktop tools).

## Status

Used in production every day by several agent sessions at once. Most source comments were removed for this public release; user-facing strings are in Korean.

## License

MIT — see [LICENSE](LICENSE).
