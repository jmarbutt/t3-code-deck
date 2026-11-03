# T3 Code Deck

A Stream Deck plugin for [T3 Code](https://github.com/pingdotgg/t3code). Keep coding agents moving without switching windows: see every thread's status at a glance, approve or deny permission requests with one press, fire saved prompts, and stop runaway runs.

Works with every provider T3 Code runs (Claude, Codex, Cursor, OpenCode, …) because it talks to T3 Code itself, not to an individual agent CLI.

## Keys

| Key | What it shows | Press |
| --- | --- | --- |
| **Status** | Connection, plus how many threads are running / waiting on you | Bring T3 Code to the front |
| **Thread** | A thread's title, project and live status (running / waiting / error / idle / settled), a pin marker, and a badge for pending requests. Show a specific thread, the *Nth most active* one (settled threads skipped) so a column of keys becomes a live board, or the *Nth pinned* one to mirror T3 Code's pinned section | Open the thread · **hold** to stop it, settle/un-settle it, or pin/unpin it (configurable) |
| **Approve** | The oldest pending permission request (e.g. `npm test`) and which thread asked | Allow once, or allow for the session |
| **Deny** | Same request | Decline it |
| **Send Prompt** | Your saved message and the thread it goes to | Send it (queued as the next turn if the thread is busy) |
| **Stop** | How many runs are active | Interrupt the most recent run, or all of them |
| **Settle** | Whether a press will settle or un-settle, and which thread | Toggle settled, or always settle / always un-settle. Target the most active thread, the Nth most active, the Nth pinned, or a specific thread |
| **Pin** | Whether a press will pin or unpin, and which thread | Toggle pinned, or always pin / always unpin, with the same targets |
| **Approval Dial** (Stream Deck+) | Pending request *n of m* on the touch strip | Turn to browse · press to approve · tap the strip to deny |

## Install (development)

Requirements: Node.js 24+, Stream Deck 7.1+, T3 Code desktop app.

```sh
npm install
npm run build
npx streamdeck link com.jmarbutt.t3codedeck.sdPlugin   # once
npx streamdeck restart com.jmarbutt.t3codedeck
```

`npm run watch` rebuilds and restarts the plugin on every change.

## Connect to T3 Code

Drop any T3 Code key on your Stream Deck, open its settings and expand **T3 Code connection**:

- **Pair with local T3 Code** (easiest). Runs `t3 auth session issue` on this computer to create a token labelled *Stream Deck* with only the `orchestration:read` and `orchestration:operate` scopes. It is renewed automatically when it expires.
- **Manual.** On the machine that runs T3 Code:

  ```sh
  t3 auth session issue --scope orchestration:read --scope orchestration:operate --label "Stream Deck" --token-only
  ```

  Paste the token into **Token**, and set **Server** if T3 Code is not on `http://127.0.0.1:3773` (for example a Tailscale HTTPS address).

Revoke the plugin's access any time in T3 Code → **Settings → Sharing & access**.

## How it works

The plugin connects to the same authenticated WebSocket API the T3 Code web and mobile apps use (`/ws`, orchestration protocol v2):

- `POST /api/auth/websocket-ticket/rpc` exchanges the bearer token for a short-lived socket ticket.
- `orchestration.subscribeShell` streams threads, their status and pending requests (threads that settled before today are skipped to keep the snapshot small, so they cannot be un-settled from the deck).
- `orchestration.getThreadProjection` fetches the text of a pending request (e.g. the command) for the Approve key.
- `orchestration.dispatchCommand` sends messages (`message.dispatch`), stops threads (`thread.stop`), settles and pins them (`thread.settle` / `thread.unsettle` / `thread.pin` / `thread.unpin`) and answers permission requests (`runtime-request.respond`).
- Thread keys open threads with `t3code://threads/<environment>/<thread>`.

T3 Code's MCP server is not used because it deliberately cannot approve permission requests.

All protocol knowledge lives in `src/t3/` (`rpc.ts` for the wire format, `shell.ts` for mapping T3's data to the plugin's model), so a protocol change in T3 Code touches only those files. When T3 Code moves to a protocol version this plugin does not know, the Status key shows **Update plugin** instead of failing silently.

## Development

```sh
npm run typecheck
npm test
npm run icons   # re-render the PNG icons in imgs/
```

Logs: `com.jmarbutt.t3codedeck.sdPlugin/logs/`.

## Status

Early. Known gaps: questions from the agent still have to be answered in T3 Code; each **Pair** click issues a new token (revoke old ones in Settings → Sharing & access); pairing is untested on Windows. Built against T3 Code `0.1.7-nightly` (orchestration protocol 2). The API it uses is internal to T3 Code and may change between releases.
