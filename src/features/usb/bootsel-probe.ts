export interface BootselProbeResult {
  status: 'passed' | 'canceled' | 'rejected';
  info?: string;
  reason?: string;
}

export function describeProbe(result: BootselProbeResult): string {
  switch (result.status) {
    case 'passed':
      return 'RP2350 drive check passed. BOARDPILOT.PROBE was created, read back, and deleted.';
    case 'canceled':
      return 'Drive selection canceled.';
    case 'rejected':
      return result.reason ?? 'The drive check failed.';
  }
}
