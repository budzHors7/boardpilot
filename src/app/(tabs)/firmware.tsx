import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { BoardAction, BoardColumns, BoardScreen, Choices, DataRows, DevicesLink, Panel, PanelTitle, Section } from '@/components/board-ui';
import { MicroPythonDetailsAction } from '@/components/micropython-details-action';
import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Radius, Spacing } from '@/constants/theme';
import { createThemedStyles } from '@/hooks/use-theme';
import { BOARD_PROFILES, getBoardProfile, type BoardProfileId } from '@/features/boards/board-profiles';
import { FIRMWARE_CATALOG } from '@/features/firmware/firmware-catalog';
import { describeProbe, type BootselProbeResult } from '@/features/usb/bootsel-probe';
import { classifyUsbDevice, formatUsbIdentifier, getUsbDeviceSubtitle } from '@/features/usb/usb-device';
import { useBoardReadout } from '@/hooks/use-board-readout';
import { useBoardSession } from '@/hooks/use-board-session';
import BoardPilotUsb, { type BootselDriveSelection, type FirmwareProgressEvent } from '../../../modules/boardpilot-usb';

const boards = BOARD_PROFILES.map(({ id, displayName }) => ({ value: id, label: displayName }));

const requirements = [
  { title: 'Verified board', detail: 'Identify the exact board and its revision.' },
  { title: 'Matching firmware', detail: 'Confirm the image is intended for that board.' },
  { title: 'Power and recovery', detail: 'Confirm stable power and a recovery path before updating.' },
];

export default function FirmwareScreen() {
  const styles = useStyles();
  const { identity, microPython, model, device, firmware, version } = useBoardReadout();
  return (
    <BoardScreen title="Firmware" intro="Check the installed version and compatible update methods.">
      <BoardColumns>
        <>
          <Panel>
            <PanelTitle
              icon="firmware"
              title={model ?? (device ? classifyUsbDevice(device) : 'Installed firmware')}
              detail={identity ? 'Verified over USB CDC.' : microPython ? 'Reported by the running MicroPython firmware.'
                : device ? getUsbDeviceSubtitle(device) : 'Connect a board over USB to read its installed firmware.'}
            />
            <DataRows rows={[
              { label: 'Installed firmware', value: firmware },
              { label: 'Firmware version', value: version },
              { label: 'USB device', value: device ? formatUsbIdentifier(device) : undefined },
            ]} />
            <MicroPythonDetailsAction />
            <DevicesLink secondary />
          </Panel>

          <DriveInstaller />
        </>
        <Section title="Before updating">
          <Panel>
            {requirements.map(({ title, detail }) => (
              <View key={title} style={styles.requirement}>
                <AppText variant="cardTitle">{title}</AppText>
                <AppText themeColor="textSecondary">{detail}</AppText>
              </View>
            ))}
          </Panel>
        </Section>
      </BoardColumns>
    </BoardScreen>
  );
}

