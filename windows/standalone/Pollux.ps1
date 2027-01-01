# Run as the interactive Windows user. No Windows service is installed.
[CmdletBinding()]
param(
    [ValidateSet('show','hardware-only','device-bound','synced')][string]$AuthPolicy,
    [switch]$SetFunnelPin, [switch]$ClearFunnelPin,
    [switch]$EnableAutoUpdate, [switch]$DisableAutoUpdate,
    [switch]$CheckForUpdates, [switch]$UpdateNow,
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
if ($PSBoundParameters.ContainsKey('AuthPolicy') -and $PSBoundParameters.Count -ne 1) { throw 'Set the SSH policy separately.' }
if ($SshPort -eq 8791) { throw 'Port 8791 is reserved for the bridge.' }
if ($EnableFunnelStartup -or $DisableFunnelStartup -or $AtSignIn) {
    $startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Pollux Funnel.lnk'
}
if ($EnableFunnelStartup -or $DisableFunnelStartup) {
    if ($PSBoundParameters.Count -ne 1) { throw 'Set the startup option separately.' }
    if ($DisableFunnelStartup) {
        if (Test-Path -LiteralPath $startup) { Remove-Item -LiteralPath $startup }
        Write-Host 'Funnel startup disabled. Stop any manually started instance with Ctrl+C.'
        return
    }
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($startup)
    $link.TargetPath = (Get-Process -Id $PID).Path
    $link.Arguments = '-NoProfile -File "' + $PSCommandPath + '" -Funnel -AtSignIn'
    $link.WorkingDirectory = $PSScriptRoot
    $link.Save()
    Write-Host 'Public Funnel startup enabled for this Windows user at sign-in. Use -DisableFunnelStartup to undo.'
    return
}

. "$PSScriptRoot\Update.ps1"
[void][IO.Directory]::CreateDirectory($cache)
if (($SetFunnelPin -or $ClearFunnelPin -or $EnableAutoUpdate -or $DisableAutoUpdate -or $CheckForUpdates -or $UpdateNow) -and $PSBoundParameters.Count -ne 1) {
    throw 'Run PIN and update commands separately.'
}
if ($DisableAutoUpdate) {
    [IO.File]::WriteAllText($disabled, 'off')
    Write-Host 'Automatic updates disabled. The current version stays active.'
    return
}
if ($EnableAutoUpdate) {
    [IO.File]::Delete($disabled)
    Write-Host 'Automatic updates enabled for the next launch.'
    return
}
$installed = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'VERSION')).Trim()
[void](Read-Version $installed)
$previous = $PSScriptRoot
$active = Read-Marker 'active'
if ($active -and (Read-Version $active) -gt (Read-Version $installed)) {
    $installed = $active
    $previous = Join-Path $cache $active
}
if ($AuthPolicy) {
    $exe = Join-Path $previous 'pollux-apps.exe'
    & $exe auth-policy ($AuthPolicy.ToLowerInvariant())
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read or set the SSH policy.' }
    return
}
if ($SetFunnelPin -or $ClearFunnelPin) {
    $exe = Join-Path $previous 'pollux-apps.exe'
    if ($ClearFunnelPin) {
        & $exe clear-pin
        if ($LASTEXITCODE -ne 0) { throw 'Could not clear the PIN.' }
    } else {
        $first = Read-Host 'New Funnel PIN (10 to 32 random digits, separate from your Titan PIN)' -AsSecureString
        $again = Read-Host 'Confirm Funnel PIN' -AsSecureString
        $info = New-Object Diagnostics.ProcessStartInfo
        $info.FileName = $exe
        $info.Arguments = 'set-pin'
        $info.UseShellExecute = $false
        $info.RedirectStandardInput = $true
        $proc = [Diagnostics.Process]::Start($info)
        try {
            foreach ($secret in $first,$again) {
                $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
                try { $proc.StandardInput.WriteLine([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)) }
                finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
            }
            $proc.StandardInput.Close()
            $proc.WaitForExit()
            if ($proc.ExitCode -ne 0) { throw 'PIN was not saved.' }
        } finally {
            $proc.StandardInput.Close()
            $proc.Dispose()
            $first.Dispose()
            $again.Dispose()
        }
    }
    Write-Host 'Funnel access updated. Restart Pollux to apply it and invalidate existing access cookies.'
    return
}

$launch = !($Install -or $Pair)
$auto = $launch -and ![IO.File]::Exists($disabled)
$pending = Read-Marker 'pending'
if ($pending -and (Read-Version $pending) -le (Read-Version $installed)) { $pending = $null }
if ($CheckForUpdates -or $UpdateNow -or ($auto -and !$pending)) {
    $lock = $null
    try {
        $lock = [IO.File]::Open((Join-Path $cache 'update.lock'), 'OpenOrCreate','ReadWrite','None')
        if (!$pending -or $CheckForUpdates) {
            Find-PolluxUpdate $installed -Stage:(!$CheckForUpdates)
        }
        $pending = Read-Marker 'pending'
    } catch {
        if ($CheckForUpdates -or $UpdateNow) { throw }
        Write-Warning "Update check skipped. Keeping Pollux $installed. $($_.Exception.Message)"
    } finally { if ($lock) { $lock.Dispose() } }
    if ($CheckForUpdates -or $UpdateNow) {
        if ($pending) { Write-Host "Pollux $pending is staged for the next launch." }
        return
    }
}

do {
    # Only commit a trial after its SSH server, bridge and optional gate started.
    $trial = $launch -and $pending -and (Read-Version $pending) -gt (Read-Version $installed)
    $bootState = @{ ready=$false; restart=$false }
    $polluxReady = {
        if ($trial) {
            Write-Marker 'active' $pending
            $bootState.ready = $true
            [IO.File]::Delete((Join-Path $cache 'pending'))
            Write-Host "Updated host and PWA to $pending."
        }
    }
    if ($trial) {
        try {
            & (Join-Path $cache "$pending\Host.ps1") @PSBoundParameters
            if (!$bootState.ready) { throw 'Candidate exited before startup completed.' }
            $installed = $pending
            $previous = Join-Path $cache $installed
        } catch {
            if ($bootState.ready) { throw }
            Write-Warning "Pollux $pending failed to start. Restoring $installed. $($_.Exception.Message)"
            Write-Marker 'failed' $pending
            [IO.File]::Delete((Join-Path $cache 'pending'))
            $trial = $false
        }
    }
    if (!$trial) { & (Join-Path $previous 'Host.ps1') @PSBoundParameters }
    if ($bootState.restart) { $pending = Read-Marker 'pending' }
} while ($bootState.restart)
