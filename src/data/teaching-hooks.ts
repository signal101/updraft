// Explain registry (api-contract.md §Explain registry — frontend-owned).
// Chapter map: warnings→ch13/14 · ProbSevere/ProbTor→ch12 · shear→ch6 ·
// CAPE/instability→ch4 · outlook contours→ch8 · radar signatures→ch7/10 ·
// storm modes→ch5. Chapter titles match the real textbook.

export type ExplainDepth = { plain: string; applied: string; technical: string };

export type ExplainHook = {
  id: string; // 'probsevere.probtor', 'alert.Tornado Warning', 'outlook.torn', 'radar.base', 'meso.shear'
  matchLabel: string;
  chapter: number; // textbook chapter (1-15)
  anchor?: string; // href /learn/chapters/ch13.html#…
  chapterTitle: string;
  pullQuote: string;
  depths: ExplainDepth;
  units?: string; // e.g. 'J/kg', 'm²/s²', 'kt', 'in'
  thresholds?: Array<{ label: string; meaning: string }>; // 3–5 rows interpreting value ranges
  glossaryKeys?: string[]; // lowercase terms that should exist in the book glossary
  safetyChapter?: number; // secondary chapter link (warnings/watches route to ch14 "When It Hits")
};

export const CHAPTER_TITLES: Record<number, string> = {
  1: 'The Spinning Heart',
  2: 'Breathing In, Breathing Out',
  3: 'Fueling the Engine',
  4: 'Reading the Atmosphere',
  5: 'The Cold Side',
  6: 'Shear Makes the Spin',
  7: 'Tornadogenesis: The Research Frontier',
  8: 'Putting It All Together',
  9: 'Anatomy of a Tornado',
  10: 'Every Kind of Tornado',
  11: 'Rating the Beast',
  12: 'Where and When',
  13: 'Forecast to Warning',
  14: 'When It Hits',
  15: 'Case Studies',
};

export function chapterUrl(hook: Pick<ExplainHook, 'chapter' | 'anchor'>): string {
  const base = `/learn/chapters/ch${String(hook.chapter).padStart(2, '0')}.html`;
  return hook.anchor ? `${base}#${hook.anchor}` : base;
}

