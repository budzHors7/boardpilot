$firmwareTools = [ordered]@{
    'arm-gnu' = @(
        'bin/arm-none-eabi-gcc.exe', 'bin/arm-none-eabi-g++.exe', 'bin/arm-none-eabi-as.exe',
        'bin/arm-none-eabi-ld.exe', 'bin/arm-none-eabi-ar.exe', 'bin/arm-none-eabi-ranlib.exe',
        'bin/arm-none-eabi-gcc-ar.exe', 'bin/arm-none-eabi-gcc-ranlib.exe',
        'bin/arm-none-eabi-objcopy.exe', 'bin/arm-none-eabi-objdump.exe',
        'libexec/gcc/arm-none-eabi/14.2.1/cc1.exe', 'libexec/gcc/arm-none-eabi/14.2.1/cc1plus.exe',
        'libexec/gcc/arm-none-eabi/14.2.1/collect2.exe'
    )
    'cmake' = @('cmake-3.31.9-windows-x86_64/bin/cmake.exe', 'cmake-3.31.9-windows-x86_64/bin/ctest.exe')
    'ninja' = @('ninja.exe')
    'picotool' = @('picotool/picotool.exe', 'picotool/picotoolConfig.cmake')
    'pico-sdk-tools' = @('pioasm/pioasm.exe', 'pioasm/pioasmConfig.cmake')
}

function Get-IncompleteToolFiles($toolRoot, $name) {
    foreach ($relative in $firmwareTools[$name]) {
        $path = Join-Path (Join-Path $toolRoot $name) $relative
        if (!(Test-Path -LiteralPath $path -PathType Leaf)) { $path }
    }
}
