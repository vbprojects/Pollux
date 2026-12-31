# Stable launcher. Each verified version has its own immutable installation
# directory. Only the small active/pending pointers change during an upgrade.
$repo = 'vbprojects/Pollux'
$asset = 'pollux-windows-native-x86_64.zip'
$cache = Join-Path $env:LOCALAPPDATA 'Pollux\Windows\updates'
$disabled = Join-Path $cache 'disabled'

function Read-Version([string]$Tag) {
    if ($Tag -cnotmatch '^v(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})\z') {
        throw 'Invalid stable release version.'
    }
    return [version]$Tag.Substring(1)
}

function Read-Marker([string]$Name) {
    $path = Join-Path $cache $Name
    if (Test-Path -LiteralPath $path) {
        $tag = [IO.File]::ReadAllText($path).Trim()
        [void](Read-Version $tag)
        return $tag
    }
}

function Write-Marker([string]$Name, [string]$Tag) {
    [void](Read-Version $Tag)
    $temp = Join-Path $cache ([guid]::NewGuid().ToString())
    $path = Join-Path $cache $Name
    [IO.File]::WriteAllText($temp, $Tag)
    if ([IO.File]::Exists($path)) { [IO.File]::Replace($temp, $path, "$path.bak") }
    else { [IO.File]::Move($temp, $path) }
}

function Get-Download([string]$URL, [string]$Path, [long]$Limit) {
    # No GitHub account or user tokens. Restrict redirects to GitHub assets.
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.AllowAutoRedirect = $false
    $client = New-Object System.Net.Http.HttpClient($handler)
    try {
        $client.Timeout = [TimeSpan]::FromSeconds(35)
        $client.MaxResponseContentBufferSize = $Limit
        $client.DefaultRequestHeaders.UserAgent.ParseAdd('Pollux-Updater/1')
        $uri = [uri]$URL
        for ($i=0; $i -lt 5; $i++) {
            if ($uri.Scheme -ne 'https' -or !$uri.IsDefaultPort -or $uri.Host -notin @('api.github.com','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com')) {
                throw 'Unexpected download location.'
            }
            $response = $client.GetAsync($uri).GetAwaiter().GetResult()
            try {
                if ([int]$response.StatusCode -in 301,302,303,307,308) {
                    $uri = [uri]::new($uri, $response.Headers.Location)
                    continue
                }
                [void]$response.EnsureSuccessStatusCode()
                $bytes = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
                [IO.File]::WriteAllBytes($Path, $bytes)
                return
            } finally { $response.Dispose() }
        }
        throw 'Too many download redirects.'
    } finally { $client.Dispose() }
}

function Assert-Hash([string]$Path, [string]$Expected) {
    if ($Expected -notmatch '^[a-f0-9]{64}\z' -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) {
        throw 'Update SHA-256 mismatch.'
    }
}

function Assert-Provenance([string]$Work, [string]$Archive, [string]$Bundle) {
    # Pin the verifier separately from Pollux release metadata. Extract only gh.
    $zip = Join-Path $Work 'verifier.zip'
    $gh = Join-Path $Work 'gh.exe'
    Get-Download 'https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_windows_amd64.zip' $zip 32MB
    Assert-Hash $zip 'fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7'
    $reader = [IO.Compression.ZipFile]::OpenRead($zip)
    try { [IO.Compression.ZipFileExtensions]::ExtractToFile($reader.GetEntry('bin/gh.exe'), $gh) }
    finally { $reader.Dispose() }
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.UseShellExecute = $false
    $info.FileName = $gh
    $info.WorkingDirectory = $Work
    $info.EnvironmentVariables['GH_HOST'] = 'github.com'
    $info.EnvironmentVariables['GH_CONFIG_DIR'] = $Work
    $info.EnvironmentVariables['GH_NO_UPDATE_NOTIFIER'] = '1'
    foreach ($key in 'GH_TOKEN','GITHUB_TOKEN','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN') { $info.EnvironmentVariables.Remove($key) }
    $info.Arguments = 'attestation verify "' + $Archive + '" --bundle "' + $Bundle + '" --repo ' + $repo +
        ' --signer-workflow ' + $repo + '/.github/workflows/publish.yml --source-ref refs/heads/main --deny-self-hosted-runners'
    $proc = [Diagnostics.Process]::Start($info)
    try {
        if (!$proc.WaitForExit(60000)) { $proc.Kill(); throw 'Update verification timed out.' }
        if ($proc.ExitCode -ne 0) { throw 'Untrusted Pollux release attestation.' }
    } finally { $proc.Dispose() }
}

