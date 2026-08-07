import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL,
  FIELDS,
  FIELD_IDS,
  LAYER_NAMES,
  MODEL_FIELDS,
  MODEL_IMAGE_CORNERS,
  MODEL_IDS,
  MODELS,
  RUN_TOKEN_RE,
  fieldRange,
  fieldsForModel,
  fieldsInGroup,
  forecastHour,
  formatRunToken,
  frameTimes,
  layerName,
  modelFrameUrl,
  modelLegendUrl,
  modelServesField,
  parseModel,
  runTokenToMs,
  serializeModel,
  toWmsTime,
  wmsStyle,
} from './models';
import {
  CONUS_BBOX_3857,
  getLegendUrl,
  getMapUrl,
  latestCatalogUrl,
  parseLatestRunFile,
  parseRunTimestamp,
  parseRunsXml,
  runTokenFromFile,
  runsCatalogUrl,
  wmsBaseUrl,
} from '../../api/weather/models';

describe('frameTimes', () => {
  const run = Date.UTC(2026, 7, 3, 14, 0, 0); // 03 Aug 2026 14Z

  it('HRRR: 19 hourly frames f00–f18', () => {
    const times = frameTimes('hrrr', run);
    expect(times).toHaveLength(19);
    expect(times[0].getTime()).toBe(run);
    expect(times[1].getTime()).toBe(run + 3_600_000);
    expect(times[18].getTime()).toBe(run + 18 * 3_600_000);
  });

  it('GFS/NAM: 17 3-hourly frames f00–f48', () => {
    for (const m of ['gfs', 'nam'] as const) {
      const times = frameTimes(m, run);
      expect(times).toHaveLength(17);
      expect(times[1].getTime()).toBe(run + 3 * 3_600_000);
      expect(times[16].getTime()).toBe(run + 48 * 3_600_000);
    }
  });

  it('RAP: 22 hourly frames f00–f21', () => {
    const times = frameTimes('rap', run);
    expect(times).toHaveLength(22);
    expect(times[0].getTime()).toBe(run);
    expect(times[1].getTime()).toBe(run + 3_600_000);
    expect(times[21].getTime()).toBe(run + 21 * 3_600_000);
  });

  it('forecastHour scales by the model step', () => {
    expect(forecastHour('hrrr', 6)).toBe(6);
    expect(forecastHour('rap', 6)).toBe(6);
    expect(forecastHour('gfs', 6)).toBe(18);
    expect(forecastHour('nam', 16)).toBe(48);
  });
});

describe('toWmsTime', () => {
  it('emits full ISO with .000Z milliseconds', () => {
    expect(toWmsTime(new Date(Date.UTC(2026, 7, 3, 14)))).toBe('2026-08-03T14:00:00.000Z');
  });
});

describe('serializeModel / parseModel round-trip', () => {
  it('round-trips every model × field the model serves', () => {
    for (const model of MODEL_IDS) {
      for (const field of FIELD_IDS) {
        if (!modelServesField(model, field)) {
          // Unserved combos must NOT round-trip (dead deep links rejected).
          expect(parseModel(serializeModel({ model, field }))).toBeNull();
          continue;
        }
        expect(parseModel(serializeModel({ model, field }))).toEqual({ model, field });
      }
    }
  });
  it('parses the default selection', () => {
    expect(parseModel('hrrr:refc')).toEqual(DEFAULT_MODEL);
  });
  it('rejects malformed and unknown values', () => {
    expect(parseModel(null)).toBeNull();
    expect(parseModel('')).toBeNull();
    expect(parseModel('hrrr')).toBeNull();
    expect(parseModel('hrrr:refc:extra')).toBeNull();
    expect(parseModel('ecmwf:refc')).toBeNull();
    expect(parseModel('gfs:cape')).toBeNull();
  });
});

