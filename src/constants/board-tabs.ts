export const BoardTabs = [
  { name: '(control)', href: '/', label: 'Control', md: 'tune', sf: 'slider.horizontal.3' },
  { name: 'devices', href: '/devices', label: 'Devices', md: 'usb', sf: 'cable.connector' },
  {
    name: 'diagnostics',
    href: '/diagnostics',
    label: 'Diagnostics',
    md: 'monitor_heart',
    sf: 'waveform.path',
  },
  {
    name: 'firmware',
    href: '/firmware',
    label: 'Firmware',
    md: 'system_update_alt',
    sf: 'arrow.down.to.line',
  },
  { name: 'console', href: '/console', label: 'Console', md: 'terminal', sf: 'terminal' },
] as const;
