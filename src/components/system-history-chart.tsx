import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Choices } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Spacing } from '@/constants/theme';
import { createThemedStyles } from '@/hooks/use-theme';
import { systemMetrics, systemTrend, type SystemSample } from '@/features/session/rp2350-history';

const plotHeight = 116;
const plotInset = 4;
const axisWidth = 78;

export function SystemHistoryChart({ samples }: { samples: readonly SystemSample[] }) {
  const styles = useStyles();
  const [selected, select] = useState<(typeof systemMetrics)[number]['value']>('cpuHz');
  const [width, setWidth] = useState(0);
  const metric = systemMetrics.find(({ value }) => value === selected) ?? systemMetrics[0];
  const trend = systemTrend(samples, metric);
  const plotWidth = Math.max(0, width - 2 * plotInset);
  const points = trend?.points.map(({ x, y, connect }) => ({
    x: plotInset + x * plotWidth,
    y: plotInset + y * (plotHeight - 2 * plotInset),
    connect,
  })) ?? [];
  const seconds = trend ? Math.round(trend.durationMs / 1000) : 0;

  return (
    <View style={styles.history}>
      <AppText variant="cardTitle" accessibilityRole="header">Reading history</AppText>
      <Choices label="Graph metric" options={systemMetrics} value={selected} onChange={select} />
      {trend ? (
        <>
          <View accessible accessibilityLabel={metric.label + ' trend, ' + points.length + ' readings over ' + seconds + ' seconds'}
            style={styles.graph}>
            <View style={styles.axis}>
              <TechnicalText variant="console" themeColor="textSecondary">{trend.max.toFixed(1) + ' ' + metric.unit}</TechnicalText>
              <TechnicalText variant="console" themeColor="textSecondary">{trend.min.toFixed(1) + ' ' + metric.unit}</TechnicalText>
            </View>
            <View style={styles.plot} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
              {[0, 0.5, 1].map((fraction) => (
                <View key={fraction} style={[styles.grid, { top: plotInset + fraction * (plotHeight - 2 * plotInset) }]} />
              ))}
              {plotWidth > 0 && points.slice(1).map((point, index) => {
                if (!point.connect) return null;
                const previous = points[index];
                const dx = point.x - previous.x;
                const dy = point.y - previous.y;
                const length = Math.hypot(dx, dy);
                return <View key={index} style={[styles.line, {
                  width: length,
                  left: (previous.x + point.x - length) / 2,
                  top: (previous.y + point.y) / 2 - 1,
                  transform: [{ rotate: Math.atan2(dy, dx) + 'rad' }],
                }]} />;
              })}
              {plotWidth > 0 && points.map((point, index) => (
                <View key={index} style={[styles.point, { left: point.x - 3, top: point.y - 3 }]} />
              ))}
            </View>
          </View>
          <View style={styles.timeAxis}>
            <AppText variant="caption" themeColor="textSecondary">{seconds ? seconds + ' s ago' : ''}</AppText>
            <AppText variant="caption" themeColor="textSecondary">Latest</AppText>
          </View>
        </>
      ) : (
        <AppText variant="caption" themeColor="textSecondary">Waiting for readings for this metric.</AppText>
      )}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  history: { gap: Spacing.two },
  graph: { flexDirection: 'row', alignItems: 'stretch' },
  axis: { width: axisWidth, paddingRight: Spacing.one, justifyContent: 'space-between' },
  plot: { flex: 1, minWidth: 0, height: plotHeight, overflow: 'hidden' },
  grid: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  line: { position: 'absolute', height: 2, backgroundColor: colors.accent },
  point: { position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent },
  timeAxis: { marginLeft: axisWidth, flexDirection: 'row', justifyContent: 'space-between' },
}));
