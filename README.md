# BoardPilot

![BoardPilot banner showing the USB Terminal and live Diagnostics on Android phones](docs/google-play/feature-graphic.png)

**BoardPilot** is a USB toolkit for Waveshare RP2350 development boards. Connect a board to an Android phone to inspect serial traffic, check live MicroPython readings, install supported firmware, and edit or run scripts from Studio.

| App detail | Value |
| --- | --- |
| Version | 1.0.0 |
| Android version code | 1 |
| Android package | `com.kookdevs.boardpilot` |
| Target Android API | 36 |
| Google Play category | Tools |
| Supported boards | Waveshare RP2350-USB-A and RP2350-USB-C |
| Designed for | Android phones, tablets, and foldables in portrait and landscape |

## Phone screenshots

<table>
  <tr>
    <td><img src="docs/google-play/phone/01-live-diagnostics.png" width="190" alt="BoardPilot Diagnostics showing example CPU, heap, and temperature readings with a heap graph"></td>
    <td><img src="docs/google-play/phone/02-usb-terminal.png" width="190" alt="MicroPython terminal with example serial commands and output"></td>
    <td><img src="docs/google-play/phone/03-board-session.png" width="190" alt="Control screen with the example USB session, board model, and MicroPython version"></td>
  </tr>
  <tr>
    <td align="center">Live Diagnostics</td>
    <td align="center">USB Terminal</td>
    <td align="center">Board session</td>
  </tr>
  <tr>
    <td><img src="docs/google-play/phone/04-studio-editor.png" width="190" alt="Studio editor showing a syntax-highlighted Python file and indentation keys"></td>
    <td><img src="docs/google-play/phone/05-firmware.png" width="190" alt="Firmware screen with the example installed version and the two Waveshare profiles"></td>
  </tr>
  <tr>
    <td align="center">MicroPython Studio</td>
    <td align="center">Firmware</td>
  </tr>
</table>

The connected-board screenshots use a labeled example USB session.

## What you can do

- **Console** reads USB serial text, sends commands at the MicroPython prompt, and shows raw USB bytes and connection events. The Terminal also opens full screen.
- **Diagnostics** shows CPU frequency, free heap, and estimated chip temperature when supported MicroPython firmware reports them. Use the graph to see recent changes or open Pins to inspect supported GPIO.
- **Firmware** checks available board and firmware details over USB and installs the bundled BoardPilot firmware for the two supported Waveshare models in BOOTSEL mode.
- **Studio** saves projects on the phone with Expo SQLite and supports syntax highlighting, indentation controls, ZIP import and export, and running a selected Python file on a connected MicroPython board. You can also edit and export C firmware projects for the relevant SDK.

Use a USB-host-capable Android phone with a data cable or OTG adapter and connect it to the board’s native USB-C port. For MicroPython commands, scripts, and live readings, boot the board into MicroPython and wait for its interactive prompt.

Android treats this package as a separate installation from the previous BoardPilot package. To transfer Studio projects, export their ZIP files in the previous app and import them in this release.

## Develop locally

```bash
bun install
bunx expo run:android
```

BoardPilot uses Expo Router and native Android modules for USB and Studio storage access. Build a native Android client to use these modules. Run `bun run studio:editor` after editing the bundled Studio browser code or its font. The install script generates that bundle automatically.

```bash
bun test
bunx expo lint
bunx tsc --noEmit
```

## Google Play

The [Play Console listing guide](docs/google-play/PLAY-CONSOLE.md) contains the store copy, release notes, reviewer instructions, and submission requirements. It links to the [512 × 512 icon](docs/google-play/play-icon.png), [1024 × 500 feature graphic](docs/google-play/feature-graphic.png), and [full-resolution phone screenshots](docs/google-play/phone/).

## Privacy policy

The [BoardPilot Privacy Policy](docs/google-play/PRIVACY-POLICY.md) covers USB board data, local Studio projects, and how to make a privacy inquiry.
