export interface VirtualLayoutInput {
  itemCount: number;
  containerWidth: number;
  viewportHeight: number;
  scrollTop: number;
  viewMode: 'grid' | 'list';
  minCardWidth?: number;
  gridRowHeight?: number;
  listRowHeight?: number;
  gap?: number;
  overscanRows?: number;
}

export interface VirtualRange {
  columns: number;
  rowHeight: number;
  gap: number;
  startRow: number;
  endRow: number;
  startIndex: number;
  endIndex: number;
  totalRows: number;
  totalHeight: number;
  offsetY: number;
}

export function computeColumns(
  containerWidth: number,
  viewMode: 'grid' | 'list',
  minCardWidth: number,
  gap: number,
): number {
  if (viewMode === 'list') return 1;
  const safeWidth = Math.max(containerWidth, minCardWidth);
  return Math.max(1, Math.floor((safeWidth + gap) / (minCardWidth + gap)));
}

export function computeVirtualRange(input: VirtualLayoutInput): VirtualRange {
  const gap = input.gap ?? (input.viewMode === 'grid' ? 14 : 6);
  const minCardWidth = input.minCardWidth ?? 232;
  const rowHeight =
    input.viewMode === 'grid' ? (input.gridRowHeight ?? 228) : (input.listRowHeight ?? 68);
  const overscanRows = input.overscanRows ?? 3;

  const columns = computeColumns(input.containerWidth, input.viewMode, minCardWidth, gap);
  if (input.itemCount <= 0) {
    return {
      columns,
      rowHeight,
      gap,
      startRow: 0,
      endRow: 0,
      startIndex: 0,
      endIndex: 0,
      totalRows: 0,
      totalHeight: 0,
      offsetY: 0,
    };
  }

  const stride = rowHeight + gap;
  const totalRows = Math.ceil(input.itemCount / columns);
  const totalHeight = Math.max(0, totalRows * stride - gap);
  const safeScrollTop = Math.max(0, Math.min(input.scrollTop, totalHeight));
  const safeViewport = Math.max(1, input.viewportHeight);

  const rawStartRow = Math.floor(safeScrollTop / stride);
  const visibleRows = Math.ceil(safeViewport / stride) + 1;
  const startRow = Math.max(0, rawStartRow - overscanRows);
  const endRow = Math.min(totalRows, rawStartRow + visibleRows + overscanRows);

  const startIndex = startRow * columns;
  const endIndex = Math.min(input.itemCount, endRow * columns);
  const offsetY = startRow * stride;

  return {
    columns,
    rowHeight,
    gap,
    startRow,
    endRow,
    startIndex,
    endIndex,
    totalRows,
    totalHeight,
    offsetY,
  };
}
