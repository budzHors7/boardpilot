export const WideContentWidth = 1120;

export function getBoardLayout(width: number, fontScale: number, horizontalInsets = 0) {
  const usableWidth = width - horizontalInsets;
  const supportsColumns = fontScale <= 1.3;

  return {
    twoColumns: supportsColumns && usableWidth >= 720,
    studioSidebar: supportsColumns && usableWidth >= 840,
  };
}
