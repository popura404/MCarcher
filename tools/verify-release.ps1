# Run in PowerShell 7 from a clean checkout with both npm dependency trees installed.
[CmdletBinding()]
param(
  [ValidateSet('all','core','desktop','scenes','forge')][string]$Group = 'all',
  [string[]]$Scenes = @('quick-start','flat','selection','districts','city-world','mcp','patch-review','planning','styles','ai-planning','terrain','biomes','bundle','road-network','city-planning','packs','skills','rivers'),
  [switch]$Online
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -Raw -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
$run = Join-Path $root ('.qa/v' + $version + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + $Group)
New-Item -ItemType Directory -Path $run | Out-Null
$summary = Join-Path $run 'results.json'
$results = [Collections.Generic.List[object]]::new()
$previous = $env:STUDIO_QA
$limits = $env:MAP_STUDIO_WORLD_LIMIT_TEST

function Invoke-ReleaseCheck([string]$Label,[string]$Program,[string[]]$Arguments) {
  $log = Join-Path $run ($Label + '.log')
  $timer = [Diagnostics.Stopwatch]::StartNew()
  Write-Host ('> ' + $Program + ' ' + ($Arguments -join ' '))
  & $Program @Arguments *> $log
  $code = $LASTEXITCODE
  $timer.Stop()
  $results.Add([ordered]@{
    name = $Label
    command = ($Program + ' ' + ($Arguments -join ' '))
    exit = $code
    milliseconds = $timer.ElapsedMilliseconds
  })
  ConvertTo-Json -InputObject $results | Set-Content -Encoding utf8 -LiteralPath $summary
  Get-Content -LiteralPath $log -Tail 8
  if ($code -ne 0) { throw "Failed $Label (exit $code). See $log" }
}

Push-Location -LiteralPath $root
try {
  Write-Host "MCarcher $version verification in $run"
  if ($Group -in 'all','core') {
    Invoke-ReleaseCheck check npm.cmd @('run','check')
    Invoke-ReleaseCheck build npm.cmd @('run','build')
    $env:MAP_STUDIO_WORLD_LIMIT_TEST = '1'
    Invoke-ReleaseCheck test npm.cmd @('test')
    Invoke-ReleaseCheck smoke npm.cmd @('run','smoke')
  }
  if ($Group -in 'all','desktop') {
    foreach ($step in 'check','build','test') {
      Invoke-ReleaseCheck "desktop-$step" npm.cmd @('run',"desktop:$step")
    }
  }
  if ($Group -in 'all','scenes') {
    foreach ($scene in $Scenes) {
      if ($scene -notmatch '^[a-z]+(-[a-z]+)*$') { throw 'Invalid test name' }
      $env:STUDIO_QA = Join-Path $run $scene
      Invoke-ReleaseCheck "qa-$scene" node @('tools/qa.cjs',"--$scene")
    }
  }
  if ($Group -in 'all','forge') {
    Push-Location -LiteralPath (Join-Path $root 'forge')
    try {
      $flags = @('--no-daemon')
      if (-not $Online) { $flags += '--offline' }
      Invoke-ReleaseCheck forge-build .\gradlew.bat ($flags + 'build')
      Invoke-ReleaseCheck forge-town .\gradlew.bat ($flags + 'verifySavedTown')
      Invoke-ReleaseCheck forge-terrain .\gradlew.bat ($flags + 'verifyTerrain')
      Invoke-ReleaseCheck forge-linked-bundle .\gradlew.bat ($flags + 'verifyLinkedBundle')
      Invoke-ReleaseCheck forge-city .\gradlew.bat ($flags + 'verifyCity')
      Invoke-ReleaseCheck forge-mcp .\gradlew.bat ($flags + @('-PmcpQa','verifyMcpPatch'))
    } finally { Pop-Location }
  }
} finally {
  $env:STUDIO_QA = $previous
  $env:MAP_STUDIO_WORLD_LIMIT_TEST = $limits
  Pop-Location
  Write-Host "Results $summary"
}
