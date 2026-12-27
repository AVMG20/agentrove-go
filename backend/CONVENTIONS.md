# Bitbox Go backend — conventions

Rewrite of the Python/FastAPI Agentrove backend in Go. The
frontend in `../frontend` is unchanged, so **every endpoint must keep the
Python JSON contract** (paths, methods, field names, status codes, error
shape `{"detail": "..."}`). When unsure, read the Python endpoint + schema
and the frontend service/types that call it (`frontend/src/services/*.ts`,
`frontend/src/types/*.ts`).

Scope changes vs Python:
- **Claude first, plus Codex and Antigravity through provider profiles.** No
  Copilot/Cursor/Grok/OpenCode. A chat's `provider` (its profile's) is its
  agent kind (`claude`, `codex`, `antigravity`); model ids are that
  provider's. Claude-only features (permission modes, plan mode, personas,
  slash commands, channels, automations, title/commit generation) stay on
  Claude and must not break a Codex/Antigravity chat. See "Provider profiles".
- **No Redis.** In-process pub/sub (`internal/events.Hub`), queues in SQLite.
- **No ACP.** The Claude CLI is driven directly (`claude -p --input-format
  stream-json --output-format stream-json`).
- **Workspace files live on a host dir the API can read.** The user's Docker
  box bind-mounts their projects dir at `/home/user/projects` (and their
  persistent home at `/home/user`). Read-only operations (file tree,
  file content, diff, search, zip) run on the host through
  `Sandbox.HostPath(...)` so they work while the container is stopped.
  Mutations (writes via git commands, commit, push, checkout, …) and agent
  processes go through `Sandbox.Exec`/`Start`, which wake the container.
- **Idle containers stop** after `SANDBOX_IDLE_TTL_SECONDS` (default 1800).
  Every stop (idle or from the box panel) first empties the box's `/tmp`
  (`DockerProvider.Stop`), so build output left there doesn't pile up in the
  container layer. Only `/tmp/playwright-mcp` stays: chats show screenshots by
  their path (`GET .../files/box`, which reads `/tmp` through the daemon, so
  also while the box is stopped).
  Anything holding a container busy for a long time (terminal, agent turn)
  must hold `sandbox.Acquire()` / the release func from `Start`/`StartPTY`.

## Box networks
Treat a box as hostile: the agent in it can be prompt-injected and has root
through sudo. It may reach the internet and the API's HTTP port, nothing else.

