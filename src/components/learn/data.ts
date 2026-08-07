// Learn page data — chapter titles/blurbs verified against the real textbook
// (/learn/chapters/chNN.html <title> + meta description). Reading times are
// derived from each chapter's rendered word count at ~200 wpm.

export interface Chapter {
  n: number;
  title: string;
  blurb: string;
  minutes: number;
  track: 1 | 2;
}

export function chapterHref(n: number): string {
  return `/learn/chapters/ch${String(n).padStart(2, '0')}.html`;
}

export const CHAPTERS: Chapter[] = [
  {
    n: 1,
    title: 'The Spinning Heart',
    blurb: 'Meet the mesocyclone — the deep, persistent rotating updraft that defines a supercell — and learn to find it on radar.',
    minutes: 27,
    track: 1,
  },
  {
    n: 2,
    title: 'Breathing In, Breathing Out',
    blurb: 'A supercell is a heat engine: warm inflow fuels the updraft, cold outflow spreads beneath — and the balance decides tornado potential.',
    minutes: 16,
    track: 1,
  },
  {
    n: 3,
    title: 'Fueling the Engine',
    blurb: 'Phase changes of water power the storm: condensation releases latent heat, driving 50–70 m/s updrafts — while merging cells can help or hinder.',
    minutes: 11,
    track: 1,
  },
  {
    n: 4,
    title: 'Reading the Atmosphere',
    blurb: 'Learn to read a sounding like a forecaster — parcel, CAPE, CIN, indices, and composites — on a real tornado-day balloon.',
    minutes: 38,
    track: 1,
  },
  {
    n: 5,
    title: 'The Cold Side',
    blurb: "The storm's own cold exhaust — downdrafts, cold pools, and the wrapping rear-flank downdraft — decides whether rotation can reach the ground.",
    minutes: 13,
    track: 1,
  },
  {
    n: 6,
    title: 'Shear Makes the Spin',
    blurb: 'Rotation comes from environmental wind shear, not the storm: the updraft tilts horizontal spin upright and stretches it — measured by helicity.',
    minutes: 25,
    track: 1,
  },
  {
    n: 7,
    title: 'Tornadogenesis: The Research Frontier',
    blurb: 'Why one rotating storm tornadoes and its twin does not remains an open problem — mapped here in four stages.',
    minutes: 26,
    track: 1,
  },
  {
    n: 8,
    title: 'Putting It All Together',
    blurb: "One supercell's whole life, start to finish — every concept from Chapters 1–7 in action, plus the forecaster's day and a cheat sheet.",
    minutes: 22,
    track: 1,
  },
  {
    n: 9,
    title: 'Anatomy of a Tornado',
    blurb: 'Inside the most violent small-scale vortex in nature: core, corner flow, boundary layer, suction vortices, and the wind beyond the funnel.',
    minutes: 18,
    track: 2,
  },
  {
    n: 10,
    title: 'Every Kind of Tornado',
    blurb: 'Supercells make virtually all violent tornadoes, but not all tornadoes: landspouts, waterspouts, gustnadoes, lines, hurricanes, and cold-core lows.',
    minutes: 21,
    track: 2,
  },
  {
    n: 11,
    title: 'Rating the Beast',
    blurb: 'The EF scale rates damage, not wind — how ratings are made, where they fail, and how the twelve-year EF5 drought ended.',
    minutes: 22,
    track: 2,
  },
  {
    n: 12,
    title: 'Where and When',
    blurb: 'Tornado climatology: every continent but Antarctica, three-quarters of reports in one country, an eastward-drifting map, and a shaped calendar.',
    minutes: 11,
    track: 2,
  },
  {
    n: 13,
    title: 'Forecast to Warning',
    blurb: 'From outlook to warning polygon: a probabilistic system with a public false-alarm debate, thirteen-minute average lead times, and hard physical limits.',
    minutes: 16,
    track: 2,
  },
  {
    n: 14,
    title: 'When It Hits',
    blurb: 'What tornadoes do to buildings, bodies, and behavior — the epidemiology of who dies, and the simple moves that actually keep people alive.',
    minutes: 16,
    track: 2,
  },
  {
    n: 15,
    title: 'Case Studies: Cordova',
    blurb: "The entire course in one storm: Cordova's three mesocyclones and five tornadoes, the 2009 failure, and the historic gallery.",
    minutes: 31,
    track: 2,
  },
];

export const TRACK_I = CHAPTERS.filter((c) => c.track === 1);
export const TRACK_II = CHAPTERS.filter((c) => c.track === 2);

export interface TeaserCard {
  img: string;
  caption: string;
  chapter: number;
}

// learn.md §5a — historic outbreaks (all in Chapter 15)
export const CASE_STUDIES: TeaserCard[] = [
  { img: '/img/case-tristate-track.jpg', caption: 'Tri-State, 1925', chapter: 15 },
  { img: '/img/case-superoutbreak-radar.jpg', caption: 'Super Outbreak, 1974', chapter: 15 },
  { img: '/img/case-xenia-aerial.jpg', caption: 'Xenia, 1974', chapter: 15 },
  { img: '/img/case-moore-damage.jpg', caption: 'Moore, 2013', chapter: 15 },
  { img: '/img/case-elreno-radar.jpg', caption: 'El Reno, 2013', chapter: 15 },
];

// learn.md §5b — tornado morphology. Types live in Chapter 10 ("Every Kind of
// Tornado") in the real textbook — the files win over the design's "Chapter 11".
export const TORNADO_TYPES: TeaserCard[] = [
  { img: '/img/type-wedge.jpg', caption: 'Wedge', chapter: 10 },
  { img: '/img/type-stovepipe.jpg', caption: 'Stovepipe', chapter: 10 },
  { img: '/img/type-cone.jpg', caption: 'Cone', chapter: 10 },
  { img: '/img/type-rope.jpg', caption: 'Rope', chapter: 10 },
  { img: '/img/type-multivortex.jpg', caption: 'Multivortex', chapter: 10 },
  { img: '/img/type-rainwrapped.jpg', caption: 'Rain-wrapped', chapter: 10 },
];
