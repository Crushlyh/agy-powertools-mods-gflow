param(
  [switch]$KeepData,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$installer = Join-Path $scriptDir 'install.mjs'

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) { $nodeCmd.Source } else { '' }
if (-not $nodeExe) {
  $agyNode = Join-Path $env:LOCALAPPDATA 'Programs\Antigravity\resources\app\node.exe'
  if (Test-Path $agyNode) { $nodeExe = $agyNode }
}
if (-not $nodeExe) {
  Write-Error 'Node.js >= 22.13 (or Antigravity bundled node.exe) is required.'
  exit 1
}

$argsList = @($installer, '--uninstall')
if ($KeepData) { $argsList += '--keep-data' }
if ($DryRun) { $argsList += '--dry-run' }
& $nodeExe @argsList
exit $LASTEXITCODE