describe('field registry integrity', () => {
  it('every field has a label, compact short, sub-line, unit, palette and range', () => {
    for (const f of FIELD_IDS) {
      const spec = FIELDS[f];
      expect(spec.label, `${f}.label`).toBeTruthy();
      expect(spec.short, `${f}.short`).toBeTruthy();
      expect(spec.sub, `${f}.sub`).toBeTruthy();
      expect(spec.unit, `${f}.unit`).toBeTruthy();
      expect(spec.palette, `${f}.palette`).toBeTruthy();
      expect(spec.range[0], `${f}.range`).toBeLessThan(spec.range[1]);
    }
  });
  it('every field has a default opacity, a group, and a working legend URL for each serving model', () => {
    for (const f of FIELD_IDS) {
      expect(FIELDS[f].defaultOpacity, `${f}.defaultOpacity`).toBeGreaterThan(0);
      expect(['dynamics', 'severe', 'spread'], `${f}.group`).toContain(FIELDS[f].group);
      for (const m of MODEL_IDS) {
        if (!modelServesField(m, f)) continue;
        const p = new URLSearchParams(modelLegendUrl({ model: m, field: f }).split('?')[1]);
        expect(p.get('model')).toBe(m);
        expect(p.get('field')).toBe(f);
      }
    }
  });
  it('every field is served by at least one model; refc is served by every deterministic model', () => {
    for (const f of FIELD_IDS) {
      expect(MODEL_IDS.some((m) => modelServesField(m, f)), `${f} served somewhere`).toBe(true);
    }
    // AIGEFS is ensemble statistics — no reflectivity (verified live).
    for (const m of MODEL_IDS.filter((m) => m !== 'aigefs')) expect(modelServesField(m, 'refc')).toBe(true);
    expect(modelServesField('aigefs', 'refc')).toBe(false);
  });
  it('severe fields carry their ELEVATION levels; surface fields do not', () => {
    expect(FIELDS.mlcape.elevation).toBe(4500);
    expect(FIELDS.mucape.elevation).toBe(12750);
    expect(FIELDS.mlcin.elevation).toBe(4500);
    expect(FIELDS.srh1.elevation).toBe(500);
    expect(FIELDS.srh3.elevation).toBe(1500);
    expect(FIELDS.uhmax.elevation).toBe(3500);
    expect(FIELDS.sbcape.elevation).toBeUndefined();
    expect(FIELDS.sbcin.elevation).toBeUndefined();
  });
  it('layerName resolves served combos and throws on unserved ones', () => {
    for (const model of MODEL_IDS) {
      for (const field of FIELD_IDS) {
        if (modelServesField(model, field)) {
          expect(layerName(model, field)).toBe(LAYER_NAMES[model][field]);
        } else {
          expect(() => layerName(model, field)).toThrow();
        }
      }
    }
  });
});

describe('per-model availability filtering', () => {
  it('GFS serves only its verified subset (no ML/MU CAPE, no SRH 0–1, no max-UH)', () => {
    expect(fieldsForModel('gfs')).toEqual(['refc', 'mslp', 'precip', 'temp', 'sbcape', 'sbcin', 'srh3']);
  });
  it('RAP serves its verified set (SB+MU CAPE, SB CIN, SRH 0–1/0–3; no ML CAPE/CIN, no max-UH)', () => {
    expect(fieldsForModel('rap')).toEqual([
      'refc',
      'mslp',
      'precip',
      'temp',
      'sbcape',
      'mucape',
      'sbcin',
      'srh1',
      'srh3',
    ]);
  });
  it('HRRR serves the full dynamics+severe suite; NAM serves dynamics only', () => {
    expect(fieldsForModel('hrrr')).toEqual(FIELD_IDS.filter((f) => FIELDS[f].group !== 'spread'));
    expect(fieldsForModel('nam')).toEqual(['refc', 'mslp', 'precip', 'temp']);
  });
  it('parseModel rejects unserved combos but accepts served severe ones', () => {
    expect(parseModel('gfs:uhmax')).toBeNull();
    expect(parseModel('nam:sbcape')).toBeNull();
    expect(parseModel('rap:mlcape')).toBeNull();
    expect(parseModel('rap:srh3')).toEqual({ model: 'rap', field: 'srh3' });
    expect(parseModel('hrrr:mlcin')).toEqual({ model: 'hrrr', field: 'mlcin' });
    expect(parseModel('gfs:srh3')).toEqual({ model: 'gfs', field: 'srh3' });
  });
  it('MODEL_FIELDS is consistent with LAYER_NAMES; picker groups follow FIELD_IDS order', () => {
    for (const m of MODEL_IDS) {
      expect(MODEL_FIELDS[m]).toEqual(FIELD_IDS.filter((f) => LAYER_NAMES[m][f] != null));
    }
    expect(fieldsInGroup('dynamics')).toEqual(['refc', 'mslp', 'precip', 'temp']);
    expect(fieldsInGroup('severe')).toEqual(['sbcape', 'mlcape', 'mucape', 'sbcin', 'mlcin', 'srh1', 'srh3', 'uhmax']);
  });
});

