# Work Map

**See what your agent is doing.** Watch tool calls light up as they happen, follow the trail between them, and spot failures at a glance. Work Map brings live activity from the focused coding agent into Herdr Desktop.

![Work Map showing a sample coding session](preview.png)

## Compatibility

Use Herdr Desktop on native Windows. The package was checked with Herdr Desktop 0.1.21. Adapters read local Claude Code and Codex session files in their default locations. OpenCode support is for the IT2Code build with its local session service. Remote terminals, WSL terminals, and other OpenCode distributions are outside the supported setup.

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
    "command": "node \"C:/path/to/herdr-app/mods/work-map/statusline.mjs\""
  }
}
```

The status line writes the rate-limit percentages and reset times received from Claude Code to `~/.claude/work-map-rate.json`. The two rings show these snapshots for one account per Windows user.

## Local access

Work Map reads local agent transcripts and session metadata, queries the Windows process table through PowerShell, and sends authenticated HTTP requests to the IT2Code loopback service when that adapter is in use. The service credential stays in memory. Activity and command summaries can appear in the panel. The optional Claude Code status line writes only rate-limit data and its timestamp.

## Gallery package

`RECIPE.md` describes how to rebuild the mod, and `preview.png` shows it with sample data. To list this package in the [Herdr Gallery](https://herdr.dev/gallery/?type=mods), publish this directory on the default branch of a public GitHub repository and add the repository topic `herdr-mod`. Herdr says community entries normally appear within an hour.
