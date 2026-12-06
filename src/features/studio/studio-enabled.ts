import { Platform } from 'react-native';

export const studioEnabled = Platform.OS === 'android' && process.env.EXPO_PUBLIC_BOARDPILOT_STUDIO !== '0';