describe('catalog integrity', () => {
  it('served model × field combos resolve to a TDS layer name', () => {
    for (const model of MODEL_IDS) {
      for (const field of FIELD_IDS) {
        if (!modelServesField(model, field)) continue;
        expect(LAYER_NAMES[model][field]).toBeTruthy();
        expect(layerName(model, field)).toBe(LAYER_NAMES[model][field]);
      }
    }
  });
  it('NAM uses the single-layer reflectivity; HRRR/GFS the atmosphere one', () => {
    expect(LAYER_NAMES.nam.refc).toBe('Composite_reflectivity_entire_atmosphere_single_layer');
    expect(LAYER_NAMES.hrrr.refc).toBe('Composite_reflectivity_entire_atmosphere');
    expect(LAYER_NAMES.gfs.refc).toBe('Composite_reflectivity_entire_atmosphere');
  });
  it('refc is the only reflectivity field and is below-min transparent', () => {
    expect(FIELDS.refc.reflectivity).toBe(true);
    expect(FIELDS.refc.belowMinTransparent).toBe(true);
    for (const f of FIELD_IDS) {
      if (f !== 'refc') expect(FIELDS[f].reflectivity).toBe(false);
    }
  });
  it('GFS precip rate tops out at 10; accumulated precip at 25 — all with the 0.5 floor', () => {
    expect(fieldRange('gfs', 'precip')).toEqual([0.5, 10]);
    expect(fieldRange('hrrr', 'precip')).toEqual([0.5, 25]);
    expect(fieldRange('nam', 'precip')).toEqual([0.5, 25]);
  });
  it('image corners map the CONUS 3857 bbox top-left first', () => {
    expect(MODEL_IMAGE_CORNERS).toEqual([
      [-125, 50],
      [-66, 50],
      [-66, 24],
      [-125, 24],
    ]);
  });
});

describe('client proxy URL builders', () => {
  it('modelFrameUrl encodes model, field, and time', () => {
    const url = modelFrameUrl({ model: 'hrrr', field: 'refc' }, '2026-08-03T14:00:00.000Z');
    expect(url.startsWith('/api/model-frame?')).toBe(true);
    const p = new URLSearchParams(url.split('?')[1]);
    expect(p.get('model')).toBe('hrrr');
    expect(p.get('field')).toBe('refc');
    expect(p.get('time')).toBe('2026-08-03T14:00:00.000Z');
  });
  it('modelLegendUrl encodes model and field', () => {
    const url = modelLegendUrl({ model: 'nam', field: 'mslp' });
    const p = new URLSearchParams(url.split('?')[1]);
    expect(url.startsWith('/api/model-legend?')).toBe(true);
    expect(p.get('model')).toBe('nam');
    expect(p.get('field')).toBe('mslp');
  });
});

