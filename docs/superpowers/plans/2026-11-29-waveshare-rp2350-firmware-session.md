# Waveshare RP2350 Firmware and Session Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Install profile-specific BoardPilot UF2 firmware on Waveshare RP2350-USB-C and RP2350-USB-A boards from Android, reconnect over USB CDC, and show a handshake-backed connected session and board details.

**Architecture:** A CNG-safe local Expo module owns Android USB enumeration, SAF tree access, USB permission, CDC I/O, and firmware asset streaming. TypeScript owns board profiles, UF2/manifest validation, protocol framing, session state, and UI. Two Pico SDK firmware builds share one bounded protocol implementation but compile distinct board IDs and produce separate UF2 artifacts and manifests.

**Tech Stack:** Expo SDK 58, React Native 0.88, Expo Router NativeTabs, TypeScript 6, Kotlin Expo Modules API, Android Storage Access Framework, usb-serial-for-android 3.12.0, Bun tests, Pico SDK 2.3.1, RP2350 Arm Secure UF2.

**Spec:** `docs/superpowers/specs/2026-11-29-waveshare-rp2350-usb-firmware-session-design.md`

## Global Constraints

- Android is the only firmware-installation and USB-session target in this phase.
- Supported profiles are exactly `waveshare.rp2350-usb-c` and `waveshare.rp2350-usb-a`.
- Both profiles use RP2350A, 2 MB flash, GPIO 16 WS2812 hardware, and UF2 family `0xE48BFF59`.
- The native Type-C connector is the programming/session port on both boards; the secondary PIO connector stays inactive.
- Never infer a flash target from VID/PID or volume metadata. The user explicitly selects a profile.
- Never mark a descriptor-only device, completed file copy, or expected detach as connected or successfully updated.
- Never edit generated `android/` or `ios/` files. Persist native configuration in the local module or a config plugin.
- Preserve the current screens, bottom navigation, typography, colors, assets, and unrelated behavior.
- Flash only bundled artifacts whose board ID, SHA-256, size, UF2 family, block set, and address range validate.
- Do not configure PIO-USB pins, implement raw PICOBOOT, accept arbitrary UF2 files, or add fake controls to release builds.
- Use `bunx` for Expo, TypeScript, and lint commands.
- Stop after Task 2 if the Galaxy A07 cannot select and write the RP2350 BOOTSEL root through SAF.

## Review Focus

- BOOTSEL volume disappears while the output stream is closing. Treat the copy as indeterminate and let the CDC identity handshake decide success.
- Android assigns a new ephemeral `deviceId` after reboot. Rescan and match the firmware-reported board ID, never the old ID.
- A valid RP2350 volume is selected with the wrong carrier profile. Permit no ready session unless the post-flash board ID matches the selected profile.
- Permission, picker, or app lifecycle ends mid-operation. Cancel pending work and surface recovery without retaining stale device handles or tree URIs.
- Composite or malformed USB/protocol input appears. Select a real CDC ACM port, bound all frames, reject malformed identity, and never send probes to unknown firmware.

---

## File Structure

### Board profiles and firmware validation

- `src/features/boards/board-profiles.ts` — immutable supported-profile catalog and connector guidance.
- `src/features/firmware/firmware-manifest.ts` — manifest types and profile match rules.
- `src/features/firmware/uf2.ts` — pure UF2 block parser and validator.
- `src/features/firmware/firmware-catalog.ts` — profile-to-embedded-artifact metadata.
- `tests/board-profiles.test.js` — exact target facts and copy.
- `tests/uf2.test.js` — magic, family, block, address, and profile validation.

### Android USB, SAF, and serial

- `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/BoardPilotUsbModule.kt` — Expo module surface and lifecycle only.
- `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/UsbDescriptorMapper.kt` — pure descriptor mapping.
- `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/BootselVolume.kt` — BOOTSEL evidence validation and SAF probe/write operations.
- `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/UsbPermissionController.kt` — correlated permission requests and results.
- `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/UsbSerialSession.kt` — one CDC port, read loop, writes, and teardown.
- `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/FirmwareAssetStore.kt` — manifest and UF2 asset reads.
- `modules/boardpilot-usb/android/src/test/java/expo/modules/boardpilotusb/*Test.kt` — pure JVM tests.
- `modules/boardpilot-usb/src/BoardPilotUsbModule.ts` — typed native API and event map.
- `modules/boardpilot-usb/android/src/main/assets/firmware/` — two generated UF2 files and manifests.