function Expand-PolluxPackage([string]$Archive,[string]$Path,[string]$Tag) {
    $reader = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        $size = 0L
        foreach ($entry in $reader.Entries) {
            $name = $entry.FullName.Replace('\','/')
            if ($name -cnotmatch '^Pollux/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*/)*(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)?\z') { throw 'Invalid archive path.' }
            $size += $entry.Length
            if ($size -gt 256MB -or $reader.Entries.Count -gt 1024) { throw 'Oversized archive.' }
            if ($name.EndsWith('/')) { continue }
            $out = Join-Path $Path $name
            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($out))
            [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $out)
        }
    } finally { $reader.Dispose() }
    $root = Join-Path $Path 'Pollux'
    foreach ($file in 'VERSION','Pollux.ps1','Host.ps1','Update.ps1','pollux.exe','pollux-apps.exe','public/index.html','public/app.js','public/worker.js','public/ssh.wasm') {
        if (![IO.File]::Exists((Join-Path $root $file))) { throw "Missing package file $file" }
    }
    if ([IO.File]::ReadAllText((Join-Path $root 'VERSION')).Trim() -cne $Tag) { throw 'Signed package version mismatch.' }
}

function Find-PolluxUpdate([string]$Current, [switch]$Stage) {
    Add-Type -AssemblyName System.Net.Http
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $work = Join-Path $cache ([guid]::NewGuid().ToString())
    [void][IO.Directory]::CreateDirectory($work)
    try {
        $metadata = Join-Path $work 'release.json'
        Get-Download "https://api.github.com/repos/$repo/releases/latest" $metadata 1MB
        $release = [IO.File]::ReadAllText($metadata) | ConvertFrom-Json
        $tag = [string]$release.tag_name
        if ($release.draft -ne $false -or $release.prerelease -ne $false) { throw 'Expected a stable release.' }
        $version = Read-Version $tag
        if ($version -le (Read-Version $Current)) {
            if ($env:POLLUX_UPDATE_REPORT -eq '1') { Write-Output "POLLUX-LATEST $Current" }
            Write-Host "Pollux $Current is current."
            return
        }
        if ($env:POLLUX_UPDATE_REPORT -eq '1') { Write-Output "POLLUX-LATEST $tag" }
        Write-Host "Pollux $tag is available."
        if (!$Stage) { return }
        $failed = Read-Marker 'failed'
        if ($failed -and (Read-Version $tag) -le (Read-Version $failed)) { throw 'Skipping a previously failed update.' }
        $base = "https://github.com/$repo/releases/download/$tag"
        $entries = @($release.assets | Where-Object { $_.name -ceq $asset })
        if ($entries.Count -ne 1 -or $entries[0].digest -cnotmatch '^sha256:[a-f0-9]{64}\z') { throw 'Missing Windows package digest.' }
        $zip = Join-Path $work $asset
        $bundle = "$zip.jsonl"
        Get-Download "$base/$asset" $zip 64MB
        Assert-Hash $zip $entries[0].digest.Substring(7)
        Get-Download "$base/$asset.jsonl" $bundle 2MB
        Assert-Provenance $work $zip $bundle
        Expand-PolluxPackage $zip $work $tag
        [IO.Directory]::Move((Join-Path $work 'Pollux'), (Join-Path $cache $tag))
        Write-Marker 'pending' $tag
        Write-Host "Verified and staged Pollux $tag."
    } finally { Remove-Item -LiteralPath $work -Recurse -Force }
}