export const EXPLAIN_HOOKS: ExplainHook[] = [
  {
    id: 'alert.Tornado Warning',
    matchLabel: 'Tornado Warning',
    chapter: 13,
    anchor: 'h-warnings',
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'A warning is the moment the forecast becomes a decision about lives.',
    depths: {
      plain:
        'A tornado is happening now or is expected within minutes — either someone has seen it or radar shows rotation tight enough to produce one. This polygon is the specific area at risk; outside it, the threat is much lower. Take shelter immediately if you are inside it.',
      applied:
        'Right now: get to the lowest floor of a sturdy building, into an interior room or hallway, away from windows — a basement if you have one — and cover your head. If you are in a mobile home, leave it for the nearest sturdy shelter; never shelter under a highway overpass. Watch the expiration time: warnings typically last 15–45 minutes and track with the storm. If a new warning replaces this one, the threat is continuing. Do not wait to see the tornado; rain-wrapped circulations are often invisible.',
      technical:
        'NWS polygon product (VTEC /W). Properties: event="Tornado Warning", severity=Extreme, urgency=Immediate. Description carries a hazard block: SOURCE (radar indicated / observed), HAIL tag (inches), and a damage-threat tag — BASE, CONSIDERABLE, or CATASTROPHIC (tornado emergency). Polygon is a storm-relative warning area, not a county. Expires in properties.expires (ISO).',
    },
  },
  {
    id: 'alert.Severe Thunderstorm Warning',
    matchLabel: 'Severe Thunderstorm Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Severe means 58 mph or one-inch hail — the line a storm crosses before it earns a polygon.',
    depths: {
      plain:
        'This storm is producing — or about to produce — wind gusts of at least 58 mph or hail at least one inch across (quarter-sized). That is enough to damage roofs, break branches, and injure anyone caught outside. It is not a tornado warning, but severe storms can spin one up with little notice.',
      applied:
        'Right now: get inside a sturdy building, to the lowest floor, and away from windows; the main dangers are flying debris and falling trees. If you are in a mobile home, treat it like a tornado warning and move to sturdy shelter — 70+ mph gusts are a structural threat — and never shelter under a highway overpass. Read the tags in the alert text: hail size and wind speed tell you the ceiling of the threat.',
      technical:
        'Criteria: >=58 mph (>=50 kt) gusts and/or >=1.00 in hail. Properties: event="Severe Thunderstorm Warning", severity=Severe, urgency=Immediate. Hazard block carries HAIL (inches, from MESH or reports) and WIND GUST (mph) source tags — radar indicated, observed, or trained spotter. Some carry a tornado-possible tag; destructive storms (>=80 mph / >=2.75 in hail) trigger WEA as "destructive".',
    },
  },
  {
    id: 'alert.Tornado Watch',
    matchLabel: 'Tornado Watch',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'A watch is the atmosphere loading the dice — hours wide, counties deep, nothing on the ground yet.',
    depths: {
      plain:
        'Conditions are right for tornadoes to form over the next several hours across a broad area — usually several counties or states. No tornado exists yet because of this watch. It is a heads-up to plan, not a command to shelter.',
      applied:
        'Decide now where you will shelter: the lowest floor of a sturdy building, an interior room away from windows — and if you are in a mobile home, identify the sturdy building you will drive to before storms arrive, since mobile homes are not safe in tornadoes. Keep a way to receive warnings on you. Watches typically run 4–8 hours. The watch probability line matters: high probabilities of 2+ tornadoes or a PDS (Particularly Dangerous Situation) label mean forecasters expect a significant event. When a warning is issued for your spot, act immediately.',
      technical:
        'SPC watch product (WW), coordinated with local NWS offices. Typical size ~20,000–40,000 sq mi, valid 4–8 h (up to 12). Watch text includes probabilities: P(two or more tornadoes), P(one or more strong/EF2+ tornadoes), P(10+ wind events >=65 kt), P(1+ hail >=2 in). PDS wording when significant-tornado probabilities are high. Zone-based product: geometry is null — area is defined by county/zone lists.',
    },
  },
  {
    id: 'alert.Severe Thunderstorm Watch',
    matchLabel: 'Severe Thunderstorm Watch',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'The atmosphere is primed for damaging wind and hail — the watch buys you hours to be ready, the warning buys you minutes.',
    depths: {
      plain:
        'Conditions across this broad area favor severe thunderstorms over the next several hours — storms capable of damaging wind gusts and large hail, and occasionally a tornado. Nothing severe is happening because of this watch; it is a planning signal, not a shelter signal.',
      applied:
        'Secure loose outdoor items, park vehicles under cover if large hail is possible, and keep a warning source within reach. Watches run 4–8 hours. When a warning polygon appears over your location, get indoors, to the lowest floor, away from windows — and if you are in a mobile home, move to a sturdy building, because damaging straight-line wind injures more people in most years than tornadoes do.',
      technical:
        'SPC severe thunderstorm watch (blue box), issued when organized severe storms are expected but tornado probabilities are below tornado-watch thresholds. Watch text carries probabilities: P(10+ wind events >=65 kt), P(1+ hail >=2 in), plus tornado probabilities that may remain non-trivial. Zone-based product: geometry null, area defined by county/zone lists; valid typically 4–8 h.',
    },
  },
  {
    id: 'probsevere.probtor',
    matchLabel: 'ProbTor (tornado probability)',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: '%',
    thresholds: [
      { label: '<20%', meaning: 'Low tornado potential for this storm right now' },
      { label: '20–40%', meaning: 'Rotation or environment worth watching closely' },
      { label: '40–60%', meaning: 'Often precedes a tornado warning — timing tool' },
      { label: '>60%', meaning: 'Forecasters are treating this as a tornadic storm' },
    ],
    glossaryKeys: ['probability of tornado', 'azimuthal shear', 'helicity'],
    pullQuote: 'ProbTor turns the radar’s view of one storm into a number — the odds that this cell is making a tornado.',
    depths: {
      plain:
        'ProbTor is a computer model’s live estimate — updated about every two minutes — of the chance that this specific storm is producing a tornado. It blends radar rotation strength with the storm’s environment. A high number is not a warning, but it is what forecasters watch between scans.',
      applied:
        'Treat rising ProbTor as a leading indicator: values climbing past ~40–60% often precede tornado warnings. Falling values mean the rotation is relaxing or the environment is less supportive. Use it for timing, not for safety decisions — only a warning means take shelter.',
      technical:
        'MRMS ProbSevere v3 object attribute ProbTor (0–100, JSON string; parseFloat with "N/A" guards). Inputs include azimuthal shear, low-level rotation, MLCAPE, effective bulk shear (EBSHEAR), 0–1 km SRH. Calibrated against observed tornado reports; object-based, tracked per storm ID. Cadence ~2 min. Companion fields: ProbSevere, ProbHail, ProbWind.',
    },
  },
  {
    id: 'probsevere.mesh',
    matchLabel: 'MESH (max expected hail size)',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: 'in',
    thresholds: [
      { label: '<1.00 in', meaning: 'Sub-severe hail — below the quarter-size threshold' },
      { label: '1.00–1.75 in', meaning: 'Severe hail — quarter to golf-ball sized' },
      { label: '1.75–2.50 in', meaning: 'Large hail — damaging to roofs and vehicles' },
      { label: '>2.50 in', meaning: 'Significant hail — injury risk, destructive-storm tag territory' },
    ],
    glossaryKeys: ['mesh', 'severe hail index', 'reflectivity'],
    pullQuote: 'MESH reads the storm’s frozen core and answers one question: how big is the largest hailstone?',
    depths: {
      plain:
        'MESH — Maximum Expected Size of Hail — is a radar-derived estimate of the biggest hailstone this storm is likely dropping, in inches. One inch is quarter-sized and the threshold for a severe thunderstorm; two inches is lime-sized and can injure people and total cars.',
      applied:
        'Watch MESH when a storm approaches vehicles, roofs, or anyone outdoors. A storm holding MESH above 2 inches is a significant-hail candidate; spikes in MESH often come in pulses as the updraft strengthens. MESH can overshoot in storms with lots of small hail — ground reports still win.',
      technical:
        'MRMS MESH (inches), from the SHI (Severe Hail Index) vertical integration of reflectivity above the freezing level, scaled by a 75th-percentile fit to hail reports. ProbSevere carries MESH as a JSON string alongside VIL and storm-motion fields. Known biases: overestimates in dense small-hail cores, underestimates giant hail in low-echo events.',
    },
  },
  {
    id: 'probsevere.mlcape',
    matchLabel: 'Mixed-layer CAPE',
    chapter: 3,
    chapterTitle: CHAPTER_TITLES[3],
    units: 'J/kg',
    thresholds: [
      { label: '<500 J/kg', meaning: 'Weak instability — updrafts struggle to sustain' },
      { label: '500–1000 J/kg', meaning: 'Marginal fuel — strong storms need shear help' },
      { label: '1000–2500 J/kg', meaning: 'Moderate instability — solid severe potential' },
      { label: '>2500 J/kg', meaning: 'Strong instability — explosive updrafts possible' },
    ],
    glossaryKeys: ['cape', 'parcel', 'instability', 'mixed layer'],
    pullQuote: 'CAPE is the atmosphere’s fuel gauge — how much energy a rising bubble of air can spend.',
    depths: {
      plain:
        'MLCAPE measures the energy available to an average bubble of near-surface air as it rises through a storm. More CAPE means a stronger, faster updraft — the engine that powers hail, lightning, and rotation. Think of it as how much fuel is in the tank.',
      applied:
        'Check MLCAPE before storms fire: below 500 J/kg, storms need unusual help to get severe; above 2500 J/kg, updrafts can be explosive and hail cores grow fast. Watch how it trends through the afternoon — sunshine and southerly flow rebuild it after morning clouds.',
      technical:
        'RAP/RUC model analysis field ingested by MRMS ProbSevere v3 as a per-storm environment attribute; CAPE computed from a parcel mixed over the lowest ~100 hPa, units J/kg (JSON string; parseFloat with "N/A" guards). Interpretation: <500 weak, 1000–2500 moderate, >2500 strong, >4000 extreme. Does not include the inhibition the parcel must first overcome — read with MLCIN.',
    },
  },
  {
    id: 'probsevere.mucape',
    matchLabel: 'Most-unstable CAPE',
    chapter: 3,
    chapterTitle: CHAPTER_TITLES[3],
    units: 'J/kg',
    thresholds: [
      { label: '<500 J/kg', meaning: 'Weak instability anywhere in the column' },
      { label: '500–1500 J/kg', meaning: 'Some buoyant layer available to storms' },
      { label: '1500–3000 J/kg', meaning: 'Strong potential updraft energy' },
      { label: '>3000 J/kg', meaning: 'Extreme buoyancy — very intense updrafts possible' },
    ],
    glossaryKeys: ['cape', 'parcel', 'instability', 'elevated convection'],
    pullQuote: 'MUCAPE asks the optimistic question: what if the storm taps the juiciest air anywhere in the column?',
    depths: {
      plain:
        'MUCAPE measures storm fuel the same way as MLCAPE, but instead of averaging the lowest layer it picks the single most buoyant bubble of air anywhere near the surface. It is usually the biggest CAPE number you will see, and it matters most when storms are feeding on air slightly above the ground.',
      applied:
        'When MUCAPE is much larger than MLCAPE, the best fuel is elevated — storms rooted above a shallow cool layer can still hail hard even if surface-based tornado risk is low. On evenings when the surface cools, rising MUCAPE with falling MLCAPE signals that transition.',
      technical:
        'RAP-derived most-unstable CAPE, J/kg: the maximum CAPE over all parcel origins in the lowest ~300 hPa, carried per storm object by MRMS ProbSevere v3. Frequently exceeds MLCAPE in elevated or nocturnal regimes. Compare against MLCIN for the inhibition on that same most-unstable parcel.',
    },
  },
  {
    id: 'probsevere.mlcin',
    matchLabel: 'Mixed-layer CIN',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'J/kg',
    thresholds: [
      { label: '0 to −25 J/kg', meaning: 'Weak cap — storms can fire easily' },
      { label: '−25 to −75 J/kg', meaning: 'Moderate inhibition — needs heating or a trigger' },
      { label: '−75 to −125 J/kg', meaning: 'Strong cap — storms wait for forcing' },
      { label: '<−125 J/kg', meaning: 'Lid firmly on — convection unlikely without a front or dryline' },
    ],
    glossaryKeys: ['convective inhibition', 'cap', 'parcel', 'trigger'],
    pullQuote: 'CIN is the lid on the pot — the energy a bubble of air must steal before it can boil.',
    depths: {
      plain:
        'MLCIN measures how strongly the atmosphere resists storms before they start — a warm layer aloft acts like a lid that rising air must push through. Small values mean storms fire easily; large values cap the sky until heating or a front breaks the lid.',
      applied:
        'High CAPE with high CIN is a loaded-but-latched sky: watch for the lid to break along drylines and fronts, where storms can explode in minutes. When CIN erodes through the afternoon (values climbing toward zero), the window for initiation is opening — that is when to start watching radar in earnest.',
      technical:
        'RAP-derived mixed-layer convective inhibition, J/kg (negative; magnitude is what matters), from the same lowest-100-hPa mixed parcel as MLCAPE, ingested by MRMS ProbSevere v3 as a per-storm environment field. Guides initiation timing: a parcel must overcome |CIN| via heating or lift. Note the sign convention — ProbSevere carries CIN as a negative number.',
    },
  },
  {
    id: 'probsevere.lllr',
    matchLabel: 'Low-level lapse rate (0–3 km)',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: '°C/km',
    thresholds: [
      { label: '<5.5 °C/km', meaning: 'Stable low levels — parcels decelerate quickly' },
      { label: '5.5–7 °C/km', meaning: 'Typical — modest low-level instability' },
      { label: '7–8.5 °C/km', meaning: 'Steep — strong low-level stretching of spin' },
      { label: '>8.5 °C/km', meaning: 'Very steep — near dry-adiabatic, violent stretching possible' },
    ],
    glossaryKeys: ['lapse rate', 'stretching', 'instability'],
    pullQuote: 'Low-level lapse rates decide whether a storm can stretch spin the way a skater pulls in her arms.',
    depths: {
      plain:
        'This is how quickly the air cools as you go up through the lowest three kilometers. When temperature falls fast with height, rising air accelerates hard near the ground — and that upward stretching is what tightens weak, broad rotation into a tornado.',
      applied:
        'Steep low-level lapse rates (above about 7 °C/km) are why sunny, hot afternoons ahead of a storm line are dangerous even when the air feels dry: they let updrafts stretch surface spin violently. Marginal tornado setups often verify when this number over-performs.',
      technical:
        'RAP-derived 0–3 km AGL temperature lapse rate, °C/km, carried per storm object by MRMS ProbSevere v3. Dry adiabatic is ~9.8 °C/km; values above ~7 °C/km indicate strong low-level instability and vigorous updraft stretching of vertical vorticity — a key ingredient linking marginal environments to tornadogenesis.',
    },
  },
  {
    id: 'probsevere.mllr',
    matchLabel: 'Mid-level lapse rate (700–500 mb)',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: '°C/km',
    thresholds: [
      { label: '<6 °C/km', meaning: 'Weak mid-level instability — muted updrafts' },
      { label: '6–7 °C/km', meaning: 'Modest — typical moist environments' },
      { label: '7–8 °C/km', meaning: 'Steep — strong updraft acceleration aloft' },
      { label: '>8 °C/km', meaning: 'Very steep — elevated mixed layer, big hail potential' },
    ],
    glossaryKeys: ['lapse rate', 'elevated mixed layer', 'instability'],
    pullQuote: 'Steep mid-level lapse rates are the quiet signature of the season’s biggest hail days.',
    depths: {
      plain:
        'This measures how fast the air cools between roughly 10,000 and 18,000 feet up. Steep mid-level lapse rates — often the fingerprint of hot, dry air from the desert Southwest riding over moist Gulf air — supercharge updrafts and are a classic big-hail ingredient.',
      applied:
        'When mid-level lapse rates run above 7 °C/km on a day with moisture and a trigger, treat hail as the headline threat: updrafts accelerate hard in the hail growth zone. The classic "loaded gun" sounding pairs steep mid-level lapse rates with a capping inversion that breaks late.',
      technical:
        'RAP-derived 700–500 hPa temperature lapse rate, °C/km, per storm object in MRMS ProbSevere v3. Values >7 °C/km mark steep mid-level instability, frequently associated with elevated mixed layers advected off the high terrain of the western US. Drives updraft intensity in the −10 to −30 °C hail growth region; read with MLCAPE and MESH.',
    },
  },
  {
    id: 'probsevere.ebshear',
    matchLabel: 'Effective bulk shear',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: 'kt',
    thresholds: [
      { label: '<20 kt', meaning: 'Weak shear — pulse storms, quick outflow takeover' },
      { label: '20–40 kt', meaning: 'Marginal organization — multicells, brief supercells' },
      { label: '40–60 kt', meaning: 'Favorable for persistent supercells' },
      { label: '>60 kt', meaning: 'Strong shear — long-lived rotating storms possible' },
    ],
    glossaryKeys: ['wind shear', 'supercell', 'effective layer'],
    pullQuote: 'Shear is the tilt that lets a storm breathe in fresh air while breathing out rain somewhere else.',
    depths: {
      plain:
        'EBSHEAR measures how much the wind changes speed or direction from the ground to high in the storm, but only through the layer the storm is actually breathing. Around 40 knots or more, updrafts can rotate and storms can organize into supercells instead of collapsing under their own rain.',
      applied:
        'Read EBSHEAR as the organization dial: under 20 kt expect messy, pulse-like storms; over 40 kt, any storm that gets going can rotate and persist for hours. When shear is high but CAPE is marginal, a single storm can still over-perform — do not write off the day.',
      technical:
        'RAP-derived effective bulk shear, kt: the magnitude of the bulk wind difference across the "effective" inflow layer (the parcel-active depth between the most unstable parcel height and half the equilibrium-level height), per storm object in MRMS ProbSevere v3. ~40 kt is the classic supercell threshold; combines with effective SRH in composite indices like STP and SCP.',
    },
  },
  {
    id: 'probsevere.srh01km',
    matchLabel: '0–1 km storm-relative helicity',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: 'm²/s²',
    thresholds: [
      { label: '<75 m²/s²', meaning: 'Weak low-level spin available' },
      { label: '75–150 m²/s²', meaning: 'Rising — tornadoes possible with strong storms' },
      { label: '150–250 m²/s²', meaning: 'Favorable for tornadoes' },
      { label: '>250 m²/s²', meaning: 'Strong tornado potential if storms form' },
    ],
    glossaryKeys: ['helicity', 'storm-relative wind', 'streamwise vorticity'],
    pullQuote: 'Helicity is the corkscrew in the wind — how much spin a storm inhales with every breath.',
    depths: {
      plain:
        'SRH01KM measures how much the lowest kilometer of wind is corkscrewing as it flows into the storm. High values mean the air arrives already spinning around a horizontal axis, ready for the updraft to tip upright and tighten — the raw material of tornadoes.',
      applied:
        'This is the tornado ingredient to watch between outlook and warning: values climbing past 150 m²/s² in the evening — as the low-level jet strengthens after sunset — are why tornado risk often peaks after dark. A storm moving into rising SRH01KM is a storm to respect.',
      technical:
        'RAP-derived 0–1 km AGL storm-relative helicity, m²/s², per storm object in MRMS ProbSevere v3: the integral of storm-relative wind dotted with streamwise vorticity over the lowest kilometer. >150 m²/s² is the commonly used threshold favoring tornadoes; >250 m²/s² favors significant tornadoes. Computed relative to the storm motion in MOTION_EAST/MOTION_SOUTH.',
    },
  },
  {
    id: 'probsevere.lcl',
    matchLabel: 'Lifted condensation level',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: 'm AGL',
    thresholds: [
      { label: '<1000 m', meaning: 'Low cloud bases — favorable for tornadoes' },
      { label: '1000–1500 m', meaning: 'Marginal — tornadoes need strong shear to compensate' },
      { label: '1500–2000 m', meaning: 'High bases — cool outflow undermines rotation' },
      { label: '>2000 m', meaning: 'Hostile for tornadoes — gusty winds and hail instead' },
    ],
    glossaryKeys: ['lifted condensation level', 'cloud base', 'dewpoint depression'],
    pullQuote: 'The lower the cloud base, the shorter the leash between the storm and the ground it can grab.',
    depths: {
      plain:
        'LCL is the height where rising air cools enough to condense into cloud — literally the cloud base. Low cloud bases mean warm, humid air near the ground and an updraft that stays warm and strong all the way down; high bases mean evaporative cooling and cold outflow that chokes tornadoes.',
      applied:
        'Lower is worse on a tornado day: LCL under about 1000 m with decent shear is the classic combination behind spring outbreaks. When LCLs are above 1500 m — typical of dryline storms in the high Plains — expect photogenic structure and hail, but a lower tornado ceiling.',
      technical:
        'RAP-derived mixed-layer lifted condensation level, meters AGL, per storm object in MRMS ProbSevere v3. A proxy for boundary-layer moisture depth: <1000 m AGL is the commonly cited threshold favorable for tornadoes. Enters composite parameters (e.g. the STP denominator favors LCLs below ~1500–2000 m). Read with SRH01KM — low LCL alone does not make tornadoes.',
    },
  },
  {
    id: 'probsevere.srw02km',
    matchLabel: '0–2 km storm-relative wind',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: 'kt',
    thresholds: [
      { label: '<8 kt', meaning: 'Weak inflow — storm feeds on stale, processed air' },
      { label: '8–15 kt', meaning: 'Adequate low-level inflow' },
      { label: '15–25 kt', meaning: 'Strong streamwise inflow — favors rotating updrafts' },
      { label: '>25 kt', meaning: 'Very strong inflow — intense storm-scale pumping' },
    ],
    glossaryKeys: ['storm-relative wind', 'inflow', 'streamwise vorticity'],
    pullQuote: 'A supercell is an engine, and storm-relative wind is how fast the atmosphere pumps fuel into it.',
    depths: {
      plain:
        'This is the wind the storm actually feels in its lowest two kilometers — the ground-level wind with the storm’s own motion subtracted. It tells you how fast fresh, warm, spinning air is being pumped into the updraft.',
      applied:
        'Storm-relative wind is the "storm motion matters" field: two storms in the same environment can behave completely differently if one is moving with the wind (weak inflow, chokes itself) and the other is deviating right (strong inflow, spins up). Right-moving supercells earn their reputation here.',
      technical:
        'RAP-derived mean storm-relative wind magnitude over 0–2 km AGL, kt, per storm object in MRMS ProbSevere v3, computed against the cell’s tracked motion. Strong low-level storm-relative flow enhances the ingestion of streamwise vorticity and sustains updraft–downdraft separation; pairs with SRH01KM to describe the low-level intake of a supercell.',
    },
  },
  {
    id: 'probsevere.srw46km',
    matchLabel: '4–6 km storm-relative wind',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: 'kt',
    thresholds: [
      { label: '<15 kt', meaning: 'Weak anvil-level flow — precipitation wraps into the updraft' },
      { label: '15–25 kt', meaning: 'Favorable — mid-level flow ventilates the storm' },
      { label: '>25 kt', meaning: 'Strong ventilation — precipitation displaced well downstream' },
    ],
    glossaryKeys: ['storm-relative wind', 'ventilation', 'precipitation loading'],
    pullQuote: 'Mid-level storm-relative wind is the exhaust fan that keeps rain from drowning the engine.',
    depths: {
      plain:
        'This measures how the wind four to six kilometers up moves relative to the storm. When it is strong, precipitation is swept away from the updraft and the storm can keep breathing; when it is weak, rain falls back into the engine and the updraft drowns in its own water.',
      applied:
        'Use SRW46KM to judge storm mode on a chase or watch day: very weak values favor HP (heavy-precipitation) supercells where tornadoes hide in rain, while stronger values support classic or low-precipitation structure where rotation is visible and better ventilated.',
      technical:
        'RAP-derived storm-relative wind magnitude over the 4–6 km AGL layer, kt, per storm object in MRMS ProbSevere v3. Diagnoses mid-level ventilation and precipitation distribution around the updraft; weak 4–6 km storm-relative flow is associated with HP supercell morphology and rain-wrapped circulations, strong flow with cleaner updraft–downdraft separation.',
    },
  },
  {
    id: 'probsevere.compref',
    matchLabel: 'Composite reflectivity',
    chapter: 7,
    chapterTitle: CHAPTER_TITLES[7],
    units: 'dBZ',
    thresholds: [
      { label: '<20 dBZ', meaning: 'Light precipitation or virga' },
      { label: '20–40 dBZ', meaning: 'Moderate rain' },
      { label: '40–55 dBZ', meaning: 'Thunderstorm core' },
      { label: '>55 dBZ', meaning: 'Intense core — hail contamination likely' },
    ],
    glossaryKeys: ['reflectivity', 'dbz', 'radar'],
    pullQuote: 'Composite reflectivity stacks the whole column of the storm into one number: how much is falling, everywhere at once.',
    depths: {
      plain:
        'COMPREF is the strongest radar echo found anywhere in the storm’s vertical column, stitched together from every radar that can see it. It is the single best quick answer to "how intense is this cell right now?"',
      applied:
        'Treat COMPREF as the intensity headline, not the shape: a 60+ dBZ core means heavy rain and likely hail aloft, but it cannot tell you about rotation — pair it with azimuthal shear (MAXLLAZ) and the Prob scores. Sudden core collapses in COMPREF often mean a downburst is imminent.',
      technical:
        'MRMS multi-radar multi-sensor composite reflectivity, dBZ: the column-maximum reflectivity from the national 3D radar mosaic (~1 km, 2-min update cycle), attached to each tracked storm object in ProbSevere v3. Logarithmic scale (+10 dBZ ≈ 10× returned power); hail spikes values well above 60 dBZ. This is a radar-observed field, not a model field.',
    },
  },
  {
    id: 'probsevere.vil',
    matchLabel: 'Vertically integrated liquid',
    chapter: 7,
    chapterTitle: CHAPTER_TITLES[7],
    units: 'kg/m²',
    thresholds: [
      { label: '<20 kg/m²', meaning: 'Light precipitation loading' },
      { label: '20–35 kg/m²', meaning: 'Moderate storm — heavy rain' },
      { label: '35–50 kg/m²', meaning: 'Strong core — hail increasingly likely' },
      { label: '>50 kg/m²', meaning: 'Dense core — large hail concern (environment-dependent)' },
    ],
    glossaryKeys: ['vertically integrated liquid', 'reflectivity', 'hail core'],
    pullQuote: 'VIL adds up every drop of water the radar sees in the column and weighs it.',
    depths: {
      plain:
        'VIL is the total mass of liquid water in a column above each point of the storm, estimated from radar reflectivity at every height. Cores with high VIL are loaded — either with torrential rain or with hail, which reflects radar like liquid water.',
      applied:
        'Use VIL as a hail early-warning gauge, with a caveat: the number that means hail depends on the day’s environment, so compare a storm’s VIL against its neighbors rather than a fixed magic number. A VIL spike followed by a sudden drop — "VIL collapse" — often marks a downburst.',
      technical:
        'MRMS vertically integrated liquid, kg/m²: the vertical integral of reflectivity converted to liquid-water content via an empirical Z–M relationship, from the national radar mosaic; carried per storm object in ProbSevere v3. Because wet hail mimics extreme liquid water, VIL thresholds for hail scale with the day’s freezing level and CAPE — a legacy NEXRAD concept ("VIL of the day") retained in MRMS.',
    },
  },
  {
    id: 'probsevere.echotop_50',
    matchLabel: '50 dBZ echo top',
    chapter: 7,
    chapterTitle: CHAPTER_TITLES[7],
    units: 'kft',
    thresholds: [
      { label: '<30 kft', meaning: 'Modest updraft — heavy rain, limited hail' },
      { label: '30–40 kft', meaning: 'Strong updraft — hail growth zone engaged' },
      { label: '40–50 kft', meaning: 'Severe candidate — large hail possible' },
      { label: '>50 kft', meaning: 'Very strong updraft — giant-hail and intense-storm potential' },
    ],
    glossaryKeys: ['echo top', 'updraft', 'freezing level'],
    pullQuote: 'How high the storm can throw its heavy core is a direct read on how hard its engine is running.',
    depths: {
      plain:
        'This is the height where the storm’s intense 50 dBZ echo finally fades out. Only a powerful updraft can loft that much water and ice that high, so a tall 50 dBZ top is a strength meter — and a hail clue, because it means the core reaches well above the freezing level.',
      applied:
        'Compare the 50 dBZ top to the day’s freezing level: a core towering tens of thousands of feet above it has time and cold to grow large hail. Tops rising quickly scan-to-scan mean the updraft is strengthening — expect MESH and the Prob scores to follow within minutes.',
      technical:
        'MRMS EchoTop_50, kilofeet (kft) above ground: the maximum height of the 50 dBZ reflectivity surface within the storm object, from the 3D multi-radar mosaic; a ProbSevere v3 attribute. Interpret relative to the environmental freezing and −20 °C levels from the companion RAP fields — tall-for-the-environment 50 dBZ tops correlate with large hail production.',
    },
  },
  {
    id: 'probsevere.maxllaz',
    matchLabel: 'Max low-level azimuthal shear',
    chapter: 9,
    chapterTitle: CHAPTER_TITLES[9],
    units: 's⁻¹',
    thresholds: [
      { label: '<0.003 s⁻¹', meaning: 'Weak low-level rotation' },
      { label: '0.003–0.005 s⁻¹', meaning: 'Rotation present — mesocyclone-scale' },
      { label: '0.005–0.010 s⁻¹', meaning: 'Strong low-level rotation — tornado concern' },
      { label: '>0.010 s⁻¹', meaning: 'Intense rotation — tornado likely or imminent' },
    ],
    glossaryKeys: ['azimuthal shear', 'rotation', 'mesocyclone'],
    pullQuote: 'Azimuthal shear finds rotation the way a metal detector finds coins — by change, not by size.',
    depths: {
      plain:
        'MAXLLAZ is the strongest low-level spin the radar network can find in this storm, measured by how sharply the wind changes direction from one radar beam to the next. Unlike classic velocity products, it works even far from any single radar — which is exactly where dangerous storms like to hide.',
      applied:
        'Watch MAXLLAZ trend, not just its level: values climbing past ~0.005 s⁻¹ while ProbTor rises mean the low-level mesocyclone is tightening and a warning decision is likely near. A sharp collapse after a peak can mean either the tornado dissipated — or the old rotation is handing off to a new one.',
      technical:
        'MRMS low-level azimuthal shear maximum, s⁻¹: the peak value of the 0–3 km AGL azimuthal shear field (the azimuthal gradient of radial velocity, a range-folding-robust rotation measure computed from the multi-radar mosaic) within the storm object; a core ProbSevere v3 input to ProbTor. Typical tornadic mesocyclones run ~0.005–0.01+ s⁻¹ in this layer.',
    },
  },
  {
    id: 'probsevere.p98llaz',
    matchLabel: '98th-percentile low-level azimuthal shear',
    chapter: 9,
    chapterTitle: CHAPTER_TITLES[9],
    units: 's⁻¹',
    thresholds: [
      { label: '<0.002 s⁻¹', meaning: 'No organized low-level rotation footprint' },
      { label: '0.002–0.004 s⁻¹', meaning: 'Broad weak rotation across the storm' },
      { label: '0.004–0.007 s⁻¹', meaning: 'Sustained rotating updraft signature' },
      { label: '>0.007 s⁻¹', meaning: 'Deep, persistent low-level rotation — high tornado concern' },
    ],
    glossaryKeys: ['azimuthal shear', 'rotation', 'percentile'],
    pullQuote: 'One pixel can lie; the 98th percentile asks whether the whole storm agrees about rotation.',
    depths: {
      plain:
        'P98LLAZ is nearly the same measurement as MAXLLAZ — low-level spin — but instead of the single strongest pixel it uses a "98th percentile" value: the level of spin that only the storm’s top two percent of pixels exceed. It filters out radar noise so the number tracks real, organized rotation.',
      applied:
        'Use P98LLAZ as the steady hand next to MAXLLAZ’s hot head: when the percentile value rises and stays elevated for several scans, the storm has a durable rotating updraft rather than a transient blip. Warning forecasters lean on this persistence when deciding whether rotation will survive to the next town.',
      technical:
        'MRMS ProbSevere v3 object attribute, s⁻¹: the 98th-percentile value of the 0–3 km AGL azimuthal shear field across all grid cells inside the tracked storm object — a noise-resistant companion to the single-pixel MAXLLAZ maximum. Persistent elevation indicates a spatially coherent low-level mesocyclone; used in the ProbSevere/ProbTor machine-learning feature set.',
    },
  },
  {
    id: 'probsevere.motion_east',
    matchLabel: 'Storm motion (east component)',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: 'kt',
    glossaryKeys: ['storm motion', 'right mover', 'storm track'],
    pullQuote: 'Where a storm is going matters as much as what it is — motion decides who is in the path.',
    depths: {
      plain:
        'MOTION_EAST is how fast the storm is sliding toward the east, in knots. A negative value means it is actually drifting west. Together with the south component, it draws the arrow every warning polygon follows.',
      applied:
        'Combine the two motion components to get the storm’s true speed and heading, then project towns and roads along that line — this is how you estimate arrival time before any warning exists. Storms that turn (motion vector veering right) are often strengthening supercells.',
      technical:
        'MRMS ProbSevere v3 storm-track attribute, kt: the eastward (u) component of the tracked cell motion from the MRMS storm-object tracker, 2-min cadence. The full motion vector (with MOTION_SOUTH as the southward/v component) defines the storm-relative frame used by SRH01KM, SRW02KM, and SRW46KM; deviation from the mean wind flags right/left movers.',
    },
  },
  {
    id: 'probsevere.motion_south',
    matchLabel: 'Storm motion (south component)',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: 'kt',
    glossaryKeys: ['storm motion', 'right mover', 'storm track'],
    pullQuote: 'A northward-moving storm is a negative south motion — the sign is the story.',
    depths: {
      plain:
        'MOTION_SOUTH is how fast the storm is moving toward the south, in knots — so a storm heading north shows up here as a negative number. Paired with the east component, it completes the storm’s motion arrow.',
      applied:
        'Do not read the sign as good or bad by itself: right-moving supercells often have motion vectors angled oddly relative to the line of storms. Use both components to compute speed; slow-moving severe storms (low combined magnitude) add flash flooding to the threat list.',
      technical:
        'MRMS ProbSevere v3 storm-track attribute, kt: the southward (v) component of tracked cell motion; northward motion is negative. Magnitude combined with MOTION_EAST gives total storm speed in knots. Slow movers (<15 kt combined) raise flash-flood concern; fast movers (>45 kt) shorten warning lead time and favor embedded spin-ups in lines.',
    },
  },
  {
    id: 'probsevere.probsevere',
    matchLabel: 'ProbSevere (any severe hazard)',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: '%',
    thresholds: [
      { label: '<30%', meaning: 'Low — storm is sub-severe by current evidence' },
      { label: '30–60%', meaning: 'Building — monitor for strengthening trends' },
      { label: '60–80%', meaning: 'High — severe weather likely from this cell' },
      { label: '>80%', meaning: 'Very high — treat as a warned storm in waiting' },
    ],
    glossaryKeys: ['probsevere', 'machine learning', 'severe thunderstorm'],
    pullQuote: 'ProbSevere is the parent score — one number for "is this storm about to hurt someone?"',
    depths: {
      plain:
        'ProbSevere is a computer model’s live estimate — refreshed about every two minutes — of the chance that this specific storm will produce severe weather of any kind: damaging wind, large hail, or a tornado. It blends radar signatures with the storm’s environment.',
      applied:
        'Use ProbSevere to triage a busy radar screen: sort by the score and your eyes land on the storms that matter. Rising trends matter more than absolute values — a cell climbing 40→70% over three scans is declaring its intentions before any warning is written.',
      technical:
        'MRMS ProbSevere v3 object attribute (0–100, JSON string; parseFloat with "N/A" guards), the umbrella probability that the tracked storm produces any severe hazard, from a machine-learning model (random-forest lineage) trained on MRMS radar fields plus RAP environment fields and lightning. Cadence ~2 min. Sibling scores ProbHail, ProbWind, and ProbTor decompose it by hazard.',
    },
  },
  {
    id: 'probsevere.probhail',
    matchLabel: 'ProbHail (severe hail probability)',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: '%',
    thresholds: [
      { label: '<30%', meaning: 'Low hail threat from this cell' },
      { label: '30–60%', meaning: 'Hail potential building — watch MESH with it' },
      { label: '60–80%', meaning: 'Severe hail (≥1 in) likely' },
      { label: '>80%', meaning: 'Very high — large-hail damage threat' },
    ],
    glossaryKeys: ['probsevere', 'hail', 'machine learning'],
    pullQuote: 'ProbHail answers the question every car owner asks the sky: is this the storm that dents?',
    depths: {
      plain:
        'ProbHail is the model’s live estimate that this storm will produce hail at least one inch across — the severe threshold. It updates about every two minutes by blending radar hail signatures with the environment the storm is breathing.',
      applied:
        'When ProbHail and MESH rise together, move vehicles under cover before the core arrives — hail falls ahead of and around the heavy rain shaft, not just inside it. A high ProbHail with a modest MESH often means a broad swath of marginally severe hail rather than one giant stone.',
      technical:
        'MRMS ProbSevere v3 object attribute (0–100, JSON string), the probability of severe (≥1.00 in) hail from the tracked cell. Features include MESH/SHI, echo-top fields, VIL, and RAP environment variables such as MLCAPE and mid-level lapse rates; calibrated against observed hail reports. Cadence ~2 min.',
    },
  },
  {
    id: 'probsevere.probwind',
    matchLabel: 'ProbWind (severe wind probability)',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: '%',
    thresholds: [
      { label: '<30%', meaning: 'Low damaging-wind threat from this cell' },
      { label: '30–60%', meaning: 'Building — watch for bowing segments and core collapses' },
      { label: '60–80%', meaning: 'Damaging gusts (≥58 mph) likely' },
      { label: '>80%', meaning: 'Very high — downburst/derecho-segment potential' },
    ],
    glossaryKeys: ['probsevere', 'downburst', 'machine learning'],
    pullQuote: 'ProbWind watches for the storm that exhales — the collapse that becomes a downburst.',
    depths: {
      plain:
        'ProbWind is the model’s live estimate that this storm will produce a damaging wind gust of at least 58 mph. It rises when radar shows a loaded, tall core in an environment primed to crash that weight back down as a burst of wind.',
      applied:
        'In squall lines, scan ProbWind along the line: the cells with the highest scores are where bowing segments and 70+ mph gusts are most likely to emerge. Rising ProbWind with a tall echo top and high DCAPE environment is the classic downburst recipe — expect sudden, not gradual, wind.',
      technical:
        'MRMS ProbSevere v3 object attribute (0–100, JSON string), the probability of severe (≥58 mph / ≥50 kt) wind from the tracked cell. Feature set emphasizes reflectivity-core structure, echo-top descent (core collapse), and RAP environment fields including DCAPE and mid-level lapse rates; calibrated against measured and reported severe gusts. Cadence ~2 min.',
    },
  },
  {
    id: 'probsevere.pwat',
    matchLabel: 'Precipitable water',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'in',
    thresholds: [
      { label: '<0.5 in', meaning: 'Dry column — high-based storms, gusty winds' },
      { label: '0.5–1.0 in', meaning: 'Modest moisture' },
      { label: '1.0–1.5 in', meaning: 'Moist — efficient heavy-rain producers' },
      { label: '>1.5 in', meaning: 'Very moist — flash-flood concern with slow storms' },
    ],
    glossaryKeys: ['precipitable water', 'moisture', 'flash flooding'],
    pullQuote: 'Precipitable water condenses the whole sky into one depth: how much rain is waiting upstairs.',
    depths: {
      plain:
        'PWAT is the depth of water you would get if every bit of vapor in the entire column of air overhead condensed and fell at once. It is the atmosphere’s moisture bank account — high values mean storms can rain at astonishing rates.',
      applied:
        'Pair PWAT with storm motion: high PWAT plus slow-moving or training storms is the flash-flood signature, while high PWAT with fast movers means brief deluges. Values above ~1.5 inches on a warm-season day should raise your flood awareness even before any watch exists.',
      technical:
        'RAP-derived precipitable water, inches: the column-integrated water vapor, carried per storm object by MRMS ProbSevere v3 as an environment field. Governs warm-rain precipitation efficiency; combined with storm motion (MOTION_EAST/MOTION_SOUTH) it bounds rainfall rate potential. Not a severe-storm discriminator by itself — it shapes the flood versus hail personality of the day.',
    },
  },
  {
    id: 'probsevere.dcape',
    matchLabel: 'Downdraft CAPE',
    chapter: 5,
    chapterTitle: CHAPTER_TITLES[5],
    units: 'J/kg',
    thresholds: [
      { label: '<500 J/kg', meaning: 'Weak downdraft energy' },
      { label: '500–800 J/kg', meaning: 'Moderate — gusty outflow possible' },
      { label: '800–1100 J/kg', meaning: 'Strong downburst potential' },
      { label: '>1100 J/kg', meaning: 'Extreme — destructive straight-line wind possible' },
    ],
    glossaryKeys: ['dcape', 'downdraft', 'cold pool', 'downburst'],
    pullQuote: 'DCAPE measures the storm’s cold side — how hard the rain-cooled air can slam back to earth.',
    depths: {
      plain:
        'DCAPE is CAPE’s mirror image: instead of energy for air to rise, it measures energy available for rain-cooled air to sink and accelerate toward the ground. High DCAPE means the storm can deliver its weight as a violent burst of straight-line wind.',
      applied:
        'High DCAPE with a tall, water-loaded core is the downburst setup: expect wind damage to arrive suddenly, sometimes before the rain does. On linear-storm days, DCAPE above ~800 J/kg tells you damaging wind — not tornadoes — is the headline hazard.',
      technical:
        'RAP-derived downdraft CAPE, J/kg: the negative buoyancy available to a parcel saturated at mid-levels and brought down to the surface, ingested per storm object by MRMS ProbSevere v3. Driven by mid-level dryness and steep lapse rates below the melting level; the theoretical upper bound on downburst intensity, and a key ProbWind feature. Evaporative cooling realizes it.',
    },
  },
  {
    id: 'probsevere.flash_rate',
    matchLabel: 'Lightning flash rate',
    chapter: 9,
    chapterTitle: CHAPTER_TITLES[9],
    units: 'flashes/min',
    thresholds: [
      { label: '<5/min', meaning: 'Quiet electrification — weak or ordinary storm' },
      { label: '5–20/min', meaning: 'Active thunderstorm' },
      { label: '20–60/min', meaning: 'Intense updraft — severe potential rising' },
      { label: '>60/min', meaning: 'Extreme — rapid intensification or severe storm in progress' },
    ],
    glossaryKeys: ['lightning', 'flash rate', 'lightning jump', 'updraft'],
    pullQuote: 'Lightning is the updraft’s heartbeat — and a sudden racing pulse often precedes severe weather.',
    depths: {
      plain:
        'FLASH_RATE counts how many lightning flashes this storm produces each minute. Because lightning forms where updrafts violently separate electric charge, the flash rate is a live readout of updraft intensity — even between radar scans.',
      applied:
        'Watch for the "lightning jump": a rapid ramp in flash rate often leads severe weather — hail, wind, or tornadoes — by tens of minutes. Equally important, a busy flash rate is itself the danger signal for anyone outdoors: if you can hear thunder, you are already in range.',
      technical:
        'MRMS ProbSevere v3 lightning attribute, total (cloud + cloud-to-ground) flashes per minute within the storm object, from national lightning detection data blended into the MRMS system. Total lightning tracks ice-phase charge separation in the mixed-phase region, so flash-rate ramps ("lightning jumps", formally 2σ rate-of-change exceedances) empirically precede severe-weather onset.',
    },
  },
  {
    id: 'probsevere.flash_density',
    matchLabel: 'Lightning flash density',
    chapter: 9,
    chapterTitle: CHAPTER_TITLES[9],
    units: 'flashes/km²/min',
    thresholds: [
      { label: 'Near 0', meaning: 'No meaningful electrification in the storm footprint' },
      { label: 'Low', meaning: 'Ordinary thunderstorm electrification' },
      { label: 'High for its size', meaning: 'Compact, vigorously electrified core — intense updraft' },
    ],
    glossaryKeys: ['lightning', 'flash density', 'updraft'],
    pullQuote: 'Flash density normalizes the lightning count by the storm’s footprint — intensity per square mile.',
    depths: {
      plain:
        'FLASH_DENSITY spreads the storm’s lightning over its area, so a small storm crackling with flashes scores higher than a huge, lazy one. It highlights compact storms whose updrafts are working overtime.',
      applied:
        'Use flash density to compare storms of different sizes fairly: a small cell with unusually high flash density is often the one about to punch above its weight. Rising density in a strengthening storm supports the same lightning-jump logic as flash rate.',
      technical:
        'MRMS ProbSevere v3 lightning attribute: total lightning flash count normalized by the tracked storm object’s area (flashes per unit area per time; derived from the MRMS lightning grids). Read as an area-adjusted companion to FLASH_RATE so that electrification intensity is comparable across small and large cells. Exact normalization conventions vary by MRMS build — treat magnitudes comparatively, not absolutely.',
    },
  },
  {
    id: 'probsevere.size',
    matchLabel: 'Storm object size',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    units: 'km²',
    thresholds: [
      { label: '<50 km²', meaning: 'Small cell — single pulse or young storm' },
      { label: '50–200 km²', meaning: 'Typical mature thunderstorm footprint' },
      { label: '200–500 km²', meaning: 'Large storm or merging complex' },
      { label: '>500 km²', meaning: 'Very large — MCS-scale object' },
    ],
    glossaryKeys: ['storm object', 'cell tracking', 'mesoscale convective system'],
    pullQuote: 'Size is the storm’s footprint — the difference between a garden-variety cell and a machine counties wide.',
    depths: {
      plain:
        'SIZE is the radar footprint of the tracked storm object — how much ground its precipitation shield covers. Bigger storms affect more people at once, and very large objects usually mean storms have merged into an organized complex.',
      applied:
        'Track size growth alongside the Prob scores: a rapidly expanding object with high ProbWind usually means a cold pool has taken over and a damaging wind swath is organizing. Shrinking size with collapsing reflectivity means the storm is dying — unless a new cell is forming on its outflow boundary.',
      technical:
        'MRMS ProbSevere v3 storm-track attribute, the horizontal area (km²) of the tracked storm object as segmented from the MRMS reflectivity mosaic at the 2-min update cadence. Used to normalize area-dependent attributes (e.g. flash density) and to distinguish isolated cells from merged, MCS-scale objects. Segmentation thresholds vary by MRMS version; compare storms within the same product time.',
    },
  },
  {
    id: 'probsevere.id',
    matchLabel: 'Storm object ID',
    chapter: 12,
    chapterTitle: CHAPTER_TITLES[12],
    glossaryKeys: ['storm object', 'cell tracking'],
    pullQuote: 'Every storm in this feed has a name only machines use — a number that follows it for its whole life.',
    depths: {
      plain:
        'ID is the tracking number the MRMS system assigns to each storm it follows. It lets the platform — and forecasters — recognize "the same storm" from one two-minute update to the next, so trends in rotation, hail, and lightning belong to a single cell.',
      applied:
        'Use the ID to keep your bearings on a crowded radar day: when several severe storms run at once, follow one ID’s history instead of jumping between pixels. If an ID disappears and a new one appears nearby, the tracker judged the old storm dead and a new one born — expect the Prob scores to reset.',
      technical:
        'MRMS ProbSevere v3 object key (unitless integer/string): the persistent identifier assigned by the MRMS storm-object tracker, stable across the 2-min update cadence while the cell track persists. All object attributes (Prob*, MESH, LLAZ, environment fields) hang off this key. Track splits/mergers can reassign IDs, so trend analysis should tolerate ID churn at merger boundaries.',
    },
  },
  {
    id: 'outlook.torn',
    matchLabel: 'Tornado probability (SPC Day 1)',
    chapter: 8,
    chapterTitle: CHAPTER_TITLES[8],
    pullQuote: 'Ten percent sounds small until you realize it means a one-in-ten chance of a tornado within 25 miles of your home.',
    depths: {
      plain:
        'This shaded contour is the Storm Prediction Center’s probability that a tornado occurs within 25 miles of any point inside it, today. Even the "low" values matter: a 5% tornado contour covers events that hurt people every year. Higher percentages mean forecasters are increasingly confident in rotating storms near you.',
      applied:
        'Inside any tornado contour, know your shelter plan before storms fire. At 10% or higher — especially with black hatching, which flags the potential for strong (EF2+) tornadoes — treat the day as operationally serious: charge devices, identify your safe room, and plan to act fast on warnings. The 2% line still produces tornadoes.',
      technical:
        'SPC Day-1 probabilistic tornado outlook: 2 / 5 / 10 / 15 / 30 / 45 / 60% contours, valid for the 24h period ending 12Z. "Significant" (SIG/EF2+) hatching overlays areas with elevated conditional probability of significant tornadoes. GeoJSON DN property holds the percent value; LABEL carries the display string. Issued ~06Z, 13Z, 1630Z, 20Z, 01Z.',
    },
  },
  {
    id: 'outlook.hail',
    matchLabel: 'Hail probability (SPC Day 1)',
    chapter: 8,
    chapterTitle: CHAPTER_TITLES[8],
    pullQuote: 'Hail probability is the atmosphere’s estimate that ice the size of a quarter or larger falls within 25 miles of you.',
    depths: {
      plain:
        'This contour is the Storm Prediction Center’s probability that hail at least one inch across — quarter-sized, the severe threshold — falls within 25 miles of any point inside it, today. Hail is the most expensive severe-weather hazard in most years, beating tornadoes for damage costs.',
      applied:
        'Inside elevated hail contours, move vehicles under cover before storms arrive and keep pets and people indoors when thunder starts. Values of 15% or higher — especially with black hatching, which flags the potential for hail two inches or larger — mean damaging hail is a realistic outcome, not a remote one.',
      technical:
        'SPC Day-1 probabilistic hail outlook: 5 / 15 / 30 / 45 / 60% contours for >=1 in hail within 25 mi of a point, 24h ending 12Z. SIG hatching denotes elevated conditional probability of >=2 in (significant) hail. GeoJSON DN property holds the percent value; LABEL the display string. Same issuance cycle as the categorical outlook (~06Z/13Z/1630Z/20Z/01Z).',
    },
  },
  {
    id: 'outlook.wind',
    matchLabel: 'Wind probability (SPC Day 1)',
    chapter: 8,
    chapterTitle: CHAPTER_TITLES[8],
    pullQuote: 'Wind is the most democratic severe hazard — the contour where the most people meet the storm.',
    depths: {
      plain:
        'This contour is the Storm Prediction Center’s probability that damaging wind — gusts of at least 58 mph — occurs within 25 miles of any point inside it, today. Damaging wind is the most common severe report type and the one most likely to affect the largest area on any given day.',
      applied:
        'Inside elevated wind contours, expect downed trees and power lines: charge devices, and treat any severe thunderstorm warning inside this area as a structural threat if you are in a mobile home. Values of 30% or higher — especially with black hatching, which flags potential for 75+ mph gusts — often mark derecho-class setups.',
      technical:
        'SPC Day-1 probabilistic wind outlook: 5 / 15 / 30 / 45 / 60% contours for >=58 mph (>=50 kt) gusts within 25 mi of a point, 24h ending 12Z. SIG hatching denotes elevated conditional probability of >=75 mph (65 kt) gusts. GeoJSON DN property holds the percent value; LABEL the display string. Issued with the Day-1 cycle (~06Z/13Z/1630Z/20Z/01Z).',
    },
  },
  {
    id: 'outlook.cat',
    matchLabel: 'SPC categorical risk',
    chapter: 8,
    chapterTitle: CHAPTER_TITLES[8],
    pullQuote: 'Five tiers since October 2014 — marginal to high — compress an entire atmospheric forecast into one word.',
    depths: {
      plain:
        'The categorical outlook is the SPC’s one-word summary of today’s severe-weather coverage: from general thunderstorms (TSTM) through Marginal, Slight, Enhanced, Moderate, and the rare High risk. It summarizes how widespread severe storms are expected to be — not how strong any single storm could get.',
      applied:
        'Use the category to plan your day, and the hazard probabilities to plan your hour. Slight (SLGT, level 2/5) days produce a large share of the year’s tornadoes simply because there are so many of them. Enhanced and above (3–5) warrant active monitoring; Moderate and High days are when shelter plans should be settled by morning.',
      technical:
        'Categorical tiers: TSTM (general), MRGL 1/5, SLGT 2/5, ENH 3/5, MDT 4/5, HIGH 5/5 (five-tier scheme since Oct 2014). Driven by the max of underlying tornado/wind/hail probabilities with coverage adjustments. GeoJSON LABEL/LABEL2 carry tier text; fills follow the SPC color ramp. Issued with the Day-1 cycle (~06Z/13Z/1630Z/20Z/01Z).',
    },
  },
  {
    id: 'radar.base',
    matchLabel: 'Base reflectivity (radar)',
    chapter: 7,
    chapterTitle: CHAPTER_TITLES[7],
    pullQuote: 'Reflectivity is the storm’s shadow — every dBZ is the radar asking how much water and ice hangs in the air.',
    depths: {
      plain:
        'This is base reflectivity: a picture of where precipitation is falling, painted by the NEXRAD radar network. Colors run from light rain to the intense cores of thunderstorms. Hooks, bows, and tight red cores are the shapes forecasters hunt for — they hint at rotation and damaging wind.',
      applied:
        'Watch the shapes, not just the colors. A hook echo on a storm’s southwest flank is the classic tornado signature; a bowing line segment means damaging straight-line wind. Pair reflectivity with warnings — the polygon tells you what the shape means for you.',
      technical:
        'IEM NEXRAD composite (ridge::USCOMP-N0Q), base reflectivity in dBZ, ~5-min cadence. dBZ is logarithmic: +10 dBZ ≈ 10× returned power. ~20 dBZ light rain, 45+ thunderstorm, 60+ likely hail-contaminated core. Tornadic debris signatures (TDS) appear as a reflectivity maximum co-located with a velocity couplet and low correlation coefficient.',
    },
  },
  {
    id: 'lsr.report',
    matchLabel: 'Local storm report',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    pullQuote: 'Every warning verification starts with a phone call, a spotter, and a dot on a map.',
    depths: {
      plain:
        'This dot is a real report from the ground — a tornado someone saw, wind damage, measured hail, or flooding — sent to the National Weather Service in the last 24 hours. Reports like these are how forecasters confirm what radar only suggests.',
      applied:
        'Use reports to judge what a storm is actually doing, not just what it might do. A cluster of wind reports along a line confirms damaging outflow; a tornado report upstream of you means the threat is verified, not theoretical. Report type, magnitude, and source (trained spotter, law enforcement, public) tell you how much weight to give each dot.',
      technical:
        'IEM Local Storm Report feed (lsr.geojson, 24-h window, ~10-min cache). Properties: type (single letter: T=tornado, G=wind, H=hail, F/R=flood/rain, else other), typetext, magnitude/magf + unit, city/county/state, source, wfo (issuing office), remark, valid (ISO-Z). LSRs are unfiltered ground truth: magnitude units vary by type (mph wind, inches hail) and reports are preliminary until the NWS event review.',
    },
  },
  {
    id: 'nws.forecast',
    matchLabel: 'NWS point forecast',
    chapter: 2,
    chapterTitle: CHAPTER_TITLES[2],
    pullQuote: 'Every forecast you read is a gridded guess at the atmosphere’s next breath — updated, checked, and issued by a local office.',
    depths: {
      plain:
        'This forecast comes from your local National Weather Service office, drawn from a ~2.5 km grid that forecasters edit directly. It is the same data behind most weather apps — here it comes straight from the source, free, with the timestamp to prove it.',
      applied:
        'Read the hourly strip for timing (wind shifts, rain onset) and the daily panels for the big picture. A wind shift to the north with falling temperatures often marks a front; strengthening southerly flow with rising humidity is the classic setup that loads the atmosphere for storms later in the week.',
      technical:
        'api.weather.gov points → forecast / forecastHourly gridpoint products (NDFD grids, ~2.5 km CONUS resolution), cached 1h browser-side per the data contract. Periods carry temperature (°F), probabilityOfPrecipitation (%), windSpeed/windGust (mph strings), windDirection (degrees), relativeHumidity (%). Updated by the local WFO, typically several times daily and ahead of significant weather.',
    },
  },
  {
    id: 'home.threat',
    matchLabel: "Today's severe threat",
    chapter: 8,
    chapterTitle: CHAPTER_TITLES[8],
    pullQuote: 'The Day-1 outlook is where a thousand model runs become one human-drawn contour.',
    depths: {
      plain:
        'This panel summarizes today’s national severe-weather outlook from the Storm Prediction Center in Norman, Oklahoma: the overall risk category, the tornado/wind/hail probabilities, and any active watches. It is the fastest honest answer to "should I care about the sky today?"',
      applied:
        'On quiet days, nothing here demands action — that is by design. When the category reaches Enhanced or higher, or a tornado watch appears in the counts, shift from glancing to monitoring: open the Live map and check the hourly strip for when storms reach you. Outlooks update through the day; the freshness chip tells you how current this read is.',
      technical:
        'Composite of two SPC feeds: Day-1 categorical + hazard probability GeoJSON (day1otlk_{cat,torn,wind,hail}.lyr.geojson, 10-min cache) and the SPC watch RSS (1-min cadence). Probabilities are point probabilities of the hazard within 25 mi, 24h ending 12Z. Validity window from the product VALID/ISSUE fields.',
    },
  },
  {
    id: 'alert.Flash Flood Warning',
    matchLabel: 'Flash Flood Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Water kills more storm-chasers and drivers than wind ever will — six inches is enough.',
    depths: {
      plain:
        'Flash flooding is happening now or is about to in this area — water rising fast over roads, creeks, and low spots, often within minutes of heavy rain. It is the deadliest thunderstorm hazard in most years, and almost all of its victims are in vehicles.',
      applied:
        'Right now: move to higher ground and never drive or walk into flood water — turn around, don’t drown. Six inches of moving water can knock an adult down; two feet can float a car. If you are in a car and water rises around you, abandon it for higher ground. At night, assume any water over a road is deeper than it looks.',
      technical:
        'NWS polygon product (VTEC /FF.W). Properties: event="Flash Flood Warning", severity=Severe, urgency=Immediate. Hazard block carries SOURCE (radar indicated / observed / gauge) and a flash-flood damage-threat tag — BASE, CONSIDERABLE (triggers WEA), or CATASTROPHIC. Distinct from Flood Warnings (slower river rises); issued for rapid-onset, typically convective rainfall, often on slow-moving or training cells (see PWAT and storm-motion fields).',
    },
    glossaryKeys: ['flash flood', 'turn around don’t drown', 'vtec'],
  },
  {
    id: 'alert.Special Marine Warning',
    matchLabel: 'Special Marine Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Over water there is no basement — a short-fused marine warning is the whole plan.',
    depths: {
      plain:
        'A dangerous storm is moving over coastal or open water right now — sudden strong winds, large hail, or a waterspout are happening or about to. Boaters have minutes, not hours, to reach safe harbor.',
      applied:
        'If you are on the water in or downstream of this polygon, make for the nearest safe harbor immediately and get below deck; if you cannot reach harbor, don a life jacket, point the bow into the waves, and reduce speed. Waterspouts are tornadoes over water — treat them exactly like a tornado warning. Check the expiration time; these warnings are short-fused, typically under an hour.',
      technical:
        'NWS short-fused marine product (VTEC /MA.W). Properties: event="Special Marine Warning", severity=Severe, urgency=Immediate. Issued for convective winds >=34 kt (39 mph), hail >=3/4 in, or waterspouts over coastal waters, bays, and the Great Lakes. Polygon-based, valid typically 30–60 min. Distinct from the longer-fused marine watches/warnings in the offshore forecast program.',
    },
    glossaryKeys: ['special marine warning', 'waterspout', 'vtec'],
  },
  {
    id: 'alert.Flood Warning',
    matchLabel: 'Flood Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Rivers rise on a schedule measured in hours — that is still fast enough to trap the unprepared.',
    depths: {
      plain:
        'Flooding is happening or is about to along rivers, creeks, or low-lying areas in this warning. Unlike a flash flood, this rise is usually slower — but it can last for days and cover roads that look drivable.',
      applied:
        'Stay off flooded roads: turn around, don’t drown — most flood deaths happen in vehicles. If you live near the warned river or stream, move valuables and yourself to higher ground and monitor river forecasts. Flood warnings can stay in effect for days while a crest moves downstream; do not assume one quiet morning means it is over.',
      technical:
        'NWS areal/river flood product (VTEC /FA.W or /FL.W). Properties: event="Flood Warning", severity typically Severe or Moderate, urgency Expected/Immediate. Covers slower-onset flooding — mainstem river rises above flood stage, long-duration runoff, ice/debris jams, dam/levee issues — as opposed to the rapid, convective onset of a Flash Flood Warning. River points carry forecast crest stages; expiration can extend for days.',
    },
    glossaryKeys: ['flood warning', 'flood stage', 'vtec'],
  },
  {
    id: 'alert.Winter Storm Warning',
    matchLabel: 'Winter Storm Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Snow is a severe-storm ingredient wearing a different coat — the atmosphere is still doing physics.',
    depths: {
      plain:
        'Heavy snow, sleet, or ice is occurring or about to begin in this area — enough to make travel dangerous or impossible and to threaten power and trees when ice is involved.',
      applied:
        'Avoid travel during the warned period; if you must drive, carry a winter kit and tell someone your route. Expect the worst impacts where the heaviest snow band sets up or where ice accretion exceeds a quarter inch — that is where power failures cluster. Warnings are usually issued 12–24 hours ahead and updated as bands shift.',
      technical:
        'NWS long-fused winter product (VTEC /WS.W). Properties: event="Winter Storm Warning", severity typically Severe, urgency Expected. Criteria are local-office defined, commonly >=6 in snow/12 h or >=8 in/24 h, or significant sleet/ice accretion (>=0.25 in ice). Zone-based product: geometry null, area defined by zone lists; duration typically 12–48 h.',
    },
    glossaryKeys: ['winter storm warning', 'ice accretion', 'vtec'],
  },
  {
    id: 'alert.High Wind Warning',
    matchLabel: 'High Wind Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'The pressure gradient does not need a thunderstorm to knock down trees.',
    depths: {
      plain:
        'Damaging non-thunderstorm winds are expected or occurring in this area — sustained winds or gusts strong enough to bring down trees and power lines and make driving high-profile vehicles hazardous.',
      applied:
        'Secure or bring inside anything that can become a missile — patio furniture, trash cans, trampolines. Expect scattered power outages and avoid parking under trees. High-profile vehicles should delay travel across exposed ridges and bridges. These winds come from the large-scale pressure pattern, not storms, so they can last for many hours.',
      technical:
        'NWS non-convective wind product (VTEC /HW.W). Properties: event="High Wind Warning", severity typically Severe, urgency Expected. Common criteria: sustained winds >=40 mph and/or gusts >=58 mph for >=1 h, outside of thunderstorms (convective gusts belong to Severe Thunderstorm Warnings). Zone-based; driven by tight synoptic pressure gradients, downslope windstorms, or strong cold-air damming events.',
    },
    glossaryKeys: ['high wind warning', 'pressure gradient', 'vtec'],
  },
  {
    id: 'alert.Excessive Heat Warning',
    matchLabel: 'Excessive Heat Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Heat is the quietest killer in the entire warning program — no polygon, just air that will not cool off.',
    depths: {
      plain:
        'Dangerously hot conditions — usually a combination of high temperature and humidity — are expected in this area for at least a couple of days. Heat illness becomes likely for anyone overexposed, and warm nights give no recovery.',
      applied:
        'Check on elderly neighbors, children, and anyone without air conditioning; never leave a person or pet in a parked car. Shift outdoor work to early morning, hydrate continuously, and know the signs of heat stroke — hot, dry skin and confusion are a 911 call. The overnight low matters as much as the afternoon high: bodies and buildings that cannot cool accumulate heat stress.',
      technical:
        'NWS heat product (VTEC /EH.W). Properties: event="Excessive Heat Warning", severity typically Severe, urgency Expected. Criteria vary by climate region, generally heat index >=105–110 °F for >=2 consecutive days with limited nighttime relief. Derived from NDFD temperature/dewpoint grids; zone-based, durations often multi-day.',
    },
    glossaryKeys: ['heat index', 'excessive heat', 'wet bulb'],
  },
  {
    id: 'alert.Red Flag Warning',
    matchLabel: 'Red Flag Warning',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Wind plus dry air plus dry fuel is the whole equation — one spark closes it.',
    depths: {
      plain:
        'Weather conditions critical for wildfire spread are happening or imminent in this area: very low humidity, gusty winds, and dry vegetation. Any fire that starts can spread rapidly and behave erratically.',
      applied:
        'No burning, no sparks: postpone any outdoor flame, equipment use that throws sparks, and trailer chains that drag on pavement. Have an evacuation route ready if you live in wildland-urban interface terrain. Red Flag conditions often precede the fire itself — this warning is the atmosphere declaring the fuel bed is primed.',
      technical:
        'NWS fire-weather product (VTEC /FW.W), coordinated with land-management agencies. Properties: event="Red Flag Warning", severity typically Severe, urgency Expected. Criteria are regional, combining RH <=15–25%, sustained winds/gusts >=15–25 mph, and fuel dryness (ERC/10-h fuel moisture). Frequently issued with dry thunderstorms (high-based convection, lightning with little rain reaching ground). Zone-based.',
    },
    glossaryKeys: ['red flag warning', 'relative humidity', 'fire weather'],
  },
  {
    id: 'alert.Dense Fog Advisory',
    matchLabel: 'Dense Fog Advisory',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'The most ordinary weather on the map still kills when it takes the road away.',
    depths: {
      plain:
        'Widespread fog is cutting visibility to a quarter mile or less in this area, often for hours. The main danger is on the roads, where drivers outrun what they can see.',
      applied:
        'Slow down, use low-beam headlights (high beams reflect off fog), and leave far more following distance than feels necessary. Watch for fog banks that appear suddenly near rivers, low spots, and after evening rain clears overnight. Advisories usually cover the morning hours and lift as the sun mixes the air.',
      technical:
        'NWS visibility advisory (VTEC /MF.Y). Properties: event="Dense Fog Advisory", severity Moderate/Minor, urgency Expected. Criterion: widespread visibility <=1/4 statute mile for several hours. Radiation fog (clear, calm, moist boundary layer) and advection fog dominate; freezing fog adds an icing hazard on elevated surfaces. Zone-based.',
    },
    glossaryKeys: ['radiation fog', 'visibility', 'advection fog'],
  },
  {
    id: 'alert.Wind Advisory',
    matchLabel: 'Wind Advisory',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    safetyChapter: 14,
    pullQuote: 'Below warning level does not mean below attention — gusty crosswinds write their own accidents.',
    depths: {
      plain:
        'Gusty non-thunderstorm winds are expected in this area — below the damaging threshold of a High Wind Warning but strong enough to make driving difficult and toss around loose objects.',
      applied:
        'Secure light outdoor items, expect crosswind gusts on exposed roads — especially for trucks, trailers, and motorcycles — and watch for falling branches on older trees. Wind Advisories often fringe stronger systems; if a High Wind Warning replaces it, step up precautions.',
      technical:
        'NWS non-convective wind advisory (VTEC /WI.Y). Properties: event="Wind Advisory", severity Moderate/Minor, urgency Expected. Common criteria: sustained winds 25–39 mph and/or gusts 45–57 mph for >=1 h, below High Wind Warning thresholds. Zone-based, gradient-wind driven.',
    },
    glossaryKeys: ['wind advisory', 'pressure gradient', 'vtec'],
  },
  {
    id: 'outlook.sig',
    matchLabel: 'Significant-severe hatching (SPC)',
    chapter: 8,
    chapterTitle: CHAPTER_TITLES[8],
    pullQuote: 'The black hatching is the SPC whispering the part that matters most: some of these could be strong.',
    depths: {
      plain:
        'Black hatching overlaid on an SPC tornado, wind, or hail contour means that within the shaded area there is at least a 10% chance of significant severe weather — EF2+ tornadoes, 75+ mph gusts, or hail two inches or larger — within 25 miles of any point. It is the difference between an ordinary severe day and a potentially violent one.',
      applied:
        'Treat hatched areas as a step up in seriousness: this is where significant — life-changing, not just damaging — events are conditionally favored. If you live inside hatching on a tornado outlook, have your shelter plan settled before the first watch is issued and expect PDS (Particularly Dangerous Situation) language in the products.',
      technical:
        'SPC Day-1 probabilistic outlook overlay: "SIG" hatching denotes a ≥10% conditional probability of significant severe (EF2+ tornado, ≥65 kt wind, ≥2 in hail) within 25 mi of a point, layered on the 2/5/10/15/30% hazard contours. In the GeoJSON layers it appears as a separate fill/attribute distinct from the base DN probability value. Driven by calibrated significant-severe guidance; same issuance cycle as the base outlooks.',
    },
    glossaryKeys: ['significant severe', 'hatching', 'ef-scale', 'spc outlook'],
  },
  {
    id: 'radar.velocity',
    matchLabel: 'Storm-relative velocity (radar)',
    chapter: 7,
    chapterTitle: CHAPTER_TITLES[7],
    units: 'kt',
    thresholds: [
      { label: 'Weak couplet', meaning: 'Broad or distant rotation — monitor trends' },
      { label: 'Tight gate-to-gate couplet', meaning: 'Strong rotation — tornado possible' },
      { label: 'Deep + persistent couplet', meaning: 'Tornadic vortex signature (TVS) territory' },
    ],
    glossaryKeys: ['velocity couplet', 'mesocyclone', 'doppler velocity', 'tornadic vortex signature'],
    pullQuote: 'Green touching red is the radar’s oldest tornado tell: wind racing away pressed against wind racing toward.',
    depths: {
      plain:
        'Doppler radar measures wind moving toward it (usually green) and away from it (usually red). When tight knots of green and red sit side by side inside a storm — a velocity couplet — the air is rotating. Subtracting the storm’s motion makes that rotation stand out, which is what "storm-relative" means.',
      applied:
        'A tight couplet — green and red pixels directly adjacent, not smeared — near a hook echo is the classic pre-warning tornado signature; if you see one tighten scan to scan near your location, do not wait for the polygon. Remember the radar’s blind spots: couplets wash out far from the radar and right next to it, which is why MRMS azimuthal shear exists.',
      technical:
        'NEXRAD storm-relative mean radial velocity (SRV), displayed in kt (or m/s): base velocity with the storm-motion vector removed so mesocyclones remain visible inside fast-moving storms. A tornadic signature appears as a gate-to-gate inbound/outbound maximum (velocity couplet); when tight, deep, and persistent it earns the label TVS. Single-radar product — degrades with distance (beam widening) and near the radar (cone of silence); complement with MRMS azimuthal shear (MAXLLAZ/P98LLAZ).',
    },
  },
  {
    id: 'radar.debris',
    matchLabel: 'Tornado debris signature (TDS)',
    chapter: 9,
    chapterTitle: CHAPTER_TITLES[9],
    units: 'correlation coefficient (unitless)',
    thresholds: [
      { label: 'ρhv ≥0.95', meaning: 'Uniform targets — rain or hail, not debris' },
      { label: 'ρhv 0.80–0.95', meaning: 'Mixed targets — watch for a developing drop' },
      { label: 'ρhv <0.80 in a high-dBZ core at a velocity couplet', meaning: 'TDS — debris lofted by a tornado in progress' },
    ],
    glossaryKeys: ['tornado debris signature', 'correlation coefficient', 'dual-polarization', 'debris ball'],
    pullQuote: 'A TDS is the moment the radar stops guessing: something that is not rain is flying.',
    depths: {
      plain:
        'Dual-polarization radar can tell raindrops from junk. Inside a tornado, correlation coefficient — a measure of how alike the airborne targets are — crashes while reflectivity stays high, right on top of the velocity couplet. That three-part fingerprint means the tornado is lofting actual debris: leaves, insulation, pieces of buildings.',
      applied:
        'A confirmed TDS upgrades the situation from "radar indicated" to "tornado doing damage right now" — if you are downstream of one, shelter immediately even without a warning in hand. Debris balls on reflectivity can persist for minutes after the tornado lifts; follow the couplet, not just the blob, to know when the danger has passed.',
      technical:
        'Dual-pol signature: a local minimum in correlation coefficient (ρhv, typically <0.80, sometimes <0.70) co-located with a reflectivity maximum (often >45–50 dBZ, the "debris ball") and a velocity couplet/TVS, preferably at low levels. Non-meteorological scatterers (irregular, tumbling debris) destroy the correlation that spherical raindrops preserve. TDS height scales with tornado strength; WSR-88D dual-pol upgrade (2011–2013) made this an operational confirmation tool.',
    },
  },
  {
    id: 'meso.stp',
    matchLabel: 'Significant Tornado Parameter',
    chapter: 8,
    chapterTitle: CHAPTER_TITLES[8],
    units: 'dimensionless',
    thresholds: [
      { label: '<1', meaning: 'Environment generally unsupportive of significant tornadoes' },
      { label: '1–2', meaning: 'Conditional significant-tornado environment' },
      { label: '2–4', meaning: 'Favorable — strong tornadoes possible with supercells' },
      { label: '>4', meaning: 'Rare, high-end environment — violent-tornado days' },
    ],
    glossaryKeys: ['significant tornado parameter', 'composite parameter', 'helicity', 'effective shear'],
    pullQuote: 'STP is the recipe test: one number asking whether fuel, spin, low cloud bases, and shear all showed up to the same place.',
    depths: {
      plain:
        'The Significant Tornado Parameter is a composite index that multiplies the key tornado ingredients — instability, low-level spin, low cloud bases, and deep-layer shear — into a single number. It works because tornadoes need everything at once: if any ingredient is missing, the product collapses toward zero.',
      applied:
        'Use STP to find the bullseye within an outlook: the overlap of STP above ~1 with storms actually forming is where forecasters focus tornado-watch counties. Treat it as an environment reading, not a storm reading — individual storms still have to form and stay discrete, which is what radar and ProbTor tell you.',
      technical:
        'SPC mesoanalysis composite (dimensionless), built from RAP-based fields: normalized MLCAPE (÷1500 J/kg), mixed-layer LCL height ((2000 − MLLCL)/1000 m), 0–1 km SRH (÷150 m²/s²), and effective bulk shear (÷~20 m/s, capped), with a MLCIN penalty term. Formulated against significant (EF2+) tornado proximity soundings (Thompson et al.); values >1 favor sig-tor environments, >4 rare. The same ingredient set ProbSevere reads per-storm — STP maps the field, ProbTor times the cell.',
    },
  },
  {
    id: 'watch.counties',
    matchLabel: 'Watch counties vs. parallelogram',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    pullQuote: 'The box on the map is a sketch; the county list is the law.',
    depths: {
      plain:
        'A watch is officially a list of counties, not the four-sided box you see drawn on maps. The box is a convenient outline drawn around that list — which is why watches include ragged county-shaped edges on television but neat parallelograms in data feeds. Counties govern: if your county is on the list, you are in the watch.',
      applied:
        'Do not rule yourself in or out by the drawn box alone — check whether your county is named in the watch text, especially near the edges where the parallelogram and the county list disagree. Watches are also routinely trimmed ("locally canceled") county by county as the threat shifts east; a cleared county means the danger has passed, even if the box still looks close.',
      technical:
        'SPC watch products (WW) define the valid area by NWS county/zone (UGC) codes — geometry is null in the API feed; the area is the union of listed counties/zones. The familiar parallelogram is a vertex-based approximation SPC draws for display and coordination, clipped to the county list. Local NWS offices can issue county-level cancellations before watch expiration; warnings are separate storm-relative polygons issued within (occasionally just outside) the watch.',
    },
    glossaryKeys: ['watch', 'ugc codes', 'county warning area'],
  },
  {
    id: 'mcd.discussion',
    matchLabel: 'Mesoscale discussion (MCD)',
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    pullQuote: 'A mesoscale discussion is the Storm Prediction Center clearing its throat before a watch.',
    depths: {
      plain:
        'A mesoscale discussion (MCD) is a short technical note from the Storm Prediction Center flagging an area where severe weather is expected to develop over the next few hours. Most MCDs are watch heads-ups: the "concerning" line names the hazard being considered — usually a severe thunderstorm or tornado watch — and the stated watch probability is how likely SPC thinks it is to actually issue one.',
      applied:
        'Read the concerning line first — it tells you what kind of watch is being weighed and for what hazard — then the watch confidence: "watch likely" (roughly 80%+) means start planning as if the watch is coming, while lower odds mean SPC is still undecided and trends could go either way. MCDs also mark areas where no watch is expected but a few severe reports are possible, so an MCD without a coming watch is not an all-clear.',
      technical:
        'SPC MCDs (AWIPSID SWOMCD) are mesoscale-scale nowcast products issued for areas where convective initiation or intensification is anticipated within ~1–6 h. Watch-issuance MCDs carry a "probability of watch issuance" line (percent) and a concerning line naming the candidate watch type; SPC coordinates with the affected WFOs before the WW is issued. Non-watch MCDs (e.g. "a watch is not expected") still highlight conditional severe potential. IEM mirrors the polygons as spc_mcd.geojson with num, concerning, and watch_confidence attributes.',
    },
    glossaryKeys: ['mesoscale discussion', 'watch', 'storm prediction center'],
  },
  // --- Observed soundings (Skew-T panel) ---
  {
    id: 'sounding.intro',
    matchLabel: 'What is a sounding?',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    pullQuote: 'Twice a day, a balloon takes the atmosphere’s vital signs — the Skew-T is how we read them.',
    depths: {
      plain:
        'A sounding is a vertical profile of the atmosphere measured by a weather balloon: temperature, humidity, pressure, and wind from the ground to above the jet stream. Balloons launch worldwide at 00Z and 12Z. Plotted on a Skew-T chart, one balloon tells you whether storms can form, how strong they could get, and whether they might rotate.',
      applied:
        'Read the two traces first: temperature (amber) and dewpoint (green). Where they are close, the air is moist; where they spread apart, it is dry. Then check the numbers: CAPE is the fuel, CIN is the lid on the fuel tank, shear and helicity are the spin. A sounding is one column of air at one moment — conditions can change fast downstream and after sunrise.',
      technical:
        'WMO radiosonde (00Z/12Z nominal), mandatory + significant levels: pres (hPa), hght (m), tmpc/dwpc (°C), drct/sknt. Source: NWS RAOB network via the Iowa Environmental Mesonet raob.py archive. Indices here are computed locally: Bolton (1980) saturation vapor pressure and analytic LCL, moist-adiabatic parcel ascent conserving Bolton eq. 38 theta-e, virtual-temperature buoyancy integration, SHARPpy-form discrete storm-relative helicity with a Bunkers-style right-mover estimate.',
    },
    glossaryKeys: ['radiosonde', 'skew-t', 'parcel', 'instability'],
  },
  {
    id: 'sounding.cape',
    matchLabel: 'CAPE (storm fuel)',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'J/kg',
    thresholds: [
      { label: '<1000', meaning: 'Weak instability — storms struggle to sustain strong updrafts' },
      { label: '1000–2500', meaning: 'Moderate — plenty for severe storms with shear' },
      { label: '>2500', meaning: 'Strong — explosive updrafts possible if the cap breaks' },
    ],
    pullQuote: 'CAPE is the size of the fuel tank — how much energy a rising parcel can spend on the way up.',
    depths: {
      plain:
        'CAPE (Convective Available Potential Energy) measures how much buoyant energy a parcel of surface air gains as it rises through cooler surroundings. More CAPE means faster, stronger updrafts — the raw fuel for severe thunderstorms. It says nothing about whether storms will actually form.',
      applied:
        'Pair CAPE with CIN and a trigger: huge CAPE under a strong cap is a loaded but locked gun. In shear-rich environments, even 1000 J/kg supports supercells; in weak shear, high CAPE mostly means heavy rain and pulse severe. Watch how CAPE changes between the 00Z and 12Z balloons — daytime heating rebuilds it.',
      technical:
        'Surface-based CAPE: ∫ g·(Tv_parcel − Tv_env)/Tv_env dz from the LFC to the EL, parcel lifted dry-adiabatically to the Bolton (1980) analytic LCL then moist-adiabatically (conserved theta-e, Bolton eq. 38). Virtual-temperature corrected on both traces. Mixed-layer (ML) uses the mean lowest-100 hPa parcel; most-unstable (MU) takes the max theta-e parcel in the lowest 300 hPa.',
    },
    glossaryKeys: ['cape', 'parcel', 'instability', 'updraft'],
  },
  {
    id: 'sounding.cin',
    matchLabel: 'CIN (the cap)',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'J/kg',
    thresholds: [
      { label: '0 to −25', meaning: 'Nearly uncapped — storms fire easily with any trigger' },
      { label: '−25 to −100', meaning: 'Breakable — heating or a front can erode it by afternoon' },
      { label: '<−100', meaning: 'Strong cap — storms unlikely without a focused trigger' },
    ],
    pullQuote: 'CIN is the lid on the fuel tank — the energy a parcel must spend before the atmosphere lets it rise.',
    depths: {
      plain:
        'CIN (Convective Inhibition) measures the stable layer a surface parcel must push through before it can rise freely — usually a warm layer aloft left over from overnight. A big cap keeps storms from forming even when fuel is abundant; once it breaks, storms can explode.',
      applied:
        'Forecast busts usually trace to the cap: models often erode CIN too fast or too slow. Compare the morning (12Z) balloon with afternoon expectations — solar heating of a moist boundary layer chips away at CIN. Storms firing into strong CIN tend to be elevated, producing hail rather than tornadoes.',
      technical:
        'Surface-based CIN: ∫ g·(Tv_parcel − Tv_env)/Tv_env dz over layers where buoyancy is negative between the surface and the LFC (reported ≤ 0 J/kg). Same parcel as SBCAPE. Sensitive to the lowest ~50 hPa of the sounding — a 1 °C dewpoint error near the ground moves CIN by tens of J/kg.',
    },
    glossaryKeys: ['convective inhibition', 'cap', 'parcel', 'trigger'],
  },
  {
    id: 'sounding.lcl',
    matchLabel: 'LCL (cloud base)',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'm AGL',
    thresholds: [
      { label: '<1000 m', meaning: 'Low cloud bases — favors tornadoes if storms form' },
      { label: '1000–2000 m', meaning: 'Typical severe-weather range' },
      { label: '>2000 m', meaning: 'High bases — outflow/dust storms more likely than tornadoes' },
    ],
    pullQuote: 'The LCL is where invisible water vapor becomes visible cloud — the ceiling of the boundary layer.',
    depths: {
      plain:
        'The Lifting Condensation Level is the height where rising air cools enough for its water vapor to condense — in plain terms, cloud base. Lower cloud bases mean the storm’s inflow stays warm and moist, which matters for tornado potential.',
      applied:
        'Low LCLs (under ~1000 m) are a classic tornado-environment ingredient: they signal a moist boundary layer and put the storm’s stretching zone close to the ground. High LCLs in dry air favor downburst winds and blowing dust instead.',
      technical:
        'Bolton (1980) analytic LCL from surface T/Td, lifted along the dry adiabat. Height reported AGL from the sounding’s surface height. The Td−T spread at the surface is a quick proxy: every ~8 °C of spread ≈ 1 km of LCL height.',
    },
    glossaryKeys: ['lifting condensation level', 'cloud base', 'parcel'],
  },
  {
    id: 'sounding.lfc',
    matchLabel: 'LFC (level of free convection)',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'm AGL',
    thresholds: [
      { label: 'Close to LCL', meaning: 'Little cap — parcels accelerate almost immediately' },
      { label: 'Well above LCL', meaning: 'Capped — needs heating or a trigger to reach' },
    ],
    pullQuote: 'The LFC is the altitude where a rising parcel stops fighting the atmosphere and starts racing through it.',
    depths: {
      plain:
        'The Level of Free Convection is where a rising parcel finally becomes warmer than its surroundings and accelerates upward on its own. Below it, the parcel needs a push — surface heating, a front, or terrain. Above it, convection is self-sustaining.',
      applied:
        'A low LFC near the LCL means storms can tap their fuel early and easily. When no LFC exists on the sounding, the cap won the day at that location — check whether later heating or a boundary can create one.',
      technical:
        'First height above the LCL where virtual-temperature buoyancy of the surface-based parcel turns positive (25 hPa integration grid). Absent when the parcel never positively buoyant — the sounding then reports SBCAPE ≈ 0 with deep CIN.',
    },
    glossaryKeys: ['level of free convection', 'parcel', 'instability'],
  },
  {
    id: 'sounding.el',
    matchLabel: 'EL (equilibrium level)',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'm AGL',
    thresholds: [
      { label: '>10 km', meaning: 'Tall storms — room for strong updrafts and large hail growth' },
      { label: '6–10 km', meaning: 'Typical thunderstorm tops' },
      { label: '<6 km', meaning: 'Low-topped convection — limited severe potential' },
    ],
    pullQuote: 'The EL is where the updraft runs out of fuel — the ceiling every thunderstorm is trying to reach.',
    depths: {
      plain:
        'The Equilibrium Level is the height where a rising parcel cools back to the temperature of its surroundings and stops accelerating — effectively the storm’s top, near the tropopause. The deeper the layer between the LFC and EL, the more energy the storm can spend.',
      applied:
        'High ELs with big CAPE mean tall, powerful updrafts — the kind that grow giant hail and breach into the stratosphere as overshooting tops. Low ELs cap storm growth; low-topped storms can still spin up tornadoes but rarely produce big hail.',
      technical:
        'Highest level where the surface-based parcel’s virtual-temperature buoyancy is positive; storm top and anvil spread out just above. CAPE is the buoyancy integral between LFC and EL, so EL − LFC depth sets the geometry of the positive area on the Skew-T.',
    },
    glossaryKeys: ['equilibrium level', 'tropopause', 'updraft'],
  },
  {
    id: 'sounding.srh',
    matchLabel: 'Storm-relative helicity (spin)',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: 'm²/s²',
    thresholds: [
      { label: '<75', meaning: 'Little low-level spin — rotating storms unlikely' },
      { label: '75–150', meaning: 'Some spin — supercells possible with other ingredients' },
      { label: '>150', meaning: 'Strong streamwise spin — tornado potential rising fast' },
    ],
    pullQuote: 'Helicity measures how much the lowest few kilometers of wind want to corkscrew into a storm.',
    depths: {
      plain:
        'Storm-relative helicity (SRH) measures how strongly the wind twists with height relative to a moving storm — the ingredient that lets an updraft start rotating. High 0–1 km SRH near the ground is tightly linked to tornado potential.',
      applied:
        'Read 0–1 km SRH for tornadoes and 0–3 km for supercells generally. Values climb fast near warm fronts and in the evening as the low-level jet strengthens — an ordinary afternoon balloon can understate the spin storms will feel after dark.',
      technical:
        'SRH = Σ(u′₂·v′₁ − u′₁·v′₂) over native wind levels with storm-relative winds (SHARPpy discrete form), storm motion from a Bunkers-style right-mover estimate (0–6 km mean wind + 7.5 m/s deviant to the right of the 0–6 km shear). Validated in sign and magnitude against IEM sharppy srh_sfc_1km/3km totals.',
    },
    glossaryKeys: ['helicity', 'storm relative', 'veering', 'mesocyclone'],
  },
  {
    id: 'sounding.shear',
    matchLabel: 'Bulk shear (organization)',
    chapter: 6,
    chapterTitle: CHAPTER_TITLES[6],
    units: 'kt',
    thresholds: [
      { label: '<20 kt', meaning: 'Weak — pulse storms, short-lived and disorganized' },
      { label: '20–40 kt', meaning: 'Multicells and supercells can organize' },
      { label: '>40 kt', meaning: 'Strong — long-lived supercells and lines' },
    ],
    pullQuote: 'Shear is the difference between a storm that rains itself out in twenty minutes and one that hunts for hours.',
    depths: {
      plain:
        'Bulk shear is how much the wind strengthens or turns between the ground and a given height — 0–6 km is the classic “deep-layer” number. Shear tilts and organizes updrafts so downdrafts don’t smother them, which is why sheared storms live longer and hit harder.',
      applied:
        'Under ~20 kt of 0–6 km shear, expect pulse storms with brief downbursts. From 20–40 kt, supercells become possible; beyond 40 kt storms organize into long-lived supercells or lines. Balance matters: extreme shear with tiny CAPE still starves the storm.',
      technical:
        'Vector difference between the interpolated wind at 6 km (or 1 km) AGL and the lowest wind level, magnitude in knots. 0–1 km shear tracks gust potential and near-ground rotation; 0–6 km shear is the supercell-organization benchmark (≈ effective bulk shear proxy here).',
    },
    glossaryKeys: ['wind shear', 'bulk shear', 'supercell'],
  },
  {
    id: 'sounding.pwat',
    matchLabel: 'Precipitable water (moisture)',
    chapter: 4,
    chapterTitle: CHAPTER_TITLES[4],
    units: 'mm',
    thresholds: [
      { label: '<15 mm', meaning: 'Dry column — fire-weather or high-based storm concerns' },
      { label: '15–35 mm', meaning: 'Typical midlatitude severe-weather range' },
      { label: '>35 mm', meaning: 'Juiced — heavy-rain and flash-flood potential' },
    ],
    pullQuote: 'PWAT condenses the whole column’s moisture into one puddle depth — how much rain the air is carrying.',
    depths: {
      plain:
        'Precipitable water is the depth of water you would get if all the vapor above the balloon condensed and fell — usually a few centimeters. High values mean storms can produce torrential rain; low values mean dry air that can kill updrafts.',
      applied:
        'PWAT above ~35 mm with slow storm motion is the flash-flood recipe, especially in repeated “training” storms. In severe setups, moderate PWAT with dry mid-levels favors damaging winds as downdrafts evaporate and accelerate.',
      technical:
        'PWAT = Σ w̄·Δp/g over layers with valid dewpoints (mixing ratio w in kg/kg, Δp in Pa) — kg/m² ≡ mm. Sounding-based point measurement; satellite/GPS PW fills the gaps between 00Z/12Z balloons.',
    },
    glossaryKeys: ['precipitable water', 'mixing ratio', 'flash flooding'],
  },
];

