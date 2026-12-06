# usb-serial-for-android

Android CDC ACM transport uses the exact Maven coordinate
`com.github.mik3y:usb-serial-for-android:3.12.0` from JitPack. The Expo SDK 58 /
React Native 0.88 CNG build already enables this repository; no generated native
project edits or vendored binaries are needed.

- Upstream: https://github.com/mik3y/usb-serial-for-android
- Tag: `3.12.0`
- Commit: `4cb9e82cdcfa095eb2fe0b0bea9605f50bd8e2f2`
- AAR: https://jitpack.io/com/github/mik3y/usb-serial-for-android/3.12.0/usb-serial-for-android-3.12.0.aar
- AAR SHA-256: `61221d698f71d2e4ac182e7b55ffeee17a01426ebb92e6e3c407b7c6df90f279`
- POM: https://jitpack.io/com/github/mik3y/usb-serial-for-android/3.12.0/usb-serial-for-android-3.12.0.pom
- License: MIT; the upstream notice is included as an Android asset at
  `android/src/main/assets/third-party/usb-serial-for-android.LICENSE.txt`, so
  builds retain the notice with the binary dependency.
- Verified on 2026-11-30: a direct JitPack download and Gradle's resolved AAR had
  the same SHA-256. This records integrity evidence, rather than enforcing a
  Gradle dependency-verification policy for the entire application.

Only the library's public CDC ACM probe and real driver ports are used. For a
multi-port device, the transport chooses the lowest nonnegative driver port
number and reports the number of available CDC ports. Descriptor scans never
open a device or request permission.

The session uses 115200 baud, 8 data bits, one stop bit, no parity, and DTR.
Reads use one 4096-byte buffer with a 200 ms timeout. Each write is at most
4096 bytes. Admission is bounded to four payloads (16 KiB including active I/O)
before dispatch, with a 1000 ms total write deadline and a port timeout limited
to the remaining time. Open has a 2000 ms deadline. Closing gives callers a
1000 ms deadline while retaining exclusive Android setup ownership until each
JNI call returns. A usable connection receives DTR=false before port release;
the pinned driver's control-transfer timeout is 5000 ms. A stalled or failed
reset/setup keeps the slot quarantined and device notifications deferred until
actual cleanup. Authoritative manager snapshots reconcile attachment generations;
late/stale attach extras cannot replace an already discovered attachment.
Operation state settles independently of result/event delivery, and timer threads
only queue resource work. A blocked consumer cannot hold unrelated watchdogs.
The controller retains at most four incoming event chunks (including delivery);
receive overflow closes the session with a read error instead of growing memory.
USB receivers live for the module lifetime, independent of JavaScript listeners.
This local native module requires an Android development or production build.
