# Portable Windows bridge with a Cygwin or WSL backend.
[CmdletBinding()]
param(
    [switch]$Native,
    [string]$CygwinRoot = "$env:LOCALAPPDATA\Pollux\cygwin64",
    [string]$CodexExe,
    [switch]$Install,
    [switch]$Deps,
    [switch]$EnableSSH,
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9._-]*$')]
    [string]$Distro = 'Ubuntu-24.04',
    [ValidateRange(1,65535)][int]$SshPort = 22,
    [ValidatePattern('^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$')]
    [string]$PrivateHost,
    [switch]$Pages
)
$ErrorActionPreference = 'Stop'
if ($Native -and !$PSBoundParameters.ContainsKey('SshPort')) { $SshPort = 2222 }
if ($Native -and ($EnableSSH -or $PSBoundParameters.ContainsKey('Distro'))) { throw 'The native backend runs its own loopback SSH server.' }
if (!$Native -and ($CodexExe -or $PSBoundParameters.ContainsKey('CygwinRoot'))) { throw 'Use -Native for Cygwin and Codex settings.' }
if ($SshPort -eq 8791) { throw 'Port 8791 is reserved for the bridge.' }
if ($Pages -and !$PrivateHost) { throw '-Pages requires -PrivateHost.' }
if (($Deps -or $EnableSSH) -and !$Install) { throw 'Use -Install to change packages or enable SSH.' }
if ($PrivateHost -and ($PrivateHost.Length -gt 253 -or $PrivateHost -match '^[0-9.]+$')) {
    throw 'Use a private DNS hostname without a scheme, port or path.'
}
if ($Install) {
    if ($PrivateHost) { throw 'Pass -PrivateHost when starting the bridge, separately from -Install.' }
    if ($Native) {
        & "$PSScriptRoot/Native.ps1" -Root $CygwinRoot -Install -Deps:$Deps -Port $SshPort -CodexExe $CodexExe
        return
    }
    $options = @('--apps-only', '--ssh-port', "$SshPort")
    if ($Deps) { $options += '--deps' }
    if ($EnableSSH) {
        Write-Warning 'Enabling the Ubuntu SSH service may expose SSH to your network.'
        $options += '--enable-ssh'
    }
    & wsl.exe --distribution $Distro --cd $PSScriptRoot --exec bash ./setup.sh @options
    if ($LASTEXITCODE -ne 0) { throw "Setup failed. Check wsl.exe -l -v and your Ubuntu user in $Distro." }
    return
}

# Set only the child process environment. Never inherit a previous origin override.
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = Join-Path $PSScriptRoot 'pollux.exe'
$start.WorkingDirectory = $PSScriptRoot
$start.UseShellExecute = $false
$start.EnvironmentVariables['SSH_PORT'] = "$SshPort"
$start.EnvironmentVariables.Remove('RELAY_HOST')
$start.EnvironmentVariables.Remove('RELAY_UI_HOST')
if ($PrivateHost) { $start.EnvironmentVariables['RELAY_HOST'] = $PrivateHost.ToLowerInvariant() }
if ($Pages) { $start.EnvironmentVariables['RELAY_UI_HOST'] = 'vbprojects.github.io' }
$daemon = $null
$bridge = $null
try {
    if ($Native) { $daemon = & "$PSScriptRoot/Native.ps1" -Root $CygwinRoot -Port $SshPort }
    $bridge = [System.Diagnostics.Process]::Start($start)
    while (!$bridge.WaitForExit(500)) {
        if ($daemon -and $daemon.HasExited) { throw 'Cygwin SSH exited.' }
    }
    if ($bridge.ExitCode -ne 0) { throw "Bridge exited with code $($bridge.ExitCode)." }
} finally {
    foreach ($proc in @($bridge, $daemon)) {
        if ($proc) {
            if (!$proc.HasExited) { $proc.Kill() }
            $proc.Dispose()
        }
    }
}
