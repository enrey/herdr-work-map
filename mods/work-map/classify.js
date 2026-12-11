// Which station a Claude Code tool call lights, and the short label it shows.
// A small take on lot-map's rules (github.com/alexeyw/lot-map, MIT): names only, no content kept.

export const STATIONS = ["you", "model", "memory", "files", "shell", "web", "browser", "agents", "skills", "hooks"];
export const TITLES = {
  you: "You", model: "Model", memory: "Memory", files: "Files", shell: "Shell",
  web: "Network", browser: "Browser", agents: "Agents", skills: "Skills", hooks: "Hooks",
};

const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Grep", "Glob", "LSP"]);
const AGENT_TOOLS = /^(Agent|Task|SendMessage|TaskStop|TaskOutput|Monitor|ScheduleWakeup|Cron\w*|ListAgents|RemoteTrigger|Workflow\w*)$/;
const YOU_TOOLS = /^(AskUserQuestion|TodoWrite|Task(Create|Update|List|Get)|EnterPlanMode|ExitPlanMode|PushNotification)$/;
const SKILL_TOOLS = /^(Skill|ToolSearch|SlashCommand)$/;
const MEMORY_PATH = /[\\/]\.claude[\\/].*[\\/]memory[\\/]|[\\/]MEMORY\.md$/i;

// First word of each piece of a shell line, past `sudo`, `env`, `timeout` and the like.
const WRAPPERS = new Set(["sudo", "env", "timeout", "nohup", "time", "xargs", "exec", "&", "."]);
const NET_CMD = /^(curl|wget|gh|ssh|scp|sftp|rsync|ping|nslookup|dig|telnet|nc|npx|bunx|uvx|pnpx|invoke-webrequest|invoke-restmethod|iwr|irm|test-netconnection|az|aws|gcloud|kubectl|helm)$/i;
const NET_SUB = /^(git (push|pull|fetch|clone|ls-remote)|npm (i|install|ci|publish|update)|pnpm (add|install|dlx)|yarn (add|install)|bun (add|install|x)|pip3? install|uv (pip install|add|sync)|docker (pull|push|login)|cargo (install|publish)|go (get|install)|winget install|choco install|scoop install)\b/i;
const FILE_CMD = /^(cat|head|tail|less|more|ls|dir|tree|grep|rg|ag|find|fd|mv|cp|rm|rmdir|mkdir|touch|sed|awk|tee|wc|sort|uniq|cut|diff|stat|file|du|chmod|chown|ln|get-content|gc|get-childitem|gci|select-string|sls|set-content|add-content|out-file|remove-item|ri|copy-item|cpi|move-item|mi|new-item|ni|rename-item|test-path|get-item|resolve-path)$/i;

function pieces(command) {
  return String(command ?? "").slice(0, 8000).split(/&&|\|\||[;|\n]|\$\(|`/).map((p) => {
    const words = p.trim().split(/\s+/).filter(Boolean);
    while (words.length && (WRAPPERS.has(words[0]) || /^\w+=/.test(words[0]))) words.shift();
    if (!words.length) return null;
    const first = words[0].replace(/^["'&]+|["']+$/g, "").split(/[\\/]/).pop().replace(/\.exe$/i, "");
    return { first, two: `${first} ${words[1] ?? ""}`.trim() };
  }).filter(Boolean);
}

export function shellStation(command) {
  if (MEMORY_PATH.test(command ?? "")) return "memory";
  const ps = pieces(command);
  if (!ps.length) return "shell";
  if (ps.some((p) => NET_CMD.test(p.first) || NET_SUB.test(p.two))) return "web";
  if (ps.every((p) => FILE_CMD.test(p.first) || p.first === "cd" || p.first === "echo")) return "files";
  return "shell";
}

const base = (p) => String(p ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "";
const host = (u) => { const m = /^\w+:\/\/([^/?#]+)/.exec(String(u ?? "")); return m ? m[1] : String(u ?? ""); };
const line = (s, n = 80) => { const t = String(s ?? "").split("\n")[0].trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

/** { station, label } for one tool_use block. */
export function classify(name, input = {}) {
  input = input ?? {};
  if (name.startsWith("mcp__")) {
    const [, server = "", tool = ""] = name.split("__");
    const station = /chrome|browser|playwright|puppeteer/i.test(server) ? "browser"
      : /memory/i.test(server) ? "memory" : "web";
    return { station, label: `${server.replace(/^claude_ai_/, "")} · ${tool}` };
  }
  if (FILE_TOOLS.has(name)) {
    const path = input.file_path ?? input.notebook_path ?? input.path ?? "";
    const station = MEMORY_PATH.test(path) ? "memory" : "files";
    const what = name === "Grep" || name === "Glob" ? input.pattern : base(path) || input.pattern;
    return { station, label: `${name} ${line(what, 60)}`.trim() };
  }
  if (name === "Bash" || name === "PowerShell") {
    return { station: shellStation(input.command), label: line(input.description || input.command) };
  }
  if (name === "WebFetch") return { station: "web", label: host(input.url) };
  if (name === "WebSearch") return { station: "web", label: line(input.query) };
  if (AGENT_TOOLS.test(name)) return { station: "agents", label: line(input.description || input.prompt || input.message || name) };
  if (SKILL_TOOLS.test(name)) return { station: "skills", label: line(input.skill || input.query || input.command || name) };
  if (YOU_TOOLS.test(name)) return { station: "you", label: name };
  return { station: "shell", label: name };
}

/** "claude-opus-5-5" → "opus 5.5". */
export function shortModel(id) {
  const m = /claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/i.exec(String(id ?? ""));
  return m ? `${m[1]} ${m[2]}${m[3] ? "." + m[3] : ""}` : String(id ?? "");
}
