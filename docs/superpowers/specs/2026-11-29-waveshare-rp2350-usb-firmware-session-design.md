# Waveshare RP2350 USB Firmware Installation and Session Design

## Intent

BoardPilot must install its own firmware on a user-selected Waveshare RP2350-USB-C or RP2350-USB-A through Android's USB mass-storage workflow, reconnect to the board over native USB CDC after reboot, identify the running firmware, and show a real connected session throughout the existing app.

The user chooses the board profile. USB descriptors remain discovery hints and never select a flash target automatically.

## Confirmed hardware targets

Both profiles use RP2350 Arm Secure UF2 family `0xE48BFF59` and keep the native Type-C port for programming and the BoardPilot CDC session.

### Waveshare RP2350-USB-C

- SKU: 34641.
- MCU: RP2350A.
- Flash: W25Q16JVUXIQ, 2 MB.
- Secondary port: PIO-USB Type-C female port, reserved for future downstream peripheral support.
- Onboard LED: one WS2812 on GPIO 16, confirmed by Waveshare's C example.
- Board profile ID: `waveshare.rp2350-usb-c`.

### Waveshare RP2350-USB-A

- MCU: RP2350A.
- Flash: W25Q16JVUXIQ, 2 MB.
- Secondary port: PIO-USB Type-A connector, reserved for future downstream peripheral support.
- Onboard LED: one WS2812 on GPIO 16, confirmed by the Waveshare schematic.
- Board profile ID: `waveshare.rp2350-usb-a`.

Sources:

- https://docs.waveshare.com/RP2350-USB-C
- https://github.com/waveshareteam/RP2350-USB-C
- https://www.waveshare.com/wiki/RP2350-USB-A
- https://www.waveshare.com/product/rp2350-usb-a.htm
- https://pip-assets.raspberrypi.com/categories/1214-rp2350/documents/RP-008373-DS-2-rp2350-datasheet.pdf

## Goals

- Provide explicit `Waveshare RP2350-USB-C` and `Waveshare RP2350-USB-A` target choices in the Firmware tab.
- Build a reproducible offline BoardPilot UF2 for each exact board.
- Prove on the Galaxy A07 that Android DocumentsUI can select the RP2350 BOOTSEL root and perform a harmless non-UF2 create/write/delete operation before building the full flashing path.
- Validate the bundled firmware and selected BOOTSEL volume before writing.
- Require a deliberate user action and Android's system folder picker before writing firmware.
- Copy the UF2 with progress reporting and recover cleanly from cancellation, detach, or write errors.
- Detect the rebooted CDC device, request Android USB permission, and establish a BoardPilot session.
- Perform a versioned `hello` and `capabilities.get` handshake before showing `Connected`.
- Populate real board, firmware, transport, and capability details in Devices and Firmware.
- Keep the current screens, bottom navigation, typography, colors, and unrelated behavior intact.

## Non-goals

- No PICOBOOT/libusb flashing in this phase.
- No automatic flashing based only on VID/PID, product text, or volume name.
- No arbitrary third-party UF2 flashing.
- No wireless transport, ESP support, downstream PIO-USB host stack, raw terminal, GPIO editor, or OTA update in this phase.
- No claim that a completed file copy is a successful update until the new firmware reconnects and answers the handshake.
- No board revision value unless firmware or hardware provides verified evidence.

## Rejected approaches

### Native PICOBOOT flashing

This avoids the Android system picker but adds a second low-level USB transport and a larger destructive-write surface. It is deferred until the safer UF2/MSC route has hardware evidence.

### Desktop-only firmware installation

This is simpler but does not meet the requirement that BoardPilot install firmware from the Android app.

## Firmware artifact

Add `firmware/rp2350/` with shared Pico SDK 2.3.1 source and a pinned toolchain definition. Both targets use `PICO_BOARD=pico2`, which matches RP2350A and 2 MB flash, plus explicit BoardPilot board-profile headers documenting GPIO 16 and each board's reserved PIO-USB pins.