describe('server WMS URL builders (api/weather/models)', () => {
  const runFile = 'HRRR_CONUS_2p5km_20260803_1400.grib2';

  it('latest.xml catalog URL targets the model group/res', () => {
    expect(latestCatalogUrl('hrrr')).toBe(
      'https://thredds.ucar.edu/thredds/catalog/grib/NCEP/HRRR/CONUS_2p5km/latest.xml',
    );
    expect(latestCatalogUrl('gfs')).toContain('/grib/NCEP/GFS/Global_0p25deg/latest.xml');
    expect(latestCatalogUrl('nam')).toContain('/grib/NCEP/NAM/CONUS_12km/latest.xml');
  });

  it('wmsBaseUrl targets the run file', () => {
    expect(wmsBaseUrl('hrrr', runFile)).toBe(
      `https://thredds.ucar.edu/thredds/wms/grib/NCEP/HRRR/CONUS_2p5km/${runFile}`,
    );
  });

  it('getMapUrl carries the verified EPSG:3857 GetMap params', () => {
    const url = getMapUrl('hrrr', 'refc', runFile, '2026-08-03T14:00:00.000Z');
    const p = new URLSearchParams(url.split('?')[1]);
    expect(url.startsWith(wmsBaseUrl('hrrr', runFile))).toBe(true);
    expect(p.get('service')).toBe('WMS');
    expect(p.get('version')).toBe('1.3.0');
    expect(p.get('request')).toBe('GetMap');
    expect(p.get('layers')).toBe('Composite_reflectivity_entire_atmosphere');
    expect(p.get('crs')).toBe('EPSG:3857');
    expect(p.get('bbox')).toBe(CONUS_BBOX_3857);
    expect(p.get('width')).toBe('760');
    expect(p.get('height')).toBe('400');
    expect(p.get('format')).toBe('image/png');
    expect(p.get('transparent')).toBe('true');
    expect(p.get('time')).toBe('2026-08-03T14:00:00.000Z');
    expect(p.get('colorscalerange')).toBe('10,70');
    expect(p.get('styles')).toBe('default-scalar/default');
    expect(p.get('belowmincolor')).toBe('transparent');
  });

  it('getMapUrl uses per-field colorscalerange; opaque fields omit belowmincolor', () => {
    const mslp = new URLSearchParams(getMapUrl('gfs', 'mslp', runFile, '2026-08-04T00:00:00.000Z').split('?')[1]);
    expect(mslp.get('colorscalerange')).toBe('98000,104000');
    expect(mslp.get('belowmincolor')).toBeNull();
    const precip = new URLSearchParams(getMapUrl('gfs', 'precip', runFile, '2026-08-04T00:00:00.000Z').split('?')[1]);
    expect(precip.get('colorscalerange')).toBe('0.5,10');
    expect(precip.get('belowmincolor')).toBe('transparent');
    const temp = new URLSearchParams(getMapUrl('nam', 'temp', runFile, '2026-08-04T00:00:00.000Z').split('?')[1]);
    expect(temp.get('colorscalerange')).toBe('260,315');
    expect(temp.get('belowmincolor')).toBeNull();
  });

  it('getLegendUrl carries the same styles + colorscalerange (+belowmincolor) as GetMap', () => {
    const url = getLegendUrl('nam', 'refc', runFile);
    const p = new URLSearchParams(url.split('?')[1]);
    expect(p.get('service')).toBe('WMS');
    expect(p.get('request')).toBe('GetLegendGraphic');
    expect(p.get('layers')).toBe('Composite_reflectivity_entire_atmosphere_single_layer');
    expect(p.get('colorscalerange')).toBe('10,70');
    expect(p.get('styles')).toBe('default-scalar/default');
    expect(p.get('belowmincolor')).toBe('transparent');
  });

  it('legend styles track the field palette (temp legend matches temp map)', () => {
    const p = new URLSearchParams(getLegendUrl('gfs', 'temp', runFile).split('?')[1]);
    expect(p.get('styles')).toBe('default-scalar/div-RdYlBu-inv');
    expect(p.get('colorscalerange')).toBe('260,315');
    expect(p.get('belowmincolor')).toBeNull();
  });
});

describe('RAP dataset config (verified live 2026-08-04)', () => {
  const rapFile = 'RR_CONUS_13km_20260803_2300.grib2';

  it('catalog + WMS URLs target grib/NCEP/RAP/CONUS_13km', () => {
    expect(latestCatalogUrl('rap')).toBe(
      'https://thredds.ucar.edu/thredds/catalog/grib/NCEP/RAP/CONUS_13km/latest.xml',
    );
    expect(runsCatalogUrl('rap')).toBe(
      'https://thredds.ucar.edu/thredds/catalog/grib/NCEP/RAP/CONUS_13km/catalog.xml',
    );
    expect(wmsBaseUrl('rap', rapFile)).toBe(
      `https://thredds.ucar.edu/thredds/wms/grib/NCEP/RAP/CONUS_13km/${rapFile}`,
    );
  });

  it('RAP MSLP uses the MAPS system-reduction layer; precip is the 1-h accumulation', () => {
    expect(LAYER_NAMES.rap.mslp).toBe('MSLP_MAPS_System_Reduction_msl');
    expect(LAYER_NAMES.rap.precip).toBe('Total_precipitation_surface_1_Hour_Accumulation');
    const p = new URLSearchParams(getMapUrl('rap', 'mslp', rapFile, '2026-08-04T00:00:00.000Z').split('?')[1]);
    expect(p.get('layers')).toBe('MSLP_MAPS_System_Reduction_msl');
    expect(p.get('colorscalerange')).toBe('98000,104000');
  });

  it('RAP runs are hourly (frame spec) and run tokens parse from RR_ file names', () => {
    expect(MODELS.rap.frameStepHours).toBe(1);
    expect(MODELS.rap.frameCount).toBe(22);
    expect(runTokenFromFile('RR_CONUS_13km_20260803_2300.grib2')).toBe('20260803_2300');
    expect(parseRunTimestamp('RR_CONUS_13km_20260803_2300.grib2')).toBe(Date.UTC(2026, 7, 3, 23, 0));
  });
});

