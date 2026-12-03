# Life Hub - Windows checkup (read only).
#
# Lists every git repository under a folder and says, for each, whether this computer's copy
# matches GitHub: the branch, commits not pushed yet (ahead), commits on GitHub not pulled yet
# (behind), uncommitted changes, stashes and local branches GitHub has never seen.
# It changes nothing in the repositories. With -Fetch (the default) it runs `git fetch`, which
# only updates what this copy knows about GitHub; it never touches your files or branches.
#
# Run in PowerShell (Windows PowerShell 5.1 or PowerShell 7):
#   powershell -ExecutionPolicy Bypass -File .\scripts\audit-windows.ps1 -Root "$HOME\Documents\GitHub"
# Options:
#   -Root <folder>   where your repositories are (default: your home folder; searched 3 levels deep)
#   -NoFetch         do not contact GitHub (faster, but ahead/behind may be out of date)
#   -Csv <file>      also save the table as a CSV file
# Then paste the output into Claude.

param(
  [string]$Root = $HOME,
  [switch]$NoFetch,
  [string]$Csv = ''
)

$ErrorActionPreference = 'Continue'
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Write-Error 'git is not installed or not on PATH.'; exit 1 }
if (-not (Test-Path $Root)) { Write-Error "Folder not found: $Root"; exit 1 }

function Git-Out([string]$dir, [string[]]$gitArgs) {
  $out = & git -C $dir @gitArgs 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  return $out
}

# Folders that hold a .git entry, at most 3 levels below Root, skipping node_modules.
$repos = Get-ChildItem -Path $Root -Directory -Recurse -Depth 3 -Force -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -eq '.git' -and $_.FullName -notmatch '\\node_modules\\' } |
  ForEach-Object { $_.Parent.FullName } | Sort-Object -Unique

if (-not $repos) { Write-Host "No git repositories found under $Root"; exit 0 }

$rows = foreach ($dir in $repos) {
  $remote = (Git-Out $dir @('remote', 'get-url', 'origin'))
  if (-not $NoFetch -and $remote) { & git -C $dir fetch --quiet --prune origin 2>$null | Out-Null }

  $branch = (Git-Out $dir @('rev-parse', '--abbrev-ref', 'HEAD'))
  $upstream = (Git-Out $dir @('rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'))
  $ahead = ''; $behind = ''
  if ($upstream) {
    $counts = (Git-Out $dir @('rev-list', '--left-right', '--count', "HEAD...$upstream"))
    if ($counts) { $parts = ($counts -split '\s+'); $ahead = $parts[0]; $behind = $parts[1] }
  }
  $status = @(Git-Out $dir @('status', '--porcelain'))
  $changed = @($status | Where-Object { $_ -and -not $_.StartsWith('??') }).Count
  $untracked = @($status | Where-Object { $_ -and $_.StartsWith('??') }).Count
  $stashes = @(Git-Out $dir @('stash', 'list') | Where-Object { $_ }).Count
  # Local branches with no copy on GitHub, or with commits GitHub does not have.
  $localOnly = @()
  foreach ($line in @(Git-Out $dir @('for-each-ref', '--format=%(refname:short)|%(upstream:short)|%(upstream:track)', 'refs/heads'))) {
    if (-not $line) { continue }
    $f = $line -split '\|', 3
    if (-not $f[1]) { $localOnly += "$($f[0])(no-remote)" }
    elseif ($f[2] -match 'gone') { $localOnly += "$($f[0])(deleted-on-github)" }
    elseif ($f[2] -match 'ahead') { $localOnly += "$($f[0])$($f[2])" }
  }
  # Ignored folders that only exist on this computer (e.g. music's art-wide, lyrics-local).
  $localData = @()
  foreach ($name in @('art-wide', 'lyrics-local', '.narration', 'narration-listen')) {
    $p = Join-Path $dir $name
    if (Test-Path $p) {
      $size = (Get-ChildItem $p -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum
      $localData += ('{0}={1:N0}MB' -f $name, ($size / 1MB))
    }
  }

  $verdict = 'OK'
  if (-not $remote) { $verdict = 'NO-REMOTE' }
  elseif ($changed -or $untracked -or $stashes -or [int]("0$ahead") -gt 0 -or $localOnly.Count) { $verdict = 'LOCAL-ONLY-WORK' }
  elseif ([int]("0$behind") -gt 0) { $verdict = 'NEEDS-PULL' }
  elseif ($branch -ne 'main' -and $branch -ne 'master') { $verdict = 'NOT-ON-MAIN' }

  [pscustomobject]@{
    Repo       = Split-Path $dir -Leaf
    Verdict    = $verdict
    Branch     = $branch
    Ahead      = $ahead
    Behind     = $behind
    Changed    = $changed
    Untracked  = $untracked
    Stashes    = $stashes
    LocalOnly  = ($localOnly -join ' ')
    LocalData  = ($localData -join ' ')
    Remote     = $remote
    Path       = $dir
  }
}

$rows | Format-Table Repo, Verdict, Branch, Ahead, Behind, Changed, Untracked, Stashes, LocalOnly, LocalData -AutoSize -Wrap
Write-Host ''
Write-Host 'Verdict: OK = same as GitHub | NEEDS-PULL = GitHub is newer (git pull) | NOT-ON-MAIN = a side branch is checked out'
Write-Host '         LOCAL-ONLY-WORK = something here is not on GitHub yet (see Changed/Untracked/Stashes/Ahead/LocalOnly)'
Write-Host '         NO-REMOTE = folder was never connected to GitHub'
Write-Host ''
$rows | ForEach-Object {
  if ($_.Verdict -eq 'LOCAL-ONLY-WORK' -and ($_.Changed -or $_.Untracked)) {
    Write-Host "--- $($_.Repo): uncommitted files"
    & git -C $_.Path status --short 2>$null | Select-Object -First 30
  }
}
if ($Csv) { $rows | Export-Csv -Path $Csv -NoTypeInformation -Encoding UTF8; Write-Host "Saved $Csv" }