const byId = new Map(EXPLAIN_HOOKS.map((h) => [h.id, h]));

export function getExplainHook(id: string): ExplainHook | undefined {
  return byId.get(id);
}

// --------------------------------------------------------- map-product utils

// Hook-id prefixes that identify Live-map products. For these contexts the
// Explain drawer renders the technical depth only — no reading-level tabs and
// no coursework cross-links (map tools stay independent of the textbook).
export const MAP_PRODUCT_PREFIXES = ['alert.', 'outlook.', 'radar.', 'probsevere.', 'meso.', 'watch.', 'mcd.', 'sounding.', 'lsr.'] as const;

export function isMapProductHook(id: string): boolean {
  return MAP_PRODUCT_PREFIXES.some((p) => id.startsWith(p));
}

/** Registry alert event names, e.g. 'Flash Flood Warning'. */
export function alertEventNames(): string[] {
  return EXPLAIN_HOOKS.filter((h) => h.id.startsWith('alert.')).map((h) => h.id.slice('alert.'.length));
}

/**
 * Case-insensitive exact match of a raw event string against the registry's
 * alert hooks. Returns the canonical (title-case) event name or null.
 */
export function matchAlertEvent(raw: string): string | null {
  const norm = raw.trim().toLowerCase();
  if (!norm) return null;
  for (const name of alertEventNames()) {
    if (name.toLowerCase() === norm) return name;
  }
  return null;
}

