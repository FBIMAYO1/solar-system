# PowerShell 7, Windows and Linux. Verify the exact web build used for this APK.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Apk,
    [string]$BuildTools = (Join-Path $env:ANDROID_HOME 'build-tools/35.0.0')
)
$ErrorActionPreference = 'Stop'
$Apk = (Resolve-Path -LiteralPath $Apk).Path
$dist = (Resolve-Path -LiteralPath "$PSScriptRoot/../dist").Path
$signer = if ($IsWindows) { 'apksigner.bat' } else { 'apksigner' }
$exe = if ($IsWindows) { '.exe' } else { '' }

& "$BuildTools/$signer" verify --verbose --print-certs $Apk
if ($LASTEXITCODE) { throw 'APK signature verification failed.' }
& "$BuildTools/zipalign$exe" -c 4 $Apk
if ($LASTEXITCODE) { throw 'APK alignment verification failed.' }
# Windows aapt cannot open an absolute path containing Chinese directory names.
$aapt = (Resolve-Path -LiteralPath "$BuildTools/aapt$exe").Path
Push-Location -LiteralPath (Split-Path -Parent $Apk)
try {
    $info = & $aapt dump badging (Split-Path -Leaf $Apk)
    if ($LASTEXITCODE) { throw 'Cannot read the APK manifest.' }
    if (!($info -match "^package: name='com\.solarsystem\.app'")) { throw 'Unexpected package ID.' }
} finally { Pop-Location }

$zip = [IO.Compression.ZipFile]::OpenRead($Apk)
try {
    if (!(Test-Path -LiteralPath "$dist/index.html" -PathType Leaf)) { throw 'Missing dist/index.html.' }
    $files = @(Get-ChildItem -LiteralPath $dist -File -Recurse)
    foreach ($file in $files) {
        $name = [IO.Path]::GetRelativePath($dist, $file.FullName).Replace('\','/')
        $entry = $zip.GetEntry("assets/public/$name")
        if (!$entry) { throw "APK is missing $name" }
        $stream = $entry.Open()
        try { $actual = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
        finally { $stream.Dispose() }
        if ($actual -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
            throw "Packaged file differs from dist: $name"
        }
    }
    Write-Host "Verified $($files.Count) bundled web files."
} finally { $zip.Dispose() }
