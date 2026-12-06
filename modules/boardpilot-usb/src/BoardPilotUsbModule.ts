import { requireOptionalNativeModule, type NativeModule } from 'expo';

import type { UsbDeviceDescriptor } from '../../../src/features/usb/usb-device';
import type { BootselProbeResult } from '../../../src/features/usb/bootsel-probe';
import type { BoardProfileId } from '../../../src/features/boards/board-profiles';
import type { FirmwareManifest } from '../../../src/features/firmware/firmware-manifest';

export type BootselDriveSelection =
  | { status: 'selected'; treeUri: string; info: string }
  | { status: 'canceled' }
  | { status: 'rejected'; reason: string };

export type FirmwareInstallResult =
  | { status: 'written' | 'indeterminate' | 'canceled' }
  | { status: 'rejected'; reason: string };

export type FirmwareProgressEvent = {
  profileId: BoardProfileId;
  transferredBytes: number;
  totalBytes: number;
  phase: 'copying' | 'closing';
};

export interface UsbScanResult {
  supported: boolean;
  devices: UsbDeviceDescriptor[];
}

export interface UsbDevicesChangedEvent {
  token: string;
}

export interface UsbPermissionResult {
  status: 'granted' | 'denied' | 'detached' | 'replaced' | 'unsupported';
  deviceId: number;
  device: UsbDeviceDescriptor | null;
}

export interface UsbConnectionOptions {
  baudRate: 115200;
}

export interface UsbConnectionInfo extends UsbConnectionOptions {
  sessionId: string;
  deviceId: number;
  portIndex: number;
  portCount: number;
  vendorId: number;
  productId: number;
  transport: 'usb-cdc';
}

export interface UsbSerialDataEvent {
  sessionId: string;
  sequence: number;
  ackToken: string;
  deviceId: number;
  byteLength: number;
}

export interface UsbSerialStateEvent {
  sessionId: string;
  stateSequence: number;
  state: 'connecting' | 'connected' | 'disconnected' | 'error';
  deviceId: number;
  reason?: 'connect-failed' | 'device-detached' | 'listener-removed' | 'read-failed' | 'write-failed' | 'close-timeout';
}

export interface UsbDeliveryStatus {
  capacity: number;
  outstandingChunks: number;
  quarantinedChunks: number;
  retainedByteArrayBudget: number;
}

export interface UsbCleanupStatus {
  sessionId: string | null;
  state: 'idle' | 'connecting' | 'connected' | 'closing' | 'quarantined' | 'released';
  attempts: number;
  retryPending: boolean;
  nativeCallActive: boolean;
  destroyRequested: boolean;
  lastFailure: string | null;
}

type BoardPilotUsbEvents = {
  onUsbDevicesChanged: (notice: UsbDevicesChangedEvent) => void;
  onSerialData: (event: UsbSerialDataEvent) => void;
  onSerialStateChanged: (event: UsbSerialStateEvent) => void;
  onFirmwareProgress: (event: FirmwareProgressEvent) => void;
};

declare class BoardPilotUsbNativeModule extends NativeModule<BoardPilotUsbEvents> {
  scan(): Promise<UsbScanResult>;
  /** Read the reconciled snapshot synchronously. Ignore an expired notice. */
  scanForNotice(token: string): UsbScanResult | null;
  probeBootselTree(): Promise<BootselProbeResult>;
  getFirmwareManifest(profileId: BoardProfileId): Promise<FirmwareManifest>;
  pickBootselTree(profileId: BoardProfileId): Promise<BootselDriveSelection>;
  installFirmware(profileId: BoardProfileId, treeUri: string): Promise<FirmwareInstallResult>;
  cancelFirmwareInstall(): void;
  requestPermission(deviceId: number): Promise<UsbPermissionResult>;
  connect(deviceId: number, options: UsbConnectionOptions): Promise<UsbConnectionInfo>;
  /** Start reading for this connection once onSerialData has a consumer. False means activation failed. */
  activateSession(sessionId: string): Promise<boolean>;
  writeSession(sessionId: string, data: Uint8Array): Promise<number>;
  disconnectSession(sessionId: string): Promise<void>;
  /** Copy once into JS-owned storage. Zero means the packet is unavailable. */
  pullSerialData(sessionId: string, sequence: number, ackToken: string, target: Uint8Array): number;
  acknowledgeSerialData(sessionId: string, sequence: number, ackToken: string): Promise<boolean>;
  getDeliveryStatus(): UsbDeliveryStatus;
  getSessionDeliveryStatus(sessionId: string): UsbDeliveryStatus;
  getCleanupStatus(): UsbCleanupStatus;
}

const boardPilotUsb = requireOptionalNativeModule<BoardPilotUsbNativeModule>('BoardPilotUsb');
export default boardPilotUsb;