### Protocol and session

- `src/features/protocol/frames.ts` — protocol envelopes and validation.
- `src/features/protocol/line-decoder.ts` — bounded incremental UTF-8 line assembly.
- `src/features/session/session-state.ts` — reducer and transition guards.
- `src/features/session/usb-transport.ts` — native-module adapter.
- `src/providers/board-session-provider.tsx` — one app-level session owner.
- `src/hooks/use-board-session.ts` — read-only session hook.
- `tests/protocol.test.js` and `tests/session-state.test.js` — framing and state-machine tests.

### Firmware source and build

- `firmware/rp2350/CMakeLists.txt` — shared Pico SDK firmware target.
- `firmware/rp2350/cmake/profiles.cmake` — the two profile definitions.
- `firmware/rp2350/include/boardpilot_protocol.h` — bounded protocol API.
- `firmware/rp2350/src/main.c` — CDC loop and command dispatch.
- `firmware/rp2350/src/boardpilot_protocol.c` — request parsing and response encoding.
- `firmware/rp2350/third_party/jsmn/` — pinned MIT JSON tokenizer and license.
- `firmware/rp2350/tests/protocol_test.c` — host protocol tests.
- `firmware/rp2350/tools/bootstrap.ps1` — pinned local SDK/toolchain bootstrap.
- `firmware/rp2350/tools/build.ps1` — two-profile build and packaging.
- `firmware/rp2350/tools/verify-artifacts.ts` — UF2 and manifest verification before embedding.
- `firmware/rp2350/artifacts/` — generated UF2 files and manifests tracked for the app release.

### UI

- `src/app/_layout.tsx` — mount the session provider around existing tabs.
- `src/app/devices.tsx` — Connect action and handshake-backed session details.
- `src/app/firmware.tsx` — profile selection, SAF feasibility/install flow, progress, and recovery.
- `src/components/board-ui.tsx` — session-backed top status.
- `src/features/session/dev-fixtures.ts` — `__DEV__`-guarded emulator-only states.

---

### Task 1: Stabilize the USB module and define board profiles

**Files:**
- Modify: `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/BoardPilotUsbModule.kt`
- Create: `src/features/boards/board-profiles.ts`
- Create: `tests/board-profiles.test.js`
- Modify: `src/features/usb/usb-device.ts`

**Interfaces:**
- Produces: `BoardProfileId`, `BoardProfile`, `BOARD_PROFILES`, `getBoardProfile(id)`.
- Produces: USB device classification that distinguishes BOOTSEL/MSC evidence from CDC compatibility without claiming a session.

- [ ] Write `tests/board-profiles.test.js` asserting both exact IDs, names, RP2350A, `flashBytes: 2097152`, `uf2FamilyId: 0xE48BFF59`, `ws2812Pin: 16`, and profile-specific port guidance.
- [ ] Run `bun test tests/board-profiles.test.js` and confirm it fails because the catalog does not exist.
- [ ] Implement `BoardProfile` with `id`, `displayName`, `chip`, `flashBytes`, `uf2FamilyId`, `ws2812Pin`, `programmingPort`, and `secondaryPort` fields, then add exactly the USB-C and USB-A profiles.
- [ ] Add USB-classification tests for RP2350 BOOTSEL mass storage, CDC ACM, unrelated MSC, and descriptors containing only vendor evidence.
- [ ] Run the focused USB-classification tests and confirm the new cases fail before changing the classifier.
- [ ] Update `usb-device.ts` so classification never turns enumeration into a connected or verified board state.
- [ ] Remove the duplicate `OnStopObserving` and `OnDestroy` registrations from `BoardPilotUsbModule.kt` and keep one idempotent receiver lifecycle.
- [ ] Run `bun test`, `bunx tsc --noEmit`, and `bunx expo lint`; confirm all pass.
- [ ] Commit the exact files with message `fix: stabilize usb discovery and add rp2350 profiles`.

### Task 2: Prove the Android SAF route on the Galaxy A07

**Files:**
- Create: `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/BootselVolume.kt`
- Create: `modules/boardpilot-usb/android/src/test/java/expo/modules/boardpilotusb/BootselVolumeTest.kt`
- Modify: `modules/boardpilot-usb/android/src/main/java/expo/modules/boardpilotusb/BoardPilotUsbModule.kt`
- Modify: `modules/boardpilot-usb/src/BoardPilotUsbModule.ts`
- Modify: `src/app/firmware.tsx`

