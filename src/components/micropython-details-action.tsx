import { useState } from 'react';

import { BoardAction } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { useBoardReadout } from '@/hooks/use-board-readout';

export function MicroPythonDetailsAction() {
  const { state, microPython, readMicroPythonDetails } = useBoardReadout();
  const [result, setResult] = useState<{ sessionId: string; text: string }>();
  if (state.status !== 'monitoring' || microPython) return null;
  const { sessionId } = state.connection;
  return (
    <>
      <BoardAction label="Read MicroPython details" onPress={async () => {
        const sent = await readMicroPythonDetails();
        setResult({ sessionId, text: sent
          ? 'MicroPython details received.'
          : 'No version was received. Check for the >>> prompt in Console → Terminal, then try again.' });
      }} />
      {result?.sessionId === sessionId && <AppText variant="caption" accessibilityLiveRegion="polite">{result.text}</AppText>}
    </>
  );
}
