import { createContext, useEffect, useState, type PropsWithChildren } from 'react';

import BoardPilotUsb from '../../modules/boardpilot-usb';
import { BoardSessionController } from '@/features/session/session-controller';
import { UsbBoardTransport } from '@/features/session/usb-transport';
import { UsbDiscoveryContext, useUsbInventory } from '@/hooks/use-usb-discovery';

export const BoardSessionContext = createContext<BoardSessionController | null>(null);

export function BoardSessionProvider({ children }: PropsWithChildren) {
  const inventory = useUsbInventory();
  const [controller] = useState(() => {
    const native = BoardPilotUsb;
    if (!native) return new BoardSessionController();
    const transport = new UsbBoardTransport(native);
    return new BoardSessionController({
      requestPermission: (id) => native.requestPermission(id),
      connect: (id) => transport.connect(id),
      disconnect: () => transport.disconnect(),
      write: (id, bytes) => transport.write(id, bytes),
      subscribe: (listener) => transport.subscribe(listener),
    }, {
      scan: () => native.scan(),
      copy: (profile, uri) => native.installFirmware(profile, uri),
      cancel: () => native.cancelFirmwareInstall(),
    });
  });
  useEffect(() => controller.dispose, [controller]);
  return (
    <BoardSessionContext.Provider value={controller}>
      <UsbDiscoveryContext.Provider value={inventory}>{children}</UsbDiscoveryContext.Provider>
    </BoardSessionContext.Provider>
  );
}