**Interfaces:**
- Produces: `probeBootselTree(): Promise<{ status: 'passed' | 'canceled' | 'rejected'; info?: string; reason?: string }>`.
- Produces: pure `BootselVolume.parseInfoUf2(text: String): BootselEvidence?` and `isAcceptableRoot(children)` helpers.

- [ ] Add JVM tests for valid RP2350 `INFO_UF2.TXT`, an RP2040 volume, missing evidence, oversized evidence, picker cancellation mapping, and a failed create/read/delete probe.
- [ ] Run `gradlew :boardpilot-usb:testDebugUnitTest` from the generated Android project and confirm the new tests fail before implementation.
- [ ] Implement `BootselVolume` with a 16 KiB maximum evidence read and one probe filename `BOARDPILOT.PROBE`; delete it in `finally` and never write a `.uf2` during this task.
- [ ] Add the Expo activity-result contract for `ACTION_OPEN_DOCUMENT_TREE`, expose `probeBootselTree`, and return structured cancellation/rejection results.
- [ ] Add a temporary but user-facing `Check RP2350 drive` action to Firmware with both board-profile choices and profile-specific connector instructions.
- [ ] Run JVM tests, `bun test`, typecheck, and lint; confirm all pass.
- [ ] Build an arm64 development or release APK, install it on `SM_A075F`, and confirm it opens the system picker.
- [ ] Ask the user to connect each board in BOOTSEL mode and run the probe; record whether `INFO_UF2.TXT` was read and the probe create/read/delete passed.
- [ ] If either board or Samsung DocumentsUI cannot provide a writable SAF tree, stop implementation, retain the evidence, and ask the user to choose an approved fallback. Do not continue to firmware flashing.
- [ ] If both pass, commit with message `feat: verify rp2350 bootsel storage access`.

### Task 3: Implement UF2 and manifest validation

**Files:**
- Create: `src/features/firmware/firmware-manifest.ts`
- Create: `src/features/firmware/uf2.ts`
- Create: `src/features/firmware/firmware-catalog.ts`
- Create: `tests/uf2.test.js`

**Interfaces:**
- Produces: `validateUf2(bytes: Uint8Array, manifest: FirmwareManifest, profile: BoardProfile): Uf2ValidationResult`.
- Produces: `FirmwareManifest` with `boardId`, `version`, `byteLength`, `sha256`, `uf2FamilyId`, `minAddress`, and `maxAddressExclusive`.
- Produces: `FirmwareCatalogEntry` mapping a profile to one bundled asset name and manifest.

- [ ] Write failing tests for all three magic values, non-512-byte length, payload over 476 bytes, missing family flag, wrong family, target address below `0x10000000`, end address above `0x10200000`, duplicate/missing block numbers, inconsistent total count, wrong SHA-256, wrong byte length, and wrong profile ID.
- [ ] Add a valid two-block fixture and assert `validateUf2` returns block count, payload bytes, address range, and manifest identity.
- [ ] Run `bun test tests/uf2.test.js` and confirm failures are caused by missing validation code.
- [ ] Implement the parser using `DataView` little-endian reads and a `Set<number>` for block numbers; ignore only explicitly manifested non-main-flash metadata blocks.
- [ ] Implement SHA-256 through a platform-independent helper usable by Bun tests and build tooling; Android runtime verification remains native in Task 8.
- [ ] Run the focused test, full Bun suite, typecheck, and lint; confirm all pass.
- [ ] Commit with message `feat: validate rp2350 uf2 artifacts`.

### Task 4: Build profile-specific BoardPilot firmware

**Files:**
- Create: all files under `firmware/rp2350/` listed in File Structure.
- Modify: `.gitignore` for local firmware toolchain/build directories only.
- Generate: `firmware/rp2350/artifacts/*.uf2` and `*.json`.
- Generate: `modules/boardpilot-usb/android/src/main/assets/firmware/*`.

**Interfaces:**
- Produces: CDC firmware protocol v1 with `hello`, `capabilities.get`, `state.get`, `firmware.status`, and `firmware.prepare`.
- Produces: two UF2/manifests whose embedded `boardId` matches their filenames and catalog entries.
- Accepts newline-delimited UTF-8 requests shaped as `{"v":1,"id":"<bounded string>","method":"<command>","params":{}}`, with a 4096-byte maximum including the newline.
- Returns `{"v":1,"id":"...","ok":true,"result":{...}}` or `{"v":1,"id":"...","ok":false,"error":{"code":"...","message":"..."}}` using only `unsupported`, `invalid_argument`, `frame_too_large`, `invalid_json`, `version_mismatch`, `duplicate_request`, `timeout`, and `internal` error codes.

