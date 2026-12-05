import { StyleSheet, View } from 'react-native';

import { BoardScreen, DevicesLink, Panel, PanelTitle, Section, UnavailableRows } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { Spacing } from '@/constants/theme';

const requirements = [
  { title: 'Verified board', detail: 'Identify the exact board and its revision.' },
  { title: 'Matching firmware', detail: 'Confirm the image is intended for that board.' },
  { title: 'Power and recovery', detail: 'Confirm stable power and a recovery path before updating.' },
];

export default function FirmwareScreen() {
  return (
    <BoardScreen title="Firmware" intro="Check the installed version and compatible update methods.">
      <Panel>
        <PanelTitle
          icon="firmware"
          title="No update target"
          detail="Update methods depend on the connected board and its firmware."
        />
        <UnavailableRows labels={['Installed firmware']} />
        <DevicesLink secondary />
      </Panel>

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
    </BoardScreen>
  );
}

const styles = StyleSheet.create({ requirement: { gap: Spacing.one } });
