# Isolated release and launcher fixtures. Never touch real host settings.
$ErrorActionPreference = 'Stop'
$orig = $env:LOCALAPPDATA
$temp = Join-Path ([IO.Path]::GetTempPath()) ("Pollux test " + [guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($temp)
try {
    $env:LOCALAPPDATA = Join-Path $temp 'state'
    Copy-Item "$PSScriptRoot/standalone/*.ps1" $temp
    . "$temp/Update.ps1"
    $base = Join-Path $temp 'Pollux'
    [void][IO.Directory]::CreateDirectory("$base/public")
    [IO.File]::WriteAllText("$temp/VERSION",'v1.0.0')
    $hostScript = @'
param([switch]$Local, [int]$SshPort)
if (!$Local -or $SshPort -ne 2345) { throw 'Lost original arguments' }
& $polluxReady
[IO.File]::ReadAllText("$PSScriptRoot/VERSION").Trim()
'@
    [IO.File]::WriteAllText("$temp/Host.ps1",$hostScript)
    [IO.File]::WriteAllText("$base/Host.ps1",$hostScript)
    foreach ($file in 'Pollux.ps1','Update.ps1','pollux.exe','pollux-apps.exe','public/index.html','public/app.js','public/worker.js','public/ssh.wasm') {
        [IO.File]::WriteAllText("$base/$file",'fixture')
    }
    $fixture = Join-Path $temp 'fixture.zip'
    [IO.File]::WriteAllText("$base/VERSION",'v1.1.0')
    [IO.Compression.ZipFile]::CreateFromDirectory($base,$fixture,'Optimal',$true)
    $hash = (Get-FileHash -LiteralPath $fixture).Hash.ToLowerInvariant()
    $candidate = 'v1.1.0'
    $badHash = $false
    $badProof = $false
    function Get-Download($URL,$Path,$Limit) {
        if ($URL.EndsWith('/latest')) {
            $digest = if ($badHash) { '0'*64 } else { $hash }
            $data = @{tag_name=$candidate; draft=$false; prerelease=$false; assets=@(@{name=$asset; digest="sha256:$digest"})}
            [IO.File]::WriteAllText($Path,($data | ConvertTo-Json -Depth 4))
        } elseif ($URL.EndsWith('.zip')) { Copy-Item $fixture $Path }
        else { [IO.File]::WriteAllText($Path,'test') }
    }
    function Assert-Provenance($Work,$Archive,$Bundle) {
        if ($badProof) { throw 'bad proof' }
    }
    & "$temp/Pollux.ps1" -DisableAutoUpdate
    foreach ($case in 'hash','proof','version') {
        $badHash = $case -eq 'hash'
        $badProof = $case -eq 'proof'
        if ($case -eq 'version') { $candidate = 'v1.2.0' }
        $caught = $false
        try { Find-PolluxUpdate v1.0.0 -Stage } catch { $caught = $true }
        if (!$caught -or (Read-Marker pending)) { throw "Accepted invalid $case" }
    }
    $candidate = 'v1.1.0'
    Find-PolluxUpdate v1.1.1 -Stage
    if (Read-Marker pending) { throw 'Downgrade staged' }
    Find-PolluxUpdate v1.0.0 -Stage
    if ((Read-Marker pending) -ne $candidate) { throw 'Missing staged version' }
    & "$temp/Pollux.ps1" -EnableAutoUpdate
    $result = & "$temp/Pollux.ps1" -Local -SshPort 2345
    if ($result -ne $candidate -or (Read-Marker active) -ne $candidate) { throw 'Activation failed' }
    [void][IO.Directory]::CreateDirectory("$cache/v1.2.0")
    [IO.File]::WriteAllText("$cache/v1.2.0/Host.ps1","throw 'simulated startup failure'")
    Write-Marker pending v1.2.0
    $result = & "$temp/Pollux.ps1" -Local -SshPort 2345
    if ($result -ne $candidate -or (Read-Marker active) -ne $candidate -or (Read-Marker failed) -ne 'v1.2.0') { throw 'Rollback failed' }
    & "$temp/Pollux.ps1" -DisableAutoUpdate
    if ((& "$temp/Pollux.ps1" -Local -SshPort 2345) -ne $candidate) { throw 'Active version did not persist' }
    # Relaunch the running host with its original arguments, then roll back
    # a failing candidate without exiting the launcher.
    [IO.File]::WriteAllText("$cache/$candidate/Host.ps1", $hostScript + @'

if (!(Read-Marker failed)) {
    Write-Marker pending v1.2.0
    $bootState.restart = $true
}
'@)
    [IO.File]::Delete("$cache/failed")
    $result = & "$temp/Pollux.ps1" -Local -SshPort 2345
    if (($result -join ',') -ne "$candidate,$candidate" -or (Read-Marker failed) -ne 'v1.2.0') { throw 'Remote rollback failed' }
    Write-Host 'Update rejection, activation and rollback passed'
} finally {
    $env:LOCALAPPDATA = $orig
    Remove-Item -LiteralPath $temp -Recurse -Force
}