- [ ] Vendor a pinned `jsmn` revision with its MIT license and record its source commit and SHA-256.
- [ ] Write `protocol_test.c` cases for exact request/response envelopes, invalid UTF-8/JSON, 4097-byte frames, unknown method, wrong version, duplicate non-idempotent ID, and `firmware.prepare` acknowledgement.
- [ ] Run the host test target and confirm it fails before `boardpilot_protocol.c` exists.
- [ ] Implement the bounded protocol module with fixed-size buffers, the documented error codes, and no dynamic allocation in the receive path.
- [ ] Implement `main.c` with native USB CDC, UART disabled, a 1500 ms mobile handshake expectation, and `firmware.prepare` response flush plus 250 ms delayed `reset_usb_boot`.
- [ ] Add two compile profiles that set only the correct board ID and connector description; keep `led.rgb` and `usb.pio` false in the capability response.
- [ ] Implement `bootstrap.ps1` to install Pico SDK 2.3.1 and pinned portable CMake, Ninja, and Arm GNU tools under an ignored task-specific directory, with download hashes verified before extraction.
- [ ] Implement `build.ps1` to clean per-profile build directories, build both Arm Secure UF2 files with `PICO_BOARD=pico2`, assert 2 MB flash, add binary-info metadata, generate manifests, and copy verified outputs into Android assets.
- [ ] Run host tests, both firmware builds, `bun firmware/rp2350/tools/verify-artifacts.ts`, and `picotool uf2 info` on both files; confirm the family is `0xE48BFF59`, addresses stay inside the target window, and hashes match.
- [ ] Run `bun test tests/uf2.test.js` against the generated real artifacts.
- [ ] Commit source, manifests, verified artifacts, licenses, and scripts with message `feat: add boardpilot rp2350 firmware`.

### Task 5: Add Android USB permission and CDC transport

**Files:**
- Modify: `modules/boardpilot-usb/android/build.gradle`
- Create: `UsbDescriptorMapper.kt`, `UsbPermissionController.kt`, `UsbSerialSession.kt`, and their JVM tests.
- Modify: `BoardPilotUsbModule.kt`
- Modify: `BoardPilotUsbModule.ts`

**Interfaces:**
- Produces: `requestPermission(deviceId): Promise<UsbPermissionResult>`.
- Produces: `connect(deviceId, { baudRate: 115200 }): Promise<UsbConnectionInfo>`.
- Produces: `write(data: Uint8Array): Promise<number>` and `disconnect(): Promise<void>`.
- Produces events: `onSerialData`, `onSerialStateChanged`, and existing `onUsbDevicesChanged`.

- [ ] Add `com.github.mik3y:usb-serial-for-android:3.12.0` and JUnit test dependencies in the local module; verify JitPack resolves without editing generated Android files. If Expo's repository mode blocks it, add a CNG-safe config plugin or vendor the pinned licensed artifact with integrity metadata.
- [ ] Write failing JVM tests for permission-device correlation, detach during permission, denied permission, a re-enumerated device ID, CDC ACM selection in a composite device, multiple ports, and no supported driver.
- [ ] Run the focused JVM tests and confirm they fail before implementing permission or serial transport.
- [ ] Implement descriptor/port selection as pure helpers and permission coordination with a unique app-scoped action and current PendingIntent flags.
- [ ] Implement one `UsbSerialSession` with bounded read buffers, 115200 8N1 setup, serialized writes, timeouts, and idempotent close.
- [ ] Wire Expo functions and events; ensure detach cancels permission waits, reads, writes, and closes the port before emitting state.
- [ ] Add TypeScript native result/event types without casting to `any`.
- [ ] Run module JVM tests and an Android compile to confirm the dependency and Kotlin APIs resolve.
- [ ] Run Bun tests, typecheck, lint, and Expo Doctor.
- [ ] Commit with message `feat: add android usb cdc transport`.

### Task 6: Implement the protocol client and session state machine

**Files:**
- Create: `src/features/protocol/frames.ts`
- Create: `src/features/protocol/line-decoder.ts`
- Create: `src/features/session/session-state.ts`
- Create: `src/features/session/usb-transport.ts`
- Create: `tests/protocol.test.js`
- Create: `tests/session-state.test.js`