describe('severe ELEVATION URL building (verified live 2026-08-04)', () => {
  const runFile = 'HRRR_CONUS_2p5km_20260803_2200.grib2';
  const t = '2026-08-04T00:00:00.000Z';

  it('ML/MU CAPE ride the pressure-difference layer at 4500/12750', () => {
    const ml = new URLSearchParams(getMapUrl('hrrr', 'mlcape', runFile, t).split('?')[1]);
    expect(ml.get('layers')).toBe('Convective_available_potential_energy_pressure_difference_layer');
    expect(ml.get('elevation')).toBe('4500');
    expect(ml.get('colorscalerange')).toBe('250,4000');
    expect(ml.get('styles')).toBe('default-scalar/seq-YlOrRd');
    const mu = new URLSearchParams(getMapUrl('hrrr', 'mucape', runFile, t).split('?')[1]);
    expect(mu.get('elevation')).toBe('12750');
  });

  it('surface CAPE/CIN omit ELEVATION; ML CIN passes 4500', () => {
    const sb = new URLSearchParams(getMapUrl('hrrr', 'sbcape', runFile, t).split('?')[1]);
    expect(sb.get('layers')).toBe('Convective_available_potential_energy_surface');
    expect(sb.get('elevation')).toBeNull();
    const sbcin = new URLSearchParams(getMapUrl('hrrr', 'sbcin', runFile, t).split('?')[1]);
    expect(sbcin.get('elevation')).toBeNull();
    const mlcin = new URLSearchParams(getMapUrl('hrrr', 'mlcin', runFile, t).split('?')[1]);
    expect(mlcin.get('layers')).toBe('Convective_inhibition_pressure_difference_layer');
    expect(mlcin.get('elevation')).toBe('4500');
  });

  it('CIN fields use the negative range with abovemaxcolor=transparent (no wash)', () => {
    const p = new URLSearchParams(getMapUrl('hrrr', 'sbcin', runFile, t).split('?')[1]);
    expect(p.get('colorscalerange')).toBe('-300,-25');
    expect(p.get('abovemaxcolor')).toBe('transparent');
    expect(p.get('belowmincolor')).toBeNull();
    expect(p.get('styles')).toBe('default-scalar/seq-BuPu');
  });

  it('SRH 0–1/0–3 pass ELEVATION 500/1500 on the helicity layer', () => {
    const s1 = new URLSearchParams(getMapUrl('hrrr', 'srh1', runFile, t).split('?')[1]);
    expect(s1.get('layers')).toBe('Storm_relative_helicity_height_above_ground_layer');
    expect(s1.get('elevation')).toBe('500');
    expect(s1.get('colorscalerange')).toBe('25,250');
    const s3 = new URLSearchParams(getMapUrl('gfs', 'srh3', runFile, t).split('?')[1]);
    expect(s3.get('elevation')).toBe('1500');
    expect(s3.get('colorscalerange')).toBe('50,400');
  });

  it('max updraft helicity uses the hourly-max layer at its single 3500 level', () => {
    const p = new URLSearchParams(getMapUrl('hrrr', 'uhmax', runFile, t).split('?')[1]);
    expect(p.get('layers')).toBe(
      'Hourly_Maximum_of_Updraft_Helicity_height_above_ground_layer_Mixed_intervals_Maximum',
    );
    expect(p.get('elevation')).toBe('3500');
    expect(p.get('styles')).toBe('default-scalar/psu-inferno');
    expect(p.get('belowmincolor')).toBe('transparent');
  });

  it('legend URLs carry the same ELEVATION + transparency params as GetMap', () => {
    const p = new URLSearchParams(getLegendUrl('rap', 'srh3', runFile).split('?')[1]);
    expect(p.get('layers')).toBe('Storm_relative_helicity_height_above_ground_layer');
    expect(p.get('elevation')).toBe('1500');
    expect(p.get('belowmincolor')).toBe('transparent');
    const cin = new URLSearchParams(getLegendUrl('hrrr', 'mlcin', runFile).split('?')[1]);
    expect(cin.get('elevation')).toBe('4500');
    expect(cin.get('abovemaxcolor')).toBe('transparent');
    expect(cin.get('colorscalerange')).toBe('-300,-25');
  });
});