`SANDBOX_PER_USER_NETWORKS` (default on) gives each user's box its own
bridge, `agentrove-user-net-<user id without dashes>` (labels
`agentrove.managed`, `agentrove.instance`, `agentrove.user`; IPv6 off), so
boxes can't reach each other. The API only drives boxes over the Docker
socket (exec). Boxes call the API (MCP) at `AGENTROVE_INTERNAL_URL`, so the
API container joins every user network with the alias `api` (plus that URL's
host) and `GwPriority=-1`, so the API's own traffic never routes through a
box bridge, and rejoins them at startup. It finds its own container by
hostname (Docker's default, the short id) or `AGENTROVE_API_CONTAINER`. If
neither works, it logs a warning once and boxes stay on the shared
`DOCKER_NETWORK`, as with the flag off. Existing boxes move networks by
connect/disconnect the next time they start. They aren't recreated, so
installed packages survive.

**Egress firewall** (`internal/sandbox/egress*.go`, `SANDBOX_EGRESS_FIREWALL`,
default `on`). Docker alone leaves the host itself (gateway and any host IP,
any port), published ports such as Coolify's `:8000`, the LAN/VPC and cloud
metadata reachable from a box. The API closes that with nftables tables
`inet` and `bridge` `agentrove_box_<instance>`, applied by a short-lived
helper container: the API image with host network, `NET_ADMIN` only and a
read-only root filesystem, running `nft`.
- Generation is pure and golden-tested: `nftRuleset` / `nftBridgeRuleset`
  turn an `egressPolicy` (bridges, subnets, API addresses, DNS upstreams,
  exceptions) into atomic `nft -f` scripts. The apply step is
  `egressApplyLocked` / `runEgressHelper`.
- The policy is drop-only:
  - Forwarded traffic from box bridges to private, CGNAT, link-local,
    metadata or host addresses (IPv4 and IPv6) is dropped.
  - Box → host (input) is dropped.
  - On the bridge itself, only TCP to the API's port and replies from it
    pass. These rules are stateless and don't name the API's address, so they
    survive an API redeploy.
  - DNS to the embedded resolver's upstreams is allowed. They're
    discovered from `# ExtServers:` in the API's resolv.conf; when unknown,
    port 53 is allowed to any address.
  - The API's own address is exempt on the shared network.
- The rules are applied at startup (`ReconnectNetworks`), synchronously in
  `boxNetwork` before a box starts on a network they don't cover, and every
  10 minutes as a repair. A failure is logged as an error and never blocks
  boxes.
- `off` removes this instance's tables. `dry-run` logs the ruleset and runs
  `nft -c` only.
- Other env: `SANDBOX_EGRESS_ALLOW`, `SANDBOX_EGRESS_DNS`,
  `SANDBOX_EGRESS_HAIRPIN_PORTS`, `SANDBOX_EGRESS_IMAGE`.
- `deploy/agentrove-egress.sh` (with a systemd unit) applies the same
  policy from the host instead. Use one or the other. `deploy/README.md`
  has the full reachability map.
- `Manager.IsBoxAddr(ctx, userID, ip)` tells whether a peer address is
  that user's running box, by exact IP on its per-user or the shared
  network. Use it to pin box-only credentials (MCP tokens) to the box.

Verify on the host (`<id>` = user id without dashes, `B=agentrove-sandbox-box-<id>`):
```sh
docker network ls --filter label=agentrove.user        # one per user
docker network inspect agentrove-user-net-<id>         # box + API container
nft list tables | grep agentrove_box_                  # inet + bridge tables
GW=$(docker exec $B ip route | awk '/default/ {print $3}')
docker exec $B curl -fsS http://api:8080/health        # works
docker exec $B curl -fsSI https://registry.npmjs.org   # works (also: git ls-remote https://github.com/git/git, ssh -T git@github.com)
docker exec $B curl -m 3 http://$GW:8000               # times out ("refused" = reachable!)
docker exec $B nc -zvw3 $GW 22                         # times out
docker exec $B curl -m 3 http://169.254.169.254/       # times out
docker exec $B nc -zvw3 <other box IP> 22              # times out
docker exec $B nc -zvw3 <LAN host / host LAN IP> 22    # times out
docker exec $B nc -zvw3 <api IP> 22                    # times out (only :8080 on the API)
docker exec $B ip -6 addr                              # no global IPv6
```
`deploy/README.md` has the full checklist, including IPv6 link-local to the
host. Turn per-user networks off with `SANDBOX_PER_USER_NETWORKS=false`;
boxes move back to the shared network on their next start, where the
bridge-table rules still keep them from each other.

## Box browser
Each box has one shared headless browser for agents to test web apps with,
and the user can watch and drive it in the Browser view. Nothing
browser-related runs until it is used.
- **Engine** (`SANDBOX_BROWSER_ENGINE`): `blood` (default) is Blood Browser, a
  young engine that starts in milliseconds and idles at a few MB.
  `internal/bloodbrowser` downloads its newest GitHub release every hour into
  `STORAGE_PATH/blood-browser` (checked against the release's SHA256SUMS),
  which every box mounts read-only; a running browser stays on its release
  until it next starts. It doesn't render everything like Chrome, so the
  image's Chromium steps in when it doesn't start, and the `<browser-engine>`
  prompt tells agents to recheck a page that looks wrong with
  `agentrove-browser use chromium`. `chromium` turns Blood off.
- **Image** (`sandbox/docker/Dockerfile`): the Chromium headless shell
  installed by the pinned `@playwright/mcp`'s own Playwright into
  `/opt/ms-playwright` (outside HOME; not the image's
  `PLAYWRIGHT_BROWSERS_PATH`, so projects' own Playwright still installs into
  HOME) with its libraries and fonts, `socat`, and two helpers.
- **`agentrove-browser`** (shell, `sandbox/docker/`): `ensure` starts
  the browser under `flock` (idempotent, race-safe), waits for CDP on
  `127.0.0.1:9222` and prints the browser websocket path (a running browser
  that doesn't answer within ~8s is restarted); `stop [pid]` (with a pid, only
  if it still is that browser); `reset` (stop and wipe the profiles); `status`;
  `engine`; `use blood|chromium` (until the box stops). Each engine's profile
  persists in `~/.agentrove`; it is shared by the user and the agent, so
  anything the user logs into in the viewer is usable by the agent (`reset`
  wipes it). Runtime state is in `/tmp/agentrove-browser`. Blood runs with
  `--shared`: by default each of its CDP clients gets tabs of its own, which
  would hide the agent's from the viewer.
  A watchdog stops the browser after `AGENTROVE_BROWSER_IDLE_SECONDS` (the API
  passes `SANDBOX_BROWSER_IDLE_SECONDS`, default 600, 0 = never) with no
  established CDP connection. Connections the browser opens itself (a page
  fetching `127.0.0.1:9222`) don't count: `ss -p` client sockets in
  its session are skipped. Chromium's `--no-sandbox`: its sandbox needs user
  namespaces that Docker's seccomp profile blocks; the box is the sandbox.
- **Agent tools**: `chat.sessionConfig` adds the stdio MCP server `browser`
  (`agentrove-browser-mcp`) to Docker sessions unless `SANDBOX_BROWSER_ENABLED`
  is off or the user turned off `browser_tools_enabled` in settings, pre-allows
  its tools like the artifact tools (except `browser_run_code_unsafe`, which
  runs arbitrary code in the box like Bash) and adds a `<browser>` prompt note.
  `agentrove-browser-mcp` (`backend/cmd/agentrove-browser-mcp`, stdlib only,
  built into the image) is a lazy proxy: it answers `initialize` and
  `tools/list` from a cache recorded at image build, starts the browser and
  `playwright-mcp --cdp-endpoint http://127.0.0.1:9222 --caps vision
  --timeout-settle 100` (the default waits 500ms after every action) on the
  first tool call, and stops playwright-mcp (~130MB) after
  `AGENTROVE_BROWSER_MCP_IDLE_SECONDS` (300) without calls, so its CDP
  connection closes and the watchdog can stop Chromium. It answers
  playwright-mcp's `roots/list` itself with `/tmp/playwright-mcp` (also its
  cwd and output dir) and drops the client's roots, so the pre-allowed tools
  that take a `filename` (screenshot, snapshot, evaluate, network bodies,
  uploads) can't read or write the project; it prunes that dir to the newest
  300 files / 200MB.
  One hung page (a busy script, a JS dialog whose CDP session went away)
  makes every later `connectOverCDP` time out in `initializeServer`, since
  Playwright waits for each page to answer, and neither playwright-mcp nor the
  CLI bounds a tool call. So the proxy fails a `tools/call` after
  `AGENTROVE_BROWSER_MCP_CALL_TIMEOUT_SECONDS` (90; 0 = none) with a tool error
  and kills playwright-mcp (which drops its CDP sessions and emulation); a
  cancelled call gets 5s. Before each playwright-mcp start it heals the
  browser (`browser.go`, a minimal websocket client): pages that don't
  evaluate `0` within 5s are closed through `/json/close`, and a browser whose
  `/json/version` doesn't answer is stopped (`agentrove-browser stop <pid>`)
  for `ensure` to relaunch; if the new playwright-mcp still can't connect,
  the browser is restarted once. Each session drives a tab of its own
  (`tabs.go`): the first call opens it (`browser_tabs new`), a restarted
  playwright-mcp is put back on it (it would start on the browser's first
  page, the same for every agent), a tab closed under the agent is replaced
  (and the agent told), `browser_close` closes it, and the session's tabs
  close when it ends. The proxy finds tabs by CDP target id with its own
  `browser_run_code_unsafe` snippets in JSON mode (`_meta.json`). A browser
  context per agent would isolate more but hide the user's logins.
  Bumping `PLAYWRIGHT_MCP_VERSION` means checking `browserTools` against its
  tool list, and that `browser_tabs`, `browser_run_code_unsafe` and
  `_meta.json` still behave as `tabs.go` expects.
- **Viewer** (`internal/browserview`, route
  `GET /api/v1/sandbox/{sandbox_id}/browser/ws` in `sandboxapi/browser.go`):
  auth is the first frame as for the terminal, then ownership via
  `GetWorkspaceBySandbox`. The API never connects to a box over the network:
  it runs `agentrove-browser ensure` and `socat STDIO TCP:127.0.0.1:9222` over
  docker exec (`boxBrowser`, behind the `browserview.Box` interface) and does
  the CDP websocket handshake on that stream. Each viewer has its own CDP
  connection and screencast (`Page.startScreencast` only while connected,
  JPEG, at most 15 fps while the user interacts and 6 otherwise, 2 unacked
  frames, sized to the client's canvas)
  and speaks a small protocol (`protocol.go`), never raw CDP: tabs, navigation
  (http(s) and about:blank only), window size, mouse/wheel/key/text input,
  JS dialogs, reset. It follows tabs the agent opens. The CDP peer runs in
  the box, so it is untrusted: messages are capped at 8MB, the event backlog
  and the client's queued messages by bytes, and page-controlled strings (tab
  titles and URLs, dialog text) are clipped. No reply it asks for grows with
  page content beyond Chromium's own caps (URLs 2MB, titles 4KB): tabs come
  from target events and per-target `getTargetInfo` (never
  `Target.getTargets`), back/forward state and moves from an isolated world
  (never `Page.getNavigationHistory`). A tab shown when a connection broke
  isn't picked first by the next session, so one hostile tab can't keep the
  viewer down, and `POST .../browser/reset` resets without a session. A
  client too slow to read is closed with 1013 (the frontend retries).
  Internal refreshes are single-flight; user commands a hung page backs up
  are refused with a message, never dropped silently. Mouse moves and wheel
  turns still waiting merge into one, so a slow page can't hold back a click. The socat process holds a
  sandbox lease, so a watched box isn't idle-stopped. At most 4 viewers per
  box, and 30 tabs opened through a viewer. Settings report
  `browser_available` (`SANDBOX_BROWSER_ENABLED`) so the UI can hide it.
  `TestRealBox` (env `AGENTROVE_BROWSER_E2E_CONTAINER`) drives a real box.

## Provider profiles
A profile is one agent account (`agent_profiles`): a provider (`claude`,
`codex`, `antigravity`), a name, an auth mode and an optional token, base URL
and usage URL. Tokens are encrypted with `auth.Keys` and never leave the
server (the API returns `has_token` and a 4-char `token_hint`). Every user
also has the virtual `builtin` profile ("Server"): Claude on the server's
env credentials (`AGENT_ENV`/`.env`) plus the user's env vars, or the
`claude` login in `~/claude`, as before profiles. `user_settings.default_profile_id` is the default (NULL =
builtin).

- **Auth modes.** Claude: `token` (an OAuth `sk-ant-oat…` token, else an API
  key; "Sign in" runs `claude setup-token` in the box and stores the token it
  prints) or `endpoint` (base URL + token + optional usage URL). `token_env`
  names the variable the token goes in (`""` = by mode: bearer
  `ANTHROPIC_AUTH_TOKEN` for an endpoint). Codex
  and Antigravity: `login` (the CLI's own sign-in, run in a PTY in the box and
  surfaced in Settings → Providers: `codex login --device-auth`, `agy`) or
  `token` (`CODEX_API_KEY` / `GEMINI_API_KEY`).
- **Isolation.** Each profile gets `/home/user/.agentrove/profiles/<id>`:
  `CLAUDE_CONFIG_DIR=<dir>/claude`, `CODEX_HOME=<dir>/codex`, or
  `HOME=<dir>/home` for agy (it has no config-dir variable). `Launch()` gives
  the env, the credential vars to unset (`ExecRequest.Unset`, so the
  server's or another provider's credentials never leak in) and a setup
  script that links the shared bits in: `~/claude/{skills,agents,commands,
  CLAUDE.md}` for Claude, `.gitconfig`/`.ssh`/`.config/gh` for agy's HOME.
  Host-side reads of those dirs (status, one-shot login staging) go through
  an `os.Root` opened at the agent home (`root.OpenRoot` for the profile dir)
  + `sandbox.ReadRegular`: the box can replace anything below its home with a
  symlink. Sign-ins are keyed by user + profile id (`builtin` is everyone's).
- **Chats.** `chats.profile_id`/`provider` (NULL = builtin/claude) are set at
  creation (the request's profile, else the default) and fixed once the chat
  has messages, a session or a running turn (`PATCH` → 409); the composer
  then opens a new thread instead. The switch holds the chat's turn slot and
  its UPDATE re-checks emptiness. Deleting a profile on `~/claude` moves its
  chats to builtin (same sessions); other deleted profiles' chats fail with a
  message to start a new thread. Claude turns keep the long-lived driver;
  Codex (`codex exec --json`, `exec resume <thread>`) and agy (`agy -p …
  --output-format stream-json --conversation <id>`) run one process per turn,
  translated by `internal/codex` / `internal/antigravity` into the same
  events, with the thread/conversation id stored as the session id. A
  missing CLI exits 127 → "CLI not found".
- **Env vars.** New or changed `profiles.ManagedEnvKey` names (Claude
  credentials, base and usage URL, config dirs) are refused in Settings →
  Environment Variables. `MigrateEnvVars` (startup, once per user via
  `user_settings.profiles_env_migrated`) reads the env the CLI saw
  (`AgentGlobalEnv` overlaid with the user's vars). When the credential the
  CLI used (precedence `ANTHROPIC_AUTH_TOKEN` > `ANTHROPIC_API_KEY` >
  `CLAUDE_CODE_OAUTH_TOKEN`) is the user's own, it becomes a "Claude (from env
  vars)" profile on `~/claude` (so sessions still resume) with that variable
  as `token_env` and the effective base/usage URL, made the default if none
  was set, and every chat of the user (channel members too) moves onto it.
  Only the vars the profile took leave the env vars; a user whose own vars
  didn't pick the credential keeps builtin and all vars unchanged.

## Layout
- `cmd/agentrove` — entrypoint.
- `internal/config` — env config. `internal/db` — SQLite + embedded
  migrations (`internal/db/migrations/NNN_name.sql`, applied in order).
- `internal/httpx` — `Wrap`, `JSON/OK/Created/NoContent`, `Decode`,
  `Error` (`httpx.NotFound("…")` etc.), `SSE`.
- `internal/auth` — `Service.Require(handler)` for authed routes,
  `auth.UserFrom(r.Context())` for the current user. `Require` accepts
  session tokens only; MCP / artifact-agent tokens are scoped to their own
  endpoints (`/api/v1/mcp`, artifacts). The MCP token lives
  `AGENTROVE_MCP_TOKEN_LIFETIME_SECONDS` (default 72h) and is re-minted at
  half-life, which restarts the chat's CLI with `--resume`. Agent tokens
  carry their chat (the box's `X-Agentrove-Chat-Id` header is ignored) and,
  with `AGENTROVE_AGENT_TOKENS_BOX_ONLY` (default on), are only accepted
  from the owning user's box (`sandbox.Manager.FromUserBox`, by TCP peer).
  Agents may only edit or delete agent-created personas and automations. Use
  `httpx.ClientIP(r, cfg.TrustedProxies, authService.BoxSubnets)` for the
  client address, never `X-Forwarded-For` directly: box network subnets
  (recorded by the Docker provider) are never trusted as proxies.
- `internal/usage` — usage meter, per Claude profile (`?profile_id=`, else
  the default Claude profile). Endpoint follows the profile's base URL
  (official `https://api.anthropic.com/api/oauth/usage`, else
  `<base URL>/api/usage`); the profile's usage URL (or, for the built-in
  profile, `CLAUDE_USAGE_URL` in `AGENT_ENV`) replaces the endpoint.
- `internal/profiles` — provider profiles (see below); `internal/profileapi`
  serves them under `/api/v1/profiles`.
- `internal/agentstream` — provider-neutral stream events; `internal/codex`
  and `internal/antigravity` translate those CLIs' JSON lines into them.
- `internal/store` — ownership-checked `GetWorkspace`, `GetWorkspaceBySandbox`,
  `GetChat`, `GetMemberChat`, `GetUserSettings`, `UserEnv`.
- `internal/sandbox` — `Manager.For(workspace) -> *Sandbox`. `Sandbox.Exec`,
  `Shell`, `Start`, `StartPTY`, `HostPath`, `Resolve`, `Acquire`, `Touch`.
- `internal/browserview` — the box browser's live viewer (see "Box browser").
- `internal/app.App` — shared deps passed to every module, plus `Hooks` for
  cross-module calls (e.g. `Hooks.StartChatTurn`).
- `internal/server` — module wiring. Each group has its own file
  (`modules_chat.go`, `modules_workspace.go`, `modules_collab.go`); only edit
  your own group's file.

## Module pattern
```go
package foo

type Module struct{ a *app.App }

func New(a *app.App) *Module { return &Module{a: a} }

func (m *Module) Routes(mux *http.ServeMux) {
	p := m.a.Cfg.APIPrefix
	mux.HandleFunc("GET "+p+"/foo/{id}", m.a.Auth.Require(m.get))
}

func (m *Module) get(w http.ResponseWriter, r *http.Request) error {
	u := auth.UserFrom(r.Context())
	id := r.PathValue("id")
	...
	return httpx.OK(w, out)
}
```
Optional `Start(ctx)` (background loops) and `Stop(ctx)` (shutdown).

Note Go's ServeMux: a pattern ending in `/` matches subtrees; use `{$}` for an
exact trailing slash (e.g. `"GET "+p+"/settings/{$}"`). Register both
`/x` and `/x/` when the frontend may call either.

## Style
- Plain `database/sql` with `?` placeholders; ids are `uuid.NewString()`;
  timestamps `db.Now()` / `db.Time` / `db.NullTime`; JSON columns `db.JSON[T]`.
- Return errors; let `httpx.Wrap` render them. Wrap only where context helps.
- No global state except what a module owns. Comments explain *why*, briefly.
- `gofmt`, `go vet ./...` clean. Add focused tests where logic is non-trivial
  (parsers, path handling); use a temp SQLite DB via `db.Open(t.TempDir()+"/t.db")`.
- Don't run destructive commands against any existing database.
