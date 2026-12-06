# BoardPilot RP2350 release validation

The device-test release was built from `3c18a3e` for the package
`com.hanise_anda.boardpilot`. APK SHA-256:
`5EE0FC971B3D5246C1394478B92565795A507B45A875E1514A344E82A9255AF4`.
The release is non-debuggable, locally signed, and includes ARM64 and x86_64
native libraries. The two embedded 66,560-byte UF2 files match the release
manifests. An earlier ARM64-only build from `5795f5e` was also installed and
cold-launched on the Galaxy.

## Galaxy A07

ADB confirmed the Galaxy A07 (SM-A075F), accepted the release upgrade,
and reported a successful cold launch of BoardPilot. The installed app
process remained running. The release contains its JavaScript bundle.

| Check | Waveshare RP2350-USB-C | Waveshare RP2350-USB-A |
|---|---|---|
| BOOTSEL drive probe | Earlier Galaxy A07 drive check passed | Earlier Galaxy A07 drive check passed |
| UF2 integrity in APK | Passed | Passed |
| Firmware copy and reboot on this release | Pending hardware test | Pending hardware test |
| CDC permission, identity, version and Console traffic | Pending hardware test | Pending hardware test |
| Real-device unplug, denial, cancellation and recovery cases | Pending hardware test | Pending hardware test |

## Android emulator

The final release cold-launched on the x86_64 emulator with airplane mode enabled. ADB UI checks
opened Control, Devices, Diagnostics, Firmware, and Console through the
bottom tabs. The Console mode toggle and both Waveshare profile selectors
worked. Selecting a drive without an attached board reached the native
firmware check and displayed the BOOTSEL guidance. This run covered the
disconnected UI, with no USB hardware attached to the emulator.

## Automated checks

- 118 Bun tests and 96 Android JVM tests passed. TypeScript and Expo lint passed.
- The initial signed ARM64 release completed with R8 enabled. The follow-up
  release for phone and emulator was assembled without minification.
- Expo Doctor flagged existing SDK 58 package recommendations. A repeated
  online run could not reach the Expo schema API.
