import type BoardPilotUsb from '../modules/boardpilot-usb/src/BoardPilotUsbModule';
import { createSerialDeliveryGate } from '../modules/boardpilot-usb/src/serial-delivery';
import type { UsbConnectionInfo, UsbSerialDataEvent, UsbSerialStateEvent } from '../modules/boardpilot-usb/src/BoardPilotUsbModule';

// Compile-time Task 6 contract. This function is never invoked by the test runner.
export function checkSerialDeliveryContract(native: NonNullable<typeof BoardPilotUsb>, connection: UsbConnectionInfo, data: UsbSerialDataEvent, state: UsbSerialStateEvent) {
  const sessionId: string = connection.sessionId;
  const sequence: number = data.sequence;
  const token: string = data.ackToken;
  const stateSequence: number = state.stateSequence;
  const activation: Promise<boolean> = native.activateSession(sessionId);
  // @ts-expect-error Expo transports metadata only.
  data.data;
  const copied: number = native.pullSerialData(sessionId, sequence, token, new Uint8Array(data.byteLength));
  void createSerialDeliveryGate().consumeData(data, bytes => { bytes.slice(); }, native);
  native.addListener('onUsbDevicesChanged', notice => {
    native.scanForNotice(notice.token)?.devices.forEach(device => device.deviceId);
  });
  // @ts-expect-error A command without its session could affect a successor.
  native.write(new Uint8Array([1]));
  // @ts-expect-error The singleton cannot disconnect whichever session happens to be current.
  native.disconnect();
  native.acknowledgeSerialData(data.sessionId, sequence, token);
  native.writeSession(sessionId, new Uint8Array([1]));
  native.disconnectSession(sessionId);
  native.getDeliveryStatus();
  native.getSessionDeliveryStatus(sessionId);
  native.getCleanupStatus();
  return { sessionId, sequence, token, stateSequence, activation, copied };
}