describe('field palettes (v10.5 — styles=default-scalar/{palette})', () => {
  const runFile = 'HRRR_CONUS_2p5km_20260803_1400.grib2';

  it('wmsStyle maps each field to its verified palette', () => {
    expect(wmsStyle('refc')).toBe('default-scalar/default');
    expect(wmsStyle('temp')).toBe('default-scalar/div-RdYlBu-inv');
    expect(wmsStyle('mslp')).toBe('default-scalar/psu-viridis');
    expect(wmsStyle('precip')).toBe('default-scalar/seq-YlGnBu');
  });

  it('getMapUrl sends the palette via styles, never via a palette= param', () => {
    const p = new URLSearchParams(getMapUrl('hrrr', 'temp', runFile, '2026-08-04T00:00:00.000Z').split('?')[1]);
    expect(p.get('styles')).toBe('default-scalar/div-RdYlBu-inv');
    expect(p.get('palette')).toBeNull();
    const mslp = new URLSearchParams(getMapUrl('nam', 'mslp', runFile, '2026-08-04T00:00:00.000Z').split('?')[1]);
    expect(mslp.get('styles')).toBe('default-scalar/psu-viridis');
  });

  it('precip keeps the 0.5 floor (0 is why the wash survived) + belowmin transparent', () => {
    expect(FIELDS.precip.range).toEqual([0.5, 25]);
    expect(FIELDS.precip.belowMinTransparent).toBe(true);
    const p = new URLSearchParams(getMapUrl('hrrr', 'precip', runFile, '2026-08-04T00:00:00.000Z').split('?')[1]);
    expect(p.get('colorscalerange')).toBe('0.5,25');
    expect(p.get('belowmincolor')).toBe('transparent');
    expect(p.get('styles')).toBe('default-scalar/seq-YlGnBu');
  });

  it('default opacity: full-coverage fields 55%, refc/precip 70%', () => {
    expect(FIELDS.temp.defaultOpacity).toBe(0.55);
    expect(FIELDS.mslp.defaultOpacity).toBe(0.55);
    expect(FIELDS.refc.defaultOpacity).toBe(0.7);
    expect(FIELDS.precip.defaultOpacity).toBe(0.7);
  });
});

