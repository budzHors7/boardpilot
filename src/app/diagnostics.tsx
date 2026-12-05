import { useState } from 'react';

import { BoardScreen, Choices, Panel, PanelTitle, Section, UnavailableRows } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';

const views = [
  { value: 'system', label: 'System' },
  { value: 'power', label: 'Power' },
  { value: 'pins', label: 'Pins' },
] as const;

type DiagnosticView = (typeof views)[number]['value'];

const readings = {
  system: {
    title: 'System readings',
    labels: ['Uptime', 'Chip temperature', 'CPU frequency', 'Free heap'],
    detail: 'System readings appear when the board reports telemetry.',
  },
  power: {
    title: 'Power readings',
    labels: ['VBUS voltage', 'Current', 'Power'],
    detail: 'Power readings require a board with verified measurement hardware.',
  },
} as const;

export default function DiagnosticsScreen() {
  const [selected, setSelected] = useState<DiagnosticView>('system');
  const view = selected === 'pins' ? null : readings[selected];

  return (
    <BoardScreen title="Diagnostics" intro="Inspect system health, power, and pins.">
      <Choices label="Diagnostic view" options={views} value={selected} onChange={setSelected} />
      {view ? (
        <Section title={view.title}>
          <Panel>
            <UnavailableRows labels={view.labels} />
            <AppText themeColor="textSecondary">{view.detail} A dash means unavailable.</AppText>
          </Panel>
        </Section>
      ) : (
        <Section title="Pin map">
          <Panel>
            <PanelTitle
              icon="chip"
              title="Board profile required"
              detail="Pin names, readings, and ownership depend on the verified board and its revision."
            />
          </Panel>
        </Section>
      )}
    </BoardScreen>
  );
}
