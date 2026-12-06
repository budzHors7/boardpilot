# Windows x64. Run bootstrap.ps1 first. Native host tests use Visual Studio Build Tools.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/tool-cache.ps1"
$firmware = (Resolve-Path (Split-Path $PSScriptRoot)).Path
$toolRoot = Join-Path $firmware '.tools'
$buildRoot = Join-Path $firmware '.build'
$cmake = Join-Path $toolRoot 'cmake/cmake-3.31.9-windows-x86_64/bin/cmake.exe'
$ctest = Join-Path $toolRoot 'cmake/cmake-3.31.9-windows-x86_64/bin/ctest.exe'
$ninja = Join-Path $toolRoot 'ninja/ninja.exe'
$picotool = Join-Path $toolRoot 'picotool/picotool/picotool.exe'

foreach ($name in $firmwareTools.Keys) {
    $missing = Get-IncompleteToolFiles $toolRoot $name
    if ($missing) { throw "Run bootstrap.ps1 first. Missing $($missing -join ', ')" }
}
if (!(Get-Command bun -ErrorAction SilentlyContinue)) { throw 'Bun is required to validate and package the firmware.' }

if (!(Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    $visualStudio = if (Test-Path -LiteralPath $vswhere) {
        & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    }
    if (!$visualStudio) { throw 'Install Visual Studio Build Tools with the C++ desktop workload for native protocol tests.' }
    Import-Module (Join-Path $visualStudio 'Common7/Tools/Microsoft.VisualStudio.DevShell.dll')
    Enter-VsDevShell -VsInstallPath $visualStudio -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64'
}

function New-CleanBuildPath($name) {
    $path = Join-Path $buildRoot $name
    if (Test-Path -LiteralPath $path) {
        $item = Get-Item -LiteralPath $path -Force
        if ($item.Parent.FullName -ne $buildRoot -or $item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Unexpected build directory $path"
        }
        Remove-Item -LiteralPath $item.FullName -Recurse -Force
    }
    return $path
}

New-Item -ItemType Directory -Force -Path $buildRoot | Out-Null
$buildDirectory = Get-Item -LiteralPath $buildRoot -Force
if ($buildDirectory.Parent.FullName -ne $firmware -or $buildDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "Unexpected build root $buildRoot"
}
$buildLock = [IO.File]::Open((Join-Path $buildRoot 'boardpilot-build.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $profiles = 'usb-c', 'usb-a'
    $configure = '-S', $firmware, '-G', 'Ninja', "-DCMAKE_MAKE_PROGRAM=$ninja"
    foreach ($profile in $profiles) {
        $hostBuild = New-CleanBuildPath "host-$profile"
        & $cmake @configure -B $hostBuild '-DCMAKE_BUILD_TYPE=Debug' '-DBOARDPILOT_HOST_TEST=ON' "-DBOARDPILOT_PROFILE=$profile"
        if ($LASTEXITCODE) { throw "Host test configure failed for $profile" }
        & $cmake --build $hostBuild --parallel 6
        if ($LASTEXITCODE) { throw "Host test build failed for $profile" }
        & $ctest --test-dir $hostBuild --output-on-failure --no-tests=error
        if ($LASTEXITCODE) { throw "Protocol host tests failed for $profile" }
    }
    foreach ($profile in $profiles) {
        $build = New-CleanBuildPath $profile
        & $cmake @configure -B $build '-DCMAKE_BUILD_TYPE=Release' `
            "-DPICO_SDK_PATH=$toolRoot/pico-sdk" "-DPICO_TOOLCHAIN_PATH=$toolRoot/arm-gnu" `
            "-Dpicotool_DIR=$toolRoot/picotool/picotool" "-Dpioasm_DIR=$toolRoot/pico-sdk-tools/pioasm" `
            "-DBOARDPILOT_PROFILE=$profile"
        if ($LASTEXITCODE) { throw "Configure failed for $profile" }
        & $cmake --build $build --parallel 6
        if ($LASTEXITCODE) { throw "Build failed for $profile" }
        & $picotool info -a "$build/boardpilot.uf2"
        if ($LASTEXITCODE) { throw "picotool inspection failed for $profile" }
    }

    # Publish one snapshot after both builds finish. It gives direct packaging a
    # complete pair while the next build updates the mutable profile directories.
    $candidates = [ordered]@{}
    foreach ($profile in $profiles) {
        $bytes = [IO.File]::ReadAllBytes((Join-Path $buildRoot "$profile/boardpilot.uf2"))
        $candidates[$profile] = [Convert]::ToBase64String($bytes)
    }
    $snapshot = Join-Path $buildRoot 'release-candidates.json'
    $pending = Join-Path $buildRoot 'release-candidates.pending.json'
    [IO.File]::WriteAllText($pending, (ConvertTo-Json -InputObject $candidates -Compress))
    if ([IO.File]::Exists($snapshot)) {
        [IO.File]::Replace($pending, $snapshot, [NullString]::Value)
    } else {
        [IO.File]::Move($pending, $snapshot)
    }

    & bun "$PSScriptRoot/verify-artifacts.ts" --package
    if ($LASTEXITCODE) { throw 'Artifact verification or packaging failed' }
} finally {
    $buildLock.Dispose()
}