function DriveInstaller() {
  const styles = useStyles();
  const { state, installFirmware, cancelFirmwareInstall, prepareFirmware } = useBoardSession();
  const [selected, setSelected] = useState<BoardProfileId | ''>('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [result, setResult] = useState<BootselProbeResult>();
  const [drive, setDrive] = useState<BootselDriveSelection>();
  const [progress, setProgress] = useState<FirmwareProgressEvent>();
  const [message, setMessage] = useState('');
  const profile = selected && getBoardProfile(selected);
  const artifact = selected && FIRMWARE_CATALOG.find((entry) => entry.profileId === selected);
  const available = typeof BoardPilotUsb?.pickBootselTree === 'function';
  const updateActive = state.verifyingUpdate && state.status !== 'recovery' && state.status !== 'error' && state.status !== 'monitoring';
  const recoveryReason = state.status === 'recovery' ? state.reason
    : state.status === 'monitoring' && state.verifyingUpdate ? state.verificationFailure : undefined;
  const disabled = !profile || !available || busy || updateActive;

  useEffect(() => {
    const sub = BoardPilotUsb?.addListener('onFirmwareProgress', setProgress);
    return () => sub?.remove();
  }, []);

  async function checkDrive() {
    if (disabled || inFlight.current || !BoardPilotUsb) return;
    inFlight.current = true;
    setBusy(true);
    setResult(undefined);
    setDrive(undefined);
    try {
      setResult(await BoardPilotUsb.probeBootselTree());
    } catch {
      setResult({ status: 'rejected', reason: 'Android could not finish the drive check. Reconnect the board and retry.' });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function chooseDrive() {
    if (disabled || !selected || inFlight.current || !BoardPilotUsb) return;
    setDrive(undefined);
    setResult(undefined);
    setMessage('');
    inFlight.current = true;
    setBusy(true);
    try {
      setDrive(await BoardPilotUsb.pickBootselTree(selected));
    } catch {
      setDrive({ status: 'rejected', reason: 'Android could not verify this drive. Reconnect the board and try again.' });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function confirmInstall() {
    if (disabled || !profile || !artifact || drive?.status !== 'selected' || inFlight.current) return;
    const { treeUri } = drive;
    Alert.alert(
      'Replace board firmware?',
      `${profile.displayName} • BoardPilot ${artifact.manifest.version}\nThis replaces the firmware on the selected board. Keep its native USB port connected.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Install firmware', style: 'destructive', onPress: () => {
          if (inFlight.current) return;
          inFlight.current = true;
          setBusy(true);
          setProgress(undefined);
          setDrive(undefined);
          void installFirmware(profile.id, treeUri).finally(() => {
            inFlight.current = false;
            setBusy(false);
          });
        } },
      ],
    );
  }

  return (
    <Section title="Install BoardPilot firmware">
      <Panel>
        <AppText themeColor="textSecondary">Choose the board printed on your carrier.</AppText>
        {busy && profile ? (
          <AppText variant="cardTitle">{profile.displayName}</AppText>
        ) : (
          <Choices
            label="Board profile" options={boards} value={selected}
            onChange={(id) => {
              if (inFlight.current) return;
              setSelected(id);
              setResult(undefined);
              setDrive(undefined);
              setProgress(undefined);
              setMessage('');
            }}
          />
        )}
        {profile ? (
          <View style={styles.requirement}>
            <AppText>{profile.programmingPort}</AppText>
            <AppText themeColor="textSecondary">{profile.secondaryPort}</AppText>
            <AppText>Hold BOOTSEL while connecting the native Type-C port to your phone. If already connected, hold BOOT and tap RUN. Release BOOT, then select the top folder of the RP2350 drive.</AppText>
          </View>
        ) : null}
        {artifact ? (
          <View style={styles.requirement}>
            <AppText variant="label">Bundled firmware</AppText>
            <TechnicalText>{`v${artifact.manifest.version} · ${artifact.manifest.byteLength} bytes`}</TechnicalText>
            <TechnicalText selectable>{`SHA-256 ${artifact.manifest.sha256}`}</TechnicalText>
          </View>
        ) : null}
        {!disabled && state.status === 'ready' && state.identity.boardId === selected &&
          state.identity.capabilities['firmware.uf2'] && (
            <BoardAction label="Restart in BOOTSEL" onPress={() => {
              if (!selected || inFlight.current) return;
              inFlight.current = true;
              setBusy(true);
              void prepareFirmware(selected).then((ok) => {
                setMessage(ok ? 'Choose the RP2350 drive when it appears.' : 'Restart was not confirmed. Use the BOOT button if the drive does not appear.');
              }).finally(() => {
                inFlight.current = false;
                setBusy(false);
              });
            }} />
          )}
        {available ? (
          <Pressable
            accessibilityRole="button" accessibilityState={{ disabled, busy }}
            disabled={disabled} onPress={chooseDrive}
            style={({ pressed }) => [styles.action, (disabled || pressed) && styles.dimmed]}>
            <AppText variant="button" themeColor="onAccent">Choose RP2350 drive</AppText>
          </Pressable>
        ) : <AppText themeColor="pending">Drive checks require the BoardPilot Android app.</AppText>}
        {!disabled && <BoardAction label="Check drive without installing" onPress={() => void checkDrive()} />}
        {drive?.status === 'selected' && !disabled && (
          <>
            <TechnicalText selectable>{drive.info}</TechnicalText>
            <BoardAction label="Review installation" onPress={confirmInstall} />
          </>
        )}
        {drive?.status === 'rejected' && <AppText themeColor="pending">{drive.reason}</AppText>}
        {drive?.status === 'canceled' && <AppText themeColor="textSecondary">Drive selection canceled.</AppText>}
        {message ? <AppText themeColor="textSecondary">{message}</AppText> : null}
        {state.status === 'updating' && (
          <>
            <AppText>{progress ? `Copied ${progress.transferredBytes} of ${progress.totalBytes} bytes` : 'Preparing file transfer…'}</AppText>
            <BoardAction label="Cancel transfer" onPress={cancelFirmwareInstall} />
          </>
        )}
        {updateActive && state.status !== 'updating' &&
          <AppText>Waiting for the RP2350 to return as a USB serial device and verify its firmware.</AppText>}
        {state.status === 'ready' && state.verifiedInstall &&
          <AppText themeColor="accent">{`Firmware ${state.identity.firmware} verified over USB.`}</AppText>}
        {recoveryReason && (
          <AppText themeColor="pending">
            {recoveryReason === 'identity'
              ? 'The board did not identify as the selected profile. Check the carrier and return to BOOTSEL before trying again.'
              : recoveryReason === 'firmware-version'
              ? 'The board reported a different firmware version. Return to BOOTSEL and try the update again.'
              : recoveryReason === 'serial-only-firmware' || recoveryReason === 'firmware-status'
              ? 'The installed version could not be verified. See Console → Debug; if the board is running another image, re-enter BOOTSEL and use Review installation.'
              : recoveryReason === 'permission-denied'
              ? 'USB permission was denied. Open Devices to retry the connection.'
              : ['timeout', 'device-unavailable', 'connection-failed', 'close-timeout', 'read-failed'].includes(recoveryReason)
              ? 'The firmware could not be verified. Reconnect using the native port or return to BOOTSEL and try again.'
              : recoveryReason}
          </AppText>
        )}
        {result ? (
          <View accessibilityLiveRegion="polite" style={styles.requirement}>
            <AppText themeColor={result.status === 'rejected' ? 'pending' : 'text'}>{describeProbe(result)}</AppText>
            {result.info ? <TechnicalText selectable>{result.info}</TechnicalText> : null}
          </View>
        ) : null}
      </Panel>
    </Section>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  requirement: { gap: Spacing.one },
  action: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderRadius: Radius.control,
    padding: Spacing.compact,
  },
  dimmed: { opacity: 0.6 },
}));
