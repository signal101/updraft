import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYERS, layersFromSlugs, layersToSlugs } from './useLiveData';

describe('DEFAULT_LAYERS', () => {
  it('defaults ProbSevere OFF (owner directive — opt-in everywhere)', () => {
    expect(DEFAULT_LAYERS.probsevere).toBe(false);
  });

  it('keeps the radar-mode stack on by default', () => {
    expect(DEFAULT_LAYERS.radar).toBe(true);
    expect(DEFAULT_LAYERS.cat).toBe(true);
    expect(DEFAULT_LAYERS.warnings).toBe(true);
    expect(DEFAULT_LAYERS.watches).toBe(true);
    expect(DEFAULT_LAYERS.mcd).toBe(true);
    expect(DEFAULT_LAYERS.sps).toBe(true);
  });
});

describe('URL layer slugs', () => {
  it('no layers param → defaults (ProbSevere stays off)', () => {
    expect(layersFromSlugs(null)).toEqual(DEFAULT_LAYERS);
    expect(layersFromSlugs(null).probsevere).toBe(false);
  });

  it('explicit slugs opt ProbSevere in/out via the ps slug', () => {
    expect(layersFromSlugs(['radar', 'ps']).probsevere).toBe(true);
    expect(layersFromSlugs(['radar', 'warn']).probsevere).toBe(false);
  });

  it('round-trips the toggle set through slugs', () => {
    const on = layersFromSlugs(layersToSlugs(DEFAULT_LAYERS));
    expect(on).toEqual(DEFAULT_LAYERS);
  });
});
