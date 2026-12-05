import { version } from 'expo/package.json';
import { Image } from 'expo-image';
import { useColorScheme, StyleSheet } from 'react-native';

import { ThemedView } from './themed-view';
import { TechnicalText } from './ui/technical-text';

import { Spacing } from '@/constants/theme';

export function WebBadge() {
  const scheme = useColorScheme();

  return (
    <ThemedView style={styles.container}>
      <TechnicalText themeColor="textSecondary" style={styles.versionText}>
        v{version}
      </TechnicalText>
      <Image
        source={
          scheme === 'dark'
            ? require('@/assets/expo-starter/expo-badge-white.png')
            : require('@/assets/expo-starter/expo-badge.png')
        }
        style={styles.badgeImage}
      />
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: Spacing.five,
    alignItems: 'center',
    gap: Spacing.two,
  },
  versionText: {
    textAlign: 'center',
  },
  badgeImage: {
    width: 123,
    aspectRatio: 123 / 24,
  },
});
