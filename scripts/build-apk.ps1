# PowerShell 7, Windows. Use a local SDK, Gradle installation and debug signing key.
[CmdletBinding()]
param(
    [string]$Sdk = $env:ANDROID_HOME,
    [string]$Gradle,
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
if (!$env:JAVA_HOME) { $env:JAVA_HOME = Split-Path (Split-Path (Get-Command javac.exe).Source) }
if (!$Sdk) { $Sdk = $env:ANDROID_SDK_ROOT }
if (!$Sdk) { $Sdk = Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$env:ANDROID_HOME = (Resolve-Path -LiteralPath $Sdk).Path
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$tools = Join-Path $env:ANDROID_HOME 'build-tools/35.0.0'
foreach ($file in @("$tools/apksigner.bat", "$tools/aapt.exe", "$tools/zipalign.exe", "$env:ANDROID_HOME/platforms/android-36/android.jar")) {
    if (!(Test-Path -LiteralPath $file)) { throw "Missing SDK component: $file" }
}
if (!$Gradle) {
    $cache = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { "$HOME/.gradle" }
    $Gradle = Get-ChildItem "$cache/wrapper/dists/gradle-9.1.0-bin/*/gradle-9.1.0/bin/gradle.bat" -ErrorAction SilentlyContinue |
        Select-Object -First 1 -ExpandProperty FullName
    if (!$Gradle) { $Gradle = (Get-Command gradle.bat).Source }
}
$Gradle = (Resolve-Path -LiteralPath $Gradle).Path

# A fresh staging directory avoids AGP's non-ASCII Windows path restriction and stale resources.
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
if ($tempRoot -match '[^\x00-\x7F]') { throw 'Set TEMP to an ASCII-only directory before running this script.' }
$stage = New-Item -ItemType Directory -Path (Join-Path $tempRoot ("solar-apk-" + [guid]::NewGuid().ToString('N')))
Push-Location $repo
try {
    & npm.cmd run build
    if ($LASTEXITCODE) { throw 'Vite build failed.' }
    & "$repo/node_modules/.bin/cap.cmd" sync android
    if ($LASTEXITCODE) { throw 'Capacitor sync failed.' }

    $native = Join-Path $stage.FullName 'android'
    New-Item -ItemType Directory -Path $native,"$($stage.FullName)/node_modules/@capacitor" | Out-Null
    foreach ($dir in @('android','node_modules/@capacitor/android')) {
        # Copy only build inputs, keeping local signing material and build caches outside the staging tree.
        $destination = Join-Path $stage.FullName $dir
        robocopy $dir $destination /E /XD build .gradle .idea /XF local.properties *.keystore *.jks /NFL /NDL /NJH /NJS /NP
        if ($LASTEXITCODE -ge 8) { throw "Failed to stage $dir" }
    }
    $flags = @('--console=plain', '-p', $native, ':app:assembleDebug')
    if ($Offline) { $flags += '--offline' }
    & $Gradle @flags
    if ($LASTEXITCODE) { throw 'Gradle build failed.' }

    $relative = 'app/build/outputs/apk/debug/app-debug.apk'
    $result = Join-Path $native $relative
    & "$PSScriptRoot/verify-apk.ps1" -Apk $result -BuildTools $tools
    $apk = Join-Path "$repo/android" $relative
    New-Item -ItemType Directory -Path (Split-Path $apk) -Force | Out-Null
    Copy-Item -LiteralPath $result -Destination $apk -Force
    Get-FileHash -LiteralPath $apk -Algorithm SHA256 | Format-List
} finally {
    Pop-Location
    if ($stage.Parent.FullName -eq $tempRoot.TrimEnd('\') -and $stage.Name -match '^solar-apk-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $stage.FullName -Recurse -Force
    }
}
