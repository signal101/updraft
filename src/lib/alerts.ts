// Alert-list helpers — presentation-side transforms shared by the Home alerts
// card. Kept maplibre-free and pure so they are trivially unit-testable.

export interface DedupableAlertProperties {
  event: string;
  senderName?: string;
  expires?: string;
  headline?: string;
}

export interface DedupedAlert<T extends { properties: DedupableAlertProperties }> {
  feature: T;
  /** How many zone/area duplicates were folded into this card (0 = unique). */
  extraAreas: number;
}

/** The same alert is issued once per zone/UGC, so the raw feed shows identical
 * cards N times (e.g. the same Small Craft Advisory 3×). Fold duplicates that
 * share (event + senderName + expires + headline) into one card and count the
 * extra areas so the UI can note "+N areas". Order of first appearance wins. */
export function dedupeAlerts<T extends { properties: DedupableAlertProperties }>(
  features: readonly T[],
): Array<DedupedAlert<T>> {
  const byKey = new Map<string, DedupedAlert<T>>();
  const out: Array<DedupedAlert<T>> = [];
  for (const f of features) {
    const p = f.properties;
    const key = [p.event, p.senderName ?? '', p.expires ?? '', p.headline ?? ''].join('|');
    const existing = byKey.get(key);
    if (existing) {
      existing.extraAreas += 1;
    } else {
      const entry: DedupedAlert<T> = { feature: f, extraAreas: 0 };
      byKey.set(key, entry);
      out.push(entry);
    }
  }
  return out;
}
