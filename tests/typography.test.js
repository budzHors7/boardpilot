import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';

import appConfig from '../app.json';

const projectRoot = new URL('../', import.meta.url);

test('typography variants match the BoardPilot type ramp', async () => {
  const { FontFamilies, Typography } = await import('../src/constants/typography');

  expect(FontFamilies).toEqual({ spaceGrotesk: 'Space Grotesk', jetBrainsMono: 'JetBrains Mono' });
  expect(Typography).toEqual({
    display: { fontFamily: 'Space Grotesk', fontWeight: '700', fontSize: 28, lineHeight: 36 },
    screenTitle: { fontFamily: 'Space Grotesk', fontWeight: '600', fontSize: 24, lineHeight: 32 },
    sectionTitle: { fontFamily: 'Space Grotesk', fontWeight: '600', fontSize: 18, lineHeight: 24 },
    cardTitle: { fontFamily: 'Space Grotesk', fontWeight: '500', fontSize: 16, lineHeight: 22 },
    body: { fontFamily: 'Space Grotesk', fontWeight: '400', fontSize: 14, lineHeight: 20 },
    button: { fontFamily: 'Space Grotesk', fontWeight: '500', fontSize: 14, lineHeight: 20 },
    label: { fontFamily: 'Space Grotesk', fontWeight: '500', fontSize: 12, lineHeight: 16 },
    caption: { fontFamily: 'Space Grotesk', fontWeight: '400', fontSize: 12, lineHeight: 16 },
    navigation: { fontFamily: 'Space Grotesk', fontWeight: '500', fontSize: 12, lineHeight: 16 },
    metric: {
      fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 26, lineHeight: 34,
      fontVariant: ['tabular-nums'],
    },
    technical: {
      fontFamily: 'JetBrains Mono', fontWeight: '400', fontSize: 12, lineHeight: 18,
      fontVariant: ['tabular-nums'],
    },
    console: {
      fontFamily: 'JetBrains Mono', fontWeight: '400', fontSize: 12, lineHeight: 18,
      fontVariant: ['tabular-nums'],
    },
  });
});

test('Android embeds the six local static font faces at their real weights', () => {
  const fontPlugins = appConfig.expo.plugins.filter(
    (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-font',
  );

  expect(fontPlugins).toHaveLength(1);
  const [, options] = fontPlugins[0];
  expect(options).toEqual({
    android: {
      fonts: [
        {
          fontFamily: 'Space Grotesk',
          fontDefinitions: [
            { path: './assets/fonts/Space_Grotesk/static/SpaceGrotesk-Regular.ttf', weight: 400 },
            { path: './assets/fonts/Space_Grotesk/static/SpaceGrotesk-Medium.ttf', weight: 500 },
            { path: './assets/fonts/Space_Grotesk/static/SpaceGrotesk-SemiBold.ttf', weight: 600 },
            { path: './assets/fonts/Space_Grotesk/static/SpaceGrotesk-Bold.ttf', weight: 700 },
          ],
        },
        {
          fontFamily: 'JetBrains Mono',
          fontDefinitions: [
            { path: './assets/fonts/JetBrains_Mono/static/JetBrainsMono-Regular.ttf', weight: 400 },
            { path: './assets/fonts/JetBrains_Mono/static/JetBrainsMono-Medium.ttf', weight: 500 },
          ],
        },
      ],
    },
  });

  for (const family of options.android.fonts) {
    for (const { path } of family.fontDefinitions) {
      expect(existsSync(new URL(path, projectRoot))).toBe(true);
    }
  }
});
