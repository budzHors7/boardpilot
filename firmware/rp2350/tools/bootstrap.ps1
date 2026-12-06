# Windows x64. Upstream release digests are pinned before any binary is unpacked.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/tool-cache.ps1"
$toolRoot = Join-Path (Split-Path $PSScriptRoot) '.tools'
$downloadRoot = Join-Path $toolRoot 'downloads'
New-Item -ItemType Directory -Force $downloadRoot | Out-Null

function Install-Archive($name, $url, $digest) {
    $dest = Join-Path $toolRoot $name
    $marker = Join-Path $dest '.boardpilot-sha256'
    if ((Test-Path -LiteralPath $marker) -and (Get-Content -Raw $marker).Trim() -eq $digest -and
        !(Get-IncompleteToolFiles $toolRoot $name)) { return }
    $archive = Join-Path $downloadRoot "$name.zip"
    if (!(Test-Path -LiteralPath $archive) -or (Get-FileHash $archive).Hash -ne $digest) {
        & curl.exe --fail --location --retry 3 --silent --show-error --output "$archive.part" $url
        if ($LASTEXITCODE -ne 0) { throw "Download failed for $name" }
        if ((Get-FileHash "$archive.part").Hash -ne $digest) { throw "Download digest mismatch for $name" }
        Move-Item -Force -LiteralPath "$archive.part" -Destination $archive
    }
    New-Item -ItemType Directory -Force $dest | Out-Null
    & tar.exe -xf $archive -C $dest
    if ($LASTEXITCODE -ne 0) { throw "Extraction failed for $name" }
    $missing = Get-IncompleteToolFiles $toolRoot $name
    if ($missing) { throw "Incomplete $name installation. Missing $($missing -join ', ')" }
    Set-Content -Encoding ascii $marker $digest
    Write-Host "Installed $name ($digest)"
}

function Install-Source($dest, $url, $commit) {
    if (!(Test-Path -LiteralPath "$dest/.git")) {
        & git init -q $dest
        if ($LASTEXITCODE -ne 0) { throw "git init failed for $dest" }
    }
    & git -C $dest cat-file -e "${commit}^{commit}" 2>$null
    if ($LASTEXITCODE -ne 0) {
        & git -C $dest -c fetch.fsckObjects=true fetch --quiet --depth 1 $url $commit
        if ($LASTEXITCODE -ne 0) { throw "Could not fetch pinned source $commit" }
    }
    & git -C $dest -c core.longpaths=true -c core.autocrlf=false checkout --quiet --detach $commit
    if ($LASTEXITCODE -ne 0 -or (& git -C $dest rev-parse HEAD) -ne $commit) { throw "Source pin mismatch for $dest" }
    if (& git -C $dest status --porcelain --untracked-files=normal --ignore-submodules=all) { throw "Modified source in $dest" }
    Write-Host "Verified $dest at $commit"
}

$sdk = Join-Path $toolRoot 'pico-sdk'
Install-Source $sdk 'https://github.com/raspberrypi/pico-sdk.git' '079c6f39023649b154152db30f1d781e884879bc'
# Only the USB device stack is needed. This is the gitlink in SDK 2.3.1.
Install-Source "$sdk/lib/tinyusb" 'https://github.com/hathach/tinyusb.git' '86ad6e56c1700e85f1c5678607a762cfe3aa2f47'
Install-Archive 'ninja' 'https://github.com/ninja-build/ninja/releases/download/v1.13.1/ninja-win.zip' '26a40fa8595694dec2fad4911e62d29e10525d2133c9a4230b66397774ae25bf'
Install-Archive 'cmake' 'https://github.com/Kitware/CMake/releases/download/v3.31.9/cmake-3.31.9-windows-x86_64.zip' 'dc16867d0c0ffb35026976aff119335d5b47def44e76ae82ffafdc1f98b3d59d'
Install-Archive 'picotool' 'https://github.com/raspberrypi/pico-sdk-tools/releases/download/v2.3.1-0/picotool-2.3.1-x64-win.zip' '68730be0813f8f35be2cca147cf7f1572662d5dcf0f5ba468e02a6dd9e85db2b'
Install-Archive 'pico-sdk-tools' 'https://github.com/raspberrypi/pico-sdk-tools/releases/download/v2.3.1-0/pico-sdk-tools-2.3.1-x64-win.zip' 'c5d18dae371eb088da61a038ccf56a23fbd19171a319461efebeae1646c06ade'
Install-Archive 'arm-gnu' 'https://developer.arm.com/-/media/Files/downloads/gnu/14.2.rel1/binrel/arm-gnu-toolchain-14.2.rel1-mingw-w64-i686-arm-none-eabi.zip' '6facb152ce431ba9a4517e939ea46f057380f8f1e56b62e8712b3f3b87d994e1'