describe('run tokens + run picker parsing', () => {
  const catalogXml = `<catalog>
    <dataset name="HRRR_CONUS_2p5km_20260803_1200.grib2"/>
    <dataset name="HRRR_CONUS_2p5km_20260803_1500.grib2"/>
    <dataset name="HRRR_CONUS_2p5km_20260803_1400.grib2"/>
    <dataset name="HRRR_CONUS_2p5km_20260803_1500.grib2"/>
    <dataset name="README.txt"/>
  </catalog>`;

  it('runsCatalogUrl targets catalog.xml (not latest.xml) for the group/res', () => {
    expect(runsCatalogUrl('hrrr')).toBe(
      'https://thredds.ucar.edu/thredds/catalog/grib/NCEP/HRRR/CONUS_2p5km/catalog.xml',
    );
  });

  it('parseRunsXml extracts tokens newest-first, deduped, skipping non-grib2', () => {
    const runs = parseRunsXml(catalogXml);
    expect(runs.map((r) => r.token)).toEqual(['20260803_1500', '20260803_1400', '20260803_1200']);
    expect(runs[0].file).toBe('HRRR_CONUS_2p5km_20260803_1500.grib2');
    expect(runs[0].runAtMs).toBe(Date.UTC(2026, 7, 3, 15, 0));
    expect(runs[0].runAt).toBe('2026-08-03T15:00:00.000Z');
  });

  it('parseRunsXml caps at 12 runs', () => {
    const many = Array.from(
      { length: 20 },
      (_, i) => `<dataset name="GFS_Global_0p25deg_202608${String(10 + i).padStart(2, '0')}_1200.grib2"/>`,
    ).join('');
    expect(parseRunsXml(`<catalog>${many}</catalog>`)).toHaveLength(12);
  });

  it('runTokenFromFile extracts the token and rejects tokenless names', () => {
    expect(runTokenFromFile('NAM_CONUS_12km_20260803_0600.grib2')).toBe('20260803_0600');
    expect(runTokenFromFile('latest.grib2')).toBeNull();
  });

  it('RUN_TOKEN_RE validates the token shape', () => {
    expect(RUN_TOKEN_RE.test('20260803_1500')).toBe(true);
    expect(RUN_TOKEN_RE.test('202608031500')).toBe(false);
    expect(RUN_TOKEN_RE.test('hrrr_1500')).toBe(false);
  });

  it('runTokenToMs parses UTC; formatRunToken renders "DD Mon HHZ"', () => {
    expect(runTokenToMs('20260803_1500')).toBe(Date.UTC(2026, 7, 3, 15, 0));
    expect(runTokenToMs('bogus')).toBeNull();
    expect(formatRunToken('20260803_1500')).toBe('03 Aug 15Z');
    expect(formatRunToken('20261231_0000')).toBe('31 Dec 00Z');
  });

  it('modelFrameUrl pins a run token when given (and omits it otherwise)', () => {
    const withRun = new URLSearchParams(
      modelFrameUrl({ model: 'hrrr', field: 'refc' }, '2026-08-03T15:00:00.000Z', '20260803_1500').split('?')[1],
    );
    expect(withRun.get('run')).toBe('20260803_1500');
    const latest = new URLSearchParams(
      modelFrameUrl({ model: 'hrrr', field: 'refc' }, '2026-08-03T15:00:00.000Z').split('?')[1],
    );
    expect(latest.get('run')).toBeNull();
  });
});

describe('run file parsing', () => {
  it('extracts the first .grib2 dataset name from latest.xml', () => {
    const xml = `<catalog><dataset name="HRRR_CONUS_2p5km_20260803_1400.grib2"/><dataset name="HRRR_CONUS_2p5km_20260803_1300.grib2"/></catalog>`;
    expect(parseLatestRunFile(xml)).toBe('HRRR_CONUS_2p5km_20260803_1400.grib2');
  });
  it('returns null when no grib2 dataset is present', () => {
    expect(parseLatestRunFile('<catalog></catalog>')).toBeNull();
  });
  it('parses the run timestamp from the file name', () => {
    expect(parseRunTimestamp('GFS_Global_0p25deg_20260803_1200.grib2')).toBe(Date.UTC(2026, 7, 3, 12, 0));
    expect(parseRunTimestamp('no-date-here.grib2')).toBeNull();
  });
});

