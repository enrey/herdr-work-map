# Facts the Work Map mod can't read itself on Windows. Prints plain lines; never file contents beyond a session's header.
param([string]$What, [string]$Arg)
$ErrorActionPreference = 'SilentlyContinue'

if ($What -eq 'procs') {
  # pid ppid created-ms name
  Get-CimInstance Win32_Process | ForEach-Object {
    "{0} {1} {2} {3}" -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.Name
  }
}

if ($What -eq 'codexpath' -and $Arg -match '^[0-9a-fA-F-]+$') {
  Get-ChildItem (Join-Path $HOME '.codex\sessions') -Recurse -Filter "rollout-*$Arg.jsonl" | Select-Object -First 1 -ExpandProperty FullName
}

if ($What -eq 'codex') {
  # modified-ms <tab> path <tab> cwd (JSON-escaped) <tab> session start (ISO): recent Codex rollouts, newest first.
  $cut = (Get-Date).AddDays(-14)
  Get-ChildItem (Join-Path $HOME '.codex\sessions') -Recurse -Filter 'rollout-*.jsonl' |
    Where-Object { $_.LastWriteTime -gt $cut } | Sort-Object LastWriteTime -Descending | Select-Object -First 80 |
    ForEach-Object {
      $fs = [IO.File]::Open($_.FullName, 'Open', 'Read', 'ReadWrite')
      $buf = New-Object byte[] 3000; $n = $fs.Read($buf, 0, 3000); $fs.Close()
      $head = [Text.Encoding]::UTF8.GetString($buf, 0, $n)
      $cwd = if ($head -match '"cwd":"((?:[^"\\]|\\.)*)"') { $Matches[1] } else { '' }
      $ts = if ($head -match '"payload":\{.*?"timestamp":"([^"]+)"') { $Matches[1] } else { '' }
      "{0}`t{1}`t{2}`t{3}" -f ([DateTimeOffset]$_.LastWriteTimeUtc).ToUnixTimeMilliseconds(), $_.FullName, $cwd, $ts
    }
}
