# Run as the interactive Windows user. No Windows service is installed.
[CmdletBinding()]
param(
    [switch]$Install, [switch]$Deps, [switch]$Pair,
    [string]$CodexExe,
    [ValidateRange(1,65535)][int]$SshPort = 2222,
    [ValidatePattern('^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$')]
    [string]$PrivateHost,
    [switch]$Pages
)
$ErrorActionPreference = 'Stop'
if ($SshPort -eq 8791) { throw 'Port 8791 is reserved for the bridge.' }
if ($Pages -and !$PrivateHost) { throw '-Pages requires -PrivateHost.' }
if ($PrivateHost -and ($PrivateHost.Length -gt 253 -or $PrivateHost -match '^[0-9.]+$')) {
    throw 'Use a private DNS hostname without a scheme, port or path.'
}
if ($Deps -and !$Install) { throw 'Use -Install -Deps to install the optional Codex CLI.' }
$tools = Join-Path $env:LOCALAPPDATA 'Pollux'
$state = Join-Path $tools 'Windows'
$helper = Join-Path $PSScriptRoot 'pollux-apps.exe'
if ($Pair) {
    if ($Install) { throw 'Run -Pair after installing Pollux.' }
    $address = if ($PrivateHost) { $PrivateHost.ToLowerInvariant() } else { 'localhost' }
    $image = & $helper qr $address
    if ($LASTEXITCODE -ne 0) { throw 'Unable to create QR. Run -Install first.' }
    Write-Host "Public pairing image: $image"
    Start-Process -FilePath $image
    return
}
if ($Install) {
    if (!$CodexExe) { $CodexExe = (Get-Command codex.exe -ErrorAction SilentlyContinue).Source }
    if (!$CodexExe -and (Test-Path "$tools\codex.exe")) { $CodexExe = "$tools\codex.exe" }
    if (!$CodexExe -and $Deps) {
        New-Item -ItemType Directory -Force $tools | Out-Null
        $tmp = Join-Path $tools ([guid]::NewGuid().ToString())
        try {
            curl.exe -fsSL --retry 3 'https://github.com/openai/codex/releases/download/rust-v0.180.0/codex-x86_64-pc-windows-msvc.exe' -o $tmp
            if ($LASTEXITCODE -ne 0 -or (Get-FileHash $tmp).Hash -ne '1ced3037c27ab68bd7e53e7ef5801293fea743ec7474b6318d2788c8d0bbf9a2') {
                throw 'Codex download failed verification.'
            }
            $CodexExe = "$tools\codex.exe"
            Move-Item $tmp $CodexExe
        } finally { if (Test-Path $tmp) { Remove-Item -LiteralPath $tmp } }
    }
    & $helper install
    if ($LASTEXITCODE -ne 0) { throw 'Windows setup failed.' }
    if ($CodexExe) {
        $path = (Get-Item -LiteralPath $CodexExe).FullName
        Set-Content "$state\codex-path" -Value $path -Encoding UTF8
        Write-Host "Codex login command: & '$path' login"
    }
    return
}
if (!$CodexExe -and (Test-Path "$state\codex-path")) { $CodexExe = Get-Content "$state\codex-path" -Encoding UTF8 }
function New-PolluxStartInfo([string]$File) {
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $File
    $info.WorkingDirectory = $PSScriptRoot
    $info.UseShellExecute = $false
    $info.EnvironmentVariables['SSH_PORT'] = "$SshPort"
    foreach ($key in 'RELAY_HOST','RELAY_UI_HOST','POLLUX_CODEX') { $info.EnvironmentVariables.Remove($key) }
    if ($PrivateHost) { $info.EnvironmentVariables['RELAY_HOST'] = $PrivateHost.ToLowerInvariant() }
    if ($Pages) { $info.EnvironmentVariables['RELAY_UI_HOST'] = 'vbprojects.github.io' }
    return $info
}
$server = New-PolluxStartInfo $helper
$server.Arguments = 'serve'
$server.WorkingDirectory = $env:USERPROFILE
if ($CodexExe) {
    $path = (Get-Item -LiteralPath $CodexExe).FullName
    $server.EnvironmentVariables['POLLUX_CODEX'] = $path
    $server.EnvironmentVariables['PATH'] += ';' + (Split-Path $path)
}
$daemon = $null
$bridge = $null
try {
    $daemon = [System.Diagnostics.Process]::Start($server)
    if ($daemon.WaitForExit(800)) { throw 'SSH host exited. Run setup or check the port.' }
    $bridge = [System.Diagnostics.Process]::Start((New-PolluxStartInfo "$PSScriptRoot\pollux.exe"))
    while (!$bridge.WaitForExit(500)) {
        if ($daemon.HasExited) { throw 'Windows SSH host exited.' }
    }
    if ($bridge.ExitCode -ne 0) { throw 'Bridge exited unexpectedly.' }
} finally {
    foreach ($proc in @($bridge, $daemon)) {
        if ($proc) {
            if (!$proc.HasExited) { $proc.Kill() }
            $proc.Dispose()
        }
    }
}