describe('AIGEFS ensemble (v11 Wave 2B, live-verified 2026-08-04)', () => {
  const aigefsFile = 'AIGEFS_20260803_1800.grib2';

  it('is the 5th model, labeled honestly, with the experimental-guidance note', () => {
    expect(MODEL_IDS).toEqual(['hrrr', 'rap', 'gfs', 'nam', 'aigefs']);
    expect(MODELS.aigefs.label).toBe('AI-GEFS ENSEMBLE');
    expect(MODELS.aigefs.honestyNote).toContain('experimental');
    // Deterministic models carry no honesty note.
    expect(MODELS.hrrr.honestyNote).toBeUndefined();
  });

  it('targets the verified TDS dataset grib/NCEP/AIGEFS/Global_0p25deg', () => {
    expect(latestCatalogUrl('aigefs')).toBe(
      'https://thredds.ucar.edu/thredds/catalog/grib/NCEP/AIGEFS/Global_0p25deg/latest.xml',
    );
    expect(wmsBaseUrl('aigefs', aigefsFile)).toBe(
      `https://thredds.ucar.edu/thredds/wms/grib/NCEP/AIGEFS/Global_0p25deg/${aigefsFile}`,
    );
  });

  it('serves exactly the 3 mean + 3 spread fields (no refc, no severe suite)', () => {
    expect(fieldsForModel('aigefs')).toEqual(['mslp', 'precip', 'temp', 'mslp_spread', 'precip_spread', 'temp_spread']);
    for (const f of ['refc', 'sbcape', 'mlcape', 'mucape', 'sbcin', 'mlcin', 'srh1', 'srh3', 'uhmax'] as const) {
      expect(modelServesField('aigefs', f), `aigefs must not serve ${f}`).toBe(false);
    }
    // Every other model serves zero spread fields.
    for (const m of MODEL_IDS.filter((m) => m !== 'aigefs')) {
      expect(fieldsInGroup('spread').filter((f) => modelServesField(m, f))).toEqual([]);
    }
  });

  it('mean layers carry _unweightedMean, spread layers _stdDev (verified layer names)', () => {
    expect(LAYER_NAMES.aigefs.mslp).toBe('Pressure_reduced_to_MSL_msl_unweightedMean');
    expect(LAYER_NAMES.aigefs.mslp_spread).toBe('Pressure_reduced_to_MSL_msl_stdDev');
    expect(LAYER_NAMES.aigefs.temp).toBe('Temperature_height_above_ground_unweightedMean');
    expect(LAYER_NAMES.aigefs.temp_spread).toBe('Temperature_height_above_ground_stdDev');
    expect(LAYER_NAMES.aigefs.precip).toBe('Total_precipitation_surface_6_Hour_Accumulation_unweightedMean');
    expect(LAYER_NAMES.aigefs.precip_spread).toBe('Total_precipitation_surface_6_Hour_Accumulation_stdDev');
  });

  it('runs on the catalog cadence: 4 runs/day, 6-hourly frames f00–f48', () => {
    const run = Date.UTC(2026, 7, 3, 18, 0, 0);
    const times = frameTimes('aigefs', run);
    expect(times).toHaveLength(9);
    expect(times[0].getTime()).toBe(run);
    expect(times[1].getTime()).toBe(run + 6 * 3_600_000);
    expect(times[8].getTime()).toBe(run + 48 * 3_600_000);
    expect(forecastHour('aigefs', 8)).toBe(48);
  });

  it('getMapUrl builds the verified ensemble-stat GetMap (layer + elevation + range)', () => {
    const mean = new URLSearchParams(getMapUrl('aigefs', 'mslp', aigefsFile, '2026-08-04T06:00:00.000Z').split('?')[1]);
    expect(mean.get('layers')).toBe('Pressure_reduced_to_MSL_msl_unweightedMean');
    expect(mean.get('colorscalerange')).toBe('98000,104000');

    const spread = new URLSearchParams(
      getMapUrl('aigefs', 'temp_spread', aigefsFile, '2026-08-04T06:00:00.000Z').split('?')[1],
    );
    expect(spread.get('layers')).toBe('Temperature_height_above_ground_stdDev');
    expect(spread.get('elevation')).toBe('2');
    expect(spread.get('colorscalerange')).toBe('0.5,6');
    expect(spread.get('belowmincolor')).toBe('transparent');
  });

  it('deep links round-trip aigefs served combos and reject unserved ones', () => {
    expect(parseModel('aigefs:mslp')).toEqual({ model: 'aigefs', field: 'mslp' });
    expect(parseModel('aigefs:precip_spread')).toEqual({ model: 'aigefs', field: 'precip_spread' });
    expect(parseModel('aigefs:refc')).toBeNull();
    expect(parseModel('aigefs:sbcape')).toBeNull();
    // Spread fields are aigefs-only — no deterministic deep links.
    expect(parseModel('gfs:mslp_spread')).toBeNull();
    expect(parseModel('hrrr:temp_spread')).toBeNull();
  });

  it('spread fields form their own picker group', () => {
    expect(fieldsInGroup('spread')).toEqual(['mslp_spread', 'precip_spread', 'temp_spread']);
    expect(FIELDS.mslp_spread.group).toBe('spread');
    expect(FIELDS.temp_spread.elevation).toBe(2);
  });
});