The firmware exposes USB CDC on the native USB controller. UART stdio is disabled. A bounded newline-delimited JSON parser accepts only BoardPilot protocol frames and never executes arbitrary text as control commands.

Initial commands:

- `hello`
- `capabilities.get`
- `state.get`
- `firmware.status`
- `firmware.prepare`, which acknowledges, flushes its response, waits 250 ms, and reboots to BOOTSEL

Initial firmware identity:

```json
{
  "v": 1,
  "id": "1",
  "ok": true,
  "result": {
    "chip": "RP2350A",
    "boardId": "waveshare.rp2350-usb-c",
    "boardRevision": null,
    "firmware": "0.1.0",
    "flashBytes": 2097152,
    "transports": ["usb"],
    "capabilities": {
      "led.rgb": false,
      "usb.pio": false,
      "firmware.uf2": true
    },
    "resources": {
      "nativeUsbRole": "device",
      "pioUsbRole": "inactive"
    },
    "maxFrameBytes": 4096
  }
}
```

`led.rgb` stays false until an actual LED command exists. `usb.pio` stays false because this phase does not initialize or validate the downstream PIO-USB host stack. The firmware parser rejects unknown commands with `unsupported`, enforces the frame-size limit, and returns structured errors for malformed JSON and protocol-version mismatch.

The request envelope is `{"v":1,"id":"<bounded string>","method":"<command>","params":{}}`. A successful response echoes `v` and `id` and contains `{"ok":true,"result":{...}}`. A failure echoes `v` and `id` when readable and contains `{"ok":false,"error":{"code":"<code>","message":"<bounded text>"}}`. Supported error codes in this phase are `unsupported`, `invalid_argument`, `frame_too_large`, `invalid_json`, `version_mismatch`, `duplicate_request`, `timeout`, and `internal`.

Frames are newline-delimited UTF-8 with a 4096-byte maximum including the newline. Invalid UTF-8, malformed JSON, and oversized frames are discarded through the next newline and return an error where an ID can be recovered safely. Request IDs are retained in a bounded recent-ID set long enough to reject duplicate non-idempotent requests. Mobile handshake requests time out after 1500 ms and retry once only after a fresh CDC connection.

The build emits:

- `boardpilot-waveshare-rp2350-usb-c-0.1.0.uf2`
- `boardpilot-waveshare-rp2350-usb-a-0.1.0.uf2`
- one manifest per artifact containing board ID, version, byte length, SHA-256, UF2 family, and allowed flash range
- a reproducible build command and artifact verification script

The release app embeds both UF2 files and manifests in the Android local module's assets. A native asset reader supplies the bytes to both validation and the SAF writer. Firmware is built on the desktop, not on the phone. Artifacts remain distinct because their reported board identity must match the user-selected profile.

The repository provides a pinned bootstrap script for Pico SDK 2.3.1, the Arm GNU toolchain, CMake, and Ninja because the current machine has picotool but not the SDK/compiler toolchain. Each profile is a compile definition that controls the embedded board ID. The build asserts a 2 MB flash layout, emits Pico binary-info metadata, validates each artifact before packaging, and does not configure or reserve the PIO-USB pins while that capability is disabled.

## UF2 validation

Before the picker opens, BoardPilot validates every 512-byte UF2 block:

- start magic `0x0A324655`
- second magic `0x9E5D5157`
- end magic `0x0AB16F30`
- family-present flag and family `0xE48BFF59`
- payload size at most 476 bytes
- coherent block count, unique block numbers, and no missing blocks
- all main-flash writes within the RP2350 XIP window for the 2 MB target
- whole-file length and SHA-256 against the embedded manifest
- manifest board ID equals the user's selected profile

Metadata or non-main-flash blocks are accepted only when explicitly generated and covered by the manifest. A validation failure disables installation and never opens the target volume.

## Android BOOTSEL workflow

Extend the existing Android-only Expo module. The app does not assume an enumerated USB mass-storage device is writable through `UsbManager`.

### Feasibility gate

