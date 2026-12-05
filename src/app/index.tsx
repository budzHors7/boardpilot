import { StyleSheet, View } from 'react-native';

import { BoardMark, BoardScreen, DevicesLink, Panel, Section, UnavailableRows } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { Colors, Radius, Spacing } from '@/constants/theme';

export default function ControlScreen() {
  return (
    <BoardScreen title="Control" intro="Manage the capabilities of your connected board.">
      <Panel tone="accent">
        <View style={styles.hero}>
          <View style={styles.heroMark}><BoardMark size={64} /></View>
          <View style={styles.heroCopy}>
            <AppText variant="sectionTitle">No board connected</AppText>
            <AppText themeColor="textSecondary">
              Choose a connection method in Devices to get started.
            </AppText>
          </View>
        </View>
        <DevicesLink />
      </Panel>

      <Section title="Board session">
        <Panel>
          <UnavailableRows labels={['Board model', 'Transport', 'Firmware version']} />
        </Panel>
      </Section>

      <Section title="Board controls">
        <AppText themeColor="textSecondary">
          Controls appear when a connected board reports what it supports.
        </AppText>
      </Section>
    </BoardScreen>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: Spacing.compact },
  heroMark: {
    backgroundColor: Colors.terminal,
    borderRadius: Radius.control,
  },
  heroCopy: { flex: 1, gap: Spacing.one },
});
