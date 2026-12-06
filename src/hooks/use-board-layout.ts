import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getBoardLayout } from '@/constants/responsive-layout';

export function useBoardLayout() {
  const { width, fontScale } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();

  return getBoardLayout(width, fontScale, left + right);
}
