import { describe, expect, it } from 'vitest';
import { IEM_EMPTY_TILE_MAX_BYTES, isIemEmptyTile, verdictFromSamples } from './site-tiles';

describe('isIemEmptyTile', () => {
  it('matches the known ~334 B IEM empty-coverage signature', () => {
    expect(isIemEmptyTile(334)).toBe(true);
    expect(isIemEmptyTile(IEM_EMPTY_TILE_MAX_BYTES)).toBe(true);
  });

  it('rejects real echo tiles (multi-KB payloads)', () => {
    expect(isIemEmptyTile(4096)).toBe(false);
    expect(isIemEmptyTile(1025)).toBe(false);
  });

  it('rejects zero-byte payloads (not a valid tile)', () => {
    expect(isIemEmptyTile(0)).toBe(false);
  });
});

describe('verdictFromSamples', () => {
  it('reports empty when >90% of OK tiles are the empty signature', () => {
    const samples = [
      ...Array.from({ length: 9 }, () => ({ ok: true, bytes: 334 })),
    ];
    expect(verdictFromSamples(samples)).toBe('empty');
    // 8/9 empty + 1 real tile → echoes live (≤90%).
    expect(
      verdictFromSamples([...Array.from({ length: 8 }, () => ({ ok: true, bytes: 334 })), { ok: true, bytes: 8192 }]),
    ).toBe('ok');
  });

  it('reports error when the majority of tiles fail (503/site down)', () => {
    expect(
      verdictFromSamples([
        { ok: false, bytes: 0 },
        { ok: false, bytes: 0 },
        { ok: false, bytes: 0 },
        { ok: false, bytes: 0 },
        { ok: false, bytes: 0 },
        { ok: true, bytes: 334 },
        { ok: true, bytes: 334 },
        { ok: true, bytes: 334 },
        { ok: true, bytes: 334 },
      ]),
    ).toBe('error');
    expect(verdictFromSamples([])).toBe('error');
  });

  it('reports ok when echo-bearing tiles are present', () => {
    expect(
      verdictFromSamples([
        { ok: true, bytes: 334 },
        { ok: true, bytes: 5120 },
        { ok: true, bytes: 334 },
      ]),
    ).toBe('ok');
  });
});
