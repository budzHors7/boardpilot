# Android USB serial sessions

Register one transport consumer for `onSerialData` and one listener for
`onSerialStateChanged` before connecting. Pass each state event to
`gate.acceptState(event)`. Pass metadata from the data listener to
`gate.consumeData(event, parseBytes, native)`. Handle the returned promise
and keep the subscription alive for the entire session.

```ts
const attempt = gate.begin();
const info = await native.connect(deviceId, { baudRate: 115200 });
const session = bindSerialSession(native, info.sessionId);
const ready = await gate.activate(info.sessionId, attempt, id => native.activateSession(id));
```

`connect` opens the CDC port and returns a fresh session ID. The reader starts
only when the native module confirms the named connection and its listeners.
Only a successful `ready` permits the protocol handshake. A false result can
mean detach, observer removal, or a superseded attempt. Finish any cleanup for
that attempt with its captured `session.disconnect()`. A completed close is
idempotent while that ID remains the last released session. After replacement
the old handle can reject as stale.

Use `session.write(data)` and `session.disconnect()` across asynchronous work.
Both capture the module and session ID at binding time. The underlying
`native.writeSession(id, data)` and `native.disconnectSession(id)` require the
same ID. A device ID identifies an Android enumeration and can recur across
connections.

## Reading serial bytes

`onSerialData` carries only `sessionId`, `deviceId`, `sequence`, `ackToken`
and `byteLength`. The gate checks the current attempt, sequence and listener,
then calls `pullSerialData(sessionId, sequence, ackToken, target)` synchronously.
Native code copies the matching chunk once into the exact-sized JS
`Uint8Array`. Zero means the packet is unavailable. No queued Expo callback
or promise owns a native serial byte array.

The parser receives the JS copy. The gate acknowledges a successful pull
in a later continuation after the parser settles, including when it throws.
Ignore stale metadata. Removing the last listener closes an activated session.
Closing discards its native chunks even if an old runtime keeps queued notices.
SDK 58's synchronous EventEmitter listener hooks revoke pulls immediately.
Recheck those hooks and the direct typed-array view when upgrading Expo.

Four outstanding delivery chunks of up to 4096 bytes share a process-wide
16 KiB budget. When all four chunks are outstanding, the USB reader holds
the next chunk in its reusable scratch buffer and waits for an acknowledgement.
Disconnect and detach wake the reader and discard its pending data. `getDeliveryStatus()`
reports the outstanding credits. Its legacy `quarantinedChunks` field is zero.
`getCleanupStatus()` identifies an occupied or quarantined USB handle for a
session-scoped cleanup retry.

## Device discovery

Use `scan()` for initial and manual discovery. Inside `onUsbDevicesChanged`,
call `scanForNotice(event.token)` synchronously and use its reconciled
descriptor snapshot. Ignore a null result. Teardown invalidates previously
admitted notices and defers a fresh notice until physical release. A plain
scan in a notification handler would bypass this check.
