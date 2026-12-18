import type { SectorRotationRow } from '../shared/types.ts';

export type SectorSortKey = 'sector' | 'change1D' | 'change1W' | 'change1M' | 'relativeStrengthVsNifty' | 'quadrant';
export type SortDirection = 'asc' | 'desc';
export type QuadrantFilter = 'ALL' | SectorRotationRow['quadrant'];

const QUADRANT_RANK: Record<SectorRotationRow['quadrant'], number> = {
  Leading: 4,
  Improving: 3,
  Weakening: 2,
  Lagging: 1,
};

export function sortAndFilterSectorRows(
  rows: SectorRotationRow[],
  options: {
    sortKey: SectorSortKey;
    sortDir: SortDirection;
    quadrant?: QuadrantFilter;
  },
): SectorRotationRow[] {
  const quadrant = options.quadrant ?? 'ALL';
  const filtered =
    quadrant === 'ALL' ? [...rows] : rows.filter((r) => r.quadrant === quadrant);

  const dir = options.sortDir === 'asc' ? 1 : -1;

  filtered.sort((a, b) => {
    if (options.sortKey === 'sector') {
      return a.sector.localeCompare(b.sector) * dir;
    }
    if (options.sortKey === 'quadrant') {
      const diff = (QUADRANT_RANK[a.quadrant] - QUADRANT_RANK[b.quadrant]) * dir;
      if (diff !== 0) return diff;
      return a.sector.localeCompare(b.sector);
    }

    const va = a[options.sortKey];
    const vb = b[options.sortKey];
    if (va === null && vb === null) return a.sector.localeCompare(b.sector);
    if (va === null) return 1; // always keep missing values at bottom
    if (vb === null) return -1;
    if (va !== vb) return (va - vb) * dir;
    return a.sector.localeCompare(b.sector);
  });

  return filtered;
}
