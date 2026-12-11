# Work Map

**See what your agent is doing.** Follow Claude Code, Codex, and OpenCode in Herdr Desktop. Watch tool calls light up as they happen, trace the path between them, and spot failures at a glance.

**Read your limits like a clock.** The optional Claude Code rings show how much of your five-hour and weekly allowance remains and when it resets.

![Work Map follows Claude Code, Codex, and OpenCode. A sample Claude Code session shows live tool calls and 63% remaining in the five-hour window, with three hours to reset.](preview.png)

## What the map shows

- **Limits, clockwise.** The rings show how much allowance remains while the clock hand shows how far you are into the limit window. Hover a ring for the percentage left and time to reset. Codex uses the limits reported by its session. Claude Code uses the [optional status line](#optional-claude-code-usage-rings).
- **Model and context size.** The center shows the active model and the latest reported input-token count. When the session also exposes the model's context window size, Work Map shows the percentage used.

## Supported agents

- **Claude Code** reads local session logs from their default location.
- **Codex** reads local session rollouts from their default location.
- **OpenCode** reads session activity from its local SQLite database on macOS. On Windows, it connects to a local service with a compatible session API and service descriptor.

Use local macOS or native Windows terminals and the agents’ default data locations. The package was checked with Herdr Desktop 0.1.21.

## Install

1. Copy `mods/work-map/` into the Herdr app home (`~/.config/herdr-app` by default, or `HERDR_APP_HOME` if set). Keep the folder name `work-map`. Review or back up an existing copy before replacing it.
2. Run `herdr-app check <app-home>/mods/work-map` with the path to the copied folder.
3. Focus an agent terminal and choose **Work Map** in Herdr's command palette. You can also run `herdr-app do mod.open --name work-map`. Press Esc to close the dialog.

## Optional Claude Code usage rings

Node.js is required only for this integration. Set Claude Code's `statusLine` to a command like the following, substituting the actual installation path. If you already use a status line, keep a copy of that configuration before changing it.

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/path/to/herdr-app/mods/work-map/statusline.mjs\""
  }
}
```

The status line writes the rate-limit percentages and reset times received from Claude Code to `~/.claude/work-map-rate.json`. The two rings show these snapshots for one account per OS user.

## Local access

Work Map reads local agent transcripts and session metadata. On macOS, it uses the system `ps` command and queries the default Codex and OpenCode SQLite databases in read-only mode. On Windows, it uses PowerShell and sends authenticated HTTP requests to the OpenCode loopback service when that adapter is in use. The service credential stays in memory. Activity and command summaries can appear in the panel. The optional Claude Code status line writes only rate-limit data and its timestamp.

## Gallery package

`RECIPE.md` describes how to rebuild the mod, and `preview.png` shows it with sample data. To list this package in the [Herdr Gallery](https://herdr.dev/gallery/?type=mods), publish this directory on the default branch of a public GitHub repository and add the repository topic `herdr-mod`. Herdr says community entries normally appear within an hour.
