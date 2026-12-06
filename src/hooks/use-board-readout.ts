import { getBoardProfile } from '@/features/boards/board-profiles';
import { hasMicroPythonDescriptor } from '@/features/usb/usb-device';
import { useBoardSession } from '@/hooks/use-board-session';
import { useUsbDiscovery } from '@/hooks/use-usb-discovery';

export function useBoardReadout() {
  const { state, identity, readMicroPythonDetails } = useBoardSession();
  const { devices } = useUsbDiscovery();
  const device = 'deviceId' in state
    ? devices.find(({ deviceId }) => deviceId === state.deviceId)
    : devices.length === 1 ? devices[0] : undefined;
  const microPython = state.status === 'monitoring' ? state.microPython : undefined;
  const model = identity ? getBoardProfile(identity.boardId)?.displayName ?? identity.boardId : microPython?.machine;
  const firmware = identity ? 'BoardPilot'
    : microPython || (device && hasMicroPythonDescriptor(device)) ? 'MicroPython' : undefined;
  const version = identity?.firmware ?? microPython?.version;
  return { state, identity, device, usbAttached: devices.length > 0, microPython, model, firmware, version, readMicroPythonDetails };
}
