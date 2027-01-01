# Run as the interactive Windows user. No Windows service is installed.
[CmdletBinding()]
param(
    [switch]$Install, [switch]$Deps, [switch]$Pair,
    [string]$CodexExe,
    [ValidateRange(1,65535)][int]$SshPort = 2222,
    [ValidatePattern('^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$')]
    [string]$PrivateHost,
    [switch]$Local, [switch]$NoQR, [switch]$QrFileOnly,
    [switch]$Funnel, [switch]$EnableFunnelStartup, [switch]$DisableFunnelStartup,
    [switch]$AtSignIn, [switch]$Pages
)
$ErrorActionPreference = 'Stop'
if ($SshPort -eq 8791) { throw 'Port 8791 is reserved for the bridge.' }
if ($AtSignIn) { $startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Pollux Funnel.lnk' }
if ($AtSignIn -and !$Funnel) { throw '-AtSignIn requires -Funnel.' }
if ($Funnel -and ($Local -or $PrivateHost -or $Install -or $Pair -or $Pages)) {
    throw 'Use -Funnel separately. It requires the detected Tailscale hostname and the built-in PWA.'
}

function Get-PolluxTailscaleHost {
    $cli = Get-Command tailscale.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $exe = if ($cli) { $cli.Source } else { "$env:ProgramFiles\Tailscale\tailscale.exe" }
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { return }

    $proc = New-Object System.Diagnostics.Process
    try {
        $proc.StartInfo.FileName = $exe
        $proc.StartInfo.Arguments = 'status --json --peers=false'
        $proc.StartInfo.UseShellExecute = $false
        $proc.StartInfo.RedirectStandardOutput = $true
        $proc.StartInfo.CreateNoWindow = $true
        [void]$proc.Start()
        $output = $proc.StandardOutput.ReadToEndAsync()
        if (!$proc.WaitForExit(4000)) { $proc.Kill(); throw 'Tailscale timed out.' }
        if ($proc.ExitCode -ne 0 -or !$output.Wait(1000)) { throw 'Tailscale status unavailable.' }
        $status = $output.Result | ConvertFrom-Json
        if ($status.BackendState -ne 'Running') { return }
        $dns = ([string]$status.Self.DNSName).TrimEnd('.').ToLowerInvariant()
        if ($dns.Length -le 253 -and $dns -cmatch '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+ts\.net$') {
            $script:TailscaleExe = $exe
            return $dns
        }
        Write-Warning 'Tailscale has no valid ts.net hostname.'
    } catch {
        Write-Warning "Could not detect Tailscale. $($_.Exception.Message)"
    } finally { $proc.Dispose() }
}

if ($Local -and ($PrivateHost -or $Pages)) { throw '-Local cannot be combined with -PrivateHost or -Pages.' }
if (!$Install -and !$PrivateHost -and !$Local) {
    $detected = Get-PolluxTailscaleHost
    if ($AtSignIn) {
        for ($attempt = 0; !$detected -and $attempt -lt 20; $attempt++) {
            if (!(Test-Path -LiteralPath $startup)) { return }
            Start-Sleep -Seconds 3
            $detected = Get-PolluxTailscaleHost
        }
    }
    if ($Funnel) {
        if (!$detected) { throw 'Funnel requires an active Tailscale DNS name. Nothing was exposed.' }
        $config = & $script:TailscaleExe serve status --json
        if ($LASTEXITCODE -ne 0 -or (($config -join '') -replace '\s','') -notin @('null','{}')) {
            throw 'Unable to confirm an empty Tailscale Serve configuration. Review tailscale serve status before using Funnel. No configuration was replaced.'
        }
    }
    if ($detected) {
        $PrivateHost = $detected
        Write-Host "Detected Tailscale hostname: $PrivateHost"
        if (!$Funnel) { Write-Host 'If HTTPS is not set up, run in another console: tailscale serve --bg http://127.0.0.1:8791' }
    } else {
        Write-Host 'No active Tailscale hostname detected. Use -PrivateHost for remote access.'
    }
}
if ($Pages -and !$PrivateHost) { throw '-Pages requires Tailscale or -PrivateHost.' }

if ($PrivateHost -and ($PrivateHost.Length -gt 253 -or $PrivateHost -match '^[0-9.]+$')) {
    throw 'Use a private DNS hostname without a scheme, port or path.'
}
if ($Deps -and !$Install) { throw 'Use -Install -Deps to install Neovim and the optional Codex CLI.' }
$tools = Join-Path $env:LOCALAPPDATA 'Pollux'
$state = Join-Path $tools 'Windows'
$helper = Join-Path $PSScriptRoot 'pollux-apps.exe'
function Show-PolluxPairing {
    $address = if ($PrivateHost) { $PrivateHost.ToLowerInvariant() } else { 'localhost' }
    $command = if ($Pages) { 'qr-pages' } else { 'qr' }
    $image = & $helper $command $address
    if ($LASTEXITCODE -ne 0) { throw 'Unable to create QR. Run -Install first.' }
    Write-Host "Public pairing image: $image"
    if (!$QrFileOnly) {
        try { Start-Process -FilePath $image }
        catch { Write-Warning 'Open the pairing image above manually.' }
    }
}
if ($Pair) {
    if ($Install -or $NoQR) { throw 'Run -Pair separately after installing Pollux.' }
    Show-PolluxPairing
    return
}
# Keep portable tools outside versioned host directories. A running psmux
# server must never hold a file open in a release being replaced.
function Install-PortableTool($Name, $Folder, $Bin, $Url, $Digest, $Required) {
    $dest = Join-Path $tools $Folder
    $exe = Join-Path $dest $Bin
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) {
        $existing = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($existing) {
            if ($Name -ne 'nvim.exe' -or !$Deps) { return }
            $versionLine = (& $existing.Source --version)[0]
            if ($versionLine -match '^NVIM v(\d+\.\d+)' -and [version]$Matches[1] -ge [version]'0.10') { return }
        }
        if (!$Required -and !$Deps) { return }
        $stage = Join-Path $tools ([guid]::NewGuid().ToString())
        New-Item -ItemType Directory -Force $stage | Out-Null
        try {
            Write-Host "Installing $Folder for this Pollux user."
            $archive = Join-Path $stage 'download.zip'
            curl.exe --proto '=https' --proto-redir '=https' -fsSL --retry 3 $Url -o $archive
            if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Digest) {
                throw "$Name download failed verification."
            }
            $expanded = Join-Path $stage 'files'
            Expand-Archive -LiteralPath $archive -DestinationPath $expanded
            if (!(Test-Path -LiteralPath (Join-Path $expanded $Bin) -PathType Leaf)) { throw "Missing $Name in archive." }
            [IO.Directory]::Move($expanded, $dest)
        } finally { Remove-Item -LiteralPath $stage -Recurse -Force }
    }
    $env:Path = (Split-Path -Parent $exe) + ';' + $env:Path
}
Install-PortableTool 'psmux.exe' 'psmux-3.4.0' 'psmux.exe' `
    'https://github.com/psmux/psmux/releases/download/v3.4.0/psmux-v3.4.0-windows-x64.zip' `
    'a66b6be7c13c6fa0dc3660a267b9e34eaa91a4eb7f07fbd55a0468018bd0f721' $true