**Interfaces:**
- Produces: `ProtocolClient.request(method, params, timeoutMs = 1500): Promise<ProtocolResult>`.
- Produces: `BoardSessionState`, `BoardIdentity`, `SessionAction`, and `reduceSession(state, action)`.
- Produces: `UsbBoardTransport` implementing `connect`, `disconnect`, `write`, and `subscribe`.

- [ ] Write failing line-decoder tests for fragmented JSON, multiple lines, split multibyte UTF-8, invalid UTF-8, a 4097-byte line, and reset after overflow.
- [ ] Write failing frame tests for success/error envelopes, mismatched IDs, invalid version, malformed identity, null revision, unknown fields, and wrong profile identity.
- [ ] Write failing reducer tests for every allowed transition and rejection of descriptor-only ready, stale device ready, wrong-profile ready, detach during copy, indeterminate stream close, permission denial, timeout, and recovery.
- [ ] Run the focused Bun tests and confirm they fail before implementing the decoder, client, or reducer.
- [ ] Implement the bounded decoder and schema guards with no unbounded queue.
- [ ] Implement request correlation, duplicate response handling, 1500 ms timeout, and one handshake retry only after a fresh connection.
- [ ] Implement the session reducer so only `IDENTIFIED` with the expected board ID reaches `ready`.
- [ ] Implement `UsbBoardTransport` as the only TypeScript consumer of native serial events.
- [ ] Run focused tests, full Bun suite, typecheck, and lint.
- [ ] Commit with message `feat: add board protocol and session state`.

### Task 7: Add the shared session provider and connection UI

**Files:**
- Create: `src/providers/board-session-provider.tsx`
- Create: `src/hooks/use-board-session.ts`
- Modify: `src/app/_layout.tsx`
- Modify: `src/components/board-ui.tsx`
- Modify: `src/app/devices.tsx`
- Create: `tests/session-provider.test.js`

**Interfaces:**
- Produces: `useBoardSession()` returning `state`, `identity`, `connect(deviceId, expectedProfile?)`, and `disconnect()`.

- [ ] Write provider-controller tests for permission, connect, hello/capabilities handshake, wrong profile, timeout, detach, reconnect with a new device ID, and explicit disconnect.
- [ ] Run the focused tests and confirm they fail before the provider controller exists.
- [ ] Implement one provider above the existing NativeTabs layout and keep transport side effects outside render.
- [ ] Update `BoardScreen` status mapping so only `ready` displays Connected; transitional, recovery, error, and disconnected states use truthful labels.
- [ ] Add Connect and Disconnect actions to compatible CDC results while leaving BOOTSEL and generic devices descriptor-only.
- [ ] Replace `No active board session` with handshake-backed details only when ready: board name, chip, firmware, transport, VID/PID, board ID, and `Unknown` revision.
- [ ] Verify accessibility labels and live regions announce connection changes without duplicate announcements.
- [ ] Run full tests, typecheck, lint, and Expo Doctor.
- [ ] Commit with message `feat: show verified board sessions`.

### Task 8: Implement embedded firmware installation and Firmware UI

**Files:**
- Create: `FirmwareAssetStore.kt` and tests.
- Extend: `BootselVolume.kt`, `BoardPilotUsbModule.kt`, and `BoardPilotUsbModule.ts`.
- Modify: `src/app/firmware.tsx`
- Modify: `src/providers/board-session-provider.tsx`
- Create: `tests/firmware-flow.test.js`

**Interfaces:**
- Produces: `getFirmwareManifest(profileId)`, `pickBootselTree()`, `installFirmware(profileId, treeUri)`, and `cancelFirmwareInstall()`.
- Produces event: `onFirmwareProgress({ profileId, transferredBytes, totalBytes, phase })`.
- Produces provider method: `installFirmware(profileId)`.

- [ ] Write native tests for asset lookup, native SHA-256/length validation, missing asset, wrong manifest profile, valid BOOTSEL evidence, canceled picker, revoked URI, short write, detach during close, cancellation, and progress totals.
- [ ] Write TypeScript flow tests for explicit profile selection, confirmation required, updating state, indeterminate close, CDC rediscovery, permission denial, matching handshake success, mismatched handshake recovery, and no post-flash device.
- [ ] Run both suites and confirm they fail before installation APIs exist.
- [ ] Implement native asset reads and validate the same manifest invariants before opening the target stream.
- [ ] Extend SAF writing with 32 KiB bounded chunks, cancellation checks, progress events, and indeterminate detach/close classification.
- [ ] Implement the Firmware screen profile selector, correct connector copy, BOOT/RUN instructions, artifact version/size/hash, destructive confirmation, progress, reconnect state, and recovery actions.
- [ ] Wire `firmware.prepare` for ready BoardPilot sessions and retain manual BOOT/RUN as the universal path.
- [ ] After write, discard the old Android device ID, rescan, request permission as needed, connect, and require the selected board ID before marking success.
- [ ] Run native tests, Bun tests, typecheck, lint, Expo Doctor, and Android release compile.
- [ ] Commit with message `feat: install rp2350 firmware from android`.

