# Run after npm run build with the pinned Windows Lean toolchain, Go and Python.
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
function Invoke-Checked {
    $program, $arguments = $args
    & $program @arguments
    if ($LASTEXITCODE -ne 0) { throw "$program failed with exit code $LASTEXITCODE" }
}
$version = (Get-Content lean-http/lean-toolchain).Split(':')[-1].TrimStart('v')
if ((lean --version) -notlike "*version $version,*") { throw "Expected Lean $version" }
$prefix = lean --print-prefix
$dir = Join-Path ([IO.Path]::GetTempPath()) ("pollux-" + [guid]::NewGuid())
$out = "$dir/Pollux"
New-Item -ItemType Directory -Path "$out/lean-http" -Force | Out-Null
try {
    Invoke-Checked lean -c "$dir/Server.c" lean-http/Server.lean
    Invoke-Checked leanc -O2 -o "$out/pollux.exe" "$dir/Server.c" lean-http/handshake-win.c -lcrypt32
    Copy-Item public,policy.json,THIRD_PARTY.txt,setup.sh,windows/Pollux.ps1,windows/Native.ps1,windows/cygwin.sh,windows/session.sh,windows/README.md "$out/" -Recurse
    Copy-Item "$prefix/LICENSE","$prefix/LICENSES" "$out/lean-http/"
    Invoke-Checked go test ./apps
    Invoke-Checked go build -trimpath -ldflags '-s -w' -o "$out/pollux-apps.exe" ./apps
    $env:GOOS = 'linux'
    $env:GOARCH = 'amd64'
    $env:CGO_ENABLED = '0'
    Invoke-Checked go build -trimpath -ldflags '-s -w' -o "$out/lean-http/pollux-apps" ./apps
    Invoke-Checked python lean-http/test.py "$out/pollux.exe"
    $zip = 'pollux-windows-x86_64.zip'
    Compress-Archive -Path $out -DestinationPath $zip -Force
    $hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content SHA256SUMS "$hash  $zip" -Encoding ascii
} finally {
    Remove-Item -LiteralPath $dir -Recurse -Force
}