Install-PortableTool 'nvim.exe' 'neovim-0.11.5' 'nvim-win64\bin\nvim.exe' `
    'https://github.com/neovim/neovim/releases/download/v0.11.5/nvim-win64.zip' `
    '718e731326e7759cf17bbbb33f38975707a2ac85642614686b818ef5fde38f48' $false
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
$server.EnvironmentVariables['POLLUX_RESTART_MODE'] = if ($Funnel) { 'funnel' } else { 'private' }
$restartRequested = $false
$server.EnvironmentVariables['POLLUX_UPDATE_ENGINE'] = (Get-Process -Id $PID).Path
$server.WorkingDirectory = $env:USERPROFILE
if ($CodexExe) {
    $path = (Get-Item -LiteralPath $CodexExe).FullName
    $server.EnvironmentVariables['POLLUX_CODEX'] = $path
    $server.EnvironmentVariables['PATH'] += ';' + (Split-Path $path)
}
$daemon = $null
$bridge = $null
$gate = $null
try {
    $daemon = [System.Diagnostics.Process]::Start($server)
    if ($daemon.WaitForExit(800)) { throw 'SSH host exited. Run setup or check the port.' }
    $bridge = [System.Diagnostics.Process]::Start((New-PolluxStartInfo (Join-Path $PSScriptRoot "pollux.exe")))
    if ($bridge.WaitForExit(500)) { throw 'Bridge could not start. Check port 8791.' }
    if ($Funnel) {
        $guard = New-PolluxStartInfo $helper
        $guard.Arguments = 'funnel "' + $script:TailscaleExe + '"'
        $guard.RedirectStandardInput = $true
        $gate = [System.Diagnostics.Process]::Start($guard)
        if ($gate.WaitForExit(800)) { throw 'Funnel failed to start. Check Tailscale access and permissions.' }
    }
    & $polluxReady
    if ($Pages) { Write-Host 'Open https://vbprojects.github.io/Pollux/' }
    elseif ($PrivateHost) { Write-Host "Open https://$PrivateHost/" }
    else { Write-Host 'Open http://localhost:8791/ on this computer only.' }
    if (!$NoQR) {
        try { Show-PolluxPairing }
        catch { Write-Warning "Pairing QR unavailable. $($_.Exception.Message)" }
    }
    while (!$bridge.WaitForExit(500)) {
        if ($AtSignIn -and !(Test-Path -LiteralPath $startup)) { return }
        if ($gate -and $gate.HasExited) { throw 'Funnel stopped. Shutting down Pollux.' }
        if ($daemon.HasExited) {
            if ($daemon.ExitCode -ne 42) { throw 'Windows SSH host exited.' }
            $restartRequested = $true
            break
        }
    }
    if (!$restartRequested -and $bridge.ExitCode -ne 0) { throw 'Bridge exited unexpectedly.' }
} finally {
    if ($gate -and !$gate.HasExited) {
        $gate.StandardInput.Close()
        [void]$gate.WaitForExit(1500)
    }
    foreach ($proc in @($gate, $bridge, $daemon)) {
        if ($proc) {
            if (!$proc.HasExited) { $proc.Kill(); $proc.WaitForExit() }
            $proc.Dispose()
        }
    }
}

if ($restartRequested) {
    Write-Host 'Restarting Pollux to apply the staged update.'
    # Allow the foreground Tailscale route to disappear before preflight.
    if ($Funnel) {
        for ($i = 0; $i -lt 10; $i++) {
            Start-Sleep -Milliseconds 500
            $config = & $script:TailscaleExe serve status --json
            if ($LASTEXITCODE -eq 0 -and (($config -join '') -replace '\s','') -in @('null','{}')) { break }
        }
    }
    if ($bootState.ContainsKey('restart')) {
        $bootState.restart = $true
    } else {
        # An older bootstrap can run the versioned host but has no restart loop.
        & (Join-Path $PSScriptRoot 'Pollux.ps1') @PSBoundParameters
    }
}