The first device milestone is a minimal development build on the Galaxy A07 that opens `ACTION_OPEN_DOCUMENT_TREE`, selects the RP2350 BOOTSEL root, verifies `INFO_UF2.TXT`, and creates, reads, then deletes a small non-UF2 probe file. It does not flash firmware. Full UF2 and serial work proceeds only if this passes. If Samsung's DocumentsUI does not expose a writable tree, option 1 stops and the user chooses a separately approved fallback.

1. The user selects one of the confirmed Waveshare profiles in Firmware.
2. The app gives profile-specific port guidance, explains how to hold BOOT and tap RUN, then waits for an RP2350 BOOTSEL USB device.
3. The user taps `Choose RP2350 drive`.
4. Android opens `ACTION_OPEN_DOCUMENT_TREE`.
5. The module checks the selected root for RP2350 boot-volume evidence such as `INFO_UF2.TXT`, reads only the small identification file, and rejects unrelated folders. The volume proves the MCU family but not the carrier model, so the user's explicit profile choice remains authoritative.
6. The app presents firmware version, target, size, and hash summary and asks for explicit confirmation.
7. The module creates or replaces only the known BoardPilot UF2 filename and streams the bundled artifact in bounded chunks.
8. Native progress events update transferred bytes. Cancellation stops cleanly before the next chunk when the provider still exists.
9. Volume detach during the final write is expected. A write or close exception adjacent to detach is indeterminate and is resolved by the reconnect handshake, never by the stream result alone.
10. BoardPilot waits for a CDC device and verifies the new firmware handshake. Only then does it report installation success.

Persisted tree access is not required after a successful flash. If Android does not expose the boot volume through DocumentsUI, the app shows a hardware-tested limitation and recovery instructions. It does not fall back to unvalidated raw mass-storage writes.

## USB CDC transport

Use `usb-serial-for-android` 3.12.0 from its documented JitPack coordinate inside the local Expo module. The module owns USB permission, device open/close, CDC port configuration, and the read loop.

Dependency configuration remains CNG-safe. The generated `android/` project is not edited. First verify whether the module repository declaration resolves under Expo's repository mode; if it does not, add a config plugin or vendor a pinned licensed artifact with its integrity metadata.

Native API shape:

- `scan()` returns descriptors plus permission and detected transport kind.
- `requestPermission(deviceId)` resolves only for the matching current device.
- `connect(deviceId, config)` opens one CDC port and emits connection and data events.
- `write(bytes)` writes to the active port with bounded timeout.
- `disconnect()` closes the port and worker cleanly.
- firmware picker and installer functions emit selection and progress results.

The native module never probes arbitrary devices by sending data. JavaScript opens a protocol session only after the user chooses Connect or immediately after BoardPilot's own verified firmware installation.

Android `deviceId` is ephemeral and is never persisted. After BOOTSEL detach, BoardPilot rescans, requests permission for the new CDC device when needed, and accepts the session only after its reported board ID matches the chosen profile. Permission results are correlated to the requested device with current PendingIntent flags. Composite devices select an actual CDC ACM port rather than assuming port zero.

Detach closes the port, cancels reads, writes, permission waits, and protocol requests, then transitions the session to disconnected or recovery as appropriate. App background/foreground transitions preserve a valid port where Android permits it and re-enumerate before resuming traffic.

## Protocol and session state

Add a transport-neutral TypeScript protocol layer with bounded UTF-8 line assembly, schema validation, request IDs, timeouts, and cancellation. Console bytes remain out of scope and cannot enter the control parser.

One application-level session provider owns:

- `disconnected`
- `discovering`
- `permission`
- `connecting`
- `identifying`
- `ready`
- `updating`
- `recovery`
- `error`

`ready` requires a valid protocol version and an identity response whose board ID matches the selected or previously verified profile. A USB descriptor alone never changes the top status to Connected.

After a successful UF2 write, the state moves from `updating` to `discovering`, then permission, connecting, identifying, and ready. A failure retains actionable recovery information and never fabricates an installed version.

## UI behavior

### Global header

`BoardScreen` reads the shared session provider:

- disconnected: amber dot and `Disconnected`
- transitional states: amber dot and contextual status
- ready: accent/positive dot and `Connected`
- error/recovery: amber dot and concise recovery label

### Devices

Discovery results remain visible. A compatible CDC result gets an explicit `Connect` action. The active session panel shows only handshake-backed data:

- selected Waveshare board name
- RP2350A
- BoardPilot firmware version
- USB CDC transport
- USB VID/PID
- verified board profile ID
- revision as `Unknown` when firmware reports null

### Firmware

The screen gains profile selection, boot-volume instructions, firmware artifact details, explicit confirmation, progress, and recovery. When a ready session exists it shows the installed firmware version and can request a supported reboot to BOOTSEL before asking the user to choose the drive. Manual BOOT plus RUN remains available.

For RP2350-USB-C, the instructions distinguish the native/programming Type-C port from the secondary PIO Type-C port. For RP2350-USB-A, the instructions explicitly say to connect the phone through the Type-C connector; its Type-A connector is the secondary PIO-USB port.

## Safety and recovery

- Flashing is never automatic.
- The user explicitly chooses both profile and Android volume.
- Only the embedded, hash-verified BoardPilot artifact can be installed.
- The UI warns that existing firmware will be replaced.
- The app never erases all flash separately, changes OTP/eFuses, or modifies boot security.
- Loss of power or detach before verified reboot becomes recovery, with manual BOOT/RUN instructions.
- A copy completion without a CDC handshake remains unverified.
- A connected unknown CDC device remains a restricted descriptor-only device until the user explicitly opts into a raw console in a future phase.

## Tests and acceptance evidence

### Automated

- Bun tests for UF2 magic, family, address bounds, block ordering, missing/duplicate blocks, manifest hash, and wrong-profile rejection.
- Bun tests for line framing, split UTF-8, malformed JSON, oversized frames, request correlation, timeout, detach, and state transitions.
- Native unit tests for permission result routing, device replacement, picker cancellation, boot-volume evidence, progress accounting, and cleanup.
- Framework-independent native parsing and routing helpers use JVM tests; Android picker and permission behavior use focused instrumentation tests.
- Firmware host tests for supported commands, malformed frames, maximum length, duplicate request IDs, and structured errors.
- `bun test`, `bunx expo lint`, `bunx tsc --noEmit`, `bunx expo-doctor`, firmware build, UF2 verification, and Android release build must pass.
- Emulator UI tests use development-only dependency injection or launch parameters for both profile choices, confirmation, simulated progress, reconnecting, ready, failure, recovery, long hashes, and bottom-tab navigation. No fake-session controls ship in release builds, and emulator results never claim USB hardware behavior.

### Hardware

- Repeat the hardware matrix for both RP2350-USB-C and RP2350-USB-A.
- Install a new release APK on the Galaxy A07.
- Confirm the app sees the RP2350 BOOTSEL device without calling it connected.
- Select the exact profile and the RP2350 volume.
- Record the profile-specific artifact SHA-256 and transferred byte count.
- Verify BOOTSEL detach and CDC re-enumeration.
- Grant USB permission and complete the handshake.
- Confirm the header reads Connected and Devices shows the matching handshake-backed profile.
- Confirm a mismatched profile response does not become ready.
- Unplug/replug and verify clean disconnect/reconnect.
- Interrupt one update before completion and confirm manual BOOT/RUN recovery.
- Verify picker cancellation, revoked tree permission, USB permission denial, detach during copy, no post-flash handshake, malformed identity, incompatible protocol version, and app termination during each update phase.
- Mark every unperformed hardware case as pending rather than passed.

## Delivery boundary

Implementation first removes the duplicate lifecycle registrations already present in the local USB module, then runs the SAF feasibility gate. If that gate passes, the first deliverable is a locally signed Android release APK and two reproducibly built UF2 artifacts for the confirmed boards. It is suitable for the user's hardware validation. Store signing, broad device compatibility, PICOBOOT flashing, OTA, and other board profiles remain separate work.
