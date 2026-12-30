# Called by Pollux.ps1. The user owns the Cygwin installation and SSH daemon.
param([string]$Root, [switch]$Install, [switch]$Deps, [int]$Port, [string]$CodexExe)
$ErrorActionPreference = 'Stop'
$tools = Join-Path $env:LOCALAPPDATA 'Pollux'
$bash = Join-Path $Root 'bin\bash.exe'
function Get-VerifiedFile($Url, $File, $Hash) {
    curl.exe -fsSL --retry 3 $Url -o $File
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash $File).Hash -ne $Hash) {
        throw "Download verification failed for $Url. Install manually or update Pollux."
    }
}
if ($Deps) {
    New-Item -ItemType Directory -Force $tools | Out-Null
    if (!(Test-Path $bash)) {
        $setup = Join-Path $tools 'setup-x86_64.exe'
        Get-VerifiedFile 'https://cygwin.com/setup-x86_64.exe' $setup '9d31ffc08b14eaaf5ddf15799a934f6bc1be3d87ed986736cb1980c508ed9502'
        $options = "-B -q -n -N -d -R `"$Root`" -l `"$tools\packages`" -s https://mirrors.kernel.org/sourceware/cygwin/ -P openssh,tmux"
        $p = Start-Process $setup -ArgumentList $options -Wait -PassThru
        if ($p.ExitCode -ne 0) { throw "Cygwin setup exited with $($p.ExitCode)" }
    }
    if (!$CodexExe -and !(Get-Command codex.exe -ErrorAction SilentlyContinue) -and !(Test-Path "$tools\codex.exe")) {
        Get-VerifiedFile 'https://github.com/openai/codex/releases/download/rust-v0.180.0/codex-x86_64-pc-windows-msvc.exe' "$tools\codex.download" '1ced3037c27ab68bd7e53e7ef5801293fea743ec7474b6318d2788c8d0bbf9a2'
        Move-Item "$tools\codex.download" "$tools\codex.exe"
    }
}
if (!(Test-Path $bash)) { throw 'Install Cygwin with openssh and tmux or use -Native -Install -Deps.' }
if ($Install) {
    if (!$CodexExe) { $CodexExe = (Get-Command codex.exe -ErrorAction SilentlyContinue).Source }
    if (!$CodexExe -and (Test-Path "$tools\codex.exe")) { $CodexExe = "$tools\codex.exe" }
    if ($CodexExe) {
        $env:POLLUX_CODEX = (Get-Item -LiteralPath $CodexExe).FullName
        Write-Host "Codex login command: & '$env:POLLUX_CODEX' login"
    } else { Write-Warning 'Codex unavailable. Reinstall with -CodexExe to enable chat.' }
    Push-Location $PSScriptRoot
    try {
        & $bash --noprofile --norc ./cygwin.sh install
        if ($LASTEXITCODE -ne 0) { throw 'Cygwin configuration failed.' }
    } finally { Pop-Location }
    return
}
$info = New-Object System.Diagnostics.ProcessStartInfo
$info.FileName = $bash
$info.WorkingDirectory = $PSScriptRoot
$info.UseShellExecute = $false
$info.Arguments = "--noprofile --norc ./cygwin.sh start $Port"
$daemon = [System.Diagnostics.Process]::Start($info)
if ($daemon.WaitForExit(1200)) { throw "Cygwin SSH failed to start on port $Port. Check the installation and port." }
return $daemon
