# Work Map

See what your agent is doing. Follow Claude Code, Codex, and OpenCode on a radial map that lights up with each tool call. The center shows the agent, model, and context usage. With the optional Claude Code integration, read your limits like a clock and see what is left before the next reset.

![Work Map follows Claude Code, Codex, and OpenCode. A sample Claude Code session shows live tool calls and 63% remaining in the five-hour window, with three hours to reset.](preview.png)

## What you see

- Open a centered dialog about 480 logical pixels wide. Use Herdr theme colors for the background, surface, borders, and text.
- The upper map fills the dialog width. Its height is 92% of the map width, capped at 520 px. Place the core at the center and ten icon stations clockwise from the top: You, Model, Memory, Files, Shell, Network, Browser, Agents, Skills and Hooks. Show counts only on visited stations. Put context usage, agent name and model on three fixed lines in the core.
- Below the map, put a summary of the newest running non-model call, or the latest non-model call. Under it, show up to 120 newest-first rows, each 20 px high, with status, station, a short label, and elapsed time.

## How it behaves

- Work Map follows the focused supported terminal. A plain shell or unsupported terminal shows a short empty-state message. A new supported session starts with an empty map.
- While a call runs, highlight its station and march dashes out from the core. When it finishes, briefly reverse the dashes. Errors and blocked calls return in red and leave a count on the station. When Herdr reports working and no tool is running, highlight Model. Done and idle preserve the visible history and let activity decay. Route legs hold for 40 seconds and fade over the next 20.
- Hover either Claude usage ring to see the percentage left and time to reset, when Claude supplied those values. Scroll the feed to review earlier calls. Open or toggle the dialog from the command palette and dismiss it with Esc.

## Built from

- One Herdr mod called `work-map` with `place: "none"`, a dialog overlay and a palette entry for `mod.open`. Render the map with GPUI elements, SVG station icons, and `PathBuilder` strokes. Use `focused()`, `spaces()`, `agents()` and `terminals()` to select the local agent. Use `theme()` for colors and `window()` for platform and visibility.
- Keep one session board per terminal in memory. Classify tool events into stations, track the running calls by ID, and retain counts and recent route legs. Poll the active session roughly once a second and periodically resolve the session again after resets or switches.
- Claude Code reads process-linked session metadata and tails JSONL under `~/.claude/projects`. Codex resolves a rollout under `~/.codex/sessions` from its thread title or the local process start time and folder. On macOS, use `ps` for the process tree and read Codex thread metadata from its local SQLite database. On Windows, use the PowerShell helper for the process tree and recent rollout discovery.
- The OpenCode adapter reads session and tool metadata directly from the default SQLite database on macOS. On Windows, it reads a local service descriptor and fetches session and message records over loopback HTTP. The optional Node.js Claude Code status line writes the limit snapshot that drives the rings.

## Watch out

- Use local macOS or native Windows terminals and default agent session paths. On Windows, OpenCode requires a compatible local API and service descriptor. The optional rings share a single rate snapshot per OS user.
- Match sessions to terminal identity as well as folder. Two terminals can run agents in the same folder. A fresh terminal can legitimately have no session. Load once when the dialog opens, pause periodic reads when the window is hidden, and skip session reads during `herdr-app check`.
- Render text as short single-line labels. For a public preview, use synthetic labels and sample activity so a screenshot contains no real transcript or command data.

## Done when

- `herdr-app check mods/work-map` passes. The command palette opens the dialog on a stock Herdr installation, and Esc dismisses it.
- A supported local agent doing a file read followed by a shell command lights Files and Shell in order and adds matching rows. A failed command shows the error style. Focusing a plain shell clears the previous session from view.
- With a Claude status line snapshot present, both available rings draw and reveal their values on hover.