### Task 9: Validate all UI states on the Android emulator

**Files:**
- Create: `src/features/session/dev-fixtures.ts`
- Modify: `src/providers/board-session-provider.tsx`
- Modify: `src/app/devices.tsx`
- Modify: `src/app/firmware.tsx`
- Create: `tests/dev-fixtures.test.js`

**Interfaces:**
- Produces: a `__DEV__`-guarded deep-link/query fixture mapper unavailable in release behavior.

- [ ] Write tests asserting fixtures are accepted only when the injected build mode is development and are ignored in release mode.
- [ ] Run the fixture test and confirm it fails before adding the mapper or provider integration.
- [ ] Implement fixture states for disconnected, BOOTSEL detected, confirming, transferring at 0/50/100%, reconnecting, ready USB-C, ready USB-A, permission denied, wrong profile, and recovery.
- [ ] Run Bun tests, typecheck, and lint.
- [ ] Build/install the debug app on `Medium_Phone` without disturbing the physical phone's release package.
- [ ] Use ADB-driven emulator QA to inspect Control, Devices, Diagnostics, Firmware, and Console through the existing bottom tabs.
- [ ] Capture and inspect Devices and Firmware for both profiles, long SHA-256 wrapping, progress, connected details, error/recovery copy, increased font scale, portrait, and landscape.
- [ ] Confirm fixture entry points are dead/ignored in a release bundle and no fake controls appear in release UI.
- [ ] Fix only evidence-backed UI defects and rerun the complete emulator matrix.
- [ ] Commit with message `test: cover rp2350 firmware ui states`.

### Task 10: Build, install, and run the physical hardware matrix

**Files:**
- Create: `docs/hardware/rp2350-firmware-validation.md`
- Modify only evidence-backed source files if a defect is reproduced.

**Interfaces:**
- Consumes all previous deliverables.
- Produces recorded hardware evidence and a locally signed arm64 release APK.

- [ ] Run `bun test`, `bunx expo lint`, `bunx tsc --noEmit`, `bunx expo config --type prebuild --json`, and `bunx expo-doctor`; require clean results.
- [ ] Rebuild both UF2 artifacts from a clean firmware build directory and compare hashes to embedded manifests.
- [ ] Build `:app:assembleRelease` for `arm64-v8a`, verify APK signature and non-debuggable manifest, and install specifically on the authorized Galaxy A07.
- [ ] Verify the release starts offline with no Metro dependency and all bottom tabs still work.
- [ ] For RP2350-USB-C, record BOOTSEL detection, selected profile, SAF transfer bytes, detach, CDC VID/PID, permission, identity, connected header, and session details.
- [ ] Repeat the same evidence for RP2350-USB-A using the Type-C programming/session connector and leaving Type-A inactive.
- [ ] Test unplug/replug, permission denial, picker cancellation, wrong profile, detach during copy, no-handshake recovery, malformed identity, and app termination at each update phase.
- [ ] Mark every unperformed case `PENDING`; never convert emulator or mocked evidence into hardware pass evidence.
- [ ] Leave the final release installed and BoardPilot open for user feedback, then stop Metro as the user requested.
- [ ] Commit validation documentation and any verified fixes with message `test: validate rp2350 firmware workflow`.

---

## Completion Criteria

- The Galaxy A07 passes the SAF feasibility gate for each board before UF2 flashing is enabled.
- Both bundled UF2 files rebuild reproducibly and validate against their exact manifests.
- A descriptor-only or BOOTSEL device never changes the header to Connected.
- Each board reboots from its own UF2, re-enumerates as CDC, and reaches ready only after a matching protocol identity.
- Devices shows real board/session details and Firmware shows the verified installed version.
- Emulator UI checks cover every screen and all firmware/session states without release fixtures.
- All automated checks and the recorded physical hardware cases pass or are explicitly marked pending.
