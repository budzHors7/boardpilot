# Google Play listing

## Main store listing

| Field | Value |
| --- | --- |
| App name | BoardPilot |
| Default language | English (United States), `en-US` |
| App type | App |
| Category | Tools |
| Android package | `com.kookdevs.boardpilot` |
| First release | `1.0.0` (version code `1`) |
| Minimum Android version | Android 7.0 (API 24) |
| Target API | Android 16 (API 36) |
| Release format | Android App Bundle (.aab) |
| Expo project | [Kookdevs / BoardPilot](https://expo.dev/accounts/kookdevs/projects/boardpilot) |
| Support email | Required. Enter the public support address for the developer account. |
| Support website and phone | Optional. Enter the developer’s public contact details if available. |
| Pricing and countries | Select these in Play Console before releasing. |

Google Play limits the name, short description, and full description to 30, 80, and 4,000 characters respectively. [Store listing requirements](https://support.google.com/googleplay/android-developer/answer/9859152)

### Short description

```text
USB serial console, diagnostics and MicroPython Studio for Waveshare RP2350
```

### Full description

```text
BoardPilot is a USB toolkit for working with Waveshare RP2350-USB-A and RP2350-USB-C development boards from an Android phone.

Open the USB serial terminal to read board output or send a command at the MicroPython prompt. Expand the terminal to full screen, inspect raw USB bytes, or open the debug log to trace a connection problem.

With a supported board running MicroPython, Diagnostics can show CPU frequency, free heap, and estimated chip temperature. See how readings change on a live graph and inspect supported GPIO pins.

Use Studio to write Python, save projects on your phone, and export or import project ZIPs. The editor includes syntax highlighting and mobile indentation controls. With a compatible board connected, send a Python script from Studio and follow its output in the terminal.

Check the installed firmware when the board reports it. The Firmware screen can install the bundled BoardPilot firmware for the supported Waveshare models through their RP2350 boot drive.

To use USB features, connect the board's native USB-C port to a USB-host-capable Android phone with a data cable or OTG adapter. Live readings and Python execution require suitable MicroPython firmware. Studio projects and source files are stored on your phone using SQLite.
```

### Release notes for 1.0.0

```text
First release of BoardPilot for Android. Connect Waveshare RP2350-USB-A and RP2350-USB-C boards over USB, inspect serial traffic, view live MicroPython diagnostics, update supported firmware, and edit or run Python scripts from Studio.
```

## Graphics

| Play Console slot | File | Format |
| --- | --- | --- |
| App icon | [play-icon.png](play-icon.png) | 512 × 512 PNG with 32-bit color |
| Feature graphic | [feature-graphic.png](feature-graphic.png) | 1024 × 500 RGB PNG |
| Phone screenshots | [phone/](phone/) | Five 1080 × 1920 RGB PNGs in 9:16 portrait |

Upload the phone screenshots in filename order. The gallery shows the Android app on a phone-sized emulator. Its labeled example USB session drives the board details, terminal output, graph, and firmware report. Use the phone slot for this set. Device eligibility is managed separately in Play Console. [Preview asset requirements](https://support.google.com/googleplay/android-developer/answer/9866151)

| Screenshot | Suggested alt text |
| --- | --- |
| `01-live-diagnostics.png` | BoardPilot Diagnostics showing example CPU, heap, and temperature readings with a heap graph. |
| `02-usb-terminal.png` | MicroPython terminal with example serial commands and output. |
| `03-board-session.png` | Control screen with the example USB session, board model, and MicroPython version. |
| `04-studio-editor.png` | Studio editor showing a syntax-highlighted Python file and indentation keys. |
| `05-firmware.png` | Firmware screen with the example installed version and the two Waveshare profiles. |

## App content and review

Use these answers as a starting point for the release declarations. Confirm the final build, organisation details, and the forms shown for your account. [Play Console App content](https://support.google.com/googleplay/android-developer/answer/9859455)

| Console section | BoardPilot review notes |
| --- | --- |
| Privacy policy | Publish the [BoardPilot Privacy Policy](PRIVACY-POLICY.md) at a public HTTPS URL. Enter that URL in Play Console and include the policy or link in the app. |
| Data safety | The reviewed source stores project files and appearance on the device and processes board data over USB. ZIP export uses the storage location selected by the user. Official manufacturer links open the browser. The reviewed source has no developer-operated account, analytics, advertising, or sync service. Review the exact store build, libraries, and Android backup behaviour before submitting declarations. |
| App access | No sign-in required. Reviewers can create or edit a Studio project without hardware. USB features require a supported Waveshare board, an Android phone with USB host support, and a data connection to the board’s native USB-C port. Live diagnostics and script execution require running MicroPython. |
| Ads | The reviewed app has no ads or ad SDK. |
| Target audience and content rating | Choose the intended age groups and complete the Play Console questionnaire for the app. |
| Other declarations | Complete the applicable declarations shown by Play Console for the selected release. Verify permissions against the signed bundle. |

### Privacy policy URL

The [BoardPilot Privacy Policy](PRIVACY-POLICY.md) is configured for the [BoardPilot GitHub Pages privacy URL](https://budzhors7.github.io/boardpilot/privacy/). The URL becomes available after GitHub Pages deploys the file.

In the GitHub repository, open **Settings → Pages** and set **Source** to **GitHub Actions**. The [privacy policy workflow](../../.github/workflows/privacy-pages.yml) publishes only the policy. It runs when the policy or workflow changes on `main`. You can also run **Publish BoardPilot privacy policy** from the **Actions** tab.

Publishing a public Pages site from this private repository requires a GitHub plan that supports Pages for private repositories. A separate public policy-only repository can also host the policy. Use the URL printed in the deployed workflow's summary. [GitHub Pages publishing sources](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

Open the deployed policy while signed out before entering the URL in Play Console. Google Play also requires a privacy policy link or the policy text within the app. [Google Play privacy policy requirements](https://support.google.com/googleplay/android-developer/answer/10144311#privacy-policy)

## Build and upload

1. This workspace is linked to Kookdevs / BoardPilot on Expo. Use `bunx eas-cli credentials --platform android` to select or set up the Android upload key for this app. The [production build profile](../../eas.json) produces an Android App Bundle. Run `bunx eas-cli build --platform android --profile production` after confirming the Expo project and signing credentials. [Expo production builds](https://docs.expo.dev/submit/android/)
2. In Play Console, create the BoardPilot app for `com.kookdevs.boardpilot`, complete App content and the main listing, and upload the signed `.aab` to an internal testing release. Check the Play-generated install on a physical Android phone with each supported board before promoting the release. Increase `android.versionCode` in `app.json` for subsequent uploads. [Google Play release tracks](https://support.google.com/googleplay/android-developer/answer/9859348)
3. Verify target API, 16 KB page support, and device availability for the signed bundle. The local release ran on a 16 KB Android emulator and passed ZIP alignment. Inspect Android's device catalog separately if distribution needs to be limited to phones. Some personal developer accounts must run a closed test with 12 opted-in testers for 14 continuous days before requesting production access. [Target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878) · [16 KB page size support](https://developer.android.com/guide/practices/page-sizes) · [Personal-account testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)
