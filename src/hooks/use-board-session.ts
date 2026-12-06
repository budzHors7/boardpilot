import { useContext, useSyncExternalStore } from 'react';

import { BoardSessionContext } from '@/providers/board-session-provider';

function useController() {
  const controller = useContext(BoardSessionContext);
  if (!controller) throw new Error('BoardSessionProvider is required.');
  return controller;
}

export function useBoardSession() {
  const controller = useController();
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  return {
    state,
    identity: state.status === 'ready' ? state.identity : null,
    connect: controller.connect,
    monitorSerial: controller.monitorSerial,
    readMicroPythonDetails: controller.readMicroPythonDetails,
    sendMicroPythonLine: controller.sendMicroPythonLine,
    interruptMicroPython: controller.interruptMicroPython,
    runMicroPythonScript: controller.runMicroPythonScript,
    readRp2350System: controller.readRp2350System,
    readRp2350Pin: controller.readRp2350Pin,
    disconnect: controller.disconnect,
    installFirmware: controller.installFirmware,
    cancelFirmwareInstall: controller.cancelFirmwareInstall,
    prepareFirmware: controller.prepareFirmware,
  };
}

export function useSerialTraffic() {
  const { trace } = useController();
  const traffic = useSyncExternalStore(trace.subscribe, trace.getSnapshot, trace.getSnapshot);
  return { traffic, clear: trace.clear };
}