/** "FLASH FLOOD WARNING" → "Flash Flood Warning"; leaves mixed-case input alone. */
export function titleCaseEvent(raw: string): string {
  const t = raw.trim();
  if (t === t.toUpperCase()) {
    return t.toLowerCase().replace(/(^|[\s(/-])(\w)/g, (_m, sep: string, c: string) => sep + c.toUpperCase());
  }
  return t;
}

/**
 * Extract the alert event from a drawer's context label. Callers format it as
 * "FLASH FLOOD WARNING · NWS Tulsa" (event upper-cased before the first " · ").
 */
export function alertEventFromContextLabel(label?: string): string | null {
  if (!label) return null;
  const head = label.split('·')[0]?.trim() ?? '';
  if (!head) return null;
  return matchAlertEvent(head) ?? titleCaseEvent(head);
}

export type AlertFallbackFields = {
  severity?: string | null;
  areaDesc?: string | null;
  description?: string | null;
  expires?: string | null;
};

/**
 * Resolve the explain hook for an NWS alert from the alert's ACTUAL event
 * string. Registry entries win; unknown events get a generic-but-accurate
 * technical hook derived only from this alert's own fields — never another
 * event's copy (v10.4: a Flash Flood Warning must never render Severe
 * Thunderstorm Warning content).
 */
export function resolveAlertHook(event: string, fields: AlertFallbackFields = {}): ExplainHook {
  const canonical = matchAlertEvent(event);
  if (canonical) {
    const curated = byId.get(`alert.${canonical}`);
    if (curated) return curated;
  }
  const direct = byId.get(`alert.${event}`);
  if (direct) return direct;

  const name = titleCaseEvent(event) || 'Weather Alert';
  const desc = (fields.description ?? '').replace(/\s+/g, ' ').trim();
  const excerpt = desc.length > 300 ? `${desc.slice(0, 300).trimEnd()}…` : desc;
  const facts: string[] = [`NWS alert product. Properties: event="${name}"`];
  if (fields.severity) facts.push(`severity=${fields.severity}`);
  if (fields.expires) facts.push(`expires=${fields.expires}`);
  const technical =
    `${facts.join(', ')}.` +
    (fields.areaDesc ? ` Area: ${fields.areaDesc}.` : '') +
    (excerpt ? ` Product text excerpt: "${excerpt}".` : '') +
    ' No curated technical entry exists for this event; the facts above are taken verbatim from this alert’s own fields.';

  return {
    id: `alert.${name}`,
    matchLabel: name,
    chapter: 13,
    chapterTitle: CHAPTER_TITLES[13],
    pullQuote: '',
    depths: {
      plain:
        `${name} is in effect${fields.areaDesc ? ` for ${fields.areaDesc}` : ''}. ` +
        (excerpt || 'Read the full alert text for what is happening and what to do.'),
      applied:
        'Follow the instructions in the alert text above — they are written by the issuing NWS office for this specific event.' +
        (fields.expires ? ` The alert expires at ${fields.expires}.` : ''),
      technical,
    },
  };
}

// Resolve a ProbSevere property name (case-insensitive) to its field hook:
// 'MLCAPE' → 'probsevere.mlcape', 'ProbTor' → 'probsevere.probtor'.
export function getFieldHook(field: string): ExplainHook | undefined {
  return byId.get(`probsevere.${field.toLowerCase()}`);
}
