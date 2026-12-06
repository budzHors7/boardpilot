import { describe, expect, test } from 'bun:test';

import { getBoardLayout } from '../src/constants/responsive-layout';

describe('BoardPilot responsive layout', () => {
  test('uses two columns at 720 dp and a Studio sidebar at 840 dp', () => {
    expect(getBoardLayout(719, 1)).toEqual({ twoColumns: false, studioSidebar: false });
    expect(getBoardLayout(720, 1)).toEqual({ twoColumns: true, studioSidebar: false });
    expect(getBoardLayout(839, 1)).toEqual({ twoColumns: true, studioSidebar: false });
    expect(getBoardLayout(840, 1)).toEqual({ twoColumns: true, studioSidebar: true });
  });

  test('uses available width after horizontal safe-area insets', () => {
    expect(getBoardLayout(750, 1, 31).twoColumns).toBe(false);
    expect(getBoardLayout(880, 1, 40).studioSidebar).toBe(true);
    expect(getBoardLayout(880, 1, 41).studioSidebar).toBe(false);
  });

  test('falls back to one column and no sidebar above the large-text cutoff', () => {
    expect(getBoardLayout(1280, 1.3)).toEqual({ twoColumns: true, studioSidebar: true });
    expect(getBoardLayout(1280, 1.31)).toEqual({ twoColumns: false, studioSidebar: false });
  });
});
