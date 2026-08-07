
/* Inside a Supercell — all behavior. Vanilla JS, IIFE modules. */
/* 1. util */
const $  = (s, c=document) => c.querySelector(s);
const $$ = (s, c=document) => [...c.querySelectorAll(s)];
const clamp = (v,a,b) => Math.min(b, Math.max(a, v));
const lerp  = (a,b,t) => a + (b-a)*t;
const mqReduce = matchMedia('(prefers-reduced-motion: reduce)');
/* true only if no OS preference and no manual override */
const motionOK = () => document.documentElement.dataset.motion !== 'reduced' && !mqReduce.matches;
/* 1b. persistence core (N17): one versioned localStorage key, fault-tolerant (private-mode safe) */
const SC1_KEY = 'sc1:v1';
const sc1 = (() => {
  let mem = {};
  try { mem = JSON.parse(localStorage.getItem(SC1_KEY) || '{}') || {}; } catch(_) { mem = {}; }
  let t = null;
  const flush = () => { try { localStorage.setItem(SC1_KEY, JSON.stringify(mem)); } catch(_) {} };
  return {
    get: (k, d) => (k in mem ? mem[k] : d),
    set: (k, v) => { mem[k] = v; clearTimeout(t); t = setTimeout(flush, 200); },
    del: (k) => { delete mem[k]; clearTimeout(t); t = setTimeout(flush, 200); },
    clear: () => { mem = {}; try { localStorage.removeItem(SC1_KEY); } catch(_) {} },
    flush
  };
})();
addEventListener('beforeunload', () => sc1.flush());
document.addEventListener('visibilitychange', () => { if (document.hidden) sc1.flush(); });
/* 2. progress bar (passive scroll + rAF) */
(() => {
  const bar = $('.progress'); let ticking = false;
  const update = () => {
    ticking = false;
    const max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = `scaleX(${max > 0 ? clamp(scrollY / max, 0, 1) : 0})`;
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, {passive:true});
  update();
})();
/* 2b. F1-D4: same-page anchor jumps — smooth only for short hops (<1500px) when motion
   is allowed; long jumps and reduced motion stay instant (no global CSS smooth, so
   fragment landings on page load are never a multi-second crawl) */
(() => {
  document.addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href^="#"]'); if (!a) return;
    const raw = a.getAttribute('href'); if (raw.length < 2) return;
    const t = document.getElementById(raw.slice(1)); if (!t) return;
    if (!motionOK() || Math.abs(t.getBoundingClientRect().top) >= 1500) return; // default: instant jump
    e.preventDefault();
    t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.pushState(null, '', raw);
  });
})();
/* 4. mobile TOC drawer (focus trap, Esc, scrim) */
(() => {
  const drawer = $('#drawer'), scrim = $('#drawer-scrim'), openBtn = $('#drawer-open'), closeBtn = $('#drawer-close');
  if (!drawer) return;
  // Clone the desktop TOC into the drawer
  drawer.inert = true; // keep the closed drawer out of the tab order
  let lastFocus = null;
  const focusables = () => $$('a[href], button', drawer).filter(el => !el.disabled);
  const open = () => {
    lastFocus = document.activeElement;
    drawer.classList.add('open'); scrim.classList.add('open');
    drawer.inert = false;
    openBtn.setAttribute('aria-expanded','true');
    const f = focusables(); if (f[0]) f[0].focus();
    document.addEventListener('keydown', onKey);
  };
  const close = () => {
    drawer.classList.remove('open'); scrim.classList.remove('open');
    openBtn.setAttribute('aria-expanded','false');
    document.removeEventListener('keydown', onKey);
    // move focus out before the drawer becomes inert, so it never strands inside
    const back = (lastFocus && !drawer.contains(lastFocus)) ? lastFocus : openBtn;
    if (drawer.contains(document.activeElement) || lastFocus) back.focus();
    drawer.inert = true;
  };
  window.sc1CloseDrawer = close;   // lets dialogs (reset progress) close an open drawer first
  const onKey = (e) => {
    if (e.key === 'Escape') return close();
    if (e.key !== 'Tab') return;
    const f = focusables(); if (!f.length) return;
    const first = f[0], last = f[f.length-1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  openBtn.setAttribute('aria-expanded','false');
  openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  scrim.addEventListener('click', close);
  // close on selection — any link (same-page anchor here, page link in the multi-page build)
  drawer.addEventListener('click', e => { if (e.target.closest('a[href]')) close(); });
})();
/* 5. entrance reveals */
(() => {
  const els = $$('.rv');
  els.forEach((el, i) => el.style.setProperty('--d', `${(i % 4) * 40}ms`));
  const io = new IntersectionObserver(entries => {
    entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in-view'); io.unobserve(e.target); } });
  }, {threshold:0.15});
  els.forEach(el => io.observe(el));
})();
/* 6. accordions (delegation, hidden-attr management) */
(() => {
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-accordion] .acc-btn'); if (!btn) return;
    const panel = document.getElementById(btn.getAttribute('aria-controls')); if (!panel) return;
    const open = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', String(!open));
    panel.hidden = open; // hidden attr keeps collapsed content out of tab order
  });
})();
/* 7. step-by-step reveal blocks (P5) */
(() => {
  $$('[data-steps]').forEach(box => {
    const steps = $$('[data-step]', box);
    const next = $('[data-steps-next]', box), all = $('[data-steps-all]', box);
    let i = steps.findIndex(s => s.hidden); if (i < 0) i = steps.length; // first hidden step
    if (i >= steps.length) { next.disabled = true; next.textContent = 'All steps shown'; }
    const refresh = () => { if (i >= steps.length) { next.disabled = true; next.textContent = 'All steps shown'; } };
    next.addEventListener('click', () => { if (i < steps.length) { steps[i].hidden = false; i++; refresh(); } });
    all.addEventListener('click', () => { steps.forEach(s => s.hidden = false); i = steps.length; refresh(); });
  });
})();
/* 8. quizzes (delegation, radiogroup, instant feedback) */
(() => {
  document.addEventListener('click', e => {
    const opt = e.target.closest('.quiz .opt'); if (!opt) return;
    const quiz = opt.closest('.quiz'); if (quiz.classList.contains('answered')) return;
    const opts = $$('.opt', quiz);
    const correct = opt.dataset.correct === 'true';
    quiz.classList.add('answered','revealed');
    opts.forEach(o => {
      o.disabled = true;
      o.setAttribute('aria-checked', String(o === opt));
      if (o.dataset.correct === 'true') { o.classList.add('is-correct'); $('.mark', o).textContent = '✓'; }
    });
    if (!correct) { opt.classList.add('is-wrong'); $('.mark', opt).textContent = '✗'; }
    const verdict = $('.verdict', quiz);
    verdict.textContent = correct ? 'Correct.' : 'Not quite.';
    verdict.classList.add(correct ? 'ok' : 'no');
    if (!correct) $('.try-again', quiz).hidden = false;
  });
  document.addEventListener('click', e => {
    const ta = e.target.closest('.quiz .try-again'); if (!ta) return;
    const quiz = ta.closest('.quiz');
    quiz.classList.remove('answered','revealed');
    $$('.opt', quiz).forEach(o => { o.disabled = false; o.setAttribute('aria-checked','false'); o.classList.remove('is-correct','is-wrong'); $('.mark', o).textContent = ''; });
    $('.verdict', quiz).textContent = ''; ta.hidden = true;
  });
})();
/* 9. back-to-top + footer reduce-motion toggle */
(() => {
  const btn = $('#to-top');
  let tick = false;
  addEventListener('scroll', () => {
    if (tick) return; tick = true;
    requestAnimationFrame(() => { tick = false; btn.classList.toggle('show', scrollY > innerHeight * 2); });
  }, {passive:true});
  btn.addEventListener('click', () => scrollTo({top:0, behavior: motionOK() ? 'smooth' : 'auto'}));
  // F1-D3/F1-D6: wire every reduce-motion switch (sidebar + drawer copies), keep them
  // in sync, and persist the choice in sc1:v1 — OS prefers-reduced-motion still wins.
  const mts = [$('#motion-toggle'), $('#motion-toggle-d')].filter(Boolean);
  if (mts.length) {
    const applyMotion = (reduced, save) => {
      document.documentElement.dataset.motion = reduced ? 'reduced' : 'auto';
      mts.forEach(b => b.setAttribute('aria-checked', String(reduced)));
      $$('.radar-stage svg').forEach(s => { // SMIL ignores CSS, pause/unpause it too
        if (reduced) s.pauseAnimations(); else s.unpauseAnimations();
      });
      if (save) sc1.set('motion', reduced ? 'reduced' : 'auto');
    };
    mts.forEach(b => b.addEventListener('click', () => applyMotion(document.documentElement.dataset.motion !== 'reduced', true)));
    if (mqReduce.matches) { // OS preference wins: the manual toggle can never enable motion
      mts.forEach(b => {
        b.setAttribute('aria-checked','true');
        b.disabled = true;
        b.title = 'Reduced motion is enforced by your OS setting (prefers-reduced-motion)';
      });
      mts[0].insertAdjacentHTML('afterend', '<div class="motion-note">Reduced motion is enforced by your OS setting, so this toggle is disabled.</div>');
    } else if (document.documentElement.dataset.motion === 'reduced' || sc1.get('motion', 'auto') === 'reduced') {
      applyMotion(true, false);   // restore the persisted choice (head script may have set it already)
    }
  }
})();
/* 10. §5.1 rear-flank motion rotator */
(() => {
  const asm = $('#rf-assembly'), arrow = $('#rf-motion'), lbl = $('#rf-motion-lbl');
  if (!asm) return;
  const NAMES = {0:'north', 45:'northeast', 90:'east', 135:'southeast'};
  $$('[data-rf-motion]').forEach(btn => btn.addEventListener('click', () => {
    const h = +btn.dataset.rfMotion;             // compass heading, drawn assembly faces EAST (90)
    asm.setAttribute('transform', `rotate(${h - 90} 240 240)`);
    const rad = h * Math.PI / 180;
    const x2 = 240 + 190 * Math.sin(rad), y2 = 240 - 190 * Math.cos(rad);
    const line = $('line', arrow);
    line.setAttribute('x2', x2.toFixed(1)); line.setAttribute('y2', y2.toFixed(1));
    lbl.textContent = `storm motion: ${NAMES[h]}`;
    $$('[data-rf-motion]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
  }));
})();
/* 11. §2.1 inflow/balanced/outflow toggle (tablist) */
(() => {
  const root = $('#flow-diagram'); if (!root) return;
  const tabs = $$('[role="tab"]', root);
  const states = $$('.flow-state', root);
  const needle = $('#flow-needle'), badge = $('#flow-badge'), panel = $('#flow-panel');
  const TEXT = {
    inflow: '<strong>Inflow-dominant.</strong> The updraft ingests undisturbed warm air faster than cold air spreads beneath it — surface-based and healthy. But with almost no outflow, there may be too little near-surface circulation to tighten into a tornado: a beautiful, striated, <em>non-tornadic</em> beast.',
    balanced: '<strong>Balanced — the Goldilocks state.</strong> Enough outflow to build rotation-rich boundaries and focus convergence near the surface, but not so much (or so cold) that the circulation is cut off from warm fuel. Tornadoes are favored here (§5.4).',
    outflow: '<strong>Outflow-dominant.</strong> Dense, rain-cooled air spreads faster than the updraft can process it. The gust front races out from under the storm, the updraft is undercut and elevated off its warm footing, and the low-level circulation is displaced from the mesocyclone&rsquo;s dynamic lifting — tornadogenesis fails or the tornado occludes.'
  };
  const NEEDLE = {inflow:'12%', balanced:'50%', outflow:'88%'};
  const select = (state, focus=false) => {
    tabs.forEach(t => {
      const on = t.dataset.state === state;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    states.forEach(g => g.classList.toggle('off', g.dataset.state !== state));
    needle.style.left = NEEDLE[state];
    badge.classList.toggle('on', state === 'balanced');
    panel.innerHTML = TEXT[state];
    panel.setAttribute('aria-labelledby', `tab-${state}`);
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t.dataset.state));
    t.addEventListener('keydown', e => { // standard tablist arrow-key pattern
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const n = (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      select(tabs[n].dataset.state, true);
    });
  });
  $('[data-reset]', root).addEventListener('click', () => select('balanced'));
  select('balanced');
})();
/* 12. §6.2 tilting & stretching stepper */
(() => {
  const root = $('#ts-diagram'); if (!root) return;
  const svg = $('.ts-stage', root), readout = $('.ts-readout', root), dotsBox = $('.stepper-dots', root);
  const prev = $('[data-ts="prev"]', root), next = $('[data-ts="next"]', root), play = $('[data-ts="play"]', root);
  const STEPS = [
    {t:'Shear exists', d:'Wind changing with height <em>is</em> horizontal vorticity: invisible horizontal &ldquo;rolls&rdquo; of spin — vortex tubes lying on their side, perpendicular to the shear vector. In this side view their axes point straight into the page (the crossed circles, &otimes;) — never parallel to the wind arrows.'},
    {t:'Updraft arrives', d:'A buoyant column of air rises into the rolls. Nothing has rotated yet — the spin is still lying flat.'},
    {t:'Tilting', d:'The updraft advects the vortex lines upward in its middle, bowing each out-of-page tube into an inverted-U over the column — two vertical legs of opposite sign: lines point up the cyclonic leg and down the anticyclonic leg. <strong>Tilting orients; it does not amplify.</strong>'},
    {t:'Stretching', d:'Air converging into the accelerating updraft stretches the vertical vortex tube like taffy. Its radius shrinks and conservation of angular momentum spins it up — halve the radius, quadruple the spin. <strong>Stretching magnifies; it creates nothing.</strong>'},
    {t:'Mesocyclone', d:'The result: a persistent, deep, rotating updraft — the mesocyclone of §1.1. Its rotation-driven low pressure now reinforces the updraft and drives storm splitting into a right-mover and a left-mover.'}
  ];
  let step = 1, timer = null;
  const dots = STEPS.map((s, i) => {
    const b = document.createElement('button');
    b.textContent = i + 1; b.setAttribute('aria-label', `Step ${i+1} of 5: ${s.t}`);
    b.addEventListener('click', () => { stop(); show(i + 1); });
    dotsBox.appendChild(b); return b;
  });
  const show = (n) => {
    step = clamp(n, 1, 5);
    svg.dataset.step = step;
    dots.forEach((d, i) => { i + 1 === step ? d.setAttribute('aria-current','step') : d.removeAttribute('aria-current'); });
    readout.innerHTML = `<span class="ts-step-no">Step ${step} of 5</span><h5>${STEPS[step-1].t}</h5><p>${STEPS[step-1].d}</p>`;
    prev.disabled = step === 1; next.disabled = step === 5;
  };
  const stop = () => { if (timer) { clearInterval(timer); timer = null; play.innerHTML = '&#9654; Play'; play.setAttribute('aria-pressed','false'); } };
  const start = () => {
    if (!motionOK()) return; // reduced motion: static frames, buttons only
    timer = setInterval(() => { if (step >= 5) return stop(); show(step + 1); }, 3500);
    play.innerHTML = '&#10073;&#10073; Pause'; play.setAttribute('aria-pressed','true');
  };
  next.addEventListener('click', () => { stop(); show(step + 1); });
  prev.addEventListener('click', () => { stop(); show(step - 1); });
  play.addEventListener('click', () => timer ? stop() : start());
  $('[data-reset]', root).addEventListener('click', () => { stop(); show(1); });
  // Autoplay guards: pause when tab hidden or diagram off-screen
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) stop(); }), {threshold:0.1}).observe(root);
  if (!motionOK()) play.style.display = 'none';
  show(1);
})();
/* 13. §5.4 cold-pool strength slider (lerp 3 keyframes) */
(() => {
  const root = $('#cp-diagram'); if (!root) return;
  const slider = $('#cp-slider'), pool = $('#cp-pool'), gf = $('#cp-gf'), gfLbl = $('#cp-gf-lbl'),
        updraft = $('#cp-updraft'), circ = $('#cp-circ'), circLbl = $('#cp-circ-lbl'),
        badge = $('#cp-badge'), readout = $('#cp-readout');
  // keyframe states at slider 0 / 50 / 100
  const K = [
    {poolRx:110, poolRy:80,  poolOp:.08, gfDx:0,   upTilt:0,   upScale:1,   circX:300, circY:262},
    {poolRx:150, poolRy:110, poolOp:.14, gfDx:110, upTilt:0,   upScale:1,   circX:386, circY:262},
    {poolRx:225, poolRy:150, poolOp:.30, gfDx:290, upTilt:-18, upScale:.72, circX:520, circY:268}
  ];
  const TEXT = [
    '<strong>Too weak / too warm.</strong> The boundary generates too little baroclinic horizontal vorticity, and near-surface convergence is too weakly organized — there is not enough near-ground circulation for the updraft to stretch into a tornado.',
    '<strong>Just right.</strong> Cold enough to manufacture near-ground spin along the boundary, warm enough to surrender it — parcels can still be lifted by the mesocyclone&rsquo;s dynamic suction and stretched — and slow enough to stay aligned beneath the updraft. <em>Necessary, but not sufficient.</em>',
    '<strong>Too strong / too cold.</strong> The outflow is so negatively buoyant it resists being lifted — it carries spin but cannot rise to be stretched. The surging gust front displaces the surface circulation out from under the mesocyclone&rsquo;s dynamic lifting.'
  ];
  const render = () => {
    const v = +slider.value;
    const seg = v <= 50 ? 0 : 1, t = v <= 50 ? v / 50 : (v - 50) / 50;
    const A = K[seg], B = K[seg + 1], L = (k) => lerp(A[k], B[k], t);
    pool.setAttribute('rx', L('poolRx').toFixed(0)); pool.setAttribute('ry', L('poolRy').toFixed(0));
    pool.setAttribute('opacity', L('poolOp').toFixed(2));
    const dx = L('gfDx');
    gf.setAttribute('transform', `translate(${dx.toFixed(0)} 0)`);
    gfLbl.setAttribute('transform', `translate(${dx.toFixed(0)} 0)`);
    updraft.style.transformBox = 'fill-box'; updraft.style.transformOrigin = 'center';
    updraft.style.transform = `rotate(${L('upTilt').toFixed(1)}deg) scale(${L('upScale').toFixed(2)})`;
    circ.setAttribute('cx', L('circX').toFixed(0)); circ.setAttribute('cy', L('circY').toFixed(0));
    circLbl.setAttribute('x', L('circX').toFixed(0));
    const zone = v < 33 ? 0 : v <= 66 ? 1 : 2;
    badge.classList.toggle('on', zone === 1);
    if (readout.dataset.zone !== String(zone)) { readout.dataset.zone = zone; readout.innerHTML = TEXT[zone]; }
  };
  slider.addEventListener('input', render);
  $('[data-reset]', root).addEventListener('click', () => { slider.value = 50; render(); });
  render();
})();


/* 14. supercell cross-section (i) — built once, mounted twice */
(() => {
  const HOTSPOTS = [
    {key:'updraft', label:'Updraft', x:512, y:255, href:'ch02.html#airflow',
     gloss:'The storm&rsquo;s rising core: warm, moist inflow accelerated upward by buoyancy and by the mesocyclone&rsquo;s rotation-induced low pressure. Cores of 50&ndash;70 m/s (buoyancy accelerations above ~1 m/s&sup2;) can punch the tropopause — and suspend baseball hail aloft for tens of minutes.'},
    {key:'meso', label:'Mesocyclone', x:578, y:300, href:'ch01.html#what-is',
     gloss:'A persistent, deep region of rotation within the updraft, typically ~2&ndash;10 km across — the defining feature of a supercell. It is not a tornado, and most never produce one.'},
    {key:'rfd', label:'Rear-flank downdraft (RFD)', x:385, y:385, href:'ch05.html#rfd-wrap',
     gloss:'Sinking air wrapping in behind the updraft — driven partly by precipitation, partly by rotation-induced pressure forces. It carries spin that can feed the tornado&hellip; or choke it.'},
    {key:'ffd', label:'Precipitation core / FFD', x:740, y:300, href:'ch02.html#airflow',
     gloss:'Heavy rain and hail falling ahead of the updraft. The forward-flank downdraft is dragged down and cooled by all that water — and shear keeps it separated from the updraft. The FFD boundary also enhances low-level shear and can focus tornadogenesis — and its boundary family can host a streamwise vorticity current (&sect;7.3 — toggle the SVC layer).'},
    {key:'anvil', label:'Anvil &amp; overshooting top', x:668, y:128, href:'ch02.html#airflow',
     gloss:'Updraft air exiting aloft spreads as the anvil, blown downshear. The 50&ndash;70 m/s core overshoots the tropopause by inertia before settling back — a <em>persistent</em> overshooting top is the most reliable real-time indicator of an intense, sustained updraft.'},
    {key:'gust', label:'Gust front &amp; cold pool', x:298, y:468, href:'ch05.html#cold-pools',
     gloss:'The leading edge of the rain-cooled cold pool spreading at the surface. It can lift warm air into brand-new storms — or undercut this one&rsquo;s fuel supply.'}
  ];
  const LAYER_OF = {updraft:'lyr-updraft', meso:'lyr-meso', rfd:'lyr-rfd', ffd:'lyr-ffd', anvil:'lyr-anvil', gust:'lyr-gust'};
  /* SVG template; P = id namespace prefix (avoids instance collisions) */
  const svgFor = (P, summary) => `
  <svg viewBox="0 0 960 540" role="img" aria-labelledby="${P}-t ${P}-d">
    <title id="${P}-t">Supercell cross-section</title>
    <desc id="${P}-d">Side view of a supercell: warm inflow rises through a leaning updraft, exits as an anvil aloft; precipitation falls ahead of the updraft; the rear-flank downdraft wraps in behind; a dashed amber ring marks the mesocyclone; a gust front spreads at the surface.</desc>
    <defs>
      <linearGradient id="${P}-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#060A14"/><stop offset="60%" stop-color="#0A101D"/><stop offset="100%" stop-color="#101B30"/>
      </linearGradient>
      <linearGradient id="${P}-warm" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0%" stop-color="#F59E0B" stop-opacity=".42"/><stop offset="100%" stop-color="#F97316" stop-opacity=".12"/>
      </linearGradient>
      <pattern id="${P}-stip" width="14" height="14" patternUnits="userSpaceOnUse">
        <circle cx="3" cy="3" r="1.7" fill="#60A5FA" opacity=".55"/><circle cx="10" cy="10" r="1.3" fill="#60A5FA" opacity=".4"/>
      </pattern>
      <marker id="${P}-ahw" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#F59E0B"/></marker>
      <marker id="${P}-ahc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#60A5FA"/></marker>
    </defs>
    <g class="layer lyr-sky"><rect width="960" height="540" fill="url(#${P}-sky)"/>
      <line x1="0" y1="490" x2="960" y2="490" stroke="#33455F" stroke-width="2"/>
      <line x1="60" y1="120" x2="900" y2="120" stroke="#64748E" stroke-width="1" stroke-dasharray="6 8" opacity=".5"/>
      <text x="96" y="112" font-size="11" fill="#7C8DB0">tropopause</text>
      <text x="40" y="522" font-size="12" fill="#7C8DB0">storm motion &#10230;</text>
    </g>
    <g class="layer lyr-anvil">
      <path d="M180 150 C180 118 260 105 360 104 L780 104 C860 104 890 118 890 136 C890 156 850 166 780 166 L320 166 C230 166 180 164 180 150 Z" fill="#243349" opacity=".85"/>
      <path d="M470 104 C470 78 486 68 505 68 C524 68 542 80 542 104 Z" fill="#243349"/>
      <text x="598" y="92" font-size="11" fill="#9AAAC2">anvil (blown downshear)</text>
      <text x="452" y="60" font-size="11" fill="#9AAAC2">overshooting top</text>
    </g>
    <g class="layer lyr-updraft">
      <path d="M468 490 C455 400 450 300 460 200 C465 158 472 138 480 120 L546 120 C556 158 562 200 564 240 C567 320 562 410 556 490 Z" fill="url(#${P}-warm)"/>
      <ellipse cx="548" cy="472" rx="34" ry="13" fill="#243349"/>
      <text x="586" y="476" font-size="11" fill="#9AAAC2">wall cloud</text>
      <path class="flow-arrow warm-arrow" marker-end="url(#${P}-ahw)" d="M872 468 C745 462 625 458 562 440 C542 420 530 380 526 332"/>
      <path class="flow-arrow warm-arrow" marker-end="url(#${P}-ahw)" d="M522 468 C514 380 507 280 500 180"/>
      <path class="flow-arrow warm-arrow" marker-end="url(#${P}-ahw)" d="M542 130 C624 122 730 118 828 120"/>
      <text x="800" y="505" font-size="11" fill="#F59E0B">warm, moist inflow</text>
    </g>
    <g class="layer lyr-ffd">
      <path d="M645 195 L822 195 L832 490 L632 490 Z" fill="url(#${P}-stip)"/>
      <path class="flow-arrow cold-arrow" marker-end="url(#${P}-ahc)" d="M692 205 C694 285 697 385 700 458"/>
      <path class="flow-arrow cold-arrow" marker-end="url(#${P}-ahc)" d="M772 205 C774 305 777 395 780 458"/>
      <text x="652" y="525" font-size="11" fill="#60A5FA">heavy rain + hail (FFD)</text>
    </g>
    <g class="layer lyr-rfd">
      <path class="flow-arrow cold-arrow" marker-end="url(#${P}-ahc)" d="M452 262 C418 302 384 352 356 422"/>
      <path class="flow-arrow cold-arrow" marker-end="url(#${P}-ahc)" d="M440 330 C416 380 398 420 390 454"/>
      <text x="250" y="350" font-size="11" fill="#60A5FA">RFD wraps in</text>
    </g>
    <g class="layer lyr-gust">
      <path d="M352 490 L196 490 L352 446 Z" fill="#60A5FA" opacity=".22"/>
      <line x1="352" y1="490" x2="352" y2="446" stroke="#60A5FA" stroke-width="2.5" stroke-dasharray="7 6"/>
      <circle cx="352" cy="443" r="4" fill="#60A5FA"/>
      <text x="180" y="525" font-size="11" fill="#60A5FA">cold pool · gust front</text>
    </g>
    <g class="layer lyr-meso">
      <ellipse cx="508" cy="300" rx="62" ry="88" fill="none" stroke="#F2A93B" stroke-width="2.5" stroke-dasharray="6 6"/>
    </g>
    <g class="layer lyr-svc">
      <path class="svc-tube" d="M812 452 C716 446 636 432 580 406 C556 395 542 382 534 364"/>
      <line x1="706" y1="430" x2="702" y2="443" stroke="#34D399" stroke-width=".9" opacity=".6"/>
      <text x="948" y="424" text-anchor="end" font-size="11" fill="#34D399" style="paint-order:stroke" stroke="#0B1526" stroke-width="3">SVC — spin tube on the FFD boundary (&sect;7.3)</text>
    </g>
    <path class="cs-trace" d="M872 468 C745 462 625 458 562 440 C542 420 530 380 526 332 C518 262 510 195 502 142 C560 128 700 120 828 120" fill="none" stroke="none"/>
    <circle class="cs-parcel" r="8" fill="#F2A93B" stroke="#0A101D" stroke-width="2" opacity="0"/>
    ${HOTSPOTS.map((h, i) => `
    <g class="hotspot" data-key="${h.key}" tabindex="0" role="button" aria-expanded="false" ${summary ? '' : `aria-controls="${P}-annot"`}
       aria-label="${h.label.replace(/&amp;/g,'and')}" transform="translate(${h.x} ${h.y})">
      <circle r="22" fill="transparent"/>
      ${summary ? '' : '<circle class="hs-ping" r="14"/>'}
      <circle class="hs-ring" r="14"/>
      <circle class="hs-core" r="10"/>
      ${summary ? `<text class="cs-hs-num" y="4">${i+1}</text>` : '<text class="hs-q" y="4.5">?</text>'}
    </g>`).join('')}
  </svg>`;
  $$('[data-crosssection]').forEach(root => {
    const P = root.dataset.crosssection;
    const summary = root.dataset.csMode === 'summary';
    const stage = $('.cs-stage', root);
    stage.innerHTML = svgFor(P, summary);
    const svg = $('svg', stage);
    if (summary) {
      // Summary mode: badges link to their chapters; build the legend beneath
      const legend = $('.cs-legend', root);
      legend.innerHTML = `<ol>${HOTSPOTS.map((h, i) =>
        `<li><a href="${h.href}"><span class="badge">${i+1}</span>${h.label}</a></li>`).join('')}</ol>`;
      $$('.hotspot', svg).forEach((g, i) => {
        const go = () => { location.href = HOTSPOTS[i].href; };
        g.addEventListener('click', go);
        g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      });
      return;
    }
    // Interactive mode: annotation card + trace toggle
    const readout = $('.cs-readout', root);
    const annot = document.createElement('div');
    annot.className = 'annot'; annot.id = `${P}-annot`;
    annot.setAttribute('role','region'); annot.setAttribute('aria-live','polite');
    annot.innerHTML = `<button class="annot-x" aria-label="Close annotation">&#10005;</button><h5></h5><p></p><a href="#"></a>`;
    stage.appendChild(annot);
    let pinned = null, hoverKey = null;
    const show = (key) => {
      const h = HOTSPOTS.find(x => x.key === key);
      svg.classList.add('focusing');
      $$('.layer', svg).forEach(l => l.classList.toggle('lit', l.classList.contains(LAYER_OF[key])));
      $('h5', annot).innerHTML = h.label;
      $('p', annot).innerHTML = h.gloss;
      const a = $('a', annot); a.setAttribute('href', h.href);
      a.textContent = 'Related: ' + ({'ch02.html#airflow':'§2.3','ch01.html#what-is':'§1.1','ch05.html#rfd-wrap':'§5.2','ch05.html#cold-pools':'§5.3'}[h.href] || '') + ' →';
      annot.classList.add('show');
      $$('.hotspot', svg).forEach(g => g.setAttribute('aria-expanded', String(g.dataset.key === key)));
      readout.textContent = $('h5', annot).textContent + ' — ' + $('p', annot).textContent;
    };
    const hide = () => {
      pinned = hoverKey = null;
      svg.classList.remove('focusing');
      annot.classList.remove('show');
      $$('.hotspot', svg).forEach(g => g.setAttribute('aria-expanded','false'));
    };
    $$('.hotspot', svg).forEach(g => {
      const key = g.dataset.key;
      g.addEventListener('click', () => { pinned === key ? hide() : (pinned = key, show(key)); });
      g.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pinned === key ? hide() : (pinned = key, show(key)); }
        if (e.key === 'Escape') hide();
      });
      g.addEventListener('mouseenter', () => { if (!pinned) { hoverKey = key; show(key); } });
      g.addEventListener('mouseleave', () => { if (!pinned && hoverKey === key) hide(); });
    });
    $('.annot-x', annot).addEventListener('click', hide);
    stage.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
    document.addEventListener('click', e => { if (pinned && !e.target.closest('.cs-stage')) hide(); });
    // Trace-the-air toggle: a single parcel rides the inflow→updraft→anvil path
    const controls = $('.cs-controls', root);
    const tBtn = document.createElement('button');
    tBtn.className = 'pill'; tBtn.setAttribute('role','switch'); tBtn.setAttribute('aria-checked','false');
    tBtn.innerHTML = '<span class="dot"></span>Trace the air';
    controls.appendChild(tBtn);
    const path = $('.cs-trace', svg), dot = $('.cs-parcel', svg);
    const LEN = path.getTotalLength();
    let raf = null, t0 = 0;
    const place = (frac) => { const pt = path.getPointAtLength(frac * LEN); dot.setAttribute('cx', pt.x); dot.setAttribute('cy', pt.y); };
    const loop = (ts) => {
      if (!raf) return;
      if (!t0) t0 = ts;
      place(((ts - t0) / 6000) % 1);
      raf = requestAnimationFrame(loop);
    };
    const traceOff = () => {
      if (raf) { cancelAnimationFrame(raf); raf = null; }
      t0 = 0; dot.setAttribute('opacity','0');
      tBtn.setAttribute('aria-checked','false');
    };
    tBtn.addEventListener('click', () => {
      const on = tBtn.getAttribute('aria-checked') !== 'true';
      if (!on) return traceOff();
      tBtn.setAttribute('aria-checked','true');
      dot.setAttribute('opacity','1');
      if (motionOK()) { raf = requestAnimationFrame(loop); } else { place(0.5); } // reduced motion: static midpoint
      readout.textContent = 'One parcel: in through the rain-free base, up the updraft at 50–70 m/s, out into the anvil — the same air, processed once.';
    });
    // N11: SVC overlay toggle
    const sBtn = document.createElement('button');
    sBtn.className = 'pill'; sBtn.setAttribute('role','switch'); sBtn.setAttribute('aria-checked','false');
    sBtn.innerHTML = '<span class="dot"></span>SVC';
    controls.appendChild(sBtn);
    sBtn.addEventListener('click', () => {
      const on = sBtn.getAttribute('aria-checked') !== 'true';
      sBtn.setAttribute('aria-checked', String(on));
      svg.classList.toggle('svc-on', on);
      if (on) readout.textContent = 'Streamwise vorticity current: a coherent tube of streamwise spin riding the cool side of the forward-flank boundary into the low-level mesocyclone — an accelerator some storms use (§7.3); neither necessary nor sufficient.';
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) traceOff(); });
    $('[data-reset]', root).addEventListener('click', () => { hide(); traceOff(); svg.classList.remove('svc-on'); sBtn.setAttribute('aria-checked','false'); });
  });
})();


/* 15. radar reflectivity mock (ii) — full + context modes */
(() => {
  const DESC = {
    hook: '<strong>Hook echo</strong> — precipitation wrapped cyclonically around the mesocyclone by the storm&rsquo;s own rotation. A warning signal, not a safe-zone map: the tornado, if any, sits near the hook tip — and many hooks never produce one (LP storms lack hooks, HP storms hide them).',
    bwer: '<strong>Bounded weak echo region</strong> — the echo &ldquo;hole&rdquo; where a 40&ndash;60+ m/s updraft lofts droplets and hail embryos faster than they can grow to radar-detectable sizes, capped by echo overhang aloft. Neither necessary nor sufficient for rotation.',
    meso: '<strong>Mesocyclone marker</strong> — colocated with a tight inbound/outbound <em>velocity couplet</em> (inset: storm-relative velocity). Confirm with depth &ge; ~3 km, persistence &ge; ~2 volume scans (~10 min), and storm-relative velocity rather than base velocity.',
    motion: '<strong>Storm motion</strong> — every flank label (rear flank, hook, wall cloud) is defined relative to this arrow, not the compass. Pre-view of &sect;5.1.',
    dualpol: '<strong>Debris signature (TDS)</strong> — the dual-pol panel (&rho;<sub>hv</sub>) shows a ragged low-correlation blob at the hook tip: tumbling debris where pure rain reads &asymp; 0.99. All four criteria must be co-located (checklist below). Confirms touchdown within about one scan — and debris can be detectable past 100 miles with a strong tornado.',
    pol: '<strong>Storm-scale polarimetry</strong> — the amber <strong>ZDR arc</strong> on the forward-flank inflow edge marks size-sorted big drops; arc strength correlates with low-level SRH (Kumjian &amp; Ryzhkov 2009). The teal <strong>KDP foot</strong> is the heavy-rain/melting-hail core; the dashed <strong>KDP&rarr;ZDR separation vector</strong> scales with low-level storm-relative wind (Crowe et al. 2012). Geometry like this is the more robust emerging signal (Tuftedal et al. 2021; &sect;6.3).',
    multitilt: '<strong>Multi-tilt view</strong> — step the scope up through 0.5&deg; &rarr; 1.3&deg; &rarr; 2.4&deg;. A couplet that appears at progressively <em>lower</em> tilts on successive scans is a &ldquo;descending mesocyclone&rdquo; — one of the most reliable tornadogenesis precursors (VCP 12 / SAILS gives ~4&ndash;6 low-level cuts per volume).'
  };
  // N9: deterministic gate-scale speckle (seeded LCG) — static, so reduced-motion safe
  const speckle = (() => {
    let s = 20260731; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const out = [];
    for (let i = 0; i < 64; i++) { // fringe gates ringing the main echo
      const a = rnd() * Math.PI * 2, f = 0.97 + rnd() * 0.38;
      const x = 398 + Math.cos(a) * 112 * f, y = 196 + Math.sin(a) * 86 * f;
      const sz = 2 + rnd() * 3, warm = rnd() > 0.82;
      out.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" fill="${warm ? '#F5D400' : '#00A000'}" opacity="${(0.22 + rnd() * 0.3).toFixed(2)}"/>`);
    }
    for (let i = 0; i < 16; i++) { // fringe gates along the hook pendant
      const a = Math.PI * (0.55 + rnd() * 0.85), r = 40 + rnd() * 16;
      const x = 348 + Math.cos(a) * r, y = 268 + Math.sin(a) * r;
      const sz = 2 + rnd() * 2.5;
      out.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" fill="#00A000" opacity="${(0.2 + rnd() * 0.28).toFixed(2)}"/>`);
    }
    return out.join('');
  })();
  const svgFor = (P) => `
  <svg viewBox="-24 -24 648 648" role="img" aria-label="Mock radar reflectivity scope showing a supercell with hook echo and BWER">
    <defs>
      <filter id="${P}-blur" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="9"/></filter>
      <filter id="${P}-blur2" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="14"/></filter>
      <!-- N9: gate texture — feTurbulence displacement (fixed seed, static) + blur for PPI-style ragged edges -->
      <filter id="${P}-gate1" x="-40%" y="-40%" width="180%" height="180%"><feTurbulence type="fractalNoise" baseFrequency="0.075" numOctaves="2" seed="8" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="10" result="d"/><feGaussianBlur in="d" stdDeviation="5"/></filter>
      <filter id="${P}-gate2" x="-40%" y="-40%" width="180%" height="180%"><feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="11" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="16" result="d"/><feGaussianBlur in="d" stdDeviation="8"/></filter>
      <marker id="${P}-ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#F2A93B"/></marker>
      <!-- clip to the 150-km scope circle: no echo/hook/speckle pixel may render outside it at any slider/tilt state; ring labels and overlay callouts stay outside the clip -->
      <clipPath id="${P}-scopeclip"><circle cx="300" cy="300" r="300"/></clipPath>
    </defs>
    <rect x="-24" y="-24" width="648" height="648" fill="#0B1526"/>
    <!-- range rings + spokes (labels offset to the storm-free SW quadrant, >=4.5:1 on the scope; viewBox padded so the 150 km ring never clips) -->
    ${[100,200,300].map((r,i)=>`<circle cx="300" cy="300" r="${r}" fill="none" stroke="#243349" stroke-width="1"/><text x="${(300-r*0.7071).toFixed(1)}" y="${(300+r*0.7071+16).toFixed(1)}" text-anchor="middle" font-size="13" fill="#C7D3E8">${(i+1)*50} km</text>`).join('')}
    ${Array.from({length:12},(_,i)=>{const a=i*Math.PI/6;return `<line x1="300" y1="300" x2="${(300+295*Math.cos(a)).toFixed(1)}" y2="${(300+295*Math.sin(a)).toFixed(1)}" stroke="#1B2740" stroke-width="1"/>`;}).join('')}
    <!-- reflectivity field (gate-textured edges; hook curls around the weak-echo hole in the SW quadrant); clipped to the scope circle -->
    <g clip-path="url(#${P}-scopeclip)">
    <g filter="url(#${P}-gate2)">
      <ellipse cx="398" cy="196" rx="112" ry="86" fill="#00A000" opacity=".72"/>
    </g>
    <g filter="url(#${P}-gate1)">
      <path d="M348 226 C316 238 304 268 311 296 C318 322 346 331 368 320 C384 311 390 296 385 281" fill="none" stroke="#00A000" stroke-width="26" opacity=".72" stroke-linecap="round"/>
      <path d="M350 238 C328 248 320 270 325 290 C330 308 349 314 363 306" fill="none" stroke="#F5D400" stroke-width="11" opacity=".7" stroke-linecap="round"/>
    </g>
    <g filter="url(#${P}-gate1)">
      <ellipse cx="388" cy="186" rx="76" ry="56" fill="#F5D400" opacity=".82"/>
      <ellipse cx="380" cy="180" rx="48" ry="36" fill="#F00000" opacity=".85"/>
      <ellipse cx="374" cy="176" rx="25" ry="20" fill="#C000C0" opacity=".9"/>
    </g>
    <!-- N9: scattered low-dBZ speckle gates on the echo fringe (deterministic) -->
    <g class="speckle">${speckle}</g>
    </g>
    <!-- BWER: echo hole at the hook's inflow notch (dashed edge so it reads as a reflectivity minimum, not missing data; text tag gated behind the BWER overlay) -->
    <circle cx="352" cy="258" r="17" fill="#0B1526" stroke="#5C7396" stroke-width="1.5" stroke-dasharray="4 3.5"/>
    <!-- OVERLAYS -->
    <g class="ov ov-hook" opacity="0" style="transition:opacity .25s">
      <path d="M348 224 C312 236 298 268 305 298 C312 328 344 339 370 327 C389 318 396 299 391 280" fill="none" stroke="#F2A93B" stroke-width="2.5" stroke-dasharray="6 5"/>
      <line x1="310" y1="326" x2="200" y2="392" stroke="#F2A93B" stroke-width="1"/>
      <text x="120" y="410" font-size="12" fill="#F2A93B">Hook echo</text>
    </g>
    <g class="ov ov-bwer" opacity="0" style="transition:opacity .25s">
      <circle cx="352" cy="258" r="24" fill="none" stroke="#2DD4BF" stroke-width="2"/>
      <line x1="352" y1="226" x2="352" y2="290" stroke="#2DD4BF" stroke-width="1" opacity=".6"/>
      <line x1="320" y1="258" x2="384" y2="258" stroke="#2DD4BF" stroke-width="1" opacity=".6"/>
      <line x1="352" y1="234" x2="470" y2="60" stroke="#2DD4BF" stroke-width="1"/>
      <text x="474" y="56" font-size="12" fill="#2DD4BF">BWER (echo hole)</text>
      <text x="352" y="262" text-anchor="middle" font-size="11" fill="#AFC2E0" style="paint-order:stroke" stroke="#0B1526" stroke-width="3">BWER</text>
    </g>
    <g class="ov ov-meso" opacity="0" style="transition:opacity .25s">
      <circle cx="352" cy="258" r="12" fill="none" stroke="#F2A93B" stroke-width="2.5">
        ${''}<animate attributeName="r" values="10;16;10" dur="1.8s" repeatCount="indefinite"/>
      </circle>
      <path d="M352 252 l6 11 h-12 z" fill="#F2A93B"/>
      <text x="310" y="348" font-size="12" fill="#F2A93B">Mesocyclone (velocity couplet)</text>
    </g>
    <g class="ov ov-motion" opacity="0" style="transition:opacity .25s">
      <line x1="398" y1="196" x2="512" y2="98" stroke="#F2A93B" stroke-width="3" marker-end="url(#${P}-ah)"/>
      <text x="470" y="88" font-size="12" fill="#F2A93B">storm motion</text>
    </g>
    <!-- N5a: dual-pol ρhv panel lives in the dock beside the scope (see dockFor) -->
    <!-- N12: detection-range arc -->
    <g class="ov ov-range" opacity="0" style="transition:opacity .25s">
      <circle id="${P}-rangearc" cx="300" cy="300" r="222" fill="none" stroke="#F2A93B" stroke-width="1.5" stroke-dasharray="8 6" opacity=".8"/>
      <text id="${P}-rangelbl" x="300" y="72" text-anchor="middle" font-size="11" fill="#F2A93B">EF3 TDS detectable to ~111 km</text>
    </g>
    <!-- N12: storm-scale polarimetry layer -->
    <g class="ov ov-pol" opacity="0" style="transition:opacity .25s">
      <path d="M450 287 A105 105 0 0 1 331 277" fill="none" stroke="#F2A93B" stroke-width="9" opacity=".55" stroke-linecap="round"/>
      <ellipse cx="428" cy="198" rx="34" ry="24" fill="#2DD4BF" opacity=".55"/>
      <line x1="424" y1="222" x2="404" y2="262" stroke="#E8EEF6" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#${P}-ah)"/>
      <text x="592" y="334" text-anchor="end" font-size="11" fill="#F2A93B">ZDR arc (big drops, size-sorted)</text>
      <text x="472" y="204" font-size="11" fill="#2DD4BF">KDP foot</text>
    </g>
  </svg>`;
  // Docked inset panels (never overlap the storm): velocity couplet + dual-pol TDS panel
  const dockFor = (P) => `
  <div class="radar-dock">
    <figure class="dock-panel dock-ghost">
      <svg viewBox="0 0 240 330" role="img" aria-label="Empty placeholder for the dual-polarization panel; enable the Debris signature (TDS) overlay to populate it">
        <rect x="1" y="1" width="238" height="328" rx="10" fill="#0A101D" stroke="#33455F" stroke-width="1.5" stroke-dasharray="6 6" opacity=".85"/>
        <text x="120" y="128" text-anchor="middle" font-size="11" fill="#7C8DB0">&rho;hv (correlation)</text>
        <text x="120" y="158" text-anchor="middle" font-size="11" fill="#7C8DB0">toggle</text>
        <text x="120" y="174" text-anchor="middle" font-size="11" fill="#7C8DB0">&#8220;Debris signature (TDS)&#8221;</text>
        <text x="120" y="190" text-anchor="middle" font-size="11" fill="#7C8DB0">to populate this panel</text>
      </svg>
      <figcaption>The dual-pol panel docks here once the TDS overlay is on.</figcaption>
    </figure>
    <figure class="dock-panel dock-vel" hidden>
      <svg viewBox="0 0 240 216" role="img" aria-label="Storm-relative velocity couplet inset: inbound and outbound maxima arranged across the radar radial, with a cyclonic rotation arrow">
        <rect x="1" y="1" width="238" height="214" rx="10" fill="#0A101D" stroke="#33455F"/>
        <!-- radial reference: from the radar (SW) through the couplet toward the NE -->
        <line x1="30" y1="168" x2="212" y2="34" stroke="#7C8DB0" stroke-width="1.2"/>
        <path d="M40.8 165.8 L30 168 L35.3 158.3" fill="none" stroke="#7C8DB0" stroke-width="1.2"/>
        <text x="8" y="184" font-size="11" fill="#9AAAC2">to radar</text>
        <text x="228" y="30" text-anchor="end" font-size="11" fill="#7C8DB0">radial (beam)</text>
        <g filter="url(#${P}-blur)">
          <ellipse cx="88" cy="66" rx="34" ry="26" fill="#00C853" opacity=".9"/>
          <ellipse cx="152" cy="118" rx="34" ry="26" fill="#F00000" opacity=".9"/>
        </g>
        <!-- cyclonic (CCW) rotation arrow around the couplet -->
        <path d="M178 92 A 58 58 0 0 0 62 92" fill="none" stroke="#E8EEF6" stroke-width="1.6"/>
        <path d="M57 84 L62 92 L67 84" fill="none" stroke="#E8EEF6" stroke-width="1.6"/>
        <text x="10" y="18" font-size="11" fill="#00C853">inbound (toward)</text>
        <text x="230" y="172" text-anchor="end" font-size="11" fill="#F87171">outbound (away)</text>
        <text x="226" y="204" text-anchor="end" font-size="11" fill="#9AAAC2">cyclonic rotation (CCW)</text>
      </svg>
      <figcaption>Storm-relative velocity &mdash; the couplet straddles the radial: inbound on the radar side of the rotation, outbound on the far side.</figcaption>
    </figure>
    <figure class="dock-panel dock-dual" hidden>
      <svg viewBox="0 0 240 330" role="img" aria-label="Dual-polarization correlation-coefficient panel with a ragged low-correlation debris blob, plus a debris-top height bar">
        <rect x="1" y="1" width="238" height="328" rx="10" fill="#0A101D" stroke="#33455F"/>
        <text x="12" y="22" font-size="11" fill="#9AAAC2">&rho;hv (correlation)</text>
        <g filter="url(#${P}-blur)">
          <ellipse cx="120" cy="100" rx="88" ry="62" fill="#1D6E5A" opacity=".85"/>
          <ellipse cx="108" cy="88" rx="50" ry="38" fill="#2AA88C" opacity=".8"/>
        </g>
        <g class="dp-debris">
          <path d="M100 128 l14 -8 12 10 10 -6 8 12 -10 10 -14 -4 -12 6 -10 -8 z" fill="#B84A5A" opacity=".95"/>
          <path d="M110 146 l8 -5 9 7 7 -4 5 8 -7 7 -9 -3 -8 4 -7 -6 z" fill="#8E3748" opacity=".9"/>
        </g>
        <text x="12" y="184" font-size="11" fill="#9AAAC2">high &asymp; 0.99 (rain) &middot; <tspan fill="#F87171">ragged low = debris</tspan></text>
        <line x1="8" y1="198" x2="232" y2="198" stroke="#33455F"/>
        <text x="12" y="216" font-size="11" fill="#9AAAC2">debris top</text>
        <text x="12" y="230" font-size="11" fill="#7C8DB0">12.5 km max</text>
        <line x1="160" y1="218" x2="204" y2="218" stroke="#33455F"/>
        <rect id="${P}-hbar" x="173" y="266" width="18" height="34" fill="#B84A5A"/>
        <line x1="160" y1="300" x2="204" y2="300" stroke="#33455F"/>
        <text id="${P}-hbar-lbl" x="182" y="315" text-anchor="middle" font-size="11" fill="#F2A93B">~7 km</text>
      </svg>
      <figcaption>Dual-pol &rho;<sub>hv</sub> + debris-top height (driven by the intensity slider).</figcaption>
    </figure>
  </div>`;
  $$('[data-radar]').forEach(root => {
    const mode = root.dataset.radar;
    const P = 'rad-' + mode;
    $('.radar-stage', root).innerHTML = svgFor(P) + (mode === 'full' ? dockFor(P) : '');
    const svg = $('svg', root);
    if (!motionOK()) $$('svg', root).forEach(s => s.pauseAnimations()); // freeze SMIL pulse under reduced motion
    const setOv = (key, on) => { const el = $(`.ov-${key}`, svg); if (el) el.style.opacity = on ? '1' : '0'; };
    if (mode === 'context') { // static inset: hook + meso pre-enabled, no controls
      setOv('hook', true); setOv('meso', true);
      return;
    }
    const readout = $('.radar-readout', root);
    const controls = $('.radar-controls', root);
    const pills = {};
    const KEYS = ['hook','bwer','meso','motion','dualpol','pol','multitilt'];
    const NAMES = {hook:'Hook echo outline', bwer:'BWER', meso:'Mesocyclone + couplet', motion:'Storm motion',
                   dualpol:'Debris signature (TDS)', pol:'ZDR arc + KDP foot', multitilt:'Multi-tilt view'};
    const tdsCard = $('.tds-card', root), tiltTabs = $('.tilt-tabs', root);
    let tilt = 0, debrisOn = true;
    const syncDock = () => { // docked insets: velocity couplet (meso/multi-tilt) + dual-pol panel (+ ghost placeholder when no dual-pol content)
      const vel = $('.dock-vel', root), dual = $('.dock-dual', root), ghost = $('.dock-ghost', root);
      if (vel) vel.hidden = !(pills.meso.getAttribute('aria-checked') === 'true' || pills.multitilt.getAttribute('aria-checked') === 'true');
      if (dual) dual.hidden = !(pills.dualpol.getAttribute('aria-checked') === 'true');
      if (ghost) ghost.hidden = pills.dualpol.getAttribute('aria-checked') === 'true';
    };
    const setTilt = t => { // multi-tilt: couplet weakens/shifts with height (descending-mesocyclone frames)
      tilt = t;
      const inset = $('.dock-vel svg', root); if (!inset) return;
      const F = [{o:1, dx:0, dy:0}, {o:.62, dx:10, dy:14}, {o:.28, dx:18, dy:26}][t];
      $$('ellipse', inset).forEach(e => { e.style.opacity = F.o; e.setAttribute('transform', `translate(${F.dx} ${F.dy})`); });
      $$('[role="tab"]', tiltTabs).forEach((x, i) => { x.setAttribute('aria-selected', String(i === t)); x.tabIndex = i === t ? 0 : -1; });
      if (pills.multitilt && pills.multitilt.getAttribute('aria-checked') === 'true')
        readout.innerHTML = DESC.multitilt + ' ' + [
          '<strong>Lowest tilt (0.5&deg;):</strong> the tornado-proximate cut — deepest gate-to-gate &Delta;V.',
          '<strong>1.3&deg; tilt:</strong> the couplet above cloud base — weaker here than below = rotation deepening downward.',
          '<strong>Top tilt (2.4&deg;):</strong> reading top-down on later scans = rotation descending toward the ground.'
        ][t];
    };
    const syncDebris = () => {
      const blob = $('.dp-debris', root); if (blob) blob.style.opacity = debrisOn ? '1' : '0';
      $$('[data-crit]', tdsCard).forEach(li => {
        const ok = li.dataset.crit === 'dv' ? true : debrisOn;
        $('.tds-check', li).textContent = ok ? '✓' : '✗';
        li.style.color = ok ? '' : 'var(--text-faint)';
      });
    };
    KEYS.forEach(k => {
      const b = document.createElement('button');
      b.className = 'pill'; b.setAttribute('role','switch'); b.setAttribute('aria-checked','false');
      b.innerHTML = `<span class="dot"></span>${NAMES[k]}`;
      b.addEventListener('click', () => {
        const on = b.getAttribute('aria-checked') !== 'true';
        b.setAttribute('aria-checked', String(on));
        if (k === 'dualpol') { tdsCard.hidden = !on; if (on) syncDebris(); }
        else if (k === 'multitilt') { tiltTabs.hidden = !on; setTilt(on ? tilt : 0); if (!on) { const inset = $('.dock-vel svg', root); if (inset) { $$('ellipse', inset).forEach(e => { e.style.opacity = ''; e.removeAttribute('transform'); }); } } }
        else setOv(k, on);
        syncDock();
        if (on) readout.innerHTML = DESC[k];
        syncChecklist();
      });
      controls.appendChild(b); pills[k] = b;
    });
    $$('[data-tilt]', tiltTabs).forEach(t => t.addEventListener('click', () => setTilt(+t.dataset.tilt)));
    $('[data-debris]', tdsCard).addEventListener('click', function () {
      debrisOn = this.getAttribute('aria-checked') !== 'true';
      this.setAttribute('aria-checked', String(debrisOn));
      syncDebris();
      readout.innerHTML = debrisOn ? DESC.dualpol
        : '<strong>Debris absent:</strong> criteria 2&ndash;4 fail. A velocity couplet without dual-pol confirmation is a <em>rotation</em> signature, not a confirmed damaging tornado — the ALL-four rule is what makes the TDS powerful.';
    });
    // N12: TDS explorer — EF-intensity slider drives checklist + range arc + debris-height bar
    const EF = [
      {r:0,   h:0.4, lbl:'EF0', note:'TDS usually absent — weak and debris-poor'},
      {r:0,   h:1.5, lbl:'EF1', note:'TDS often absent; when present, detectable only to ~74 km'},
      {r:95,  h:4,   lbl:'EF2', note:'TDS likely — ~57% of EF2s in the 2012–13 national sample; detectable to ~110 km'},
      {r:111, h:7,   lbl:'EF3', note:'TDS very likely; debris-top height scales with rating', range:'~111 km'},
      {r:111, h:10,  lbl:'EF4', note:'TDS very likely — a debris ball is common', range:'~111 km'},
      {r:120, h:12.5,lbl:'EF5', note:'TDS near-certain; debris documented to ~12.5 km', range:'cap ~120 km'}
    ];
    const efWrap = document.createElement('div');
    efWrap.className = 'tds-ef';
    efWrap.innerHTML = `<label for="${P}-ef" class="small">Tornado intensity:</label>
      <input type="range" id="${P}-ef" min="0" max="5" step="1" value="2">
      <span class="ef-now">EF2</span>`;
    controls.parentNode.insertBefore(efWrap, controls);
    const efSlider = $('input', efWrap), efNow = $('.ef-now', efWrap);
    const setEF = (i, save=true, activate=true) => {
      const e = EF[i];
      efSlider.value = i; efNow.textContent = e.lbl;
      efSlider.setAttribute('aria-valuetext', `${e.lbl} — ${e.note}`);
      if (!activate) return; // init with no saved state: leave overlays alone
      if (pills.dualpol.getAttribute('aria-checked') !== 'true') pills.dualpol.click(); // reveal the TDS card
      debrisOn = i >= 2;
      $('[data-debris]', tdsCard).setAttribute('aria-checked', String(debrisOn));
      syncDebris();
      const arc = $(`#${P}-rangearc`, svg), rlbl = $(`#${P}-rangelbl`, svg);
      setOv('range', e.r > 0);
      if (e.r > 0) { arc.setAttribute('r', e.r * 2); rlbl.setAttribute('y', 300 - e.r * 2 - 6); rlbl.textContent = `${e.lbl} TDS detectable to ${e.range}`; }
      const km = e.h, hpx = km / 12.5 * 82, hbar = $(`#${P}-hbar`, root);
      hbar.setAttribute('y', 300 - hpx); hbar.setAttribute('height', Math.max(2, hpx));
      $(`#${P}-hbar-lbl`, root).textContent = `~${km} km`;
      readout.innerHTML = `<strong>${e.lbl}:</strong> ${e.note}. Only ~16% of all tornadoes showed a TDS in the 2012–13 national sample — but the share rises steeply with intensity (EF2 ~57%, EF4/EF5 100%) (Van Den Broeke &amp; Jauernic 2014).`;
      if (save) sc1.set('n12.ef', i);
    };
    efSlider.addEventListener('input', () => setEF(+efSlider.value));
    // dBZ legend
    const leg = document.createElement('div');
    leg.className = 'radar-legend';
    leg.innerHTML = '<span>dBZ</span><span class="bar"></span><span>20 &rarr; 70</span>';
    controls.appendChild(leg);
    // "What to look for" checklist: each item activates its overlay
    const clist = $('.radar-checklist', root);
    const CHK = [
      {k:'hook', t:'1 · Spot the hook shape in reflectivity'},
      {k:'bwer', t:'2 · Find the echo hole above the updraft'},
      {k:'meso', t:'3 · Confirm the rotation in velocity'},
      {k:'dualpol', t:'4 · Confirm debris with dual-pol (TDS)'},
      {k:'multitilt', t:'5 · Check the couplet descending through the tilts'}
    ];
    const cbtns = {};
    CHK.forEach(c => {
      const b = document.createElement('button');
      b.className = 'chk'; b.textContent = c.t;
      b.addEventListener('click', () => { if (pills[c.k].getAttribute('aria-checked') !== 'true') pills[c.k].click(); });
      clist.appendChild(b); cbtns[c.k] = b;
    });
    const syncChecklist = () => KEYS.forEach(k => { if (cbtns[k]) cbtns[k].classList.toggle('done', pills[k].getAttribute('aria-checked') === 'true'); });
    const cheapLine = document.createElement('p');
    cheapLine.className = 'small'; cheapLine.style.margin = 'var(--s2) 0 0';
    cheapLine.innerHTML = 'Thresholds shrink with range — the beam rises and broadens (<a href="ch01.html#accb-r1">beam geometry</a>).';
    clist.appendChild(cheapLine);
    { const sv = sc1.get('n12.ef', null); setEF(sv === null ? 2 : clamp(+sv, 0, 5), false, sv !== null); }
    $('[data-reset]', root).addEventListener('click', () => {
      KEYS.forEach(k => { pills[k].setAttribute('aria-checked','false'); setOv(k, false); });
      setOv('range', false); tdsCard.hidden = true; tiltTabs.hidden = true;
      efSlider.value = 2; efNow.textContent = 'EF2'; sc1.set('n12.ef', 2);
      debrisOn = true; $('[data-debris]', tdsCard).setAttribute('aria-checked','true'); syncDebris();
      setTilt(0); const inset = $('.dock-vel svg', root); if (inset) { $$('ellipse', inset).forEach(e => { e.style.opacity = ''; e.removeAttribute('transform'); }); }
      syncDock();
      syncChecklist();
      readout.textContent = 'Reflectivity only. This is the raw precipitation field — where the rain and hail are. Now turn on an overlay to learn what a forecaster looks for next.';
    });
  });
})();
/* 16. hodograph (iv) — draggable storm-motion point */
(() => {
  const root = $('#hodo-diagram'); if (!root) return;
  const svg = $('#hodo-svg');
  const O = {x:300, y:300}, S = 5.5;               // origin + px per knot
  // N5b presets: synthetic curves (~); classic is the site's original sickle.
  const PRESETS = {
    classic: { pts:[ {z:'0 km',u:4,v:12}, {z:'0.5 km',u:3,v:17}, {z:'1 km',u:1,v:22}, {z:'3 km',u:-7,v:31}, {z:'6 km',u:-18,v:38} ],
      c0:{u:19,v:15},
      note:'<strong>Classic curved &ldquo;sickle&rdquo;</strong> — right-moving supercells; moderate&ndash;high tornado potential (Table 11).' },
    bmx: { pts:[ {z:'0 km',u:10,v:6}, {z:'0.5 km',u:-6,v:14}, {z:'1 km',u:9,v:29}, {z:'3 km',u:12,v:41}, {z:'6 km',u:13,v:47} ],
      c0:null, // null → snap to the Bunkers RM computed from this curve
      note:'<strong>BMX 18Z &ldquo;fish hook&rdquo;</strong> (synthetic large loop, ~) — huge low-level curvature plus strong deep shear: violent-tornado geometry (EF3+). The storm-motion point snaps to the Bunkers RM estimate for this curve. Analyzed 0&ndash;1 km SRH that day: ~400 m&sup2;/s&sup2;.' },
    straight: { pts:[ {z:'0 km',u:2,v:8}, {z:'0.5 km',u:3,v:13}, {z:'1 km',u:4,v:18}, {z:'3 km',u:7,v:28}, {z:'6 km',u:10,v:40} ],
      c0:{u:2,v:6}, // moving along the shear vector → the crosswise case
      note:'<strong>Straight-line</strong> — mostly crosswise ingestion at any storm motion: symmetric splitting, multicell/pulse modes, minimal tornado risk (Table 11).' },
    weak: { pts:[ {z:'0 km',u:3,v:4}, {z:'0.5 km',u:4,v:7}, {z:'1 km',u:5,v:10}, {z:'3 km',u:7,v:15}, {z:'6 km',u:9,v:20} ],
      c0:{u:19,v:15},
      note:'<strong>Weak shear</strong> — ordinary cells: the whole curve is small, so there is little vorticity to ingest at any storm motion (Table 11).' }
  };
  let preset = 'classic';
  let PTS = PRESETS[preset].pts;
  const proj = (u,v) => [O.x + u*S, O.y - v*S];
  const DEFAULT_C = {u:19, v:15};   // right-deviant, streamwise-positive (dot > 0), critical angle ≈ 90°
  let c = {...DEFAULT_C};
  // --- static layers: grid ---
  const grid = $('#ho-grid');
  let g = '';
  [10,20,30,40].forEach(r => { g += `<circle cx="${O.x}" cy="${O.y}" r="${r*S}" fill="none" stroke="#1B2740" stroke-width="1"/><text x="${O.x + r*S - 4}" y="${O.y + 14}" text-anchor="end" font-size="11" fill="#7C8DB0">${r}</text>`; });
  for (let i = 0; i < 8; i++) { const a = i*Math.PI/4; g += `<line x1="${O.x}" y1="${O.y}" x2="${O.x+225*Math.cos(a)}" y2="${O.y+225*Math.sin(a)}" stroke="#141E33" stroke-width="1"/>`; }
  g += `<text x="${O.x+232}" y="${O.y+4}" font-size="11" fill="#7C8DB0">kt</text>`;
  grid.innerHTML = g;
  // curve path from PTS (Catmull-Rom -> cubic), dots, vectors, shear+vorticity vectors
  let SH, W, LOW, SNAP_PTS = [], DOT_POS = [], SH_ANCH = null;
  const curveD = () => {
    const Q = PTS.map(p => proj(p.u, p.v));
    let d = `M ${Q[0][0]} ${Q[0][1]}`;
    for (let i = 0; i < Q.length - 1; i++) {
      const p0 = Q[Math.max(0, i - 1)], p1 = Q[i], p2 = Q[i + 1], p3 = Q[Math.min(Q.length - 1, i + 2)];
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += ` C ${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0]} ${p2[1]}`;
    }
    return d;
  };
  const buildCurve = () => {
    const path = $('#ho-curve');
    path.setAttribute('d', curveD());
    DOT_POS = PTS.map(p => proj(p.u, p.v));
    $('#ho-dots').innerHTML = DOT_POS.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="#F2A93B"/>`).join('');
    $('#ho-vectors').innerHTML = PTS.map(p => { const [x,y] = proj(p.u,p.v);
      return `<line x1="${O.x}" y1="${O.y}" x2="${x}" y2="${y}" stroke="#2DD4BF" stroke-width="1.5" opacity=".8" marker-end="url(#ho-ah-t)"/>`;
    }).join('');
    // shear vector s = P1 - P0 (0–1 km); vorticity w = 90° left (NH): (-s.v, s.u)
    SH = {u: PTS[2].u - PTS[0].u, v: PTS[2].v - PTS[0].v};
    W  = {u: -SH.v, v: SH.u};
    LOW = PTS[1];
    const [sx0, sy0] = proj(PTS[0].u, PTS[0].v), [sx1, sy1] = proj(PTS[2].u, PTS[2].v);
    const mx = (sx0+sx1)/2, my = (sy0+sy1)/2;
    const wlen = Math.hypot(W.u, W.v), ws = 15 / wlen;                  // draw ω at 15 kt
    const [wx, wy] = [mx + W.u*ws*S, my - W.v*ws*S];
    SH_ANCH = { sx1, sy1, wx, wy };
    $('#ho-shear').innerHTML =
      `<line x1="${sx0}" y1="${sy0}" x2="${sx1}" y2="${sy1}" stroke="#F2A93B" stroke-width="3.5" marker-end="url(#ho-ah-a)"/>
       <line x1="${mx}" y1="${my}" x2="${wx}" y2="${wy}" stroke="#E8EEF6" stroke-width="2.5" marker-end="url(#ho-ah-g)"/>`;
    // resample the curve for snap-to-hodograph
    const L = path.getTotalLength(); SNAP_PTS = [];
    for (let i = 0; i <= 90; i++) SNAP_PTS.push(path.getPointAtLength(L * i / 90));
  };
  // --- probe: SR wind decomposition + critical angle ---
  const probe = $('#ho-probe'), point = $('#ho-point'), readout = $('#ho-readout');
  // Label deconfliction: priority-ordered greedy placement; displaced labels get leader lines,
  // lowest-priority labels are dropped when the chart is crowded. Halo comes from #hodo-svg text CSS.
  const LBL_STATIC = [10, 20, 30, 40].map(r => ({ x0: O.x + r * S - 24, y0: O.y + 4, x1: O.x + r * S - 2, y1: O.y + 17 }));
  LBL_STATIC.push({ x0: O.x + 222, y0: O.y - 7, x1: O.x + 250, y1: O.y + 7 }); // 'kt'
  const layoutLabels = (items) => {
    const placed = LBL_STATIC.map(b => ({ ...b }));
    const out = [];
    const hits = b => placed.some(p => b.x0 < p.x1 + 2 && b.x1 > p.x0 - 2 && b.y0 < p.y1 + 2 && b.y1 > p.y0 - 2);
    items.sort((a, b) => a.prio - b.prio).forEach(l => {
      const w = l.txt.replace(/&#?\w+;/g, '~').length * l.fs * 0.58 + 4;
      const cands = [[0, 0], [0, -(l.fs + 5)], [0, l.fs + 7], [-13, 0], [13, 0], [0, -2 * (l.fs + 4)], [0, 2 * (l.fs + 4)], [-26, -l.fs], [20, l.fs + 4], [-26, l.fs + 2]];
      for (const [dx, dy] of cands) {
        const by = l.y + dy;
        let bx0 = l.x + dx - 2;
        if (l.anchor === 'end') bx0 -= w; else if (l.anchor === 'middle') bx0 -= w / 2;
        const b = { x0: bx0, y0: by - l.fs - 1, x1: bx0 + w, y1: by + 3 };
        if (b.x0 < 4 || b.x1 > 596 || b.y0 < 4 || b.y1 > 596) continue;
        if (hits(b)) continue;
        placed.push(b);
        if (l.lead && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
          const ex = l.anchor === 'end' ? b.x1 : l.anchor === 'middle' ? (b.x0 + b.x1) / 2 : b.x0;
          out.push(`<line x1="${ex.toFixed(1)}" y1="${((b.y0 + b.y1) / 2).toFixed(1)}" x2="${l.lead[0].toFixed(1)}" y2="${l.lead[1].toFixed(1)}" stroke="${l.fill}" stroke-width="0.8" opacity=".5"/>`);
        }
        out.push(`<text x="${(l.x + dx).toFixed(1)}" y="${(l.y + dy).toFixed(1)}" font-size="${l.fs}" fill="${l.fill}" text-anchor="${l.anchor}">${l.txt}</text>`);
        return;
      }
    });
    $('#ho-labels').innerHTML = out.join('');
  };
  const grpOn = sel => $(sel).style.opacity === '1';
  buildCurve();
  const BUCKETS = [
    {m:.75, p:'<strong>Mostly streamwise.</strong> The storm-relative wind is nearly perpendicular to the shear vector — parallel to the vorticity vector. The updraft tilts ingested spin straight into rotation: favorable for a mesocyclone.',
            n:'<strong>Mostly antistreamwise.</strong> The storm-relative wind runs antiparallel to the vorticity vector — ingestion is strong but anticyclonic: this favors a left-moving storm, not a cyclonic mesocyclone.'},
    {m:.40, p:'<strong>Mixed.</strong> Part streamwise, part crosswise ingestion — some updraft rotation is possible, but the geometry is not optimal. Try moving the point deeper inside the curve&rsquo;s arc.',
            n:'<strong>Mixed, antistreamwise lean.</strong> The antiparallel part of the ingestion feeds anticyclonic spin (a left-mover). Try moving the point deeper inside the curve&rsquo;s arc.'},
    {m:-1,  p:'<strong>Mostly crosswise.</strong> The storm-relative wind runs along the hodograph tangent — perpendicular to the vorticity vector — so tilting yields little net rotation. Drag the point inside the curve&rsquo;s arc.'}
  ];
  const render = () => {
    const [cx, cy] = proj(c.u, c.v);
    point.setAttribute('transform', `translate(${cx} ${cy})`);
    const lbls = [{ txt: 'storm motion', x: cx + 14, y: cy + 16, fs: 11, fill: 'var(--accent-teal)', anchor: 'start', prio: 0, lead: [cx, cy] }];
    DOT_POS.forEach((pos, i) => lbls.push({ txt: PTS[i].z, x: pos[0] + 9, y: pos[1] + (i === 0 ? 17 : i === 1 ? -10 : 4), fs: 11, fill: '#F2A93B', anchor: 'start', prio: 3.5, lead: pos }));
    if (grpOn('#ho-shear') && SH_ANCH) {
      lbls.push({ txt: 'shear vector (0–1 km)', x: SH_ANCH.sx1 + 6, y: SH_ANCH.sy1 - 8, fs: 11, fill: '#F2A93B', anchor: 'start', prio: 3, lead: [SH_ANCH.sx1, SH_ANCH.sy1] });
      lbls.push({ txt: 'ω&#8341; = 90° left of shear', x: SH_ANCH.wx - 10, y: SH_ANCH.wy + 34, fs: 11, fill: '#E8EEF6', anchor: 'start', prio: 5, lead: [SH_ANCH.wx, SH_ANCH.wy] });
    }
    // SR wind to the low-level (0.5 km) point
    const r = {u: LOW.u - c.u, v: LOW.v - c.v};
    const dot = r.u*W.u + r.v*W.v, w2 = W.u*W.u + W.v*W.v;  // signed: + = streamwise (cyclonic), − = antistreamwise (anticyclonic)
    const sw = {u: dot/w2 * W.u, v: dot/w2 * W.v};        // signed streamwise leg
    const cyc = dot >= 0;
    // bucket on |cos θ| (magnitude); wording follows the sign of dot (cyclonic vs anticyclonic)
    const cos = Math.abs(dot) / (Math.hypot(r.u, r.v) * Math.hypot(W.u, W.v) || 1);
    // reconcile the crosswise bucket with the signed streamwise component (the sign still picks the favored mover)
    const legTxt = cos >= .40
      ? (cyc ? 'streamwise (cyclonic — favors right-mover)' : 'antistreamwise (anticyclonic — favors left-mover)')
      : (cyc ? 'mostly crosswise — but the small streamwise component that remains is cyclonic-signed, which is why the right-mover is still favored'
             : 'mostly crosswise — and the small streamwise component that remains is anticyclonic-signed (a left-mover lean)');
    const [ax, ay] = proj(c.u, c.v);
    const [bx, by] = proj(c.u + sw.u, c.v + sw.v);
    const [tx, ty] = proj(LOW.u, LOW.v);
    // hide a leg's label when that component is too small to read cleanly
    if (Math.hypot(sw.u, sw.v) > 2.5) lbls.push({ txt: cyc ? 'streamwise' : 'antistreamwise', x: (ax+bx)/2 + 2, y: (ay+by)/2 + 30, fs: 11, fill: '#2DD4BF', anchor: 'start', prio: 2, lead: [(ax+bx)/2, (ay+by)/2] });
    if (Math.hypot(r.u - sw.u, r.v - sw.v) > 2.5) lbls.push({ txt: 'crosswise', x: (bx+tx)/2 - 10, y: (by+ty)/2 + 16, fs: 11, fill: '#7C8DB0', anchor: 'end', prio: 2, lead: [(bx+tx)/2, (by+ty)/2] });
    probe.innerHTML =
      `<line x1="${ax}" y1="${ay}" x2="${tx}" y2="${ty}" stroke="#E8EEF6" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#ho-ah-g)"/>
       <line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#2DD4BF" stroke-width="5" opacity=".35" stroke-linecap="round"/>
       <line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="#2DD4BF" stroke-width="2.5" marker-end="url(#ho-ah-t)"/>
       <line x1="${bx}" y1="${by}" x2="${tx}" y2="${ty}" stroke="#64748E" stroke-width="2.5" marker-end="url(#ho-ah-g)"/>`;
    const bucket = BUCKETS.find(b => cos >= b.m);
    const bt = (!cyc && bucket.n) ? bucket.n : bucket.p;
    // Critical angle. E&G 2008: 10-m SR inflow vs the 10–500 m shear; SPC: surface SR wind vs the 0–500 m shear.
    // This curve's lowest point is the surface/10-m wind, so both reduce to the same vectors — still verified numerically per preset.
    const r0 = {u: PTS[0].u - c.u, v: PTS[0].v - c.v};
    const s0 = {u: PTS[1].u - PTS[0].u, v: PTS[1].v - PTS[0].v};
    const caOf = (rv, sv) => Math.acos(clamp((rv.u*sv.u + rv.v*sv.v) / (Math.hypot(rv.u,rv.v)*Math.hypot(sv.u,sv.v) || 1), -1, 1)) * 180/Math.PI;
    const caEG = caOf(r0, s0), caSPC = caOf(r0, s0);
    const coincide = Math.abs(caEG - caSPC) <= 1; // gloss prints only when the definitions truly coincide here
    const ca = caDef === 'eg' ? caEG : caSPC;
    // N13: wedge between the near-surface SR-inflow ray and the 0–500 m shear ray, from the storm-motion point
    const caG = $('#ho-ca');
    if (caOn) {
      const [ox, oy] = proj(c.u, c.v);
      const dir = (w, L) => { const n = Math.hypot(w.u, w.v) || 1; return [ox + w.u / n * L * S, oy - w.v / n * L * S]; };
      const [ax1, ay1] = dir(r0, 14), [ax2, ay2] = dir(s0, 14);
      const [wx1, wy1] = dir(r0, 11), [wx2, wy2] = dir(s0, 11);
      const cross = r0.u * s0.v - r0.v * s0.u;   // screen-space sweep (y flipped): >0 → cw in data = ccw on screen
      const sweep = cross > 0 ? 0 : 1;
      const mid = {u: r0.u / (Math.hypot(r0.u, r0.v) || 1) + s0.u / (Math.hypot(s0.u, s0.v) || 1),
                   v: r0.v / (Math.hypot(r0.u, r0.v) || 1) + s0.v / (Math.hypot(s0.u, s0.v) || 1)};
      const [lx, ly] = dir(mid, 16.5);
      caG.innerHTML =
        `<line x1="${ox}" y1="${oy}" x2="${ax1}" y2="${ay1}" stroke="#E8EEF6" stroke-width="1.2" stroke-dasharray="3 3"/>
         <line x1="${ox}" y1="${oy}" x2="${ax2}" y2="${ay2}" stroke="#F2A93B" stroke-width="1.2" stroke-dasharray="3 3"/>
         <path d="M ${ox} ${oy} L ${wx1} ${wy1} A ${11 * S} ${11 * S} 0 0 ${sweep} ${wx2} ${wy2} Z" fill="#F2A93B" opacity=".14" stroke="#F2A93B" stroke-width="1"/>`;
      lbls.push({ txt: `${ca.toFixed(0)}°`, x: lx, y: ly, fs: 11, fill: '#F2A93B', anchor: 'middle', prio: 3.2, lead: [ox, oy] });
    } else caG.innerHTML = '';
    // N5b: SRH swept-area shading + Bunkers/Corfidi markers
    const srhG = $('#ho-srh'), bunkG = $('#ho-bunkers');
    let srhTxt = '';
    if (srhOn) {
      const poly1 = [proj(c.u, c.v), ...PTS.slice(0, 3).map(p => proj(p.u, p.v))];
      const poly3 = [proj(c.u, c.v), ...PTS.slice(0, 4).map(p => proj(p.u, p.v))];
      srhG.innerHTML =
        `<polygon points="${poly3.map(q => q.join(',')).join(' ')}" fill="#F2A93B" opacity=".10"/>
         <polygon points="${poly1.map(q => q.join(',')).join(' ')}" fill="#F87171" opacity=".18"/>`;
      const srh01 = 2 * areaOf([{u:c.u,v:c.v}, ...PTS.slice(0, 3)]) * 0.2646;
      const srh03 = 2 * areaOf([{u:c.u,v:c.v}, ...PTS.slice(0, 4)]) * 0.2646;
      const tier = srh01 >= 400 ? 'extreme' : srh01 >= 250 ? 'strong' : srh01 >= 150 ? 'significant' : srh01 >= 100 ? 'marginal' : 'weak';
      srhTxt = `<br><strong>Swept area: 0&ndash;1 km SRH &asymp; ${Math.round(srh01)} m&sup2;/s&sup2; (${tier})</strong>, 0&ndash;3 km &asymp; ${Math.round(srh03)} — polygon integral on this synthetic curve (~; analyzed outbreak days run ~400&ndash;500+).`;
    } else srhG.innerHTML = '';
    let bunkTxt = '';
    if (bunkOn || corfOn) {
      const M = meanWind(), sh = {u: PTS[4].u - PTS[0].u, v: PTS[4].v - PTS[0].v}, n = Math.hypot(sh.u, sh.v) || 1;
      const right = {u: sh.v / n * 14.6, v: -sh.u / n * 14.6}; // 7.5 m/s ≈ 14.6 kt, right of the 0–6 km shear
      const RM = {u: M.u + right.u, v: M.v + right.v}, LM = {u: M.u - right.u, v: M.v - right.v};
      const [mx2, my2] = proj(M.u, M.v);
      let m = `<circle cx="${mx2}" cy="${my2}" r="4" fill="#64748E"/>`;
      lbls.push({ txt: 'mean wind', x: mx2 + 7, y: my2 - 6, fs: 11, fill: '#9AAAC2', anchor: 'start', prio: 5, lead: [mx2, my2] });
      if (bunkOn) {
        const [rx, ry] = proj(RM.u, RM.v), [lx, ly] = proj(LM.u, LM.v);
        m += `<line x1="${lx}" y1="${ly}" x2="${rx}" y2="${ry}" stroke="#64748E" stroke-width="1" stroke-dasharray="3 4"/>
          <circle cx="${rx}" cy="${ry}" r="6" fill="none" stroke="#2DD4BF" stroke-width="2"/>
          <circle cx="${lx}" cy="${ly}" r="6" fill="none" stroke="#64748E" stroke-width="2" stroke-dasharray="3 2"/>`;
        lbls.push({ txt: 'RM', x: rx + 9, y: ry + 4, fs: 11, fill: '#2DD4BF', anchor: 'start', prio: 4, lead: [rx, ry] });
        lbls.push({ txt: 'LM', x: lx + 9, y: ly + 4, fs: 11, fill: '#9AAAC2', anchor: 'start', prio: 6, lead: [lx, ly] });
        bunkTxt += `<br><strong>Bunkers RM</strong> = 0&ndash;6 km mean wind + 7.5 m/s right of the shear vector (advective + dynamic-propagation parts, &sect;6.2) — usually the best storm-motion estimate; LM mirrors it for left-movers.`;
      }
      if (corfOn) {
        const llj = {u: PTS[1].u, v: PTS[1].v};
        const up = {u: M.u - 0.6 * llj.u, v: M.v - 0.6 * llj.v}, dn = {u: M.u + 0.6 * llj.u, v: M.v + 0.6 * llj.v};
        const [ux, uy] = proj(up.u, up.v), [dx2, dy2] = proj(dn.u, dn.v);
        m += `<circle cx="${ux}" cy="${uy}" r="5" fill="none" stroke="#F2A93B" stroke-width="1.5" stroke-dasharray="2 2"/>
          <circle cx="${dx2}" cy="${dy2}" r="5" fill="none" stroke="#F2A93B" stroke-width="1.5" stroke-dasharray="2 2"/>`;
        lbls.push({ txt: 'upshear', x: ux + 8, y: uy - 5, fs: 11, fill: '#F2A93B', anchor: 'start', prio: 7, lead: [ux, uy] });
        lbls.push({ txt: 'downshear', x: dx2 + 8, y: dy2 + 12, fs: 11, fill: '#F2A93B', anchor: 'start', prio: 7, lead: [dx2, dy2] });
        bunkTxt += `<br><strong>Corfidi pair</strong> (schematic ~): new cells form toward the upshear point (into the low-level jet); the complex propagates downshear — for backbuilding/training systems, not single storms (&sect;3.3).`;
      }
      bunkG.innerHTML = m;
    } else bunkG.innerHTML = '';
    layoutLabels(lbls);
    readout.innerHTML = `${bt}<br>Low-level SR wind is <strong>${legTxt}</strong>.<br><strong>Critical angle &asymp; ${ca.toFixed(0)}&deg;</strong> (${caDef === 'eg' ? 'E&amp;G 2008: 10-m SR inflow vs 10&ndash;500 m shear' : 'SPC: surface SR wind vs 0&ndash;500 m shear'}${coincide ? ' — the two coincide on this curve' : ''}). Heuristic context, not a threshold: large samples found weak or no separation (Evidence button).${srhTxt}${bunkTxt}<br><span class="small">${PRESETS[preset].note}</span>`;
    const spd = Math.hypot(c.u, c.v);
    point.setAttribute('aria-valuenow', String(Math.min(50, Math.round(spd))));
    point.setAttribute('aria-valuetext',
      `Storm motion ${ktTxt(spd)}; ${legTxt} vorticity ingestion (${cos >= .75 ? 'nearly pure' : cos >= .4 ? 'mixed with crosswise' : 'crosswise-dominated'}); critical angle about ${ca.toFixed(0)} degrees`);
  };
  const setC = (u, v) => { c = {u: clamp(u,-45,50), v: clamp(v,-15,55)}; render(); };
  // N5b helpers
  let srhOn = false, bunkOn = false, corfOn = false, caOn = false, caDef = 'eg';
  const ktTxt = v => document.documentElement.dataset.units === 'ms' ? `${Math.round(v * 0.514444)} m/s` : `${Math.round(v)} knots`;
  const areaOf = poly => { let a = 0; for (let i = 0; i < poly.length; i++) { const p0 = poly[i], p1 = poly[(i + 1) % poly.length]; a += p0.u * p1.v - p0.v * p1.u; } return Math.abs(a) / 2; };
  const meanWind = () => { const Z = [0, .5, 1, 3, 6]; let su = 0, sv = 0;
    for (let i = 0; i < 4; i++) { const dz = Z[i + 1] - Z[i]; su += (PTS[i].u + PTS[i + 1].u) / 2 * dz; sv += (PTS[i].v + PTS[i + 1].v) / 2 * dz; }
    return {u: su / 6, v: sv / 6}; };
  const bunkersRM = () => { // 0–6 km mean wind + 7.5 m/s right of the shear vector
    const M = meanWind(), sh = {u: PTS[4].u - PTS[0].u, v: PTS[4].v - PTS[0].v}, n = Math.hypot(sh.u, sh.v) || 1;
    return {u: M.u + sh.v / n * 14.6, v: M.v - sh.u / n * 14.6};
  };
  const trySnap = () => {
    const [cx, cy] = proj(c.u, c.v);
    let best = null, bd = 9; // snap radius 8px + hysteresis
    SNAP_PTS.forEach(p => { const d = Math.hypot(p.x-cx, p.y-cy); if (d < bd) { bd = d; best = p; } });
    if (best) { c = {u:(best.x-O.x)/S, v:(O.y-best.y)/S}; render(); }
  };
  // pointer drag (mouse + touch) with capture
  let dragging = false;
  const toData = (e) => {
    const m = svg.getScreenCTM().inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return {u:(p.x-O.x)/S, v:(O.y-p.y)/S};
  };
  point.addEventListener('pointerdown', e => {
    dragging = true;
    try { point.setPointerCapture(e.pointerId); } catch(_) {}
    point.focus({preventScroll:true});
    e.preventDefault();
  });
  point.addEventListener('pointermove', e => { if (!dragging) return; const d = toData(e); setC(d.u, d.v); });
  point.addEventListener('pointerup', () => { dragging = false; trySnap(); });
  // keyboard: 1 kt steps
  point.addEventListener('keydown', e => {
    const D = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,1], ArrowDown:[0,-1]}[e.key];
    if (!D) return; e.preventDefault(); setC(c.u + D[0], c.v + D[1]); if (!e.repeat) trySnap();
  });
  // jog pad (mobile precision)
  $$('[data-jog]', root).forEach(b => b.addEventListener('click', () => {
    const [dx, dy] = b.dataset.jog.split(',').map(Number);
    setC(c.u + dx, c.v + dy); trySnap();
  }));
  // overlay toggles
  $$('[data-hodo]', root).forEach(b => b.addEventListener('click', () => {
    const on = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(on));
    $(b.dataset.hodo === 'vectors' ? '#ho-vectors' : '#ho-shear').style.opacity = on ? '1' : '0';
    render(); // re-run label deconfliction with the overlay's labels included/excluded
  }));
  // N5b: preset tabs + new overlay toggles
  $$('[data-preset]', root).forEach(t => t.addEventListener('click', () => {
    preset = t.dataset.preset;
    $$('[data-preset]', root).forEach(x => { x.setAttribute('aria-selected', String(x === t)); x.tabIndex = x === t ? 0 : -1; });
    const swap = () => { PTS = PRESETS[preset].pts;
      c = PRESETS[preset].c0 ? {...PRESETS[preset].c0} : bunkersRM(); // snap storm motion to the preset's estimate
      buildCurve(); render();
      $('#ho-curve').style.opacity = '1'; $('#ho-dots').style.opacity = '1'; };
    if (motionOK()) { $('#ho-curve').style.opacity = '0'; $('#ho-dots').style.opacity = '0'; setTimeout(swap, 180); }
    else swap();
  }));
  $$('[data-hodo2]', root).forEach(b => b.addEventListener('click', () => {
    const on = b.getAttribute('aria-checked') !== 'true';
    b.setAttribute('aria-checked', String(on));
    const k = b.dataset.hodo2;
    if (k === 'srh') { srhOn = on; $('#ho-srh').style.opacity = on ? '1' : '0'; }
    if (k === 'ca') { caOn = on; $('#ho-ca').style.opacity = on ? '1' : '0'; }
    if (k === 'bunkers') { bunkOn = on; $('#ho-bunkers').style.opacity = (bunkOn || corfOn) ? '1' : '0'; }
    if (k === 'corfidi') { corfOn = on; $('#ho-bunkers').style.opacity = (bunkOn || corfOn) ? '1' : '0'; }
    render();
  }));
  $$('[data-cadef]', root).forEach(b => b.addEventListener('click', () => {
    caDef = b.dataset.cadef;
    $$('[data-cadef]', root).forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    render();
  }));
  const evidB = $('#ho-ca-evid', root), evidP = $('#ho-ca-panel', root);
  evidB.addEventListener('click', () => {
    const on = evidP.hidden;
    evidP.hidden = !on; evidB.setAttribute('aria-expanded', String(on));
  });
  $('[data-reset]', root).addEventListener('click', () => {
    c = {...DEFAULT_C};
    preset = 'classic'; PTS = PRESETS.classic.pts; buildCurve();
    $$('[data-preset]', root).forEach((x, i) => { x.setAttribute('aria-selected', String(i === 0)); x.tabIndex = i === 0 ? 0 : -1; });
    srhOn = bunkOn = corfOn = caOn = false; evidP.hidden = true; evidB.setAttribute('aria-expanded','false');
    $('#ho-ca').style.opacity = '0';
    $$('[data-hodo2]', root).forEach(b => b.setAttribute('aria-checked','false'));
    $('#ho-srh').style.opacity = '0'; $('#ho-bunkers').style.opacity = '0';
    render();
    $$('[data-hodo]', root).forEach(b => b.setAttribute('aria-checked','false'));
    $('#ho-vectors').style.opacity = '0'; $('#ho-shear').style.opacity = '0';
  });
  render();
})();


/* ================= NEW MODULES (integration-spec C) ================= */
/* 17. Skew-T engine (N1/N4): line families, parcel lift, three modes.
   One renderer, mounted on [data-skewt] roots with per-instance id namespaces. */
(() => {
  const GD = 9.8; // dry adiabatic lapse, K/km
  const zOfP = p => 44330 * (1 - Math.pow(p / 1013.25, 0.1903));   // m
  const pOfZ = z => 1013.25 * Math.pow(1 - z / 44330, 1 / 0.1903); // hPa
  const esBolton = T => 6.112 * Math.exp(17.67 * T / (T + 243.5));
  const gammaM = (T, p) => { // moist adiabatic lapse, K/km (Bolton)
    const Tk = T + 273.15, es = esBolton(T), ws = 0.622 * es / (p - es);
    return GD * (1 + 2.501e6 * ws / (287 * Tk)) / (1 + (2.501e6 ** 2) * ws / (1004 * 461.5 * Tk * Tk));
  };
  // Sounding profiles: [p_hPa, T, Td]; parcel: [T0, Td0, p0]. Synthetic, tuned to analyzed indices (~).
  const PROFILES = {
    koun: { label: 'KOUN 12Z', parcel: [23.5, 16.5, 1000],
      env: [[1000,22,18],[925,16,16],[850,12.5,10],[800,14.5,5],[750,10,0],[700,6,-6],[600,-7,-13],[500,-16,-23],[400,-29,-35],[300,-44,-50],[250,-56,-60],[200,-64,-68],[150,-70,-75]],
      barbs: [[975,170,15],[850,180,30],[700,210,40],[500,230,55],[300,240,70],[200,250,60]] },
    bmx: { label: 'BMX 18Z', parcel: [26, 21, 1000],
      env: [[1000,26,21],[925,23,19.5],[850,19.5,15],[800,17,10],[750,14,5],[700,10.5,0],[600,2.5,-6],[500,-8,-16],[400,-21.5,-29],[300,-36,-44],[250,-47,-54],[200,-57,-62],[150,-65,-70]],
      barbs: [[975,180,25],[850,190,45],[700,220,50],[500,235,70],[300,250,85],[200,255,90]] },
    capped: { label: 'Capped bust', parcel: [24, 19, 1000],
      env: [[1000,24,19],[925,21,17],[850,19,9],[800,16.5,4],[750,12.5,-1],[700,8,-6],[600,-2,-14],[500,-12.5,-22],[400,-25.5,-32],[300,-40.5,-46],[250,-52.5,-56],[200,-61.5,-64],[150,-69,-72]],
      barbs: [[975,160,10],[850,180,20],[700,205,30],[500,225,45],[300,240,60],[200,250,55]] },
    tropical: { label: 'Tropical', parcel: [27, 24, 1000],
      env: [[1000,27,24],[925,24.5,22.5],[850,20.5,18],[800,17.5,14.5],[750,14,11.5],[700,10.5,8.5],[600,5.5,3.5],[500,-1,-3],[400,-11,-14],[300,-23.5,-27.5],[250,-33.5,-37.5],[200,-44.5,-47.5],[150,-54.5,-57.5]],
      barbs: [[975,120,20],[850,130,35],[700,150,30],[500,170,25],[300,190,20],[200,210,25]] },
    // Diurnal morphs of KOUN (visual detents for N4)
    k15: { label: '15Z', parcel: [25, 17.4, 1000],
      env: [[1000,25,18],[925,21.5,17],[850,16.5,11],[800,13.5,5],[750,10,0],[700,6,-6],[600,-6,-13],[500,-15,-23],[400,-28,-35],[300,-43,-50],[250,-55,-60],[200,-64,-68],[150,-71,-75]],
      barbs: [[975,170,18],[850,180,32],[700,210,42],[500,230,55],[300,240,70],[200,250,60]] },
    k18: { label: '18Z', parcel: [27, 19.3, 1000],
      env: [[1000,27,20],[925,23.5,19],[850,18,13],[800,13.5,6],[750,10,1],[700,6,-6],[600,-3,-13],[500,-12,-23],[400,-25,-35],[300,-40,-50],[250,-52,-60],[200,-61,-68],[150,-71,-75]],
      barbs: [[975,175,25],[850,190,40],[700,215,48],[500,235,60],[300,245,75],[200,250,65]] },
    k21: { label: '21Z', parcel: [29.5, 19.8, 1000],
      env: [[1000,29.5,20.5],[925,23,19],[850,19,13],[800,13.5,6],[750,8,1.5],[700,4.5,-4],[600,0,-13],[500,-9,-23],[400,-22,-35],[300,-37,-50],[250,-49,-60],[200,-58,-68],[150,-71,-75]],
      barbs: [[975,180,35],[850,195,55],[700,220,55],[500,235,65],[300,245,80],[200,250,70]] },
    knite: { label: 'Overnight', parcel: [20, 14.5, 925], // elevated parcel above the decoupled surface
      env: [[1000,17,14.5],[925,16,14],[850,14,9],[800,14.5,5],[750,10,0],[700,6,-6],[600,-7,-13],[500,-16,-23],[400,-29,-35],[300,-44,-50],[250,-56,-60],[200,-65,-68],[150,-71,-75]],
      barbs: [[975,170,10],[850,185,60],[700,210,50],[500,230,55],[300,240,70],[200,250,60]] }
  };
  const interp = (env, p, idx) => {
    if (p >= env[0][0]) return env[0][idx];
    if (p <= env[env.length - 1][0]) return env[env.length - 1][idx];
    for (let i = 0; i < env.length - 1; i++) {
      const [p0, p1] = [env[i][0], env[i + 1][0]];
      if (p0 >= p && p >= p1) {
        const t = (Math.log(p0) - Math.log(p)) / (Math.log(p0) - Math.log(p1));
        return env[i][idx] + t * (env[i + 1][idx] - env[i][idx]);
      }
    }
  };
  /* Parcel lift: dry adiabat to LCL (Td falls ~1.8 K/km), moist adiabat above.
     100 m integration. LFC/EL are the bounds of the final positive-buoyancy run,
     so a warm surface blip or a mid-level dip cannot truncate CAPE or strand the EL.
     CAPE = positive area inside the run; CIN = negative area below it (always ≤ 0). */
  const lift = (env, T0, Td0, p0) => {
    let z = zOfP(p0), Tp = T0, Tdp = Td0, sat = false;
    const path = [[p0, Tp]], envPath = [[p0, interp(env, p0, 1)]];
    let lcl = null;
    const zs = [], es = [], bs = [];
    const dz = 100, N = Math.floor((16500 - z) / dz); // bound captured once — z mutates inside
    for (let i = 0; i < N; i++) {
      const TePrev = interp(env, pOfZ(z), 1), bPrev = Tp - TePrev;
      z += dz; const p = pOfZ(z);
      if (!sat) {
        Tp -= GD * dz / 1000; Tdp -= 1.8 * dz / 1000;
        if (Tp <= Tdp) { sat = true; lcl = { p, z, T: Tp }; }
      } else Tp -= gammaM(Tp, p) * dz / 1000;
      const Te = interp(env, p, 1), b = Tp - Te;
      const e = 9.81 * (((bPrev / (TePrev + 273.15)) + (b / (Te + 273.15))) / 2) * dz;
      zs.push(z); es.push(e); bs.push(b);
      path.push([p, Tp]); envPath.push([p, Te]);
    }
    let lfc = null, el = null, cape = 0, cin = 0;
    let top = bs.length - 1;
    while (top > 0 && bs[top] <= 0) top--;        // top of the positive run (= EL)
    if (bs[top] > 0) {
      let bot = top;
      while (bot > 0 && bs[bot - 1] > 0) bot--;   // base of that same run (= LFC)
      lfc = { p: pOfZ(zs[bot]), z: zs[bot] };
      el = { p: pOfZ(zs[top]), z: zs[top] };
      for (let i = bot; i <= top; i++) if (es[i] > 0) cape += es[i];
      for (let i = 0; i < bot; i++) if (es[i] < 0) cin += es[i];
    } else {
      for (let i = 0; i < es.length; i++) if (es[i] < 0) cin += es[i];
    }
    return { path, envPath, lcl, lfc, el, cape, cin };
  };
  // Chart geometry: viewBox 0 0 720 640
  const W = 720, H = 640, yBot = 590, yTop = 40;
  const yOfP = p => yBot - (Math.log(1050) - Math.log(p)) / (Math.log(1050) - Math.log(150)) * (yBot - yTop);
  const xOf = (T, y) => 90 + (T + 40) / 80 * 600 + (yBot - y) * 0.62;
  const pt = (p, T) => { const y = yOfP(p); return [xOf(T, y), y]; };
  const polyline = pts => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const KM = { 1000: '0.1', 850: '1.5', 700: '3.0', 500: '5.6', 400: '7.2', 300: '9.2', 250: '10.4', 200: '11.8', 150: '13.6' };

  const chartSVG = (P, prof) => {
    const ttl = prof.title || 'KOUN · 1200 UTC 19 May 2013 (synthetic profile)';
    const isobars = [1000, 850, 700, 500, 400, 300, 250, 200, 150].map(p => {
      const y = yOfP(p);
      return `<line x1="60" y1="${y}" x2="700" y2="${y}" stroke="#243349" stroke-width="1"/>
        <text x="54" y="${y + 4}" text-anchor="end" font-size="11" fill="#9AAAC2">${p}</text>
        ${KM[p] ? `<text x="54" y="${y + 18}" text-anchor="end" font-size="11" fill="#A9BAD3">${KM[p]} km</text>` : ''}`;
    }).join('');
    const isotherms = [];
    for (let T = -40; T <= 40; T += 10) {
      const [x0, y0] = pt(1050, T), [x1, y1] = pt(150, T);
      isotherms.push(`<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="#33455F" stroke-width="1"/>
        <text x="${x0 - 14}" y="${y0 + 14}" font-size="11" fill="#8FA3C4" transform="rotate(-38 ${x0 - 14} ${y0 + 14})">${T}°</text>`);
    }
    const dryAd = [];
    for (let T0 = -30; T0 <= 40; T0 += 10) {
      const pts = [];
      for (let p = 1000; p >= 250; p -= 25) pts.push(pt(p, T0 - GD * (zOfP(p) - zOfP(1000)) / 1000));
      dryAd.push(`<path d="${polyline(pts)}" fill="none" stroke="#2DD4BF" stroke-width="1" opacity=".55"/>`);
    }
    const moistAd = [];
    for (let T0 = -10; T0 <= 30; T0 += 10) {
      let T = T0; const pts = [];
      for (let p = 850; p >= 250; p -= 15) { pts.push(pt(p, T)); T -= gammaM(T, p) * (zOfP(p - 15) - zOfP(p)) / 1000; }
      moistAd.push(`<path d="${polyline(pts)}" fill="none" stroke="#F59E0B" stroke-width="1" stroke-dasharray="5 4" opacity=".6"/>`);
    }
    const mixr = [];
    for (let Td0 = -16; Td0 <= 24; Td0 += 8) {
      const pts = [];
      for (let p = 1000; p >= 500; p -= 25) pts.push(pt(p, Td0 - 1.8 * (zOfP(p) - zOfP(1000)) / 1000));
      mixr.push(`<path d="${polyline(pts)}" fill="none" stroke="#7C8DB0" stroke-width="1" stroke-dasharray="1.5 4" opacity=".7"/>`);
    }
    const trace = idx => prof.env.map(([p, T, Td]) => pt(p, idx === 1 ? T : Td));
    const barbs = (prof.barbs || []).map(([p, dir, kt]) => {
      const y = yOfP(p), x = 700;
      const rad = (dir - 180) * Math.PI / 180; // barb points where wind blows FROM
      const dx = Math.sin(rad), dy = -Math.cos(rad);
      let m = `<line x1="${x}" y1="${y}" x2="${x + dx * 16}" y2="${y + dy * 16}" stroke="#C3D0E6" stroke-width="1.8"/>`;
      let left = kt, bx = x + dx * 16, by = y + dy * 16, n = 0;
      const px = -dy, py = dx; // perpendicular for feathers
      while (left >= 50 && n < 3) { m += `<path d="M${bx} ${by} l${px * 7} ${py * 7} l${dx * 5} ${dy * 5} z" fill="#C3D0E6"/>`; left -= 50; n++; bx += dx * 3; by += dy * 3; }
      let fx = bx + dx * 3, fy = by + dy * 3;
      while (left >= 10) { m += `<line x1="${fx}" y1="${fy}" x2="${fx + px * 7}" y2="${fy + py * 7}" stroke="#C3D0E6" stroke-width="1.8"/>`; left -= 10; fx += dx * 4; fy += dy * 4; }
      if (left >= 5) m += `<line x1="${fx}" y1="${fy}" x2="${fx + px * 4}" y2="${fy + py * 4}" stroke="#C3D0E6" stroke-width="1.8"/>`;
      return `<g class="${P}-barb">${m}</g>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Skew-T log-P diagram">
      <title>${ttl}</title>
      <rect width="${W}" height="${H}" fill="#0B1526"/>
      <text x="385" y="24" text-anchor="middle" font-size="13" fill="#C7D3E8">${ttl}</text>
      <g class="fam fam-isobars" opacity="1">${isobars}</g>
      <g class="fam fam-isotherms" opacity="1" style="transition:opacity .3s">${isotherms.join('')}</g>
      <g class="fam fam-dry" opacity=".12" style="transition:opacity .3s">${dryAd.join('')}</g>
      <g class="fam fam-moist" opacity=".12" style="transition:opacity .3s">${moistAd.join('')}</g>
      <g class="fam fam-mixr" opacity=".1" style="transition:opacity .3s">${mixr.join('')}</g>
      <g class="fam fam-traces" opacity="1" style="transition:opacity .3s">
        <path class="tr-t" d="${polyline(trace(1))}" fill="none" stroke="#F87171" stroke-width="2.5"/>
        <path class="tr-td" d="${polyline(trace(2))}" fill="none" stroke="#34D399" stroke-width="2.5"/>
        <g class="barbs">${barbs}</g>
        <text x="698" y="${yBot + 22}" text-anchor="end" font-size="11" fill="#8FA3C4">wind barbs</text>
      </g>
      <g class="parcel-layer"></g>
      <text x="90" y="${H - 12}" font-size="11" fill="#9AAAC2">temperature (°C, skewed 45°) →</text>
    </svg>`;
  };
  // Parcel overlay: origin marker, dry+moist path, milepost badges, CAPE/CIN shading
  const parcelG = (prof, r, upto) => {
    // upto: 1 origin, 2 +dry/LCL, 3 +moist to LFC +CIN, 4 +EL, 5 +CAPE
    const HALO = 'style="paint-order:stroke" stroke="#0B1526" stroke-width="3.5" stroke-linejoin="round"';
    const [T0, Td0, p0] = prof.parcel;
    const [ox, oy] = pt(p0, T0);
    const orgTxt = `parcel origin (${T0.toFixed(0)}°/${Td0.toFixed(0)}° @ ${p0} hPa)`;
    const badges = []; // right-margin milepost labels, deconflicted before emission
    let g = `<circle cx="${ox}" cy="${oy}" r="6" fill="#F472B6" stroke="#0B1526" stroke-width="2"/>`;
    g += ox > 470
      ? `<text x="${ox - 11}" y="${oy - 8}" text-anchor="end" font-size="11" fill="#F472B6" ${HALO}>${orgTxt}</text>`
      : `<text x="${ox + 11}" y="${oy - 8}" font-size="11" fill="#F472B6" ${HALO}>${orgTxt}</text>`;
    if (upto >= 2 && r.lcl) {
      const lclIdx = r.path.findIndex(([p]) => p <= r.lcl.p);
      const dryPts = r.path.slice(0, Math.max(2, lclIdx + 1)).map(([p, T]) => pt(p, T));
      g += `<path class="pc-dry" d="${polyline(dryPts)}" fill="none" stroke="#F472B6" stroke-width="2.5"/>
        <line x1="60" y1="${yOfP(r.lcl.p)}" x2="700" y2="${yOfP(r.lcl.p)}" stroke="#F472B6" stroke-width="1" stroke-dasharray="4 4" opacity=".6"/>`;
      badges.push({ y: yOfP(r.lcl.p) - 6, fill: '#F472B6', txt: `LCL ≈ ${Math.round(r.lcl.p)} hPa · ~${(r.lcl.z / 1000).toFixed(1)} km` });
    }
    if (upto >= 3 && r.lcl) {
      const i0 = Math.max(0, r.path.findIndex(([p]) => p <= r.lcl.p));
      const i1 = r.lfc ? r.path.findIndex(([p]) => p <= r.lfc.p) : r.path.length - 1;
      const moistPts = r.path.slice(i0, Math.max(i0 + 2, i1 + 1)).map(([p, T]) => pt(p, T));
      g += `<path class="pc-moist" d="${polyline(moistPts)}" fill="none" stroke="#F472B6" stroke-width="2.5"/>`;
      if (r.lfc) {
        g += `<line x1="60" y1="${yOfP(r.lfc.p)}" x2="700" y2="${yOfP(r.lfc.p)}" stroke="#60A5FA" stroke-width="1" stroke-dasharray="4 4" opacity=".7"/>`;
        badges.push({ y: yOfP(r.lfc.p) + 14, fill: '#60A5FA', txt: `LFC ≈ ${Math.round(r.lfc.p)} hPa` });
        // CIN shading: parcel path origin→LFC vs env trace
        const cinPoly = r.path.slice(0, r.path.findIndex(([p]) => p <= r.lfc.p) + 1).map(([p, T]) => pt(p, T))
          .concat(r.envPath.slice(0, r.envPath.findIndex(([p]) => p <= r.lfc.p) + 1).map(([p, T]) => pt(p, T)).reverse());
        g += `<polygon class="pc-cin" points="${cinPoly.map(q => q.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="#60A5FA" opacity=".22"/>`;
      }
    }
    if (upto >= 4 && r.lcl) {
      const i0 = Math.max(0, r.path.findIndex(([p]) => p <= r.lcl.p));
      const moistPts = r.path.slice(i0).map(([p, T]) => pt(p, T));
      g += `<path class="pc-moist2" d="${polyline(moistPts)}" fill="none" stroke="#F472B6" stroke-width="2.5"/>`;
      if (r.el) {
        const yEl = Math.max(yOfP(r.el.p), yTop + 2); // EL can sit above the 150-hPa chart top
        g += `<line x1="60" y1="${yEl}" x2="700" y2="${yEl}" stroke="#9AAAC2" stroke-width="1" stroke-dasharray="4 4" opacity=".7"/>`;
        badges.push({ y: yOfP(r.el.p) < yTop + 2 ? yEl + 14 : yEl - 6, fill: '#9AAAC2', txt: `EL ≈ ${Math.round(r.el.p)} hPa` });
      }
    }
    if (upto >= 5 && r.lfc && r.el) {
      const i0 = r.path.findIndex(([p]) => p <= r.lfc.p), i1 = r.path.findIndex(([p]) => p <= r.el.p) + 1;
      const j0 = r.envPath.findIndex(([p]) => p <= r.lfc.p), j1 = r.envPath.findIndex(([p]) => p <= r.el.p) + 1;
      const capePoly = r.path.slice(i0, i1).map(([p, T]) => pt(p, T)).concat(r.envPath.slice(j0, j1).map(([p, T]) => pt(p, T)).reverse());
      g += `<polygon class="pc-cape" points="${capePoly.map(q => q.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="#F59E0B" opacity=".25"/>`;
      const mid = capePoly[Math.floor(capePoly.length / 3)];
      g += `<text x="${mid[0] - 78}" y="${mid[1]}" font-size="11" fill="#F59E0B" ${HALO}>CAPE ≈ ${Math.round(r.cape).toLocaleString()} J/kg</text>`;
      // CIN label anchored to the sliver between the traces below the LFC, clear of the CAPE label
      const k = Math.max(1, Math.floor(i0 * 0.62));
      const pp = pt(r.path[k][0], r.path[k][1]), pe = pt(r.envPath[k][0], r.envPath[k][1]);
      const lx = Math.min(pp[0], pe[0]) - 16, ly = (pp[1] + pe[1]) / 2;
      g += `<text x="${lx}" y="${ly}" text-anchor="end" font-size="11" fill="#60A5FA" ${HALO}>CIN ≈ ${Math.round(r.cin)} J/kg</text>`;
    }
    if (badges.length) { // stack the right-margin milepost labels with >=13 px vertical gaps
      badges.sort((a, b) => a.y - b.y);
      for (let i = 1; i < badges.length; i++) if (badges[i].y - badges[i - 1].y < 13) badges[i].y = badges[i - 1].y + 13;
      badges.forEach(b => { g += `<text x="694" y="${b.y}" text-anchor="end" font-size="11" fill="${b.fill}" ${HALO}>${b.txt}</text>`; });
    }
    return g;
  };

  /* ---- Mode: anatomy (#skewt) ---- */
  const mountAnatomy = root => {
    const stage = $('.skt-stage', root), controls = $('.skt-controls', root), readout = $('.skt-readout', root);
    stage.innerHTML = chartSVG('sk1', PROFILES.koun);
    const svg = $('svg', stage);
    const FAMS = [
      ['fam-isotherms', 'Isotherms', '<strong>Isotherms.</strong> Lines of equal temperature, tilted 45° so buoyancy reads as horizontal distance. Read any level&rsquo;s temperature where the red trace crosses the skewed grid.'],
      ['fam-dry', 'Dry adiabats', '<strong>Dry adiabats.</strong> Conserve potential temperature &theta;. An <em>unsaturated</em> parcel rising or sinking follows one, cooling ~9.8 K/km — the parcel&rsquo;s path from the surface to its LCL.'],
      ['fam-moist', 'Moist adiabats', '<strong>Moist adiabats.</strong> Conserve equivalent potential temperature &theta;<sub>e</sub>. A <em>saturated</em> parcel follows one above the LCL, cooling only ~4 K/km in warm, moist lower levels and steepening toward ~9 K/km aloft, thanks to latent heat release (&sect;3.1).'],
      ['fam-mixr', 'Mixing-ratio lines', '<strong>Mixing-ratio lines.</strong> Conserve moisture (w). A parcel&rsquo;s dewpoint slides down one as it rises; where its dry adiabat crosses its mixing-ratio line is the <strong>LCL</strong> (&sect;4.2).'],
      ['fam-traces', 'Traces + barbs', '<strong>Traces.</strong> Red = temperature, green = dewpoint; the red&ndash;green gap is the dewpoint depression — large aloft here means the dry elevated mixed layer (the cap). Barbs at right: half 5, full 10, pennant 50 kt, pointing where the wind blows <em>from</em>.']
    ];
    const pills = {};
    FAMS.forEach(([cls, name, gloss]) => {
      const b = document.createElement('button');
      b.className = 'pill'; b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', cls === 'fam-isobars' || cls === 'fam-traces' || cls === 'fam-isotherms' ? 'true' : 'false');
      b.innerHTML = `<span class="dot"></span>${name}`;
      b.addEventListener('click', () => {
        const on = b.getAttribute('aria-checked') !== 'true';
        b.setAttribute('aria-checked', String(on));
        $(`.${cls}`, svg).style.opacity = on ? '1' : (cls === 'fam-traces' ? '0' : '.12');
        if (cls !== 'fam-traces' && !on) $(`.${cls}`, svg).style.opacity = '.12';
        if (on) readout.innerHTML = gloss;
      });
      controls.appendChild(b); pills[name] = b;
    });
    // set initial state: isotherms + traces bright, the remaining families dim
    ['fam-dry', 'fam-moist', 'fam-mixr'].forEach(c => { $(`.${c}`, svg).style.opacity = '.12'; });
    $('[data-reset]', root)?.addEventListener('click', () => {
      Object.values(pills).forEach(b => b.setAttribute('aria-checked', 'false'));
      FAMS.forEach(([cls]) => { $(`.${cls}`, svg).style.opacity = (cls === 'fam-traces' || cls === 'fam-isotherms') ? '1' : '.12'; });
      pills['Traces + barbs'].setAttribute('aria-checked', 'true');
      pills['Isotherms'].setAttribute('aria-checked', 'true');
      readout.textContent = 'Default view: isobars and isotherms plus the KOUN temperature/dewpoint traces and wind barbs. Turn on another line family to decode it.';
    });
  };

  /* ---- Mode: trace (#parcel) — 5-step guided + explore ---- */
  const mountTrace = root => {
    const stage = $('.skt-stage', root), controls = $('.skt-controls', root), readout = $('.skt-readout', root);
    let prof = PROFILES.koun, dT = 0, dTd = 0, step = 1, mode = 'guided';
    const cinTxt = v => v <= -1 ? '&minus;' + Math.abs(Math.round(v)) : '0'; // CIN is reported as a negative energy everywhere on the site
    const STEPS = [
      r => `<span class="ts-step-no">Step 1 of 5 — parcel origin</span><p>The <strong>mixed-layer (ML) parcel</strong>: average the lowest ~100 hPa — here T ≈ 22 °C, T<sub>d</sub> ≈ 18 °C at the surface, mixing to a parcel origin of ~23.5 °C / 16.5 °C at 1000 hPa. This is the blob we lift.</p>`,
      r => `<span class="ts-step-no">Step 2 of 5 — dry adiabat to the LCL</span><p>Lift along a <strong>dry adiabat</strong> while the dewpoint slides along its mixing-ratio line. They meet at the <strong>LCL ≈ ${r.lcl ? Math.round(r.lcl.p) : '—'} hPa ≈ ~${r.lcl ? (r.lcl.z / 1000).toFixed(1) : '—'} km</strong> — cloud base.</p>`,
      r => `<span class="ts-step-no">Step 3 of 5 — moist adiabat to the LFC</span><p>Past the LCL the parcel follows a <strong>moist adiabat</strong> (latent heat&rsquo;s discount). It is still colder than the environment — the <strong class="cold">blue sliver is CIN ≈ ${cinTxt(r.cin)} J/kg</strong> — until it crosses the red trace at the <strong>LFC ≈ ${r.lfc ? Math.round(r.lfc.p) : '—'} hPa</strong>.</p>`,
      r => `<span class="ts-step-no">Step 4 of 5 — on to the EL</span><p>Now warmer than the environment, the parcel accelerates upward until the traces rejoin at the <strong>EL ≈ ${r.el ? Math.round(r.el.p) : '—'} hPa</strong> — very high today, the signature of an explosive updraft with an overshooting top (&sect;2.3).</p>`,
      r => `<span class="ts-step-no">Step 5 of 5 — read the energies</span><p>The amber area is the day&rsquo;s fuel: <strong class="warm">CAPE ≈ ${Math.round(r.cape).toLocaleString()} J/kg</strong>; the lid cost was <strong>CIN ≈ ${cinTxt(r.cin)} J/kg</strong>. (Analyzed: 2,448 and &minus;114 — this trace lands within ~6%; the residual is the price of a 13-level synthetic profile, ~.) Practise 5&ndash;10 traces and you can eyeball CAPE within ~200 J/kg.</p>`
    ];
    const render = () => {
      stage.innerHTML = chartSVG('sk2', prof);
      const svg = $('svg', stage);
      const [T0, Td0, p0] = prof.parcel;
      const r = lift(prof.env, T0 + dT, Td0 + dTd, p0);
      $('.parcel-layer', svg).innerHTML = parcelG({ parcel: [T0 + dT, Td0 + dTd, p0] }, r, mode === 'guided' ? step : 5);
      if (mode === 'guided') {
        readout.innerHTML = STEPS[step - 1](r);
        dots.forEach((d, i) => { i + 1 === step ? d.setAttribute('aria-current', 'step') : d.removeAttribute('aria-current'); });
        prev.disabled = step === 1; next.disabled = step === 5;
      } else {
        readout.innerHTML = `<strong>${prof.label}${dT || dTd ? ` (surface ${dT >= 0 ? '+' : ''}${dT} °C, dewpoint ${dTd >= 0 ? '+' : ''}${dTd} °C)` : ''}.</strong> LCL ~${r.lcl ? (r.lcl.z / 1000).toFixed(1) : '—'} km · LFC ${r.lfc ? Math.round(r.lfc.p) + ' hPa' : '—'} · EL ${r.el ? Math.round(r.el.p) + ' hPa' : '—'} · CAPE ≈ ${Math.round(r.cape).toLocaleString()} J/kg · CIN ≈ ${cinTxt(r.cin)} J/kg <span class="small">(lifting model, ~)</span>`;
        const at = `surface dewpoint ${dTd >= 0 ? 'plus' : 'minus'} ${Math.abs(dTd)} degrees; LCL approximately ${r.lcl ? Math.round(r.lcl.z) : 0} meters; CAPE about ${Math.round(r.cape)} joules per kilogram`;
        slT.setAttribute('aria-valuetext', `surface temperature ${dT >= 0 ? 'plus' : 'minus'} ${Math.abs(dT)} degrees`);
        slTd.setAttribute('aria-valuetext', at);
      }
    };
    // controls: mode tabs, stepper prev/next + dots, presets, sliders, reset
    const tabs = document.createElement('div'); tabs.className = 'tabs'; tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Trace mode');
    tabs.innerHTML = `<button role="tab" aria-selected="true" data-tmode="guided">Guided trace</button><button role="tab" aria-selected="false" data-tmode="explore" tabindex="-1">Explore</button>`;
    controls.appendChild(tabs);
    const guidedBox = document.createElement('div'); guidedBox.className = 'skt-guided';
    guidedBox.innerHTML = `<button class="btn-step" data-p="prev" aria-label="Previous step">&larr; Prev</button>
      <button class="btn-step" data-p="next" aria-label="Next step">Next &rarr;</button>`;
    const dotsBox = document.createElement('div'); dotsBox.className = 'stepper-dots';
    const dots = STEPS.map((s, i) => {
      const b = document.createElement('button');
      b.textContent = i + 1; b.setAttribute('aria-label', `Step ${i + 1} of 5`);
      b.addEventListener('click', () => { step = i + 1; render(); });
      dotsBox.appendChild(b); return b;
    });
    guidedBox.appendChild(dotsBox);
    controls.appendChild(guidedBox);
    const exploreBox = document.createElement('div'); exploreBox.className = 'skt-explore'; exploreBox.hidden = true;
    exploreBox.innerHTML = `<div class="tabs" role="tablist" aria-label="Sounding preset">` +
      [['koun', 'KOUN 12Z'], ['bmx', 'BMX 18Z'], ['capped', 'Capped bust'], ['tropical', 'Tropical']]
        .map(([k, l], i) => `<button role="tab" data-preset="${k}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${l}</button>`).join('') + `</div>
      <label class="skt-slider">Surface T ±<input type="range" min="-5" max="5" step="1" value="0" aria-label="Surface temperature adjustment, degrees Celsius"></label>
      <label class="skt-slider">Surface T<sub>d</sub> ±<input type="range" min="-5" max="5" step="1" value="0" aria-label="Surface dewpoint adjustment, degrees Celsius"></label>`;
    controls.appendChild(exploreBox);
    const resetBtn = document.createElement('button'); resetBtn.className = 'btn-reset'; resetBtn.textContent = 'Reset';
    controls.appendChild(resetBtn);
    const prev = $('[data-p="prev"]', guidedBox), next = $('[data-p="next"]', guidedBox);
    const [slT, slTd] = $$('input[type="range"]', exploreBox);
    prev.addEventListener('click', () => { step = Math.max(1, step - 1); render(); });
    next.addEventListener('click', () => { step = Math.min(5, step + 1); render(); });
    $$('[data-tmode]', tabs).forEach(t => t.addEventListener('click', () => {
      mode = t.dataset.tmode;
      $$('[data-tmode]', tabs).forEach(x => { x.setAttribute('aria-selected', String(x === t)); x.tabIndex = x === t ? 0 : -1; });
      guidedBox.hidden = mode !== 'guided'; exploreBox.hidden = mode !== 'explore';
      render();
    }));
    $$('[data-preset]', exploreBox).forEach(t => t.addEventListener('click', () => {
      prof = PROFILES[t.dataset.preset];
      $$('[data-preset]', exploreBox).forEach(x => { x.setAttribute('aria-selected', String(x === t)); x.tabIndex = x === t ? 0 : -1; });
      render();
    }));
    slT.addEventListener('input', () => { dT = +slT.value; render(); });
    slTd.addEventListener('input', () => { dTd = +slTd.value; render(); });
    resetBtn.addEventListener('click', () => {
      prof = PROFILES.koun; dT = 0; dTd = 0; step = 1; mode = 'guided';
      slT.value = 0; slTd.value = 0;
      $$('[data-tmode]', tabs).forEach(x => { const on = x.dataset.tmode === 'guided'; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; });
      $$('[data-preset]', exploreBox).forEach((x, i) => { x.setAttribute('aria-selected', String(i === 0)); x.tabIndex = i === 0 ? 0 : -1; });
      guidedBox.hidden = false; exploreBox.hidden = true;
      render();
    });
    render();
  };

  /* ---- Mode: diurnal (N4) ---- */
  const mountDiurnal = root => {
    const stage = $('.skt-stage', root), controls = $('.skt-controls', root), readout = $('.skt-readout', root);
    const DETENTS = ['koun', 'k15', 'k18', 'k21'];
    const LABEL = ['12Z (7 am)', '15Z (10 am)', '18Z (1 pm)', '21Z (4 pm)'];
    const NOTE = [
      'The observed morning sounding: MLCAPE ~2,450 J/kg, CIN ~&minus;114, LCL ~0.8&ndash;1.0 km. Everything today is downstream of this read.',
      'Mixing deepens; the warm nose still caps. Model read: CAPE ~3,000 · CIN ~&minus;185 — the cap is <em>temporarily</em> stronger as the inversion is eroded from below.',
      'CAPE ~3,700 · CIN ~&minus;120 and falling. Forecasters projected ~3,500&ndash;4,000 J/kg with CIN ~&minus;30 to &minus;50 by late afternoon (~).',
      '<strong>Cap nearly broken.</strong> CAPE ~3,900, CIN eroded to ~&minus;45 — within trigger range — so initiation is now only waiting on the dryline. The 12Z sounding understated the afternoon.'
    ];
    const NITE = 'Surface cooled ~12 &deg;F and decoupled — surface-based CAPE is gone. But the <strong>850-hPa barb has doubled (the nocturnal low-level jet)</strong>: 0&ndash;1 km SRH ramps after midnight, and an <em>elevated</em> parcel above the inversion still finds ~2,800 J/kg. This is how tame 00Z soundings precede violent overnight tornadoes (&sect;8.3).';
    let idx = 0, nite = false;
    const render = () => {
      const prof = nite ? PROFILES.knite : PROFILES[DETENTS[idx]];
      stage.innerHTML = chartSVG('sk3', prof);
      const svg = $('svg', stage);
      const r = lift(prof.env, ...prof.parcel);
      $('.parcel-layer', svg).innerHTML = parcelG({ parcel: prof.parcel }, r, 5);
      readout.innerHTML = `<strong>${nite ? 'Overnight (00&ndash;09Z)' : LABEL[idx]}.</strong> ${nite ? NITE : NOTE[idx]}`;
      sl.setAttribute('aria-valuetext', nite ? 'Overnight mode' : `${LABEL[idx]} sounding`);
      badge.hidden = !(!nite && idx === 3 && r.cin >= -50); // chip fires only when displayed CIN has eroded into trigger range
    };
    const sl = document.createElement('input');
    sl.type = 'range'; sl.min = 0; sl.max = 3; sl.step = 1; sl.value = 0; sl.className = 'cp-slider';
    sl.setAttribute('aria-label', 'Time of day, 12Z to 21Z');
    sl.addEventListener('input', () => { idx = +sl.value; render(); });
    const slWrap = document.createElement('div'); slWrap.className = 'cp-clock';
    const ticks = document.createElement('div'); ticks.className = 'cp-ticks';
    LABEL.forEach(l => { const s = document.createElement('span'); s.textContent = l; ticks.appendChild(s); });
    slWrap.append(sl, ticks);
    controls.appendChild(slWrap);
    const niteBtn = document.createElement('button');
    niteBtn.className = 'pill'; niteBtn.setAttribute('role', 'switch'); niteBtn.setAttribute('aria-checked', 'false');
    niteBtn.innerHTML = '<span class="dot"></span>Overnight &#8635;';
    niteBtn.addEventListener('click', () => {
      nite = !nite; niteBtn.setAttribute('aria-checked', String(nite));
      sl.disabled = nite; render();
    });
    controls.appendChild(niteBtn);
    const badge = document.createElement('span');
    badge.className = 'fav-badge on'; badge.hidden = true;
    badge.innerHTML = '&#9733; Cap broken — initiation possible';
    controls.appendChild(badge);
    render();
  };

  /* ---- Mode: explorer (#sounding-explorer, W3 T2) — draggable surface parcel ---- */
  const mountExplorer = root => {
    const stage = $('.skt-stage', root), controls = $('.skt-controls', root), readout = $('.skt-readout', root);
    // Explorer-only profile families (synthetic, ~; do not edit the shared PROFILES — other widgets read them).
    const EXPL = {
      eml: { label: 'Loaded-gun EML', title: 'Loaded-gun EML — rich Gulf moisture under a hot, dry elevated mixed layer (synthetic, ~)',
        note: 'The classic loaded gun: a warm, moist boundary layer capped by the hot, dry elevated mixed layer — big CAPE banked behind a real lid (&sect;4.7).',
        env: [[1000,30,21],[925,26,19],[850,20,13],[800,17,6],[750,13,0],[700,9,-7],[600,-3,-14],[500,-14,-22],[400,-27,-33],[300,-42,-48],[250,-54,-58],[200,-62,-66],[150,-69,-73]],
        barbs: [[975,170,15],[850,190,30],[700,220,40],[500,235,55],[300,245,70],[200,255,60]] },
      tropical: { label: 'Tropical moist', title: 'Tropical moist — nearly saturated through a deep warm column (synthetic, ~)',
        note: 'Saturated to the midlevels: tiny dewpoint depressions put the LCL near the ground; CAPE is modest but warm-rain efficient — the rainband-tornado profile (&sect;10.6).',
        env: [[1000,28,25],[925,25.5,23.5],[850,20.5,18],[800,17.5,14.5],[750,14,11.5],[700,10.5,8.5],[600,5.5,3.5],[500,-1,-3],[400,-11,-14],[300,-23.5,-27.5],[250,-33.5,-37.5],[200,-44.5,-47.5],[150,-54.5,-57.5]],
        barbs: [[975,130,20],[850,150,35],[700,170,30],[500,190,25],[300,200,20],[200,210,25]] },
      coldcore: { label: 'Cold-core', title: 'Cold-core — cold air aloft over a cool, moist surface (synthetic, ~)',
        note: 'Steep low-level lapse rates under cold midlevels: slim but usable CAPE, low LCL, low EL — the low-topped mini-supercell profile (&sect;10.7).',
        env: [[1000,17,11],[925,13,9],[850,7,4],[800,3,0],[750,-2,-5],[700,-6,-9],[600,-16,-20],[500,-28,-32],[400,-41,-45],[300,-52,-56],[250,-58,-62],[200,-62,-66],[150,-66,-70]],
        barbs: [[975,200,15],[850,220,30],[700,240,35],[500,250,40],[300,260,45],[200,265,40]] },
      weaklapse: { label: 'Weak lapse rate', title: 'Weak lapse rate — warm through the whole column (synthetic, ~)',
        note: 'Warm aloft: the parcel barely outruns the environment even with decent humidity — weak mid-level lapse rates strangle CAPE no matter how muggy it feels (&sect;4.3).',
        env: [[1000,27,20],[925,24,18],[850,20,14],[800,17,10],[750,14,7],[700,11,4],[600,2,-3],[500,-6,-10],[400,-17,-21],[300,-30,-34],[250,-37,-41],[200,-46,-50],[150,-54,-58]],
        barbs: [[975,160,10],[850,180,15],[700,200,20],[500,220,25],[300,230,25],[200,240,20]] }
    };
    let key = 'eml', dT = 0, dTd = 0;
    try { const sv = sc1.get('w3.snd', null);
      if (sv && EXPL[sv.key]) { key = sv.key; dT = clamp(+sv.dT || 0, -15, 15); dTd = clamp(+sv.dTd || 0, -15, 15); } } catch(_) {}
    const save = () => sc1.set('w3.snd', { key, dT, dTd });
    const y1k = yOfP(1000);
    const cinTxt = v => v <= -1 ? '&minus;' + Math.abs(Math.round(v)) : '0';
    const modEnv = () => {
      const e = EXPL[key].env.map(r => r.slice());
      e[0][1] += dT; e[0][2] = Math.min(e[0][1], e[0][2] + dTd);
      e[1][1] += dT * 0.5; e[1][2] = Math.min(e[1][1], e[1][2] + dTd * 0.5);
      return e;
    };
    let svg = null, trT = null, trTd = null, hT = null, hTd = null, lastR = null;
    const HALO = 'style="paint-order:stroke" stroke="#0B1526" stroke-width="3.5" stroke-linejoin="round"';
    const handleG = (h, x, val) => `
      <g class="skx-h" data-h="${h}" transform="translate(${x.toFixed(1)} ${y1k.toFixed(1)})" role="slider" tabindex="0"
         aria-label="${h === 'T' ? 'Surface temperature' : 'Surface dewpoint'}, degrees Celsius"
         aria-valuemin="-40" aria-valuemax="40" aria-valuenow="${val.toFixed(1)}" aria-valuetext="">
        <circle class="skx-hit" r="24" fill="transparent"/>
        <circle class="skx-ring" r="11" fill="#0B1526" stroke="${h === 'T' ? '#F87171' : '#34D399'}" stroke-width="2.5"/>
        <text x="17" y="4" font-size="11" font-weight="700" fill="${h === 'T' ? '#F87171' : '#34D399'}" ${HALO}>${h === 'T' ? 'T' : 'Td'} ${Math.round(val)}°</text>
      </g>`;
    const writeReadout = r => {
      const e = modEnv();
      const tS = e[0][1], tdS = e[0][2];
      const lclM = r.lcl ? Math.round(r.lcl.z) : null;
      let teach;
      if (!r.lfc) teach = 'No LFC: the parcel never outruns the environment — the fuel stays locked behind the lid.';
      else if (lclM !== null && lclM <= 1000) teach = `Low LCL (~${lclM.toLocaleString()} m): rich low-level humidity holds cloud base near the ground — less sub-cloud evaporation, a warmer RFD, and better tornado odds (&sect;5.4; guideline, ~).`;
      else if (lclM !== null && lclM <= 1500) teach = `Intermediate LCL (~${lclM.toLocaleString()} m): tornado odds fade as cloud base climbs through the ~1000&ndash;1500 m band — more sub-cloud evaporation chills the RFD (&sect;5.4, ~).`;
      else if (lclM !== null) teach = `High LCL (~${lclM.toLocaleString()} m): dry low levels raise cloud base; rain evaporating into the dry sub-cloud layer chills the RFD that tornadogenesis needs warm (&sect;5.4, ~).`;
      else teach = 'The parcel never saturates — no cloud at all from this surface air.';
      if (tS - tdS <= 3) teach += ' Dewpoint within ~3 °C of temperature — the boundary layer is nearly saturated, which is exactly what drags the LCL down.';
      readout.innerHTML = `<strong>${EXPL[key].label}${dT || dTd ? ` (surface ${dT >= 0 ? '+' : ''}${dT.toFixed(1)} °C, dewpoint ${dTd >= 0 ? '+' : ''}${dTd.toFixed(1)} °C)` : ''}.</strong> MLCAPE &asymp; ${Math.round(r.cape).toLocaleString()} J/kg &middot; CIN &asymp; ${cinTxt(r.cin)} J/kg &middot; LCL ~${lclM !== null ? (lclM / 1000).toFixed(1) + ' km' : '—'} &middot; LFC ${r.lfc ? Math.round(r.lfc.p) + ' hPa' : '—'} &middot; EL ${r.el ? Math.round(r.el.p) + ' hPa' : '—'} <span class="small">(ML parcel, simple lifting model, ~)</span><br>${teach}<br><span class="small">${EXPL[key].note}</span>`;
      const sum = `MLCAPE about ${Math.round(r.cape)} joules per kilogram, CIN ${Math.round(r.cin)}, LCL ${lclM !== null ? 'about ' + lclM + ' meters' : 'none'}, ${r.lfc ? 'LFC ' + Math.round(r.lfc.p) + ' hectopascals' : 'no LFC'}`;
      if (hT) { hT.setAttribute('aria-valuenow', tS.toFixed(1)); hT.setAttribute('aria-valuetext', `Surface temperature ${tS.toFixed(1)} degrees Celsius. ${sum}`); }
      if (hTd) { hTd.setAttribute('aria-valuenow', tdS.toFixed(1)); hTd.setAttribute('aria-valuetext', `Surface dewpoint ${tdS.toFixed(1)} degrees Celsius. ${sum}`); }
      lastR = r;
    };
    const updateDynamic = () => { // cheap path: traces + parcel + handles + readout, handles never destroyed mid-drag
      const env = modEnv();
      const T0 = (env[0][1] + env[1][1]) / 2, Td0 = (env[0][2] + env[1][2]) / 2;
      const r = lift(env, T0, Td0, 1000);
      trT.setAttribute('d', polyline(env.map(([p, T]) => pt(p, T))));
      trTd.setAttribute('d', polyline(env.map(([p, , Td]) => pt(p, Td))));
      $('.parcel-layer', svg).innerHTML = parcelG({ parcel: [T0, Td0, 1000] }, r, 5);
      hT.setAttribute('transform', `translate(${xOf(env[0][1], y1k).toFixed(1)} ${y1k.toFixed(1)})`);
      hTd.setAttribute('transform', `translate(${xOf(env[0][2], y1k).toFixed(1)} ${y1k.toFixed(1)})`);
      $('text', hT).textContent = `T ${Math.round(env[0][1])}°`;
      $('text', hTd).textContent = `Td ${Math.round(env[0][2])}°`;
      writeReadout(r);
    };
    const render = () => {
      const env = modEnv();
      const prof = { label: EXPL[key].label, title: EXPL[key].title, env, barbs: EXPL[key].barbs };
      const T0 = (env[0][1] + env[1][1]) / 2, Td0 = (env[0][2] + env[1][2]) / 2;
      const r = lift(env, T0, Td0, 1000);
      stage.innerHTML = chartSVG('sk4', prof);
      svg = $('svg', stage);
      $('.parcel-layer', svg).innerHTML = parcelG({ parcel: [T0, Td0, 1000] }, r, 5);
      svg.insertAdjacentHTML('beforeend', `<g class="skx-hs">${handleG('T', xOf(env[0][1], y1k), env[0][1])}${handleG('Td', xOf(env[0][2], y1k), env[0][2])}</g>`);
      trT = $('.tr-t', svg); trTd = $('.tr-td', svg);
      hT = $('.skx-h[data-h="T"]', svg); hTd = $('.skx-h[data-h="Td"]', svg);
      [hT, hTd].forEach(el => el.addEventListener('keydown', e => {
        const D = { ArrowLeft: -0.5, ArrowRight: 0.5, ArrowDown: -0.5, ArrowUp: 0.5 }[e.key];
        if (D == null) return;
        e.preventDefault();
        const h = el.dataset.h, base = EXPL[key].env;
        setSurf(h, (h === 'T' ? base[0][1] + dT : base[0][2] + dTd) + D * (e.shiftKey ? 4 : 1));
      }));
      writeReadout(r);
    };
    const setSurf = (h, val) => {
      const base = EXPL[key].env;
      if (h === 'T') { dT = clamp(val, -40, 40) - base[0][1];
        if (base[0][2] + dTd > base[0][1] + dT) dTd = base[0][1] + dT - base[0][2]; } // dewpoint can never exceed temperature
      else dTd = clamp(val, -40, Math.min(40, base[0][1] + dT)) - base[0][2];
      updateDynamic(); save();
    };
    // pointer drag (mouse + touch), delegated so full re-renders are safe
    let dragH = null;
    const toTemp = e => {
      const m = svg.getScreenCTM().inverse();
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
      return (p.x - 90 - (yBot - y1k) * 0.62) * 80 / 600 - 40;
    };
    stage.addEventListener('pointerdown', e => {
      const g = e.target.closest('.skx-h'); if (!g) return;
      dragH = g.dataset.h; g.focus({ preventScroll: true });
      try { g.setPointerCapture(e.pointerId); } catch(_) {}
      e.preventDefault();
    });
    stage.addEventListener('pointermove', e => { if (dragH) setSurf(dragH, toTemp(e)); });
    stage.addEventListener('pointerup', () => { dragH = null; });
    stage.addEventListener('pointercancel', () => { dragH = null; });
    // controls: family tabs + reset
    const tabs = document.createElement('div');
    tabs.className = 'tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Profile family');
    Object.entries(EXPL).forEach(([k, f], i) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'tab'); b.dataset.fam = k; b.textContent = f.label;
      b.setAttribute('aria-selected', String(k === key)); b.tabIndex = k === key ? 0 : -1;
      b.addEventListener('click', () => {
        key = k; dT = 0; dTd = 0;
        $$('[data-fam]', tabs).forEach(x => { x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
        render(); save();
      });
      tabs.appendChild(b);
    });
    controls.appendChild(tabs);
    const resetBtn = document.createElement('button');
    resetBtn.className = 'btn-reset'; resetBtn.textContent = 'Reset';
    resetBtn.addEventListener('click', () => {
      key = 'eml'; dT = 0; dTd = 0;
      $$('[data-fam]', tabs).forEach((x, i) => { x.setAttribute('aria-selected', String(i === 0)); x.tabIndex = i === 0 ? 0 : -1; });
      render(); save();
    });
    controls.appendChild(resetBtn);
    render();
  };

  $$('[data-skewt]').forEach(root => {
    const mode = root.dataset.skewt;
    if (mode === 'anatomy') mountAnatomy(root);
    else if (mode === 'trace') mountTrace(root);
    else if (mode === 'diurnal') mountDiurnal(root);
    else if (mode === 'explorer') mountExplorer(root);
  });
})();

/* 18. Indices dashboard + 60-second scan (N2) */
(() => {
  // Gauge definitions: bounds = segment edges; segs carry attention-ramp class + tier label.
  const G = [
    { key:'cape', name:'MLCAPE', unit:'J/kg', link:'ch04.html#cape', fmt:v=>Math.round(v).toLocaleString(), bounds:[0,500,1500,2500,4000],
      segs:[['m','weak'],['a','moderate'],['a','strong'],['r','extreme']], aria:'joules per kilogram' },
    { key:'cin', name:'MLCIN', unit:'J/kg', link:'ch04.html#cape', fmt:v=>'−'+Math.round(v), bounds:[0,25,100,250],
      segs:[['a','weak — premature'],['m','productive'],['r','strong — bust risk']], aria:'joules per kilogram inhibition' },
    { key:'lcl', name:'LCL', unit:'m', link:'ch04.html#parcel', fmt:v=>Math.round(v).toLocaleString(), bounds:[400,1000,1500,2200],
      segs:[['r','strongly favorable'],['a','intermediate'],['m','unfavorable']], aria:'meters, lifted condensation level' },
    { key:'lfc', name:'LFC', unit:'km', link:'ch04.html#parcel', fmt:v=>v.toFixed(1), bounds:[0.5,2,3,4.5],
      segs:[['r','low — rapid initiation'],['a','moderate'],['m','high']], aria:'kilometers, level of free convection' },
    { key:'el', name:'EL', unit:'km', link:'ch04.html#parcel', fmt:v=>v.toFixed(1), bounds:[7,10,12,15],
      segs:[['m','low'],['a','moderate'],['r','tall, intense']], aria:'kilometers, equilibrium level' },
    { key:'li', name:'LI', unit:'°C', link:'ch04.html#cape', fmt:v=>v.toFixed(0), bounds:[-9,-6,-4,-2,1],
      segs:[['r','strong–extreme'],['a','moderate'],['a','marginal'],['m','stable']], aria:'degrees, lifted index' },
    { key:'srh1', name:'0–1 km SRH', unit:'m²/s²', link:'ch06.html#helicity', fmt:v=>Math.round(v), bounds:[0,100,150,250,400,600],
      segs:[['m','weak'],['a','marginal'],['a','moderate–significant'],['r','strong'],['r','extreme']], aria:'meters squared per second squared, 0 to 1 km storm-relative helicity' },
    { key:'srh3', name:'0–3 km SRH', unit:'m²/s²', link:'ch06.html#helicity', fmt:v=>Math.round(v), bounds:[0,150,250,400,700],
      segs:[['m','weak'],['a','supportive'],['r','long-lived supercells'],['r','extreme']], aria:'meters squared per second squared, 0 to 3 km SRH' },
    { key:'shear', name:'0–6 km shear', unit:'kt', link:'ch06.html#shear', fmt:v=>Math.round(v), bounds:[0,20,35,45,80],
      segs:[['m','pulse/single-cell'],['a','multicell'],['a','supercell possible'],['r','violent supercells']], aria:'knots, 0 to 6 km bulk shear' },
    { key:'srw', name:'4–6 km SR wind', unit:'kt', link:'ch02.html#balance', fmt:v=>Math.round(v), bounds:[0,15,20,30,50],
      segs:[['m','HP lean'],['a','transitional'],['a','classic/LP'],['r','classic/LP']], aria:'knots, mid-level storm-relative wind' },
    { key:'dcape', name:'DCAPE', unit:'J/kg', link:'ch04.html#cape', fmt:v=>Math.round(v).toLocaleString(), bounds:[0,600,1000,1200,1800],
      segs:[['m','modest'],['a','gusty'],['a','strong downdrafts'],['r','damaging winds']], aria:'joules per kilogram, downdraft CAPE' },
    { key:'pw', name:'PW', unit:'″', link:'ch04.html#cape', fmt:v=>v.toFixed(1), bounds:[0,1,1.5,2,3],
      segs:[['m','dry'],['a','moderate'],['a','moist'],['r','tropical / flood']], aria:'inches, precipitable water' }
  ];
  // Analyzed values from the digests (~); a few synthetic estimates where the sources are silent (marked in caption).
  const SND = {
    koun: { label:'KOUN 12Z', vals:{cape:2448,cin:114,lcl:800,lfc:2.9,el:11.9,li:-4,srh1:501,srh3:430,shear:52,srw:37,dcape:1564,pw:1.2}, stp:'~4.1 (fixed) · ~4.2 (effective)',
      synth:{capeShape:'fat', hodo:'curved — looped', srh:'extreme', lcl:'low', lapse:'strong', sars:'quality', threat:'violent tornadoes', fly:'a moderate morning cap, expected to erode'} },
    bmx: { label:'BMX 18Z', vals:{cape:2700,cin:40,lcl:700,lfc:1.8,el:12.2,li:-6,srh1:400,srh3:700,shear:70,srw:35,dcape:900,pw:1.6}, stp:'~10–12 (~)',
      est:['cin','lfc','li','dcape','pw'], // synthetic estimates — the Cordova digest is silent on these
      synth:{capeShape:'fat', hodo:'curved — a large loop', srh:'extreme', lcl:'low', lapse:'strong', sars:'quality', threat:'violent, long-track tornadoes', fly:'morning QLCS rounds had worked the atmosphere over'} },
    capped: { label:'Capped bust', vals:{cape:2600,cin:280,lcl:900,lfc:3.4,el:11.0,li:-5,srh1:80,srh3:120,shear:45,srw:30,dcape:900,pw:1.3}, stp:'~0 (CIN term zeroed)',
      synth:{capeShape:'tall-skinny', hodo:'curved', srh:'moderate', lcl:'low', lapse:'strong', sars:'loose', threat:'nothing — the gun never fires', fly:'a strong cap with no trigger (blue-sky bust)'} },
    tropical: { label:'Tropical', vals:{cape:1500,cin:40,lcl:550,lfc:1.2,el:10.5,li:-4,srh1:350,srh3:400,shear:25,srw:15,dcape:300,pw:2.6}, stp:'n/a — use SRH + LCL directly',
      synth:{capeShape:'fat', hodo:'straight-ish', srh:'extreme', lcl:'low', lapse:'weak', sars:'quality', threat:'numerous weak–moderate rainband tornadoes', fly:'waterlogged profiles and marginal lapse rates'} }
  };
  const segPos = (g, v) => {
    const b = g.bounds;
    for (let i = 0; i < g.segs.length; i++) {
      const lo = b[i], hi = b[i + 1];
      if (v <= hi || i === g.segs.length - 1) return { i, t: clamp((v - lo) / (hi - lo || 1), 0.06, 0.94) };
    }
  };
  const gaugeHTML = (snd, g) => {
    const v = snd.vals[g.key], { i, t } = segPos(g, v);
    const w = 100 / g.segs.length;
    return `<div class="gauge" data-g="${g.key}" role="img" aria-label="${g.name} ${g.fmt(v)} ${g.aria}, ${g.segs[i][1]} tier">
      <a class="gauge-name" href="${g.link}">${g.name}</a>
      <span class="gauge-val">${g.fmt(v)}<span class="gauge-unit">${g.unit}</span></span>
      <span class="gauge-band">${g.segs.map(([c], j) => `<span class="gseg g-${c}" style="left:${j * w}%;width:${w}%"></span>`).join('')}
        <span class="gauge-needle" style="left:${(i + t) * w}%"></span></span>
      <span class="gauge-tier">${g.segs[i][1]}${(snd.est || []).includes(g.key) ? ' <span class="gauge-est" title="Estimated — not in the analyzed dataset">est.</span>' : ''}</span>
    </div>`;
  };
  const renderGrid = (grid, snd) => { grid.innerHTML = G.map(g => gaugeHTML(snd, g)).join(''); };

  /* Dashboard mode (#index-box) */
  $$('[data-gauges="dashboard"]').forEach(root => {
    const grid = $('.gauge-grid', root), tabs = $('.gauge-tabs', root), readout = $('.gauge-readout', root);
    let cur = 'koun';
    const set = k => {
      cur = k;
      grid.classList.add('switching');
      setTimeout(() => { renderGrid(grid, SND[k]); grid.classList.remove('switching'); }, motionOK() ? 180 : 0);
      $$('[role="tab"]', tabs).forEach(t => { t.setAttribute('aria-selected', String(t.dataset.snd === k)); t.tabIndex = t.dataset.snd === k ? 0 : -1; });
      readout.innerHTML = `<strong>${SND[k].label}.</strong> Composite check: STP ${SND[k].stp} (&sect;4.5). Gauge names link to the sections that teach them.`;
    };
    Object.entries(SND).forEach(([k, s], i) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'tab'); b.dataset.snd = k; b.textContent = s.label;
      b.setAttribute('aria-selected', String(i === 0)); b.tabIndex = i === 0 ? 0 : -1;
      b.addEventListener('click', () => set(k));
      tabs.appendChild(b);
    });
    renderGrid(grid, SND[cur]);
    set('koun');
  });

  /* Scan mode (#sixty-second) */
  $$('[data-gauges="scan"]').forEach(root => {
    const grid = $('.gauge-grid', root), controls = $('.scan-controls', root), readout = $('.scan-readout', root), card = $('.synth-card', root);
    let cur = 'koun', step = 1;
    const STEPS = [
      { n:'1 · Parcel traces', spot:['cape','cin'], t: s => `How much instability, and what shape? <strong>${s.label}: MLCAPE ${s.vals.cape.toLocaleString()} J/kg (${s.synth.capeShape}) with CIN −${s.vals.cin}</strong> — ${cur === 'capped' ? 'fuel with no way to release it' : 'a loaded gun, cap permitting'}.` },
      { n:'2 · Hodograph', spot:['srh1','srh3','shear'], t: s => `Shear and spin: 0–1 km SRH <strong>${s.vals.srh1}</strong>, 0–3 km <strong>${s.vals.srh3}</strong>, 0–6 km shear <strong>${s.vals.shear} kt</strong> — hodograph ${s.synth.hodo} (&sect;6.4).` },
      { n:'3 · LCL', spot:['lcl'], t: s => `The tornado modulator: LCL <strong>~${s.vals.lcl} m</strong> — ${s.synth.lcl} (&sect;4.2, &sect;5.4).` },
      { n:'4 · Lapse rates & θe', spot:['dcape','pw','li'], t: s => `Mid-level structure: LI ${s.vals.li}, DCAPE ${s.vals.dcape.toLocaleString()} J/kg, PW ${s.vals.pw}″ — the hail / downburst / flood read (&sect;4.3).` },
      { n:'5 · Composites', spot:['cape','srh1','shear','lcl','cin'], t: s => `Sanity check only: STP ${s.stp}. Internally consistent? (&sect;4.5)` },
      { n:'6 · SARS analogues', spot:[], t: s => `Historical precedent: <strong>${s.synth.sars}</strong> matches ${cur === 'koun' ? '— 3 May 1999, 27 Apr 2011 (BMX), 24 May 2011. When quality matches all produced violent tornadoes, the burden of proof flips to explaining why today differs' : 'to comparable events'}. Analogue climatology, not probability (&sect;4.6).` },
      { n:'7 · Fly in the ointment', spot:[], t: s => `What could go wrong? <strong>${s.synth.fly}</strong>. If you cannot name the fly, you have not finished the scan.` }
    ];
    const render = () => {
      const s = SND[cur];
      renderGrid(grid, s);
      const spot = STEPS[step - 1].spot;
      $$('.gauge', grid).forEach(gEl => {
        gEl.classList.toggle('spot', spot.includes(gEl.dataset.g));
        gEl.classList.toggle('dim', step < 7 && spot.length > 0 && !spot.includes(gEl.dataset.g));
      });
      readout.innerHTML = `<span class="ts-step-no">Step ${step} of 7 — ${STEPS[step - 1].n.replace(/^\d · /, '')}</span><p>${STEPS[step - 1].t(s)}</p>`;
      dots.forEach((d, i) => { i + 1 === step ? d.setAttribute('aria-current', 'step') : d.removeAttribute('aria-current'); });
      prev.disabled = step === 1; next.disabled = step === 7;
      card.hidden = step !== 7;
      if (step === 7) {
        card.innerHTML = `<h4 style="margin-top:0">The one-sentence synthesis</h4>
        <p>&ldquo;Today we have <strong>${s.synth.capeShape}</strong> CAPE, a <strong>${s.synth.hodo}</strong> hodograph with <strong>${s.synth.srh}</strong> 0–1 km SRH, <strong>${s.synth.lcl}</strong> LCL, <strong>${s.synth.lapse}</strong> mid-level lapse rates, STP of <strong>${s.stp.split(' ')[0]}</strong>, and <strong>${s.synth.sars}</strong> SARS matches — primary threat is <strong>${s.synth.threat}</strong>, with ${s.synth.fly.includes('no') || cur === 'bmx' ? 'a manageable' : 'a'} fly in the ointment: <em>${s.synth.fly}</em>.&rdquo;</p>
        ${cur === 'koun' || cur === 'bmx' ? '<span class="fav-badge on">&#9733; This read &rarr; PDS Tornado Watch (&sect;15.1)</span>' : ''}`;
      }
    };
    // preset tabs + stepper controls
    const tabs = document.createElement('div'); tabs.className = 'tabs'; tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Sounding preset');
    Object.entries(SND).forEach(([k, s], i) => {
      const b = document.createElement('button');
      b.setAttribute('role', 'tab'); b.dataset.snd = k; b.textContent = s.label;
      b.setAttribute('aria-selected', String(i === 0)); b.tabIndex = i === 0 ? 0 : -1;
      b.addEventListener('click', () => { cur = k; step = 1;
        $$('[role="tab"]', tabs).forEach(t => { t.setAttribute('aria-selected', String(t === b)); t.tabIndex = t === b ? 0 : -1; });
        render(); });
      tabs.appendChild(b);
    });
    controls.appendChild(tabs);
    const stepBox = document.createElement('div'); stepBox.className = 'skt-guided';
    prev = document.createElement('button'); prev.className = 'btn-step'; prev.textContent = '← Prev'; prev.setAttribute('aria-label', 'Previous scan step');
    next = document.createElement('button'); next.className = 'btn-step'; next.textContent = 'Next →'; next.setAttribute('aria-label', 'Next scan step');
    const dotsBox = document.createElement('div'); dotsBox.className = 'stepper-dots';
    var dots = STEPS.map((s, i) => {
      const b = document.createElement('button');
      b.textContent = i + 1; b.setAttribute('aria-label', `Scan step ${i + 1} of 7`);
      b.addEventListener('click', () => { step = i + 1; render(); });
      dotsBox.appendChild(b); return b;
    });
    prev.addEventListener('click', () => { step = Math.max(1, step - 1); render(); });
    next.addEventListener('click', () => { step = Math.min(7, step + 1); render(); });
    stepBox.append(prev, dotsBox, next);
    controls.appendChild(stepBox);
    var prev, next; // hoist-safe assignments above via function-scope var
    render();
  });
})();
/* 19. STP decomposition sliders (N3) */
(() => {
  const root = $('#stp-diagram'); if (!root) return;
  const stage = $('.stp-stage', root), controls = $('.stp-controls', root), readout = $('.stp-readout', root);
  const S = [
    { key:'cape', name:'MLCAPE', unit:'J/kg', min:0, max:4000, step:50, v:2448, term:v=>v/1500, tname:'CAPE/1500' },
    { key:'srh', name:'ESRH', unit:'m²/s²', min:0, max:600, step:10, v:501, term:v=>v/150, tname:'ESRH/150' },
    { key:'bwd', name:'EBWD', unit:'m/s', min:0, max:30, step:1, v:27, term:v=>v/20, tname:'EBWD/20 m/s' },
    { key:'lcl', name:'MLLCL', unit:'m', min:400, max:2200, step:50, v:800, term:v=>(2000-v)/1000, tname:'(2000−LCL)/1000' },
    { key:'cin', name:'MLCIN', unit:'J/kg', min:0, max:300, step:5, v:114, term:v=>(200-v)/150, tname:'(200+CIN)/150', neg:true }
  ];
  let fixed = false;
  const termOf = (s, v) => {
    let t = s.term(v);
    if (s.key === 'cin') t = Math.max(0, t);
    if (fixed && s.key === 'bwd') t = Math.min(1.5, v / 12); // legacy shear normalization /12 m/s, cap 1.5
    return t;
  };
  // Thompson et al. 2012 effective-layer bounds: EBWD term capped at 1.5 (zeroed if EBWD < 6 m/s),
  // LCL and CIN terms bounded [0, 1]; the CAPE and ESRH terms are NOT capped.
  const effTerm = (s, t, v) => {
    if (s.key === 'bwd') return v < 6 ? 0 : Math.min(1.5, t);
    if (s.key === 'lcl' || s.key === 'cin') return clamp(t, 0, 1);
    return t;
  };
  const capOf = s => s.key === 'bwd' ? 1.5 : (s.key === 'lcl' || s.key === 'cin') ? 1 : null;
  const render = () => {
    const vals = S.map(s => ({ s, v: +inputs[s.key].value, t: termOf(s, +inputs[s.key].value) }));
    const contrib = vals.map(x => fixed ? x.t : effTerm(x.s, x.t, x.v));
    const product = contrib.reduce((a, b) => a * b, 1);
    stage.innerHTML = `<div class="stp-flex">
      <div class="stp-sliders">${vals.map(({ s, v }) => `
        <label class="stp-slider"><input type="range" data-k="${s.key}" min="${s.min}" max="${s.max}" step="${s.step}" value="${v}" orient="vertical"
          aria-orientation="vertical" aria-label="${s.name}" aria-valuetext="${s.neg ? 'minus ' : ''}${v} ${s.unit}">
        <span class="stp-sval">${s.neg ? '−' : ''}${v}</span><span class="stp-sname">${s.name}</span></label>`).join('')}
      </div>
      <div class="stp-bars">${vals.map(({ s, t }, i) => `
        <div class="stp-bar-row ${contrib[i] === Math.min(...contrib) ? 'limiter' : ''}">
          <span class="stp-bname">${s.tname}</span>
          <span class="stp-track"><span class="stp-ghost" style="width:${clamp(t / 4 * 100, 0, 100)}%"></span>
            <span class="stp-fill" style="width:${clamp(contrib[i] / 4 * 100, 0, 100)}%"></span>
            ${!fixed && capOf(s) !== null ? `<span class="stp-capline" style="left:${capOf(s) / 4 * 100}%"></span>` : ''}</span>
          <span class="stp-bval">${contrib[i].toFixed(2)}${!fixed && t > contrib[i] + 0.005 ? ` <span class="stp-raw">(raw ${t.toFixed(2)})</span>` : ''}</span>
        </div>`).join('')}
        <div class="stp-product">STP<sub>${fixed ? 'fixed-style' : 'eff'}</sub> = <strong>${product.toFixed(2)}</strong>
          <span class="stp-tier">${product < 1 ? 'low' : product < 2 ? 'elevated' : product < 3 ? 'high' : product < 5 ? 'very high / extreme' : 'major-outbreak territory (&ge;5)'}</span></div>
      </div></div>`;
    const lim = vals[contrib.indexOf(Math.min(...contrib))], limC = Math.min(...contrib);
    readout.innerHTML = `<strong>${fixed ? 'Fixed-layer-style estimate (~, formulation-dependent)' : 'Effective-layer STP'} = ${product.toFixed(2)}</strong> — ${fixed
      ? 'legacy outputs normalize shear at 12 m/s (cap 1.5) and leave other terms uncapped, so values above 4 are possible (KOUN analyzed 4.1; BMX-style days ran ~10–12, ~).'
      : `limiting ingredient: <strong>${lim.s.tname} — ${limC.toFixed(2)}</strong>. Only the shear, LCL, and CIN terms are bounded; the CAPE and SRH terms are uncapped. A composite is only as informative as its weakest term.`}`;
    $$('input[type="range"]', stage).forEach(inp => inp.addEventListener('input', render));
  };
  const inputs = {};
  // preset buttons + formulation toggle
  const PRESETS = [
    ['KOUN 12Z — limiter: CIN', [2448, 501, 27, 800, 114]],
    ['Cap eroded (CIN −30)', [2448, 501, 27, 800, 30]],
    ['High LCL 1700 m — collapse', [2448, 501, 27, 1700, 114]],
    ['Worked example (~3.6)', [2500, 300, 26, 800, 75]]
  ];
  PRESETS.forEach(([label, vs]) => {
    const b = document.createElement('button');
    b.className = 'pill'; b.innerHTML = `<span class="dot"></span>${label}`;
    b.addEventListener('click', () => {
      S.forEach((s, i) => { s.v = vs[i];
        const el = $(`input[data-k="${s.key}"]`, stage); if (el) el.value = vs[i]; });
      if (label.startsWith('Worked')) readout.dataset.note = '1';
      render();
      if (label.startsWith('Worked')) readout.innerHTML += ' <span class="small">50 kt ≈ 26 m/s, so the shear term is 26/20 = 1.30 and the product is 1.67 × 2.00 × 1.30 × 1.00 × 0.83 ≈ 3.6 — the CAPE and SRH terms run above 1 uncapped, and the bounded CIN term (0.83) is still the brake (~).</span>';
    });
    controls.appendChild(b);
  });
  const ft = document.createElement('button');
  ft.className = 'pill'; ft.setAttribute('role', 'switch'); ft.setAttribute('aria-checked', 'false');
  ft.innerHTML = '<span class="dot"></span>Fixed-layer formulation';
  ft.addEventListener('click', () => { fixed = !fixed; ft.setAttribute('aria-checked', String(fixed)); render(); });
  controls.appendChild(ft);
  // initial slider state map (render rebuilds inputs each time; keep refs via name)
  S.forEach(s => { inputs[s.key] = { get value() { const el = $(`input[data-k="${s.key}"]`, stage); return el ? el.value : s.v; }, set value(x) { s.v = x; } }; });
  render();
})();
/* 20. Archetype gallery tabs (static, cheap) */
(() => {
  const root = $('#arch-diagram'); if (!root) return;
  const tabsBox = $('.arch-tabs', root), panel = $('.arch-panel', root);
  const ARCH = [
    ['Plains tornadic', '<strong>Classic Plains tornadic.</strong> MLCAPE 2000–3500, CIN 50–150, a strongly curved or looped hodograph, 0–1 km SRH above 300–500, LCL below 1000 m, an EML cap, STP above 3–5 (KOUN; 3 May 1999; 24 May 2011). <strong>Threat: violent tornadoes.</strong>'],
    ['HP supercell', '<strong>High-precipitation supercell.</strong> High CAPE but weak 4–6 km storm-relative wind (&lt; 15–20 kt), PW 1.8–2.2″, higher LCL — rain wraps the updraft and the cold pool dominates (&sect;2.1). <strong>Threat: flash flood and wind; weaker, brief, rain-wrapped tornadoes.</strong>'],
    ['LP supercell', '<strong>Low-precipitation supercell.</strong> Deep shear above 50 kt, PW below 1.0–1.2″, high LCL 1500–2000+ m — the sculpted &ldquo;barber-pole&rdquo; storms of the High Plains (&sect;2.1). <strong>Threat: large hail; lower tornado probability.</strong>'],
    ['Cold-core / mini', '<strong>Cold-core / mini-supercell.</strong> CAPE only 800–1500 but extreme shear/SRH, a low tropopause, often elevated or post-frontal — compressed, low-topped storms (&sect;8.3). <strong>Threat: brief but intense tornadoes, occasionally EF2–EF3.</strong>'],
    ['QLCS', '<strong>QLCS.</strong> DCAPE above 1200, strong low-level shear, a straight or slightly curved hodograph with high 0–1 km SRH but weak deep curvature (&sect;7.5). <strong>Threat: damaging winds; embedded brief tornadoes, EF2+ possible.</strong>'],
    ['Derecho / MCS', '<strong>Derecho / progressive MCS.</strong> Very high DCAPE with strong mid-level flow, a loaded-gun or uncapped profile, straight hodograph, high PW — the complex propagates downshear on its own cold pool (&sect;3.3). <strong>Threat: widespread damaging winds above 80–100 mph.</strong>'],
    ['Capped loaded gun', '<strong>Capped loaded gun that fails to fire.</strong> CAPE 2500+, CIN beyond 200–300, an EML, and weak forcing — the ingredients sit unused (&sect;6.1, &sect;8.2). <strong>Threat: the classic bust — nothing happens.</strong>'],
    ['Tropical', '<strong>Tropical / landfalling hurricane.</strong> CAPE 1000–2000, 0–1 km SRH above 300–400 from the onshore low-level jet, LCL below 600–800 m, PW above 2.5″ (&sect;8.3). <strong>Threat: numerous weak–moderate rainband tornadoes.</strong>']
  ];
  ARCH.forEach(([label, html], i) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'tab'); b.textContent = label;
    b.setAttribute('aria-selected', String(i === 0)); b.tabIndex = i === 0 ? 0 : -1;
    b.addEventListener('click', () => {
      $$('[role="tab"]', tabsBox).forEach(t => { t.setAttribute('aria-selected', String(t === b)); t.tabIndex = t === b ? 0 : -1; });
      panel.innerHTML = html;
    });
    b.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const tabs = $$('[role="tab"]', tabsBox);
      const n = (i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      tabs[n].click(); tabs[n].focus();
    });
    tabsBox.appendChild(b);
  });
  panel.innerHTML = ARCH[0][1];
})();
/* 21. Quiz decks (N8): one card at a time, progress dots, gated Next */
(() => {
  $$('.quiz-deck').forEach(deck => {
    const cards = $$('.quiz', deck), dotsBox = $('.deck-dots', deck),
          nextBtn = $('.deck-next', deck), chip = $('.deck-chip', deck);
    let i = 0, correct = 0;
    const dots = cards.map((c, j) => {
      const d = document.createElement('span');
      d.className = 'deck-dot'; d.textContent = '●';
      dotsBox.appendChild(d); return d;
    });
    const countCorrect = () => cards.filter(c => {
      const w = $('.opt[data-correct="true"]', c);
      return w && w.getAttribute('aria-checked') === 'true';
    }).length;
    const sync = () => {
      cards.forEach((c, j) => { c.hidden = j !== i; });
      dots.forEach((d, j) => d.classList.toggle('on', j === i || (j < i)));
      nextBtn.hidden = !cards[i].classList.contains('answered') || i >= cards.length - 1;
      chip.hidden = correct < cards.length;
      if (correct >= cards.length) chip.textContent = `✓ Deck complete — ${correct}/${cards.length} correct`;
    };
    // watch for quiz answers via the existing delegation: observe class + aria-checked changes
    const mo = new MutationObserver(() => {
      correct = countCorrect();
      sync();
    });
    cards.forEach(c => mo.observe(c, { attributes: true, attributeFilter: ['class', 'aria-checked'], subtree: true }));
    nextBtn.addEventListener('click', () => {
      if (i < cards.length - 1) { i++; sync();
        const q = $('.q', cards[i]); if (q) cards[i].scrollIntoView({ behavior: motionOK() ? 'smooth' : 'auto', block: 'nearest' });
      }
    });
    sync();
  });
})();



/* 22. Cordova timeline (N6) */
(() => {
  const root = $('#cordova-timeline'); if (!root) return;
  const AXIS0 = 19.5, AXIS1 = 26.5, SPAN = AXIS1 - AXIS0; // UTC hours: 19:30 27 Apr → 02:30 28 Apr
  const PHASES = [
    { t0: 19.5, t1: 20.67, name: 'Organization — the supercell crosses Mississippi into Alabama (initiated ~18–19 UTC in MS)', tor: 'None yet', cap: 'hook intensifying', rec: false },
    { t0: 20.67, t1: 22.93, name: 'Cycle 1 — Cordova–Blountsville EF4 on the ground (3:40–5:56 p.m. CDT / 20:40–22:56 UTC — 2 h 16 min)', tor: 'EF4 · 127.8 mi · 170 mph', cap: 'hook + TDS', rec: false },
    { t0: 22.93, t1: 23.32, name: 'Re-genesis — occlusion; new mesocyclone downstream (reconstructed from §7.6)', tor: 'Between tornadoes', cap: 'occluded; new couplet east', rec: true },
    { t0: 23.32, t1: 24.0, name: 'Cycle 2 — Rainsville–DeKalb EF5 (6:19 p.m. CDT / 23:19 UTC, evening transition)', tor: 'EF5 · 36.6 mi · 210 mph', cap: 'hook + TDS', rec: false },
    { t0: 24.0, t1: 24.25, name: 'Re-genesis — the third wrap (reconstructed)', tor: 'Between tornadoes', cap: 'occluded; new couplet east', rec: true },
    { t0: 24.25, t1: 25.0, name: 'Cycle 3 — Ringgold–Apison–Cleveland EF4 crosses into GA/TN after sunset (8:15 p.m. EDT / 00:15 UTC)', tor: 'EF4 · 54.75 mi · 190 mph', cap: 'hook + TDS', rec: false },
    { t0: 25.5, t1: 26.5, name: 'Dissipation over Tennessee (~01:30 UTC)', tor: 'None', cap: 'hook weakening', rec: false }
  ];
  const TORS = [
    { t: 20.1, ef: 1, l: 'Brief tornado, 1 of 5 (time/rating approximate ~)' },
    { t: 20.67, ef: 4, l: 'Cordova–Blountsville EF4 — 3:40 p.m. CDT / 20:40 UTC — jump to its card', card: 0 },
    { t: 23.32, ef: 5, l: 'Rainsville EF5 — 6:19 p.m. CDT / 23:19 UTC — jump to its card', card: 1 },
    { t: 24.25, ef: 4, l: 'Ringgold EF4 — 8:15 p.m. EDT / 00:15 UTC — jump to its card', card: 2 },
    { t: 25.2, ef: 2, l: 'Brief satellite tornado, 5 of 5 (time/rating approximate ~)' }
  ];
  const fmt = t => `${String(Math.floor(t) % 24).padStart(2, '0')}:${String(Math.round((t % 1) * 60)).padStart(2, '0')}`;
  const fmtZ = t => `${fmt(t)} UTC${t >= 24 ? ' (28 Apr)' : ''}`;
  const x = t => 40 + (t - AXIS0) / SPAN * 820;
  const svg = $('.tl-svg', root), phaseEl = $('.tl-phase', root), torEl = $('.tl-tor', root),
        scopeSvg = $('.tl-scope svg', root), scopeCap = $('.tl-scope-cap', root),
        readout = $('.tl-readout', root), slider = $('.tl-slider', root);
  const EFC = ['#64748E', '#7C8DB0', '#F2A93B', '#F59E0B', '#F87171', '#B91C1C'];
  svg.innerHTML = PHASES.map((p, i) =>
    `<rect x="${x(p.t0)}" y="20" width="${Math.max(3, x(p.t1) - x(p.t0))}" height="56" rx="6"
      fill="${p.rec ? '#1B2740' : '#243349'}" stroke="#33455F" class="tl-band" data-i="${i}" style="cursor:pointer"/>
     ${i > 0 && (p.t1 - p.t0) / SPAN * 820 >= 52 ? `<text x="${x(p.t0) + 6}" y="38" font-size="11" fill="#7C8DB0">${fmt(p.t0)}Z</text>` : ''}`
  ).join('') +
    TORS.map(t => `<g class="tl-marker" style="cursor:pointer" data-t="${t.t}"${t.card !== undefined ? ` data-card="${t.card}"` : ''}
        tabindex="0" role="button" aria-label="Tornado marker: ${t.l}">
      <path d="M${x(t.t)} 88 l${7 + t.ef * 2.4} ${9 + t.ef * 2.4} l-${7 + t.ef * 2.4} ${9 + t.ef * 2.4} l-${7 + t.ef * 2.4} -${9 + t.ef * 2.4} z" fill="${EFC[t.ef]}" stroke="#0B1526" stroke-width="1.5">
      <title>${t.l}</title></path></g>`).join('') +
    `<line class="tl-cursor" x1="40" y1="10" x2="40" y2="130" stroke="#E8EEF6" stroke-width="2"/>
     <text x="40" y="142" font-size="11" fill="#7C8DB0">19:30Z</text><text x="892" y="142" text-anchor="end" font-size="11" fill="#7C8DB0">02:30Z (28 Apr)</text>`;
  const scopeFrames = {
    0: `<ellipse cx="110" cy="120" rx="85" ry="60" fill="#1D6E5A" opacity=".8"/><path d="M150 150 q-30 40 -70 30" fill="none" stroke="#2AA88C" stroke-width="16" opacity=".9"/><text x="14" y="204" font-size="11" fill="#7C8DB0">hook intensifying</text>`,
    1: `<ellipse cx="110" cy="120" rx="85" ry="60" fill="#1D6E5A" opacity=".8"/><path d="M150 150 q-30 40 -70 30" fill="none" stroke="#2AA88C" stroke-width="16"/><circle cx="84" cy="176" r="10" fill="#B84A5A"/><text x="14" y="204" font-size="11" fill="#7C8DB0">hook + debris ball (TDS)</text>`,
    2: `<ellipse cx="110" cy="120" rx="85" ry="60" fill="#33455F" opacity=".8"/><path d="M150 150 q-30 40 -70 30" fill="none" stroke="#64748E" stroke-width="16" stroke-dasharray="6 6"/><circle cx="170" cy="90" r="7" fill="#F2A93B"/><text x="14" y="204" font-size="11" fill="#7C8DB0">occluded; new couplet east</text>`,
    3: `<ellipse cx="110" cy="120" rx="85" ry="60" fill="#33455F" opacity=".6"/><text x="14" y="204" font-size="11" fill="#7C8DB0">hook weakening</text>`
  };
  let cur = AXIS0, playing = false, raf = null;
  const phaseAt = t => { for (let i = PHASES.length - 1; i >= 0; i--) if (t >= PHASES[i].t0 - 0.01) return i; return 0; };
  const render = () => {
    const i = phaseAt(cur), p = PHASES[i];
    $('.tl-cursor', svg).setAttribute('x1', x(cur)); $('.tl-cursor', svg).setAttribute('x2', x(cur));
    phaseEl.textContent = p.name + (p.rec ? ' (reconstructed ~)' : '');
    torEl.textContent = p.tor;
    const f = p.tor === 'None yet' || p.tor === 'None' ? (p.t0 > 22 ? 3 : 0) : p.rec ? 2 : 1;
    scopeSvg.innerHTML = `<rect width="220" height="220" fill="#0A101D"/>` + scopeFrames[f];
    scopeCap.textContent = 'stylized radar (~)';
    readout.textContent = `${fmtZ(cur)} — ${p.name}`;
    slider.value = (cur - AXIS0) / SPAN * 100;
    slider.setAttribute('aria-valuetext', `${fmtZ(cur)}, ${p.name}`);
    $$('.tl-band', svg).forEach((b, j) => b.setAttribute('stroke', j === i ? '#F2A93B' : '#33455F'));
  };
  const stop = () => { playing = false; $('.tl-play', root).setAttribute('aria-checked', 'false'); if (raf) cancelAnimationFrame(raf); };
  slider.addEventListener('input', () => { stop(); cur = AXIS0 + slider.value / 100 * SPAN; render(); });
  $('[data-tl="prev"]', root).addEventListener('click', () => { const i = Math.max(0, phaseAt(cur) - 1); stop(); cur = PHASES[i].t0 + 0.01; render(); });
  $('[data-tl="next"]', root).addEventListener('click', () => { const i = Math.min(PHASES.length - 1, phaseAt(cur) + 1); stop(); cur = PHASES[i].t0 + 0.01; render(); });
  $$('.tl-band', svg).forEach(b => b.addEventListener('click', () => { stop(); cur = PHASES[+b.dataset.i].t0 + 0.01; render(); }));
  // <640px fallback: legible phase list replacing the wide SVG track
  const list = document.createElement('ol');
  list.className = 'tl-phaselist';
  list.innerHTML = PHASES.map((p, i) =>
    `<li><button type="button" data-i="${i}"><strong>${fmt(p.t0)}Z</strong> — ${p.name}${p.rec ? ' (reconstructed ~)' : ''}<span class="tl-pl-tor">${p.tor}</span></button></li>`).join('');
  svg.insertAdjacentElement('afterend', list);
  $$('button', list).forEach(b => b.addEventListener('click', () => { stop(); cur = PHASES[+b.dataset.i].t0 + 0.01; render(); }));
  const markerGo = m => {
    stop(); cur = +m.dataset.t; render();
    if (m.dataset.card !== undefined) { // open the matching tornado card in §15.3
      const grid = $('#cordova-ef .ef-cards');
      const h = grid && $$('.ef-head', grid)[+m.dataset.card];
      if (h && h.getAttribute('aria-expanded') !== 'true') h.click();
      location.hash = '#cordova-tornadoes';
    }
  };
  $$('.tl-marker', svg).forEach(m => {
    m.addEventListener('click', () => markerGo(m));
    m.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); markerGo(m); } });
  });
  const playBtn = $('.tl-play', root);
  const syncPlayAffordance = () => {
    const off = !motionOK();
    playBtn.classList.toggle('tl-play-off', off);
    playBtn.setAttribute('aria-disabled', String(off));
    playBtn.title = off ? 'Autoplay is disabled while reduced motion is active' : '';
  };
  syncPlayAffordance();
  playBtn.addEventListener('click', function () {
    playing = !playing; this.setAttribute('aria-checked', String(playing));
    if (playing) {
      if (!motionOK()) { playing = false; this.setAttribute('aria-checked', 'false'); syncPlayAffordance(); return; }
      if (cur >= AXIS1 - 0.01) cur = AXIS0;
      const t0 = performance.now(), start = cur;
      const tick = now => {
        if (!playing) return;
        cur = Math.min(AXIS1, start + SPAN * (now - t0) / 20000); // full sweep in 20 s
        render();
        if (cur >= AXIS1) { stop(); return; }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    } else stop();
  });
  render();
})();
/* 23. RFD surge stepper (N7) */
(() => {
  const root = $('#surge-diagram'); if (!root) return;
  const controls = $('.surge-controls', root), readout = $('.surge-readout', root);
  const FRAMES = [
    { show: ['sg1'], txt: '<strong>Frame 1 of 4 — the broad RFD descends.</strong> Rain-cooled air sinks on the storm&rsquo;s rear flank and begins to wrap (&sect;5.1, &sect;5.2). At this point the low-level mesocyclone is rotating but nothing is converged.' },
    { show: ['sg1', 'sg2'], txt: '<strong>Frame 2 of 4 — an internal momentum surge.</strong> Within the broad RFD, a focused pulse of faster descending air races around the mesocyclone. Mobile radars see these as descending reflectivity cores; the surge — not the broad RFD — is what often times tornadogenesis.' },
    { show: ['sg1', 'sg2', 'sg3'], txt: '<strong>Frame 3 of 4 — the gradient tightens.</strong> The surge pinches the velocity couplet at the updraft base, converging near-surface vorticity into a compact core. If the surge air is <em>warm enough</em> (the Goldilocks thermodynamics of &sect;5.4), the updraft can ingest and stretch it.' },
    { show: ['sg1', 'sg2', 'sg3', 'sg4'], txt: '<strong>Frame 4 of 4 — tornado, or the fail branch.</strong> Stretching spins the core up into the tornado. If the surge arrives cold and outflow-dominant instead, it undercuts the updraft and the circulation dies — same ingredients, opposite outcome (&sect;7.6). <span class="tag tag-teal">Active research</span>' }
  ];
  let f = 0;
  const dotsBox = document.createElement('div'); dotsBox.className = 'stepper-dots';
  const prev = document.createElement('button'); prev.className = 'btn-step'; prev.textContent = '← Prev'; prev.setAttribute('aria-label', 'Previous frame');
  const next = document.createElement('button'); next.className = 'btn-step'; next.textContent = 'Next →'; next.setAttribute('aria-label', 'Next frame');
  const dots = FRAMES.map((_, i) => {
    const b = document.createElement('button');
    b.textContent = i + 1; b.setAttribute('aria-label', `Frame ${i + 1} of 4`);
    b.addEventListener('click', () => { f = i; render(); });
    dotsBox.appendChild(b); return b;
  });
  const render = () => {
    $$('.sg', root).forEach(el => { el.style.opacity = FRAMES[f].show.some(c => el.classList.contains(c)) ? '' : '.08'; el.style.transition = 'opacity .3s'; });
    readout.innerHTML = FRAMES[f].txt;
    dots.forEach((d, i) => { i === f ? d.setAttribute('aria-current', 'step') : d.removeAttribute('aria-current'); });
    prev.disabled = f === 0; next.disabled = f === FRAMES.length - 1;
  };
  prev.addEventListener('click', () => { f = Math.max(0, f - 1); render(); });
  next.addEventListener('click', () => { f = Math.min(3, f + 1); render(); });
  controls.append(prev, dotsBox, next);
  render();
})();
/* 24. EF cards (N9): #ef-diagram scale + #cordova-ef events */
(() => {
  const EFC = ['#64748E', '#7C8DB0', '#F2A93B', '#F59E0B', '#F87171', '#B91C1C'];
  const SCALE = [
    ['EF0', '65–85 mph', 'Light: branches broken, shallow-rooted trees pushed over, sign damage.',
      [['Trees, softwood', 'large branches broken', 75, 62, 88]]],
    ['EF1', '86–110 mph', 'Moderate: roofs stripped, mobile homes overturned, moving cars pushed.',
      [['One-family residence (DI 2)', 'loss of roof covering', 97, 81, 116]]],
    ['EF2', '111–135 mph', 'Considerable: roofs gone, mobile homes destroyed, large trees snapped/uprooted, light objects become missiles.',
      [['One-family residence (DI 2)', 'roof structure removed', 122, 103, 142]]],
    ['EF3', '136–165 mph', 'Severe: walls of well-built homes collapse, trains overturned, most trees debarked.',
      [['One-family residence (DI 2)', 'most walls collapsed except small interior rooms', 152, 127, 178]]],
    ['EF4', '166–200 mph', 'Devastating: well-built homes leveled, cars thrown, large missiles generated.',
      [['One-family residence (DI 2)', 'all walls collapsed', 170, 148, 198]]],
    ['EF5', '>200 mph', 'Incredible: homes swept clean from foundations, vehicles thrown hundreds of yards, pavement scoured, trees fully debarked.',
      [['One-family residence (DI 2)', 'destruction — slab swept clean', 220, 200, 242]]]
  ];
  const CORDOVA = [
    ['EF4', '170 mph · 127.80 mi · 2 h 16 min', '<strong>Cordova–Blountsville</strong> — 13 dead, 54 injured. A dump truck was thrown 50 yards and a 2-ton trailer carried a mile, leaving a 2.5-ft crater. Second tornado to hit Cordova in 12 hours.'],
    ['EF5', '210 mph · 36.63 mi', '<strong>Rainsville</strong> — 25 dead at 6:19 p.m. CDT. Ground scouring and pock-marking; a stone house obliterated. The Sand Mountain plateau enhanced it — topography matters.'],
    ['EF4', '190 mph · 54.75 mi', '<strong>Ringgold–Apison–Cleveland (“The Monster”)</strong> — 24 dead, 667 injured; touched down near Ringgold at 8:15 p.m. EDT and crossed Lookout Mountain after sunset. <em>A 2025 reanalysis (Lyza et al.) argues for EF5</em> — attributed, not settled. <em>Casualty/path figures: unofficial reanalysis; official SPC/NCDC values are 20 deaths, 335 injured, 48 mi.</em>']
  ];
  const XPCT = v => Math.max(2, Math.min(98, (v - 40) / 240 * 100));
  const build = (root, items, showCaveat) => {
    const grid = $('.ef-cards', root);
    const drill = root.id === 'ef-diagram';
    grid.innerHTML = items.map(([ef, range, body, dis], i) => `
      <div class="ef-card">
        <button class="ef-head" aria-expanded="false">
          <span class="${ef === 'EF?' ? 'ef-eq' : 'ef-badge'}" style="background:${EFC[+ef.slice(2) || 0]}">${ef}</span>
          <span class="ef-range">${range}${drill ? '<span class="ef-chip">est. 3-s gust · 10 m · from damage</span>' : ''}</span>
        </button>
        <div class="ef-panel" hidden>${body}${dis ? `<div class="ef-di">
          <div class="ef-di-row"><span class="di-name">Example damage indicator:</span> ${dis[0][0]} — <em>${dis[0][1]}</em></div>
          <div class="ef-di-row">
            <div class="ef-di-bar" role="img" aria-label="Expected wind ${dis[0][2]} mph, lower bound ${dis[0][3]}, upper bound ${dis[0][4]}">
              <span class="lb-ub" style="left:${XPCT(dis[0][3])}%;width:${XPCT(dis[0][4]) - XPCT(dis[0][3])}%"></span>
              <span class="exp-tick" style="left:${XPCT(dis[0][2])}%"></span>
            </div>
            <span class="di-val">EXP ${dis[0][2]} · LB ${dis[0][3]} · UB ${dis[0][4]} mph</span>
          </div>
          <div class="ef-di-row" style="color:var(--text-faint);font-size:.78rem">One DI rung of 28 indicators &times; degree-of-damage ladders &times; three wind values — the rubric, with its uncertainty bounds attached (&sect;11.1).</div>
        </div>` : ''}${showCaveat ? `<button class="ef-ctl" type="button" aria-expanded="false" aria-controls="ef-di-list">How is this rated? (28 damage indicators)</button>` : ''}
        </div>
      </div>`).join('');
    let live = null;
    if (drill) {
      live = document.createElement('div');
      live.className = 'readout'; live.setAttribute('aria-live', 'polite');
      live.textContent = 'Six rating cards — open one for its example damage indicator and uncertainty bar.';
      grid.after(live);
      // shared panel behind every card's "How is this rated?" button: the full official 28-DI set
      const DI28 = ['Small barns / farm outbuildings', 'One- / two-family residences', 'Manufactured home &ndash; single wide',
        'Manufactured home &ndash; double wide', 'Apartments / condos / townhouses', 'Motel', 'Masonry apartment / motel',
        'Small retail building', 'Small professional building', 'Strip mall', 'Large shopping mall', 'Large, isolated retail building',
        'Automobile showroom', 'Automotive service building', 'Elementary school', 'Junior / senior high school',
        'Low-rise building (1&ndash;4 stories)', 'Mid-rise building (5&ndash;20 stories)', 'High-rise building (&gt;20 stories)',
        'Institutional building', 'Metal building system', 'Service station canopy', 'Warehouse building',
        'Electrical transmission lines', 'Free-standing towers', 'Free-standing light / luminary poles',
        'Trees &ndash; hardwood', 'Trees &ndash; softwood'];
      const diPanel = document.createElement('div');
      diPanel.className = 'ef-ctl-panel ef-di-list-wrap'; diPanel.id = 'ef-di-list'; diPanel.hidden = true;
      diPanel.innerHTML = `<p style="margin:0">EF ratings come from a damage survey: <strong>28 damage indicators</strong>, each with degree-of-damage tables. The wind range is an engineering estimate back-computed from the damage — so a violent tornado over empty fields can rate lower than a weaker one that hits a town (&sect;11.4&ndash;11.5; El Reno: <a href="ch11.html#radar-vs-rating">&sect;11.5</a>).</p>
        <ol class="ef-di-list">${DI28.map(n => `<li>${n}</li>`).join('')}</ol>
        <p class="small" style="margin:var(--s2) 0 0;color:var(--text-faint)">The official 28-DI set of the Enhanced Fujita scale (NWS EF kit / WSEC 2006).</p>`;
      grid.after(diPanel);
    }
    $$('.ef-head', grid).forEach((h, i) => h.addEventListener('click', () => {
      const open = h.getAttribute('aria-expanded') === 'true';
      h.setAttribute('aria-expanded', String(!open));
      $('.ef-panel', h.parentElement).hidden = open;
      if (drill) {
        sc1.set('n24.open', open ? -1 : i);
        live.textContent = open ? 'Card closed.' : `${items[i][0]} open — example DI: ${items[i][3] ? items[i][3][0][0] + ', ' + items[i][3][0][1] + ' (EXP ' + items[i][3][0][2] + ' mph)' : ''}.`;
      }
    }));
    $$('.ef-ctl', grid).forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      const p = document.getElementById(b.getAttribute('aria-controls')); if (!p) return;
      p.hidden = !p.hidden;
      b.setAttribute('aria-expanded', String(!p.hidden));
    }));
    if (drill) {
      const saved = +sc1.get('n24.open', -1);
      if (saved >= 0 && saved < items.length) $$('.ef-head', grid)[saved].click();
    }
  };
  const d1 = $('#ef-diagram'); if (d1) build(d1, SCALE.map(([ef, r, b, d]) => [ef, r, `<p style="margin:0">${b}</p>`, d]), true);
  const d2 = $('#cordova-ef'); if (d2) build(d2, CORDOVA.map(([ef, r, b]) => [ef, r, `<p style="margin:0">${b}</p>`]), false);
})();



/* ================= v3 2026 MODULES (integration-spec v3 C) ================= */
/* 25. quiz persistence (N17) — module 8's handler runs first (registration order) */
(() => {
  const apply = (quiz, idx, ok) => {
    const opts = $$('.opt', quiz);
    quiz.classList.add('answered','revealed');
    opts.forEach((o, i) => {
      o.disabled = true;
      o.setAttribute('aria-checked', String(i === idx));
      if (o.dataset.correct === 'true') { o.classList.add('is-correct'); $('.mark', o).textContent = '✓'; }
    });
    if (!ok) { opts[idx].classList.add('is-wrong'); $('.mark', opts[idx]).textContent = '✗'; $('.try-again', quiz).hidden = false; }
    const verdict = $('.verdict', quiz);
    verdict.textContent = ok ? 'Correct.' : 'Not quite.';
    verdict.classList.add(ok ? 'ok' : 'no');
  };
  $$('.quiz[data-quiz]').forEach(quiz => {
    const st = sc1.get('quiz.' + quiz.dataset.quiz);
    if (st && typeof st.i === 'number' && st.i < $$('.opt', quiz).length) apply(quiz, st.i, !!st.ok);
  });
  document.addEventListener('click', e => {
    const opt = e.target.closest('.quiz .opt'); if (!opt) return;
    const quiz = opt.closest('.quiz'), id = quiz.dataset.quiz; if (!id) return;
    sc1.set('quiz.' + id, {i: $$('.opt', quiz).indexOf(opt), ok: opt.dataset.correct === 'true'});
  });
  document.addEventListener('click', e => {
    const ta = e.target.closest('.quiz .try-again'); if (!ta) return;
    const quiz = ta.closest('.quiz'); if (quiz.dataset.quiz) sc1.del('quiz.' + quiz.dataset.quiz);
  });
})();
/* 26. N10: four-stage tornadogenesis stepper */
(() => {
  const root = $('#stage-diagram'); if (!root) return;
  const panels = $$('.st4', root), readout = $('.st4-readout', root),
        controls = $('.st4-controls', root), stage = $('.stage', root);
  const TXT = [
    '<strong>Stage 1 of 4 — mesocyclonic rotation:</strong> environmental streamwise vorticity tilted into the updraft; the rotation&rsquo;s pressure deficit drives the dynamic lifting below cloud base that powers everything after. (Stage-1 tilting cannot seed the <em>surface</em> itself.)',
    '<strong>Stage 2 of 4 — surface vortex patches:</strong> weak, amorphous patches of vertical vorticity appear at the ground — in idealized simulations, mostly via the baroclinic-downdraft route (&sect;7.2).',
    '<strong>Stage 3 of 4 — organization + stretching:</strong> patches converge under the low-level mesocyclone and are stretched; rotation builds upward from the surface. Both convergence <em>and</em> stretching are necessary — most failures happen here. Try the failure overlay.',
    '<strong>Stage 4 of 4 — transition + maintenance:</strong> surface drag builds the tornado boundary layer and corner flow; the in-and-up mechanism takes over maintenance (&sect;7.6). The vortex is now self-sustaining.'
  ];
  let i = 0, timer = null, fail = false;
  // Thumbnail rail: one button per stage, cloned mini-SVG, click + arrow-key navigation
  const rail = document.createElement('div');
  rail.className = 'st4-rail';
  rail.setAttribute('role', 'group');
  rail.setAttribute('aria-label', 'Stage thumbnails');
  panels.forEach((p, k) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'st4-thumb';
    const cap = $('figcaption', p).textContent.replace(/^\s*\d+\s*·\s*/, '').trim();
    b.setAttribute('aria-label', `Go to stage ${k + 1} of 4: ${cap}`);
    const num = document.createElement('span'); num.className = 'st4-num'; num.textContent = k + 1;
    const mini = $('svg', p).cloneNode(true);
    mini.removeAttribute('role'); mini.removeAttribute('aria-label'); mini.setAttribute('aria-hidden', 'true');
    b.append(num, mini);
    b.addEventListener('click', () => { stopAuto(); go(k); });
    rail.appendChild(b);
  });
  $('.st4-panels', root).after(rail);
  rail.addEventListener('keydown', e => {
    const kmap = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };
    let k = i;
    if (e.key in kmap) k = i + kmap[e.key];
    else if (e.key === 'Home') k = 0;
    else if (e.key === 'End') k = 3;
    else return;
    e.preventDefault();
    k = (k + 4) % 4;
    stopAuto(); go(k);
    rail.children[k].focus();
  });
  const mk = (cls, html, label) => { const b = document.createElement('button'); b.className = cls; b.innerHTML = html; if (label) b.setAttribute('aria-label', label); return b; };
  const prev = mk('btn-step', '&larr; Prev', 'Previous stage');
  const next = mk('btn-step', 'Next &rarr;', 'Next stage');
  const dots = document.createElement('div'); dots.className = 'stepper-dots';
  TXT.forEach((_, k) => { const d = mk('', `<span class="sr-only">Stage ${k + 1}</span>`); d.addEventListener('click', () => go(k)); dots.appendChild(d); });
  const auto = mk('pill', '<span class="dot"></span>Autoplay'); auto.setAttribute('role','switch'); auto.setAttribute('aria-checked','false');
  const failB = mk('pill', '<span class="dot"></span>Where can it fail?'); failB.setAttribute('role','switch'); failB.setAttribute('aria-checked','false');
  controls.append(prev, dots, next, auto, failB);
  if (!motionOK()) auto.style.display = 'none';
  const go = (k, user = true) => {
    i = (k + 4) % 4;
    panels.forEach((p, j) => p.classList.toggle('on', j === i));
    $$('button', dots).forEach((d, j) => { if (j === i) d.setAttribute('aria-current','step'); else d.removeAttribute('aria-current'); });
    $$('.st4-thumb', rail).forEach((t, j) => { if (j === i) t.setAttribute('aria-current','step'); else t.removeAttribute('aria-current'); });
    renderOut();
    if (user) sc1.set('n10.stage', i);
  };
  const renderOut = () => {
    let t = TXT[i];
    if (fail && i === 2) t += '<br><span style="color:var(--err)"><strong>Failure modes:</strong> RFD too cold to lift (negative buoyancy), patches advected out of the convergence zone, or subsidence from the vortex&rsquo;s own pressure deficit reversing the vertical pressure gradient — &sect;15.5 shows the buoyancy failure in the wild.</span>';
    readout.innerHTML = t;
  };
  const stopAuto = () => { if (timer) { clearInterval(timer); timer = null; } auto.setAttribute('aria-checked','false'); };
  prev.addEventListener('click', () => { stopAuto(); go(i - 1); });
  next.addEventListener('click', () => { stopAuto(); go(i + 1); });
  dots.addEventListener('click', stopAuto);
  auto.addEventListener('click', () => {
    if (timer) return stopAuto();
    auto.setAttribute('aria-checked','true');
    timer = setInterval(() => go(i + 1, false), 4500);
  });
  failB.addEventListener('click', () => {
    fail = failB.getAttribute('aria-checked') !== 'true';
    failB.setAttribute('aria-checked', String(fail));
    stage.classList.toggle('fail-on', fail);
    if (fail && i !== 2) go(2, false); else renderOut();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAuto(); });
  go(clamp(+sc1.get('n10.stage', 0) || 0, 0, 3), false);
})();
/* 27. N14: failure comparison panel */
(() => {
  const root = $('#fail-diagram'); if (!root) return;
  const GLOSS = {
    srh: {t:'Storm-relative helicity (SRH)', d:'Area swept on the hodograph between the curve and the storm-motion vector — measures streamwise spin ingestion (&sect;6.3).', note:'The near-ground slice decided 9 June: 0&ndash;500 m SRH ~80 vs ~159 m&sup2;/s&sup2; for the tornadic composite.'},
    lcl: {t:'Lifting condensation level (LCL)', d:'Cloud-base height. Low LCLs mean a moister sub-cloud layer and a warmer, liftable RFD (&sect;4.2, &sect;5.4).', note:'9 June: LCL ~1,129 m (composite~) — on the high side, tilting the RFD colder.'},
    stp: {t:'Significant tornado parameter (STP)', d:'Multiplicative composite of CAPE, SRH, shear, LCL, and CIN terms, normalized, with only the shear, LCL, and CIN terms bounded (&sect;4.5).', note:'STP 2.6 says the environment supports significant tornadoes — and the storm still said no: indices are necessary, not sufficient.'},
    ebs: {t:'Effective bulk shear (EBS)', d:'Shear from the effective inflow base to half the equilibrium-level height — the storm-organization ingredient (&sect;4.5).', note:'49 kt (composite~) — plenty for a supercell, and one formed.'}
  };
  let openDef = null;
  $$('.env-chip', root).forEach(chip => chip.addEventListener('click', () => {
    if (openDef) { openDef.remove(); openDef = null; }
    const g = GLOSS[chip.dataset.term]; if (!g) return;
    const card = chip.closest('.fail-card');
    const d = document.createElement('div');
    d.className = 'chipdef';
    d.innerHTML = `<button class="cd-x" aria-label="Close definition">&#10005;</button><strong>${g.t}</strong><br>${g.d}${card.dataset.side === 'fail' && g.note ? `<br><em>What differed: ${g.note}</em>` : ''}`;
    card.appendChild(d); openDef = d;
    $('.cd-x', d).addEventListener('click', () => { d.remove(); openDef = null; });
  }));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && openDef) { openDef.remove(); openDef = null; } });
  const cBeats = $$('.fail-card[data-side="cordova"] .beat', root),
        fBeats = $$('.fail-card[data-side="fail"] .beat', root),
        cBadges = $$('.fail-card[data-side="cordova"] .sbadge', root),
        fBadges = $$('.fail-card[data-side="fail"] .sbadge', root),
        cap = $('.fail-cap', root), readout = $('.fail-readout', root),
        controls = $('.fail-controls', root);
  const SEQ = [
    {c:0, txt:'Both storms initiate in environments the indices endorse.'},
    {f:0, fb:[0], txt:'9 June, 2342 UTC: the low-level mesocyclone is strengthening — Stage 1 firing.'},
    {c:1, cb:[0,1,2,3], txt:'Cordova, 2040 UTC: cycle 1 completes all four stages — the EF4 is on the ground.'},
    {f:1, fb:[0,1], txt:'9 June, 2351 UTC: stages 1&ndash;2 had run — vortex patches were plausible — then the attempt stops.'},
    {ff:2, cap:'Stage 3 &#10005; — cold pool poisons the low-level core; the SVC feeds the midlevel meso instead; off-trajectory vorticity displacement forced by differential hydrometeor loading, not thermal gradients (&sect;5.4, &sect;7.3)', txt:'9 June: Stage-3 failure — negative buoyancy in the low-level core, spin delivered to the wrong floor.'},
    {c:2, txt:'Cordova, 2319 UTC: cycle 2 completes — the Rainsville EF5 as the low-level jet ramps.'},
    {f:2, txt:'9 June, 0024 UTC: decay complete — the storm wound down without another serious tornadogenesis attempt.'},
    {c:3, txt:'Cordova dissipates after 7+ hours discrete. Same ingredients checklist — opposite outcomes.'}
  ];
  const clear = () => {
    [...cBeats, ...fBeats].forEach(b => b.classList.remove('on'));
    [...cBadges, ...fBadges].forEach(b => b.classList.remove('on','fail'));
    cap.textContent = ''; cap.setAttribute('aria-hidden','true');
  };
  const step = s => {
    if (s.c !== undefined) cBeats[s.c].classList.add('on');
    if (s.f !== undefined) fBeats[s.f].classList.add('on');
    if (s.cb) s.cb.forEach(k => cBadges[k].classList.add('on'));
    if (s.fb) s.fb.forEach(k => fBadges[k].classList.add('on'));
    if (s.ff !== undefined) fBadges[s.ff].classList.add('fail');
    if (s.cap) { cap.innerHTML = s.cap; cap.setAttribute('aria-hidden','false'); }
    readout.innerHTML = s.txt;
  };
  const play = document.createElement('button');
  play.className = 'pill'; play.innerHTML = '<span class="dot"></span>Play both timelines';
  controls.appendChild(play);
  let timers = [];
  play.addEventListener('click', () => {
    timers.forEach(clearTimeout); timers = []; clear();
    if (!motionOK()) { SEQ.forEach(step); return; }
    SEQ.forEach((s, k) => timers.push(setTimeout(() => step(s), 500 + k * 950)));
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { timers.forEach(clearTimeout); timers = []; } });
})();
/* 28. N15: glossary search + panel */
(() => {
  const dl = $('#gloss-dl'); if (!dl) return;
  const input = $('#gloss-search'), count = $('#gloss-count');
  const dts = $$('dt', dl), dds = $$('dd', dl), total = dts.length;
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase(); let n = 0;
    dts.forEach((dt, i) => {
      const hit = !q || dt.textContent.toLowerCase().includes(q);
      dt.hidden = dds[i].hidden = !hit; if (hit) n++;
    });
    count.textContent = `${n} of ${total} terms`;
  });
  const panel = $('#gloss-panel'), scrim = $('#gloss-scrim'),
        openB = $('#gloss-panel-open'), closeB = $('#gloss-panel-close'), body = $('#gloss-panel-body');
  let lastFocus = null;
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      const f = $$('button, a[href]', panel).filter(el => el.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length-1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length-1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  const open = () => {
    body.innerHTML = '';
    const clone = dl.cloneNode(false); clone.removeAttribute('id'); clone.innerHTML = dl.innerHTML;
    body.appendChild(clone);
    panel.hidden = false; scrim.hidden = false;
    requestAnimationFrame(() => { panel.classList.add('open'); scrim.classList.add('open'); });
    lastFocus = document.activeElement; closeB.focus();
    document.addEventListener('keydown', onKey);
  };
  const close = () => {
    panel.classList.remove('open'); scrim.classList.remove('open');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => { panel.hidden = true; scrim.hidden = true; }, motionOK() ? 250 : 0);
    if (lastFocus) lastFocus.focus();
  };
  openB.addEventListener('click', open);
  closeB.addEventListener('click', close);
  scrim.addEventListener('click', close);
  body.addEventListener('click', e => { if (e.target.closest('a[href^="#"]')) close(); });
})();
/* 29. N16: theme toggles (synced; follows OS until a manual choice is saved) */
(() => {
  const btns = [$('#theme-toggle'), $('#theme-toggle-tb')].filter(Boolean); if (!btns.length) return;
  const mqL = matchMedia('(prefers-color-scheme: light)');
  const meta = $('#meta-colorscheme');
  /* ghost-style topbar toggle: 1.5px-stroke sun/moon glyph swap (no filled disc) */
  const SUN = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 2.6v2.6M12 18.8v2.6M2.6 12h2.6M18.8 12h2.6M5.1 5.1l1.8 1.8M17.1 17.1l1.8 1.8M18.9 5.1l-1.8 1.8M6.9 17.1l-1.8 1.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M20 13.4A7.8 7.8 0 1 1 10.6 4a6.3 6.3 0 0 0 9.4 9.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const apply = (t, save) => {
    document.documentElement.dataset.theme = t;
    btns.forEach(b => {
      b.setAttribute('aria-checked', String(t === 'light'));
      if (b.id === 'theme-toggle') b.innerHTML = `<span class="dot"></span>${t === 'light' ? 'Dark theme' : 'Light theme'}`;
      else b.innerHTML = t === 'light' ? MOON : SUN;
    });
    if (meta) meta.setAttribute('content', t === 'light' ? 'light dark' : 'dark light');
    if (save) sc1.set('theme', t);
  };
  btns.forEach(b => b.addEventListener('click', () => apply(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true)));
  try { mqL.addEventListener('change', e => { if (!sc1.get('theme')) apply(e.matches ? 'light' : 'dark', false); }); } catch(_) {}
  apply(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark', false);
})();
/* 30. N17: reset-progress dialog (scroll-resume dropped in the multi-page edition) */
(() => {
  // F1-D3: wired from the sidebar button AND its drawer copy (phones hide the sidebar)
  const scrim = $('#reset-scrim'), okB = $('#reset-confirm'), noB = $('#reset-cancel');
  const openBs = [$('#reset-progress'), $('#reset-progress-d')].filter(Boolean);
  if (!scrim || !openBs.length) return;
  let lastFocus = null;
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      if (e.shiftKey && document.activeElement === noB) { e.preventDefault(); okB.focus(); }
      else if (!e.shiftKey && document.activeElement === okB) { e.preventDefault(); noB.focus(); }
    }
  };
  const open = () => {
    if (window.sc1CloseDrawer) window.sc1CloseDrawer();   // an open drawer would sit under the dialog
    scrim.classList.add('open'); lastFocus = document.activeElement; noB.focus(); document.addEventListener('keydown', onKey);
  };
  const close = () => { scrim.classList.remove('open'); document.removeEventListener('keydown', onKey); if (lastFocus) lastFocus.focus(); };
  openBs.forEach(b => b.addEventListener('click', open));
  noB.addEventListener('click', close);
  scrim.addEventListener('click', e => { if (e.target === scrim) close(); });
  okB.addEventListener('click', () => {
    sc1.clear();
    try { localStorage.removeItem('sc1:visits:v1'); } catch(_) {}   // chapter-visit history (separate key) goes too
    try { history.scrollRestoration = 'manual'; } catch(_) {}
    scrollTo(0, 0);
    location.reload();
  });
})();
/* 31. N18: kt ↔ m/s unit toggle (tagged values only) */
(() => {
  // F1-D2: wire the buttons on EVERY page — pages without tagged spans get state
  // restore + label sync even though conversion is a no-op there
  const spans = $$('.u[data-kt]');
  spans.forEach(s => { s.dataset.orig = s.textContent; });
  const btns = [$('#unit-toggle'), $('#unit-toggle-tb')].filter(Boolean);
  if (!btns.length) return;
  const apply = (u, save) => {
    document.documentElement.dataset.units = u;
    spans.forEach(s => {
      s.textContent = u === 'ms'
        ? s.dataset.orig.replace(/(\d+(?:\.\d+)?)/g, n => Math.round(parseFloat(n) * 0.514444)).replace(/kt/g, 'm/s')
        : s.dataset.orig;
    });
    btns.forEach(b => {
      b.setAttribute('aria-checked', String(u === 'ms'));
      if (b.id === 'unit-toggle') b.innerHTML = `<span class="dot"></span>Units: ${u === 'ms' ? 'm/s' : 'kt'}`;
      else b.textContent = u === 'ms' ? 'm/s' : 'kt';
    });
    if (save) sc1.set('units', u);
  };
  btns.forEach(b => b.addEventListener('click', () => apply(document.documentElement.dataset.units === 'ms' ? 'kt' : 'ms', true)));
  apply(sc1.get('units', 'kt'), false);
})();


/* ================= v4 MODULES (integration-spec v4 §C) ================= */
/* 32. N21: taxonomy / pathway explorer */
(() => {
  const root = $('#taxo-diagram'); if (!root) return;
  const AMBER = '#F2A93B', TEAL = '#2DD4BF', SLATE = '#64748E';
  const PATHS = [
    { id:'supercell', name:'Supercell (mesocyclonic)', cat:['meso'], color:AMBER,
      spin:'Deep mesocyclone (tilted + stretched shear)', stretch:'Persistent rotating updraft',
      intensity:'Any — virtually all EF4–EF5', anchor:'ch07.html#final-mile', sec:'§7.1',
      dur:'~Minutes to >1 h — violent long-track longest', warn:'Best lead times of any mode (~12–13 min mean); POD ~70–80%',
      visual:'Wall cloud, clear slot, rain-free base (§1.4)', radar:'Hook echo, deep mesocyclone, TVS, TDS (§1.3)',
      ref:'Trapp et al. 2005 (79% of US tornadoes)' },
    { id:'landspout', name:'Landspout (nonmesocyclone)', cat:['nonmeso'], color:TEAL,
      spin:'Boundary misocyclones (shear instability)', stretch:'Rapidly growing cumulus updraft',
      intensity:'Mostly EF0–EF1 · F2 documented, F3 claimed', anchor:'ch10.html#landspouts', sec:'§10.2',
      dur:'~Minutes (Wellington F2 lasted ~20 min); one boundary can recur ~1 h', warn:'Radar-poor — anticipation is boundary mesoanalysis + spotters; short or zero lead',
      visual:'Narrow smooth tube under growing Cu, before precip; no wall cloud', radar:'Often none — below/between volume scans, clear air',
      ref:'Wakimoto & Wilson 1989' },
    { id:'ws-fair', name:'Waterspout, fair-weather', cat:['nonmeso','water'], color:TEAL,
      spin:'Boundary vorticity over warm water', stretch:'Growing cumulus line (bottom-up)',
      intensity:'~EF0-equivalent or weaker', anchor:'ch10.html#waterspouts', sec:'§10.3',
      dur:'~Minutes; decay often abrupt (killed by a shower downdraft)', warn:'Special Marine Warning, not Tornado Warning',
      visual:'Dark spot → spiral → spray ring → spray vortex', radar:'Usually none (Special Marine Warning)',
      ref:'Golden 1974a' },
    { id:'ws-torn', name:'Waterspout, tornadic', cat:['meso','water'], color:AMBER,
      spin:'Mesocyclone (often rainband mini-supercell)', stretch:'Supercell updraft, over water',
      intensity:'Any rating — F4 documented (Carla 1961)', anchor:'ch10.html#waterspouts', sec:'§10.3',
      dur:'As the parent tornado on land', warn:'Tornado Warning when circulation moves ashore',
      visual:'As land tornado, over water', radar:'Mesocyclone/TDS as on land; Tornado Warning if ashore',
      ref:'Edwards 2012' },
    { id:'gustnado', name:'Gustnado', cat:['nottrue'], color:SLATE,
      spin:'Gust-front shear (outflow)', stretch:'None to cloud base — the defining lack',
      intensity:'~60–80 mph · not rated · not counted', anchor:'ch10.html#gustnadoes', sec:'§10.4',
      dur:'Seconds to a few minutes; several at once on one front', warn:'Not warned as tornadoes — logged as thunderstorm wind damage (SVR)',
      visual:'Dust whirl under shelf cloud, shallow, no funnel aloft', radar:'Shallow convergence on gust front; SVR warning',
      ref:'NOAA/NWS glossary' },
    { id:'qlcs', name:'QLCS mesovortex', cat:['nonmeso'], color:TEAL,
      spin:'Line-edge mesovortices (multiple candidate mechanisms — no consensus)', stretch:'Line updrafts, north side of bows',
      intensity:'Mostly EF0–EF1 · EF3 documented (Cordova morning)', anchor:'ch10.html#qlcs-mode', sec:'§10.5',
      dur:'Brief and fast-moving; often rain-wrapped and nocturnal', warn:'POD ~49% (2003–04 era), lead ~4 min shorter than supercells',
      visual:'Rarely visible — rain-wrapped, often nocturnal', radar:'Lowest-tilt gate-to-gate shear; TDS after the fact',
      ref:'Trapp et al. 2005 (18%); Ashley et al. 2019 (>21%)' },
    { id:'tc', name:'Tropical-cyclone tornado', cat:['meso'], color:AMBER,
      spin:'Huge low-level shear/SRH of the TC environment', stretch:'Mini-supercell updrafts, outer rainbands',
      intensity:'Mostly weak · ~7% EF2–EF3 · F4 documented', anchor:'ch10.html#tc-tornado', sec:'§10.6',
      dur:'Brief; paths shorter and narrower than synoptic tornadoes', warn:'Lead brief or zero — mesos smaller/shallower than Plains thresholds',
      visual:'Small, short-lived; right-front quadrant', radar:'Marginal/absent hooks — brief or zero lead',
      ref:'McCaul 1991; Edwards et al. 2012' },
    { id:'coldcore', name:'Cold-core / mini-supercell', cat:['meso','nonmeso'], color:TEAL,
      spin:'Varies: mini-supercell mesos OR boundary stretching (mixed class)', stretch:'Low-topped updrafts; steep low-level lapse rates + 0–3 km CAPE',
      intensity:'Predominantly EF0–EF1 · EF2+ occurs', anchor:'ch10.html#cold-core', sec:'§10.7',
      dur:'Brief — ~minutes', warn:'Marginal signatures (shallow tops, weak mesos) — short lead',
      visual:'Low-topped storms within ~300 km of the 500-mb low', radar:'Shallow tops, weak lightning, marginal mesos',
      ref:'Davies 2006 (both WAF papers)' },
    { id:'multiv', name:'Multiple-vortex / satellite (structure)', cat:['structure'], color:SLATE,
      spin:'A state of an existing tornado, not a pathway', stretch:'High local swirl in the corner region',
      intensity:'Subvortex peaks 1.2–1.5× parent; fastest translations on record', anchor:'ch09.html#subvortices', sec:'§9.3',
      dur:'Subvortices ~seconds (El Reno avg ~18 s); satellites ~minutes', warn:'Not a separate warned entity — explains streaks within damage swaths',
      visual:'Cycloidal damage swaths; satellite = separate orbiting tornado', radar:'Sub-beam-scale couplets orbiting the parent',
      ref:'Wurman 2002; Wurman et al. 2014' }
  ];
  const FILTERS = [
    ['all','All'], ['meso','Mesocyclonic'], ['nonmeso','Non-mesocyclonic'],
    ['water','Over water'], ['nottrue','Not true tornadoes']
  ];
  const cardsBox = $('.taxo-cards', root), tableWrap = $('.taxo-tablewrap', root),
        filterBox = $('.taxo-filters', root), readout = $('.taxo-readout', root),
        viewTabs = $$('.taxo-view button', root);
  let filter = 'all', view = 'cards';
  FILTERS.forEach(([k, label]) => {
    const b = document.createElement('button');
    b.className = 'pill'; b.textContent = label; b.setAttribute('aria-pressed', String(k === 'all'));
    b.addEventListener('click', () => { filter = k; sc1.set('n21.filter', k); render(); });
    filterBox.appendChild(b);
  });
  const match = p => filter === 'all' ? true
    : filter === 'nottrue' ? p.cat.includes('nottrue')
    : filter === 'water' ? p.cat.includes('water')
    : filter === 'structure' ? p.cat.includes('structure')
    : p.cat.includes(filter);
  const renderCards = () => {
    cardsBox.innerHTML = PATHS.map(p => `
      <div class="ef-card taxo-card" role="group" aria-label="${p.name}" data-id="${p.id}">
        <div class="tx-strip" style="background:${p.color}"></div>
        <div class="tx-head"><div class="tx-name">${p.name}</div>
          <div class="tx-two">spin: ${p.spin}<br>stretch: ${p.stretch}</div></div>
        <span class="tx-chip">${p.intensity}</span>
        <button class="tx-detail" aria-expanded="false" aria-controls="txp-${p.id}">Details</button>
        <div class="tx-panel" id="txp-${p.id}" hidden>
          <p><strong>Visual:</strong> ${p.visual}</p>
          <p><strong>Radar:</strong> ${p.radar}</p>
          <p><strong>Duration:</strong> ${p.dur}</p>
          <p><strong>Warning:</strong> ${p.warn}</p>
          <p><strong>Key ref:</strong> ${p.ref} · <a href="${p.anchor}">${p.sec}</a></p>
        </div>
      </div>`).join('');
    $$('.tx-detail', cardsBox).forEach(b => b.addEventListener('click', () => {
      const open = b.getAttribute('aria-expanded') === 'true';
      b.setAttribute('aria-expanded', String(!open));
      document.getElementById(b.getAttribute('aria-controls')).hidden = open;
    }));
  };
  const renderTable = () => {
    tableWrap.innerHTML = `<table class="cmp cmp-stack">
      <caption>Pathway comparison matrix — genesis, intensity, duration, signatures, and warning implications</caption>
      <thead><tr><th scope="col">Pathway</th><th scope="col">Genesis</th><th scope="col">Typical intensity</th><th scope="col">Duration</th><th scope="col">Warning implications</th><th scope="col">Visual</th><th scope="col">Radar</th><th scope="col">Key ref</th></tr></thead>
      <tbody>${PATHS.filter(match).map(p => `<tr>
        <td data-label="Pathway"><a href="${p.anchor}">${p.name}</a></td>
        <td data-label="Genesis">${p.spin} + ${p.stretch}</td>
        <td data-label="Typical intensity">${p.intensity}</td>
        <td data-label="Duration">${p.dur}</td>
        <td data-label="Warning">${p.warn}</td>
        <td data-label="Visual">${p.visual}</td>
        <td data-label="Radar">${p.radar}</td>
        <td data-label="Key ref">${p.ref}</td></tr>`).join('')}</tbody></table>`;
  };
  const render = () => {
    $$('.pill', filterBox).forEach((b, i) => b.setAttribute('aria-pressed', String(FILTERS[i][0] === filter)));
    renderCards();
    const shown = PATHS.filter(match);
    $$('.taxo-card', cardsBox).forEach(c => { c.hidden = !match(PATHS.find(p => p.id === c.dataset.id)); });
    cardsBox.hidden = view !== 'cards'; tableWrap.hidden = view !== 'table';
    if (view === 'table') renderTable();
    viewTabs.forEach(t => { t.setAttribute('aria-selected', String(t.dataset.view === view)); t.tabIndex = t.dataset.view === view ? 0 : -1; });
    readout.textContent = view === 'table'
      ? 'Supercells produce virtually all violent tornadoes; the other rows are why the radar still surprises you.'
      : `${shown.length} of 9 pathways · ${filter === 'all' ? 'all shown' : FILTERS.find(f => f[0] === filter)[1].toLowerCase()}.`;
  };
  viewTabs.forEach(t => t.addEventListener('click', () => { view = t.dataset.view; render(); }));
  $('[data-reset]', root).addEventListener('click', () => { filter = 'all'; view = 'cards'; sc1.del('n21.filter'); render(); });
  const saved = sc1.get('n21.filter');
  if (saved && FILTERS.some(f => f[0] === saved)) filter = saved;
  render();
})();
/* 33. N22: vortex structure cross-section hotspots */
(() => {
  const root = $('#vortex-diagram'); if (!root) return;
  const annot = $('#vx-annot'), readout = $('.vx-readout', root),
        controls = $('.vx-controls', root), svg = $('svg', root);
  const MAP = {
    rmw: { lit: ['vx-rmw', 'vx-envelope'], t: 'Core radius (RMW)', d: 'The radius of maximum wind — core diameter is 2×RMW. DOW climatology: median 250–500 m across 120 supercell tornadoes; 10–15% exceed 1 km (Wurman et al. 2021). Mulhall 1999 was a giant: 84 m/s at RMW 500–1000 m.', link: 'ch09.html#vortex-anatomy', sec: '§9.1' },
    tbl: { lit: ['vx-tbl'], t: 'Tornado boundary layer', d: 'The friction layer: drag kills tangential velocity, unbalancing the radial pressure gradient and driving strong near-surface inflow. Only meters-to-tens-of-meters deep — exaggerated here.', link: 'ch09.html#vortex-anatomy', sec: '§9.1' },
    corner: { lit: ['vx-corner', 'vx-inset'], t: 'Corner flow', d: 'The inflow layer terminates against the core and turns sharply upward — the in-and-up mechanism of §7.1 Stage 4, generalized. The corner jet concentrates angular momentum just above the surface.', link: 'ch07.html#final-mile', sec: '§7.1' },
    inflow: { lit: ['vx-inflow'], t: 'Inflow jet', d: 'Finescale mobile radars document intense, shallow low-level inflow jets feeding tornadoes (Wurman & Kosiba 2013); Russell KS 2012 measured −1 to −7 m/s radial flow at and below 10–14 m (Kosiba & Wurman 2013).', link: 'ch09.html#vortex-anatomy', sec: '§9.1' },
    peak: { lit: ['vx-peak'], t: 'Peak-wind zone', d: 'The only 3D dissection: peak tangential wind at ~5 m AGL — ~15% stronger than at 10 m, ~25% stronger than at 40 m. Exactly how much stronger than at radar heights is debated (see the mixed callout below).', link: 'ch09.html#vortex-anatomy', sec: '§9.1' },
    funnel: { lit: ['vx-funnel'], t: 'Funnel ⊂ wind field', d: 'The dashed outline is the condensation funnel — set by the pressure deficit versus ambient humidity. The amber envelope is the damaging wind field, and it routinely extends far beyond the funnel (El Reno: >50 m/s winds >5 km from the RMW).', link: 'ch09.html#seeing-tornado', sec: '§9.5' }
  };
  // tag artwork groups as dimmable
  ['vx-envelope','vx-funnel','vx-rot','vx-tbl','vx-inflow','vx-corner','vx-peak','vx-rmw','vx-inset'].forEach(id => {
    const el = document.getElementById(id); if (el) el.classList.add('vx-dimmable');
  });
  let active = null;
  const show = key => {
    active = key;
    if (key) root.dataset.active = key; else root.removeAttribute('data-active');
    $$('.vx-dimmable', svg).forEach(el => el.classList.toggle('lit', !!key && MAP[key].lit.includes(el.id)));
    $$('.hotspot', svg).forEach(g => g.setAttribute('aria-expanded', String(g.dataset.key === key)));
    if (!key) { annot.hidden = true; readout.textContent = 'Six structural hotspots. The wind-field envelope is the tornado; the dashed funnel inside it is only the part that condenses.'; return; }
    const m = MAP[key];
    annot.innerHTML = `<button class="annot-x" aria-label="Close annotation">✕</button><strong>${m.t}.</strong> ${m.d} <a href="${m.link}">${m.sec}</a>`;
    annot.hidden = false;
    $('.annot-x', annot).addEventListener('click', () => show(null));
    readout.textContent = `${m.t}: ${m.d}`;
  };
  $$('.hotspot', svg).forEach(g => {
    g.addEventListener('click', () => show(active === g.dataset.key ? null : g.dataset.key));
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(active === g.dataset.key ? null : g.dataset.key); } });
  });
  const pill = document.createElement('button');
  pill.className = 'pill'; pill.setAttribute('role', 'switch'); pill.setAttribute('aria-checked', 'false');
  pill.innerHTML = '<span class="dot"></span>Show measured values';
  pill.addEventListener('click', () => {
    const on = pill.getAttribute('aria-checked') !== 'true';
    pill.setAttribute('aria-checked', String(on));
    const vd = $('#vx-data'); if (on) vd.removeAttribute('hidden'); else vd.setAttribute('hidden', '');
    readout.textContent = on ? 'Measured values overlaid: core-size climatology, the Russell KS peak-wind profile, and the Mulhall extremes.' : 'Measured-values overlay off.';
  });
  controls.appendChild(pill);
})();
/* 34. N23: tornado life-cycle stepper */
(() => {
  const root = $('#lifecycle-diagram'); if (!root) return;
  const panels = $$('.lc-panel', root), readout = $('.lc-readout', root),
        controls = $('.lc-controls', root), stageSvg = $('svg', root);
  const TXT = [
    '<strong>Stage 1 of 5 — dust-whirl onset:</strong> a surface debris swirl spins up while the funnel is still aloft. The vortex has reached the ground before the condensation has — formation is bottom-up (&sect;10.2, &sect;10.3).',
    '<strong>Stage 2 of 5 — organizing:</strong> the funnel thickens downward as pressure falls; the debris cloud grows. Corner flow and the in-and-up mechanism take over maintenance (&sect;9.1).',
    '<strong>Stage 3 of 5 — mature:</strong> full column, maximum width, maximum winds. Average time on the ground across all tornadoes: ~5 minutes (NSSL) — but violent tornadoes can hold this stage for an hour or more.',
    '<strong>Stage 4 of 5 — shrinking:</strong> the column narrows and tilts as occlusion begins. <strong>Caveat: shrinking &ne; weakening</strong> — some tornadoes peak in intensity while visibly roping (&sect;9.5).',
    '<strong>Stage 5 of 5 — rope-out:</strong> a thin, contorted rope that still carries damaging winds. Death usually means cold outflow cut the inflow, the vortex was displaced from the updraft, or the corner flow was disrupted (Marquis et al. 2012; Rotunno 2024).'
  ];
  const NAMES = ['dust-whirl onset', 'organizing', 'mature', 'shrinking', 'rope-out'];
  const WHY = ['', '', '',
    { text: 'occlusion / cold outflow cuts inflow', lines: ['occlusion /', 'cold outflow', 'cuts inflow'] },
    { text: 'displaced from updraft · corner-flow disrupted', lines: ['displaced from updraft', 'corner-flow disrupted'] }
  ];
  let i = 0, timer = null, why = false;
  const whyG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  whyG.setAttribute('id', 'lc-why'); whyG.setAttribute('hidden', '');
  stageSvg.appendChild(whyG);
  const mk = (cls, html, label) => { const b = document.createElement('button'); b.className = cls; b.innerHTML = html; if (label) b.setAttribute('aria-label', label); return b; };
  const prev = mk('btn-step', '&larr; Prev', 'Previous stage'), next = mk('btn-step', 'Next &rarr;', 'Next stage');
  const dots = document.createElement('div'); dots.className = 'stepper-dots';
  TXT.forEach((_, k) => { const d = mk('', `<span class="sr-only">Stage ${k + 1}</span>`); d.setAttribute('aria-label', `Stage ${k + 1} of 5: ${NAMES[k]}`); d.addEventListener('click', () => { stop(); go(k); }); dots.appendChild(d); });
  const auto = mk('pill', '<span class="dot"></span>Autoplay'); auto.setAttribute('role', 'switch'); auto.setAttribute('aria-checked', 'false');
  const whyB = mk('pill', '<span class="dot"></span>Why it died'); whyB.setAttribute('role', 'switch'); whyB.setAttribute('aria-checked', 'false');
  controls.append(prev, dots, next, auto, whyB);
  if (!motionOK()) auto.style.display = 'none';
  const go = (k, user = true) => {
    i = (k + 5) % 5;
    panels.forEach((p, j) => p.classList.toggle('on', j === i));
    $$('button', dots).forEach((d, j) => { if (j === i) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current'); });
    readout.innerHTML = TXT[i] + (why && WHY[i] ? `<br><span style="color:var(--err)"><strong>Why it died:</strong> ${WHY[i].text}.</span>` : '');
    prev.disabled = i === 0; next.disabled = i === 4;
    if (user) sc1.set('n23.stage', i);
  };
  const stop = () => { if (timer) { clearInterval(timer); timer = null; } auto.setAttribute('aria-checked', 'false'); };
  prev.addEventListener('click', () => { stop(); go(i - 1); });
  next.addEventListener('click', () => { stop(); go(i + 1); });
  auto.addEventListener('click', () => {
    if (timer) return stop();
    if (!motionOK()) return;
    auto.setAttribute('aria-checked', 'true');
    timer = setInterval(() => { if (i >= 4) return stop(); go(i + 1, false); }, 4500);
  });
  whyB.addEventListener('click', () => {
    why = whyB.getAttribute('aria-checked') !== 'true';
    whyB.setAttribute('aria-checked', String(why));
    whyG.innerHTML = why ? WHY.map((w, k) => w ? `<text class="lc-why" x="${102 + k * 196}" y="30">${w.lines.map((ln, j) => `<tspan x="${102 + k * 196}" dy="${j ? 12 : 0}">${ln}</tspan>`).join('')}</text>` : '').join('') : '';
    if (why) whyG.removeAttribute('hidden'); else whyG.setAttribute('hidden', '');
    if (why && i < 3) go(3, false); else go(i, false);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) stop(); }), { threshold: 0.1 }).observe(root);
  go(clamp(+sc1.get('n23.stage', 0) || 0, 0, 4), false);
})();
/* 35. N25: radar-vs-rating discrepancy explorer */
(() => {
  const root = $('#dow-diagram'); if (!root) return;
  const EF = [['EF0',65,85,'#8FA3C4'],['EF1',86,110,'#9DB1D0'],['EF2',111,135,'#F2A93B'],['EF3',136,165,'#F59E0B'],['EF4',166,200,'#F87171'],['EF5',201,345,'#EF4444']];
  const X = v => 70 + (clamp(v, 50, 350) - 50) / 300 * 840;
  const EV = [
    { n: 'Bridge Creek–Moore 1999', rating: 205, radar: 322, band: 5, y: 60, rLbl: '>200 mph, damage-based',
      d: 'F5 on damage. DOW measured 144 m/s ≈ 322 mph at ~37 m AGL in the 2021 reanalysis; the 2007 analysis gave 135 m/s = 301 ± 20 mph at ~32 m. Quoted with its years: 318 mph (long listed) → 301 ± 20 (2007) → ~322 (2021).', s: 'Wurman et al. 2007, 2021' },
    { n: 'El Reno 2013', rating: 150, radar: 313, band: 3, y: 86,
      d: 'Rated EF3 on the strongest surveyed damage — after a preliminary EF5 incorporating mobile radar was revised 12 weeks later. DOW subvortices implied 130–150 m/s (291–336 mph) aloft; the widest wind field ever measured.', s: 'Wurman et al. 2014; Bluestein et al. 2018; NWS Norman' },
    { n: 'El Reno 2011', rating: 210, radar: null, band: 5, y: 112,
      d: 'EF5 at 210 mph — tied for the highest EF-scale wind estimate on record (with Enderlin 2025). No DOW sampling.', s: 'NWS Storm Data' },
    { n: 'Smithville 2011', rating: 205, radar: null, band: 5, y: 138,
      d: 'EF5 at 205 mph, uncontested — one of five 2011 EF5s, the last year of the old rating era&rsquo;s cluster.', s: 'NWS Storm Data' },
    { n: 'Rochelle–Fairdale 2015', rating: 200, radar: null, band: 4, y: 164,
      d: 'EF4 at exactly 200 mph — at the EF4 ceiling. On the Lyza et al. (2025) list of ~20 EF5 candidates.', s: 'NWS Storm Data; Lyza et al. 2025' },
    { n: 'Bassfield–Soso 2020', rating: 190, radar: null, band: 4, y: 190,
      d: 'EF4 at 190 mph; an EF5 candidate in the drought analysis.', s: 'Lyza et al. 2025' },
    { n: 'Western Kentucky 2021', rating: 190, radar: null, band: 4, y: 216,
      d: 'EF4 at 190 mph across a historic long track; an EF5 candidate in the drought analysis.', s: 'Lyza et al. 2025' },
    { n: 'Rolling Fork 2023', rating: 195, radar: null, band: 4, y: 242,
      d: 'EF4 at 195 mph; an EF5 candidate in the drought analysis.', s: 'Lyza et al. 2025' },
    { n: 'Greenfield IA 2024', rating: 185, radar: 313, band: 4, y: 268, pre: true,
      d: 'EF4 at 185 mph, 5 deaths. A DOW team computed 309–318 mph at 30–50 m AGL — <strong>media-reported, not yet peer-reviewed</strong>; treat as provisional.', s: 'DOW team via media' },
    { n: 'Enderlin ND 2025', rating: 215, rating0: 150, band: 5, y: 294,
      d: 'The forensic exception: EF3 for 3.5 months, then upgraded to <strong>EF5 &gt;210 mph (6 Oct 2025)</strong> on wind-loading/trajectory analysis of a lofted ~72-ton train car. The drought-ender (§11.6). Toggle to see the upgrade.', s: 'NWS Grand Forks', toggle: true }
  ];
  const bandsG = $('#dow-bands', root), markersG = $('#dow-markers', root),
        readout = $('.dow-readout', root), list = $('.dow-list', root);
  bandsG.innerHTML = EF.map(([n, a, b, c]) =>
    `<rect x="${X(a)}" y="34" width="${X(b) - X(a)}" height="266" fill="${c}18"/>
     <rect x="${X(a)}" y="34" width="${X(b) - X(a)}" height="6" fill="${c}"/>
     <text x="${(X(a) + X(b)) / 2}" y="26" font-size="13.5" fill="${c}" text-anchor="middle">${n}</text>
     <text x="${(X(a) + X(b)) / 2}" y="318" font-size="11" fill="#8FA3C4" text-anchor="middle">${a}${n === 'EF5' ? '+' : '–' + b}</text>`).join('');
  let sel = 0, upgraded = true, whyMode = false;
  const renderMarkers = () => {
    markersG.innerHTML = EV.map((e, i) => {
      const rx = (e.toggle && !upgraded) ? X(e.rating0) : X(e.rating);
      // labels sit beside the marker pair, never on the dotted discrepancy line
      const lbl = e.radar
        ? `<text x="${Math.min(rx, X(e.radar)) - 10}" y="${e.y + 4.5}" text-anchor="end" font-size="12" fill="#B9C6DC">${e.n}</text>`
        : `<text x="${rx + 11}" y="${e.y + 4.5}" font-size="12" fill="#B9C6DC">${e.n}</text>`;
      return `<g class="dow-ev${i === sel ? ' sel' : ''}" data-i="${i}" tabindex="0" role="button"
          aria-label="Event ${i + 1} of 10: ${e.n}">
        <rect x="0" y="${e.y - 13}" width="960" height="26" fill="transparent"/>
        ${e.radar ? `<line x1="${rx}" y1="${e.y}" x2="${X(e.radar)}" y2="${e.y}" stroke="#D7E0F0" stroke-width="2.2" stroke-dasharray="4 3.5"/>
        <circle cx="${X(e.radar)}" cy="${e.y}" r="6" fill="none" stroke="#2DD4BF" stroke-width="2"/>` : ''}
        <circle cx="${rx}" cy="${e.y}" r="6" fill="${EF[(e.toggle && !upgraded) ? 3 : e.band][3]}"/>
        ${lbl}</g>`;
    }).join('');
    $$('.dow-ev', markersG).forEach(g => {
      const go = () => { sel = +g.dataset.i; whyMode = false; render(); };
      g.addEventListener('click', go);
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    });
  };
  const WHY = '<strong>Why the gap?</strong> (1) <strong>Rural DI scarcity</strong> — most tornadoes never hit a robust Damage Indicator, so damage-based ratings floor out low (&sect;11.4). (2) <strong>Different quantities</strong> — the EF scale estimates a 3-s gust at 10 m; radars measure near-instantaneous winds tens to hundreds of meters up. (3) <strong>Dwell &amp; debris</strong> — damage responds to duration and debris loading, not just peak wind. Whether ratings should incorporate radar winds is unresolved.';
  const render = () => {
    renderMarkers();
    const e = EV[sel];
    list.innerHTML = EV.map((v, i) => `<li><button data-i="${i}" aria-current="${i === sel}">${v.n}</button></li>`).join('');
    $$('button', list).forEach(b => b.addEventListener('click', () => { sel = +b.dataset.i; whyMode = false; render(); }));
    if (whyMode) { readout.innerHTML = WHY; return; }
    const initMode = e.toggle && !upgraded;           // Enderlin: showing the pre-upgrade rating
    const bandLbl = initMode ? 'EF3' : EF[e.band][0]; // band label follows the chip (F2-D6)
    const rNow = initMode ? e.rating0 : e.rating;
    const ratingTag = e.toggle ? (initMode ? 'initial rating (pre-upgrade)' : 'current rating (upgraded 6 Oct 2025)') : 'official';
    readout.innerHTML = `<div class="dow-detail"><strong>${e.n}</strong>${e.pre ? '<span class="tag tag-pre">Media-reported</span>' : ''} — ${ratingTag} <strong>${bandLbl}</strong> (${e.rLbl || `~${rNow === 215 ? '>210' : rNow} mph, damage-based`})${e.radar ? `; radar-implied ~${e.radar === 313 && !e.pre ? '291–336' : e.radar} mph aloft` : ''}. ${e.d} <em>(${e.s}.)</em>
      ${e.toggle ? `<br><button class="btn-step dow-mini" id="dow-upg">${upgraded ? 'Show initial EF3 rating' : 'Show the EF5 upgrade'}</button>` : ''}</div>`;
    const upg = $('#dow-upg', readout);
    if (upg) upg.addEventListener('click', () => { upgraded = !upgraded; render(); });
    sc1.set('n25.event', sel);
  };
  $('[data-dow="prev"]', root).addEventListener('click', () => { sel = (sel + EV.length - 1) % EV.length; whyMode = false; render(); });
  $('[data-dow="next"]', root).addEventListener('click', () => { sel = (sel + 1) % EV.length; whyMode = false; render(); });
  const whyB = $('#dow-why', root);
  whyB.addEventListener('click', () => {
    whyMode = whyB.getAttribute('aria-checked') !== 'true';
    whyB.setAttribute('aria-checked', String(whyMode)); render();
  });
  sel = clamp(+sc1.get('n25.event', 0) || 0, 0, EV.length - 1);
  render();
})();
/* 36. N26: seasonal & diurnal climatology chart */
(() => {
  const root = $('#climo-diagram'); if (!root) return;
  const MONTHS = ['J','F','M','A','M','J','J','A','S','O','N','D'];
  const ROWS = [
    { n: 'Gulf Coast / Deep South', peak: 'Feb–Apr', w: [2,3,3,2,1,0,0,0,0,1,2,2] },
    { n: 'Southern Plains', peak: 'Apr–May', w: [0,1,2,3,3,2,1,1,0,0,0,1] },
    { n: 'Northern Plains / Upper Midwest', peak: 'Jun–Jul', w: [0,0,0,1,2,3,3,2,1,0,0,0] },
    { n: 'Southeast (Nov–May + Nov bump)', peak: 'Nov–May; November nocturnal max', w: [2,2,2,2,1,1,0,0,0,1,3,2] },
    { n: 'Florida (dual regime)', peak: 'summer + late winter/spring', w: [1,2,2,1,1,3,3,3,2,1,1,1] }
  ];
  const sG = $('#climo-season', root), dG = $('#climo-diurnal', root),
        readout = $('.climo-readout', root), pillBox = $('.climo-regions', root);
  const X0 = 250, CW = 58;
  sG.innerHTML = ROWS.map((r, i) => {
    const y = 20 + i * 44;
    return `<g class="cl-row" data-i="${i}">
      <text x="${X0 - 12}" y="${y + 13}" font-size="11" fill="#9AAAC2" text-anchor="end">${r.n}</text>
      ${r.peak.split('; ').map((pl, k) => `<text x="${X0 - 12}" y="${y + 26 + k * 12}" font-size="11" fill="#7C8DB0" text-anchor="end">${k === 0 ? 'peak: ' : ''}${pl}</text>`).join('')}
      ${r.w.map((w, m) => `<rect x="${X0 + m * CW}" y="${y + 4}" width="${CW - 6}" height="26" rx="4"
        fill="#F2A93B" opacity="${0.12 + w * 0.25}"/>`).join('')}</g>`;
  }).join('') + MONTHS.map((m, i) => `<text x="${X0 + i * CW + (CW - 6) / 2}" y="${20 + 5 * 44 + 6}" font-size="11" fill="#7C8DB0" text-anchor="middle">${m}</text>`).join('');
  // diurnal curve: x = hour 0..24, y inverted; schematic national curve peaking 16-17h
  const DY = h => { const t = (h - 16.5) / 6.5; return 320 - 62 * Math.exp(-t * t) - 8 * Math.exp(-Math.pow((h - 3) / 3.5, 2)); };
  const pts = Array.from({ length: 49 }, (_, i) => { const h = i / 2; return `${X0 + h / 24 * 12 * CW},${DY(h).toFixed(1)}`; });
  dG.innerHTML = `<text x="${X0 - 12}" y="330" font-size="11" fill="#9AAAC2" text-anchor="end">National diurnal cycle</text>
    <polyline points="${pts.join(' ')}" fill="none" stroke="#2DD4BF" stroke-width="2.4"/>
    <polyline id="climo-noc-line" points="${Array.from({ length: 49 }, (_, i) => { const h = i / 2; const t = (h - 3) / 4.5; return `${X0 + h / 24 * 12 * CW},${(350 - 46 * Math.exp(-t * t)).toFixed(1)}`; }).join(' ')}" fill="none" stroke="#F87171" stroke-width="2" stroke-dasharray="5 4" hidden/>
    ${[0, 6, 12, 18, 24].map(h => `<text x="${X0 + h / 24 * 12 * CW}" y="368" font-size="11" fill="#7C8DB0" text-anchor="${h === 24 ? 'end' : 'middle'}">${h === 24 ? 'midnight' : (h < 12 ? h + 'am' : (h === 12 ? 'noon' : (h - 12) + 'pm'))}</text>`).join('')}
    <rect x="${X0 + 15 / 24 * 12 * CW}" y="258" width="${4 / 24 * 12 * CW}" height="104" fill="#2DD4BF" opacity=".08"/>
    <text x="${X0 + 17 / 24 * 12 * CW}" y="346" font-size="11" fill="#2DD4BF" text-anchor="middle">~3&ndash;7 pm peak</text>
    <text id="climo-noc-lbl" x="${X0 + 3.5 / 24 * 12 * CW}" y="302" font-size="11" fill="#F87171" text-anchor="middle" hidden>nocturnal share — SE/cool season</text>`;
  let active = null;
  ROWS.forEach((r, i) => {
    const b = document.createElement('button');
    b.className = 'pill'; b.textContent = r.n; b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      active = active === i ? null : i;
      if (active === null) root.removeAttribute('data-active'); else root.dataset.active = 'on';
      $$('.cl-row', sG).forEach(g => g.classList.toggle('lit', active !== null && +g.dataset.i === active));
      $$('.pill', pillBox).forEach((p, j) => p.setAttribute('aria-pressed', String(j === active)));
      readout.textContent = active === null
        ? 'National diurnal peak: late afternoon, ~3–7 pm local (mode ~4–5 pm). Select a region for its seasonal peak.'
        : `${r.n}: seasonal peak ${r.peak} · national diurnal peak ~3–7 pm local.`;
    });
    pillBox.appendChild(b);
  });
  const noc = $('#climo-noc', root);
  noc.addEventListener('click', () => {
    const on = noc.getAttribute('aria-checked') !== 'true';
    noc.setAttribute('aria-checked', String(on));
    [$('#climo-noc-line', dG), $('#climo-noc-lbl', dG)].forEach(el => { if (on) el.removeAttribute('hidden'); else el.setAttribute('hidden', ''); });
    readout.textContent = on
      ? 'Nocturnal-share overlay on: overnight tornadoes are disproportionately a Southeast, cool-season phenomenon (Ashley et al. 2008; Childs et al. 2018) — and ~2.5× as likely to kill (§12.3).'
      : 'Nocturnal-share overlay off.';
  });
})();
/* 37. N27: warning-hierarchy flow stepper */
(() => {
  const root = $('#ladder-diagram'); if (!root) return;
  const nodes = $$('.ld-node', root), readout = $('.ladder-readout', root), controls = $('.ladder-controls', root);
  const TXT = [
    '<strong>Outlook (days ahead) — SPC.</strong> Day 1 issues 5&times;/day (0600/1300/1630/2000/0100 UTC); tiers MRGL&ndash;HIGH; tornado probability contours 2&ndash;60% within 25 mi; <strong>hatched = &ge;10% probability of significant (EF2+) tornadoes</strong>.',
    '<strong>Mesoscale Discussion (next ~6 h, emphasis 1&ndash;3 h) — SPC.</strong> Event-driven focus on a corridor; watch-confidence tiers run 5/20% (&ldquo;unlikely&rdquo;) through 40/60% (&ldquo;possible&rdquo;) and 80/95% (&ldquo;likely&rdquo;) to &ldquo;needed soon.&rdquo;',
    '<strong>Watch (~4&ndash;8 h, counties) — SPC + WFO coordination.</strong> Tornado Watch = 30% probability of &ge;2 tornadoes; <strong>PDS = 80% of &ge;1 EF2&ndash;EF5</strong> (toggle the PDS highlight). Verification goal: ~3 of 4 PDS tornado watches verify with multiple intense tornadoes.',
    '<strong>Warning (15&ndash;45 min polygon) — your local WFO (&times;122), never the SPC.</strong> Issued on radar indication and/or reliable reports; storm-based polygons since 2007. National goals: POD &ge;72%, lead &ge;13 min, FAR ~71&ndash;74% (varies by fiscal year). <strong>SPC forecasts; your local office warns.</strong>'
  ];
  let i = 0;
  const mk = (cls, html, label) => { const b = document.createElement('button'); b.className = cls; b.innerHTML = html; if (label) b.setAttribute('aria-label', label); return b; };
  const prev = mk('btn-step', '&larr; Prev', 'Previous rung'), next = mk('btn-step', 'Next &rarr;', 'Next rung');
  const dots = document.createElement('div'); dots.className = 'stepper-dots';
  TXT.forEach((_, k) => { const d = mk('', `<span class="sr-only">Rung ${k + 1}</span>`); d.setAttribute('aria-label', `Product ${k + 1} of 4`); d.addEventListener('click', () => go(k)); dots.appendChild(d); });
  const pds = mk('pill', '<span class="dot"></span>PDS criteria'); pds.setAttribute('role', 'switch'); pds.setAttribute('aria-checked', 'false');
  controls.append(prev, dots, next, pds);
  const go = (k, user = true) => {
    i = clamp(k, 0, 3);
    nodes.forEach((n, j) => n.classList.toggle('on', j === i));
    $$('button', dots).forEach((d, j) => { if (j === i) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current'); });
    readout.innerHTML = TXT[i];
    prev.disabled = i === 0; next.disabled = i === 3;
    if (user) sc1.set('n27.stage', i);
  };
  prev.addEventListener('click', () => go(i - 1));
  next.addEventListener('click', () => go(i + 1));
  nodes.forEach(n => {
    n.style.cursor = 'pointer'; n.setAttribute('tabindex', '0'); n.setAttribute('role', 'button');
    n.setAttribute('aria-label', `Product rung ${+n.dataset.n + 1} of 4`);
    n.addEventListener('click', () => go(+n.dataset.n));
    n.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(+n.dataset.n); } });
  });
  pds.addEventListener('click', () => {
    const on = pds.getAttribute('aria-checked') !== 'true';
    pds.setAttribute('aria-checked', String(on));
    root.classList.toggle('pds-on', on);
    if (on) { go(2, false); readout.innerHTML += '<br><span style="color:var(--err)"><strong>PDS:</strong> &ldquo;particularly dangerous situation&rdquo; — 80% probability of &ge;1 EF2&ndash;EF5 tornado; the wording decision is ultimately subjective (&ldquo;no hard criteria&rdquo;).</span>'; }
  });
  go(clamp(+sc1.get('n27.stage', 0) || 0, 0, 3), false);
})();
/* 38. N28: myth-vs-fact flip cards */
(() => {
  const root = $('#myth-diagram'); if (!root) return;
  const MYTHS = [
    { m: 'Shelter under a highway overpass', f: 'Three people died at/under overpasses on 3 May 1999 — a fatality at all 3 of the 7 interstate crossings where an overpass lay in the path. Exposure, wind channeling, debris, a 180° wind reversal, and no handholds make overpasses lethal. The myth traces to the 1991 Kansas Turnpike video.', s: 'NWS Norman overpass study (Miller et al.)' },
    { m: 'Open the windows to equalize pressure', f: 'Houses are not destroyed by pressure drops, and opening windows wastes sheltering time while letting wind and debris in. Get to the interior room instead.', s: 'NWS Paducah' },
    { m: 'The southwest corner is safest', f: 'Debris and winds come from every direction through a tornado&rsquo;s passage. The guidance is a small, windowless, central interior room on the lowest floor — any corner can be the wrong one.', s: 'NWS Paducah' },
    { m: 'Mobile homes attract tornadoes', f: 'No. Tornadoes do not target mobile homes — the toll reflects fragility and the absence of anchored shelter: mobile homes account for ~39% of US tornado fatalities and ~54% of housing-related deaths while making up ~6% of the housing stock (Strader & Ashley 2018), so their destruction is simply more visible, creating the illusion of attraction. The risk is structural, not magnetic (§14.2).', s: 'Strader & Ashley 2018' },
    { m: 'Tornadoes can&rsquo;t hit cities, or cross rivers, mountains, or water', f: 'Downtown strikes: Salt Lake City 1999 (F2), Fort Worth 2000 (F3), Atlanta 2008 (EF2), St. Louis 1896 (F4, 255+ deaths). The Tri-State tornado crossed the Mississippi and the Wabash. The 1987 Teton–Yellowstone F4 crossed terrain above 10,000 ft, and complex-terrain supercells are documented (Bluestein 2000).', s: 'Event records; Bluestein 2000' },
    { m: 'A green sky means a tornado', f: 'Not reliable. Greenish light is associated with deep, moisture-rich storms — often hail producers — and is neither necessary nor sufficient for tornadoes; the optical explanation itself is not definitively established.', s: 'SPC FAQ (with the unsettled-optics flag)' },
    { m: 'The funnel is the tornado', f: 'The funnel is condensation; the tornado is the wind field. Violent tornadoes can show ragged or absent funnels in dry air, and damaging winds routinely extend kilometers beyond anything visible (§9.5).', s: '§9.5; Wurman et al. 2014' }
  ];
  const box = $('.myth-cards', root), readout = $('.myth-readout', root);
  box.innerHTML = MYTHS.map((x, i) => `
    <div class="myth-card">
      <button class="myth-btn" aria-pressed="false" aria-label="Myth ${i + 1} of 7: ${x.m} — activate to reveal the fact">
        <span class="myth-face myth-front"><span class="eyebrow">Myth</span>&ldquo;${x.m}&rdquo;</span>
        <span class="myth-face myth-back" hidden><span class="eyebrow">Fact</span>${x.f}<span class="myth-src">${x.s}</span></span>
      </button>
    </div>`).join('');
  const btns = $$('.myth-btn', box);
  const set = (b, on) => {
    b.setAttribute('aria-pressed', String(on));
    $('.myth-front', b).hidden = on; $('.myth-back', b).hidden = !on;
  };
  btns.forEach(b => b.addEventListener('click', () => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    set(b, on);
    const n = btns.filter(x => x.getAttribute('aria-pressed') === 'true').length;
    readout.textContent = on
      ? `Fact revealed: ${MYTHS[btns.indexOf(b)].s}. ${n} of 7 cards flipped.`
      : `${n} of 7 cards flipped.`;
  }));
  $('#myth-flipall', root).addEventListener('click', () => { btns.forEach(b => set(b, true)); readout.textContent = 'All 7 facts revealed.'; });
  $('#myth-reset', root).addEventListener('click', () => { btns.forEach(b => set(b, false)); readout.textContent = '7 myths face up. Flip any card for the fact and its source.'; });
})();
/* 39. W3 T1: hodograph sketcher — draggable 0/1/3/6 km wind vectors, live SRH + 0–6 km shear */
(() => {
  const root = $('#hodo-sketcher'); if (!root) return;
  const stage = $('.hsk-stage', root), controls = $('.hsk-controls', root), readout = $('.hsk-readout', root);
  const O = { x: 300, y: 300 }, S = 4.6, KTS = 0.514444;   // px per kt; knots -> m/s
  // SHARPpy altitude bands (§6.4): red 0–3, green 3–6, yellow 6–9, cyan 9–12 km
  const SEG = ['#F87171', '#F87171', '#34D399', '#F2A93B', '#38BDF8'];
  const PTC = ['#F87171', '#F87171', '#F87171', '#34D399', '#F2A93B', '#38BDF8'];
  const ZL = ['0 km', '1 km', '3 km', '6 km', '9 km', '12 km'];
  const HALO = 'style="paint-order:stroke" stroke="#0A101D" stroke-width="3.5" stroke-linejoin="round"';
  // presets: [u, v] in kt at 0/1/3/6 km (velocity components, u east / v north; synthetic, ~)
  const PRESETS = {
    classic: { label: 'Classic OK tornado day', pts: [[-14, 4], [-3, 27], [11, 37], [28, 42]],
      note: 'Deep veering with strong low-level curvature — the sickle of Table 11 that produces violent right-movers.' },
    veerback: { label: 'Veer-back profile', pts: [[-12, 4], [-2, 30], [-12, 34], [-18, 40]],
      note: 'Veering low levels but backing aloft: the swept area collapses — the veer-back geometry behind failures like 9 June 2009 (&sect;15.5).' },
    linear: { label: 'Linear shear (splits)', pts: [[0, 10], [3, 18], [9, 34], [15, 50]],
      note: 'A straight hodograph: vorticity arrives crosswise and storms split symmetrically (&sect;6.2) — the Bunkers deviation still buys a little SRH.' },
    weak: { label: 'Weak shear', pts: [[0, 8], [2, 12], [4, 16], [6, 20]],
      note: 'Too little shear to organize — pulse / ordinary cells at any storm motion (Table 11).' }
  };
  let key = 'classic', V = PRESETS.classic.pts.map(p => p.slice());
  try { const sv = sc1.get('w3.hodo', null);
    if (sv && PRESETS[sv.key] && Array.isArray(sv.V) && sv.V.length === 4 &&
        sv.V.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
      key = sv.key; V = sv.V.map(p => [clamp(p[0], -60, 60), clamp(p[1], -60, 60)]);
    } } catch(_) {}
  const save = () => sc1.set('w3.hodo', { key, V });
  const proj = (u, v) => [O.x + u * S, O.y - v * S];
  // full displayed profile: 4 draggable tips + 9/12 km extending the 3–6 km shear (~)
  const profile = () => {
    const d63 = [V[3][0] - V[2][0], V[3][1] - V[2][1]];
    const v9 = [V[3][0] + 0.6 * d63[0], V[3][1] + 0.6 * d63[1]];
    return [V[0], V[1], V[2], V[3], v9, [v9[0] + 0.5 * d63[0], v9[1] + 0.5 * d63[1]]];
  };
  const meanWind = () => { const Z = [0, 1, 3, 6]; let su = 0, sv = 0;
    for (let i = 0; i < 3; i++) { const dz = Z[i + 1] - Z[i];
      su += (V[i][0] + V[i + 1][0]) / 2 * dz; sv += (V[i][1] + V[i + 1][1]) / 2 * dz; }
    return [su / 6, sv / 6]; };
  const bunkersRM = () => { // 0–6 km mean wind + 7.5 m/s (≈14.6 kt) right of the 0–6 km shear vector
    const [mu, mv] = meanWind();
    const du = V[3][0] - V[0][0], dv = V[3][1] - V[0][1], n = Math.hypot(du, dv) || 1;
    return [mu + dv / n * 14.6, mv - du / n * 14.6]; };
  // SRH (m²/s²): ∫(V−c)·ω_h dz by trapezoids over the straight segments (= 2× signed swept area); + is cyclonic
  const srh = (pts, c) => { let t = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const u0 = pts[i][0] * KTS, v0 = pts[i][1] * KTS, u1 = pts[i + 1][0] * KTS, v1 = pts[i + 1][1] * KTS;
      const um = (u0 + u1) / 2 - c[0] * KTS, vm = (v0 + v1) / 2 - c[1] * KTS;
      t += vm * (u1 - u0) - um * (v1 - v0);
    }
    return t; };
  const shear06 = () => Math.hypot(V[3][0] - V[0][0], V[3][1] - V[0][1]);
  const ktTxt = v => document.documentElement.dataset.units === 'ms' ? `${Math.round(v * KTS)} m/s` : `${Math.round(v)} kt`;
  const DIR8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const toward = (u, v) => DIR8[Math.round(((Math.atan2(u, v) * 180 / Math.PI) + 360) % 360 / 45) % 8];
  // static skeleton (grid never re-renders; handles are persistent nodes so drag/focus survive updates)
  let grid = `<rect width="600" height="600" fill="#0A101D"/>`;
  [20, 40, 60].forEach(r => { grid += `<circle cx="${O.x}" cy="${O.y}" r="${r * S}" fill="none" stroke="#1B2740" stroke-width="1"/>
    <text x="${O.x + r * S - 4}" y="${O.y + 14}" text-anchor="end" font-size="11" fill="#7C8DB0">${r}</text>`; });
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4;
    grid += `<line x1="${O.x}" y1="${O.y}" x2="${O.x + 240 * Math.cos(a)}" y2="${O.y + 240 * Math.sin(a)}" stroke="#141E33" stroke-width="1"/>`; }
  grid += `<text x="${O.x + 246}" y="${O.y + 4}" font-size="11" fill="#7C8DB0">kt</text>
    <text x="20" y="26" font-size="13" fill="#C7D3E8">Hodograph sketcher — wind tips (kt), SHARPpy altitude bands</text>`;
  [['#F87171', '0–3 km'], ['#34D399', '3–6'], ['#F2A93B', '6–9'], ['#38BDF8', '9–12']].forEach(([c, l], i) => {
    grid += `<rect x="${20 + i * 86}" y="578" width="10" height="10" fill="${c}" rx="2"/><text x="${34 + i * 86}" y="587" font-size="11" fill="#9AAAC2">${l}</text>`; });
  stage.innerHTML = `<svg viewBox="0 0 600 600" role="img" aria-label="Interactive hodograph: draggable wind-vector tips at 0, 1, 3 and 6 kilometers with live storm-relative helicity and bulk shear">
    ${grid}
    <g class="hsk-shade"></g><g class="hsk-vec"></g><g class="hsk-trace"></g><g class="hsk-rm"></g><g class="hsk-lbl"></g><g class="hsk-hs"></g>
  </svg>`;
  const svg = $('svg', stage);
  const hsBox = $('.hsk-hs', svg);
  ZL.slice(0, 4).forEach((z, i) => {
    hsBox.insertAdjacentHTML('beforeend', `
      <g class="hsk-h" data-i="${i}" transform="translate(0 0)" role="slider" tabindex="0"
         aria-label="${z} wind vector" aria-valuemin="0" aria-valuemax="60" aria-valuenow="0" aria-valuetext="">
        <circle class="hsk-hit" r="24" fill="transparent"/>
        <circle class="hsk-ring" r="10" fill="#0A101D" stroke="${PTC[i]}" stroke-width="2.5"/>
        <text y="4" text-anchor="middle" font-size="11" font-weight="700" fill="${PTC[i]}" style="pointer-events:none">${['0', '1', '3', '6'][i]}</text>
      </g>`);
  });
  const handles = $$('.hsk-h', hsBox);
  let sel = 0; // handle the jog pad nudges
  const update = () => {
    const P = profile(), c = bunkersRM();
    const s01 = srh([P[0], P[1]], c), s03 = srh([P[0], P[1], P[2]], c), sh = shear06();
    const poly = idx => [proj(c[0], c[1]), ...idx.map(i => proj(P[i][0], P[i][1]))].map(q => q.map(v => v.toFixed(1)).join(',')).join(' ');
    $('.hsk-shade', svg).innerHTML =
      `<polygon points="${poly([0, 1, 2])}" fill="#F2A93B" opacity=".10"/>
       <polygon points="${poly([0, 1])}" fill="#F87171" opacity=".18"/>`;
    $('.hsk-vec', svg).innerHTML = V.map(p => { const [x, y] = proj(p[0], p[1]);
      return `<line x1="${O.x}" y1="${O.y}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#7C8DB0" stroke-width="1.2" opacity=".8"/>`; }).join('');
    $('.hsk-trace', svg).innerHTML = P.slice(0, -1).map((p, i) => { const [x0, y0] = proj(p[0], p[1]), [x1, y1] = proj(P[i + 1][0], P[i + 1][1]);
      return `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${SEG[i]}" stroke-width="3" stroke-linecap="round"/>`; }).join('');
    const [cx, cy] = proj(c[0], c[1]);
    const [p0x, p0y] = proj(P[0][0], P[0][1]), [p1x, p1y] = proj(P[1][0], P[1][1]);
    $('.hsk-rm', svg).innerHTML =
      `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${p0x.toFixed(1)}" y2="${p0y.toFixed(1)}" stroke="#9AAAC2" stroke-width="1" stroke-dasharray="3 4" opacity=".7"/>
       <line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${p1x.toFixed(1)}" y2="${p1y.toFixed(1)}" stroke="#9AAAC2" stroke-width="1" stroke-dasharray="3 4" opacity=".7"/>
       <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6" fill="none" stroke="#2DD4BF" stroke-width="2"/>
       <text x="${cx + 10}" y="${cy + 16}" font-size="11" fill="#2DD4BF" ${HALO}>RM</text>`;
    $('.hsk-lbl', svg).innerHTML = P.map((p, i) => { const [x, y] = proj(p[0], p[1]);
      const dy = i === 4 ? 14 : -8; // 9 km below, 12 km above — stays readable when the tips bunch
      return i < 4 ? '' : `<text x="${x + 8}" y="${Math.max(13, y + dy)}" font-size="11" fill="${PTC[i]}" ${HALO}>${ZL[i]}</text>`; }).join('');
    handles.forEach((h, i) => {
      const [x, y] = proj(V[i][0], V[i][1]);
      h.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      h.classList.toggle('sel', i === sel);
      const spd = Math.hypot(V[i][0], V[i][1]);
      h.setAttribute('aria-valuenow', String(Math.round(spd)));
      h.setAttribute('aria-valuetext', `${ZL[i]} wind ${Math.round(spd)} knots (${Math.round(spd * KTS)} meters per second), blowing toward ${toward(V[i][0], V[i][1])}; 0 to 1 km SRH about ${Math.round(s01)}, 0 to 3 km about ${Math.round(s03)} meters squared per second squared`);
    });
    // verdict chip + one-sentence reason, tied to the site's operational guidelines (~)
    let cls, verdict, reason;
    const straightish = (() => { const a = [P[1][0] - P[0][0], P[1][1] - P[0][1]], b = [P[3][0] - P[0][0], P[3][1] - P[0][1]];
      const cr = Math.abs(a[0] * b[1] - a[1] * b[0]), n = Math.hypot(...a) * Math.hypot(...b) || 1; return cr / n < 0.18; })();
    if (sh < 20) { cls = 'm'; verdict = 'marginal';
      reason = `0&ndash;6 km bulk shear ~${ktTxt(sh)} is under the ~20 kt organization floor &mdash; too little shear for a persistent supercell at any storm motion (operational guidelines, ~).`; }
    else if (s01 < 0 || s03 < 0) { cls = 'm'; verdict = 'marginal';
      reason = 'the swept area is anticyclonic &mdash; this geometry feeds a left-mover, so cyclonic tornado potential is minimal for the right-mover shown (guidelines, ~).'; }
    else if (s01 >= 150 && sh >= 40) { cls = 'r'; verdict = 'strongly favorable';
      reason = `0&ndash;1 km SRH ~${Math.round(s01)} m&sup2;/s&sup2; tops the ~150 significant-tornado guideline with ~${ktTxt(sh)} of 0&ndash;6 km shear above the ~40 kt supercell guideline &mdash; the curved, streamwise geometry of violent right-movers (operational guidelines, ~).`; }
    else if ((s01 >= 75 || s03 >= 150) && sh >= 25) { cls = 'a'; verdict = 'favorable';
      reason = `0&ndash;1 km SRH ~${Math.round(s01)} (0&ndash;3 km ~${Math.round(s03)}) m&sup2;/s&sup2; sits in the ~75&ndash;150 / ~150&ndash;250 rising-potential bands with adequate deep shear (~${ktTxt(sh)} &ge; ~25 kt) &mdash; supportive of supercell tornadoes, short of the violent-tornado geometry (operational guidelines, ~).`; }
    else if (straightish && sh >= 35) { cls = 'm'; verdict = 'marginal';
      reason = 'a nearly straight hodograph: vorticity arrives crosswise and storms split symmetrically &mdash; supercells are possible on this shear, but tornado potential stays limited (guidelines, ~).'; }
    else { cls = 'm'; verdict = 'marginal';
      reason = `the swept area stays below the ~75&ndash;150 m&sup2;/s&sup2; 0&ndash;1 km SRH guideline &mdash; weak curvature or backing aloft limits streamwise ingestion (guidelines, ~).`; }
    readout.innerHTML = `<strong>${PRESETS[key].label}.</strong> 0&ndash;1 km SRH &asymp; <strong>${Math.round(s01)}</strong> m&sup2;/s&sup2; &middot; 0&ndash;3 km SRH &asymp; <strong>${Math.round(s03)}</strong> m&sup2;/s&sup2; &middot; 0&ndash;6 km bulk shear &asymp; <strong>${ktTxt(sh)}</strong> <span class="verd verd-${cls}">${verdict}</span><br>${reason}<br><span class="small">${PRESETS[key].note} Storm motion: Bunkers right-mover, recomputed live (0&ndash;6 km mean wind + 7.5 m/s right of the 0&ndash;6 km shear vector).</span>`;
  };
  const setV = (i, u, v) => { V[i] = [clamp(u, -60, 60), clamp(v, -60, 60)]; update(); save(); };
  // pointer drag (mouse + touch) with capture; handles persist across updates
  let dragging = null;
  const toData = e => {
    const m = svg.getScreenCTM().inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return [(p.x - O.x) / S, (O.y - p.y) / S];
  };
  handles.forEach(h => {
    const i = +h.dataset.i;
    h.addEventListener('pointerdown', e => {
      dragging = i; sel = i;
      try { h.setPointerCapture(e.pointerId); } catch(_) {}
      h.focus({ preventScroll: true });
      e.preventDefault();
    });
    h.addEventListener('pointermove', e => { if (dragging !== i) return; const d = toData(e); setV(i, d[0], d[1]); });
    h.addEventListener('pointerup', () => { dragging = null; });
    h.addEventListener('pointercancel', () => { dragging = null; });
    h.addEventListener('focus', () => { sel = i; update(); });
    h.addEventListener('keydown', e => {
      const D = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!D) return;
      e.preventDefault();
      const st = e.shiftKey ? 5 : 1;
      setV(i, V[i][0] + D[0] * st, V[i][1] + D[1] * st);
    });
  });
  // controls: preset tabs + shared jog pad (nudges the selected handle) + reset
  const tabs = document.createElement('div');
  tabs.className = 'tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Wind-profile preset');
  Object.entries(PRESETS).forEach(([k, p]) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'tab'); b.dataset.hp = k; b.textContent = p.label;
    b.setAttribute('aria-selected', String(k === key)); b.tabIndex = k === key ? 0 : -1;
    b.addEventListener('click', () => {
      key = k; V = PRESETS[k].pts.map(q => q.slice());
      $$('[data-hp]', tabs).forEach(x => { x.setAttribute('aria-selected', String(x === b)); x.tabIndex = x === b ? 0 : -1; });
      update(); save();
    });
    tabs.appendChild(b);
  });
  controls.appendChild(tabs);
  const jog = document.createElement('div');
  jog.className = 'jog'; jog.setAttribute('role', 'group'); jog.setAttribute('aria-label', 'Nudge selected wind vector');
  jog.innerHTML = `<span></span><button data-jg="0,1" aria-label="Nudge selected vector up">&#9650;</button><span></span>
    <button data-jg="-1,0" aria-label="Nudge selected vector left">&#9664;</button><span class="jog-c"></span><button data-jg="1,0" aria-label="Nudge selected vector right">&#9654;</button>
    <span></span><button data-jg="0,-1" aria-label="Nudge selected vector down">&#9660;</button><span></span>`;
  $$('[data-jg]', jog).forEach(b => b.addEventListener('click', () => {
    const [dx, dy] = b.dataset.jg.split(',').map(Number);
    setV(sel, V[sel][0] + dx, V[sel][1] + dy);
    handles[sel].focus({ preventScroll: true });
  }));
  controls.appendChild(jog);
  const resetBtn = document.createElement('button');
  resetBtn.className = 'btn-reset'; resetBtn.textContent = 'Reset';
  resetBtn.addEventListener('click', () => {
    key = 'classic'; V = PRESETS.classic.pts.map(p => p.slice()); sel = 0;
    $$('[data-hp]', tabs).forEach((x, i) => { x.setAttribute('aria-selected', String(i === 0)); x.tabIndex = i === 0 ? 0 : -1; });
    update(); save();
  });
  controls.appendChild(resetBtn);
  // unit-toggle awareness: re-render values when the site-wide kt ↔ m/s toggle flips
  [$('#unit-toggle'), $('#unit-toggle-tb')].filter(Boolean).forEach(b => b.addEventListener('click', () => setTimeout(update, 0)));
  update();
})();
/* W3b shared: image path depth (chapter pages sit one level deeper in the multi-page build) */
const W3_IMG = location.pathname.includes('/chapters/') ? '../assets/img/' : 'assets/img/';
/* W4: intrinsic dimensions for every raster (from assets-img/CREDITS.json) */
const W3_DIM = { 'anat-beaverstail.jpg': '1200x798', 'anat-flankingline.jpg': '1200x798', 'anat-striated.jpg': '1200x800', 'anat-tailcloud.jpg': '1200x797', 'anat-wallcloud.jpg': '800x598', 'case-elreno-damage.jpg': '1000x750', 'case-elreno-radar.jpg': '597x599', 'case-moore-damage.jpg': '800x600', 'case-moore-radar.jpg': '800x558', 'case-superoutbreak-radar.jpg': '905x725', 'case-superoutbreak-watches.jpg': '668x797', 'case-tristate-desoto.jpg': '907x500', 'case-tristate-murphysboro.jpg': '1000x678', 'case-tristate-track.jpg': '1000x394', 'case-xenia-aerial.jpg': '1000x798', 'ch03-cumulus.jpg': '1200x799', 'ch05-supercell.jpg': '800x600', 'ch06-shear.jpg': '1200x853', 'ch07-wallcloud.jpg': '800x598', 'ch08-outlook.jpg': '1200x817', 'ch09-multivortex.jpg': '1200x800', 'ch12-alley.jpg': '508x344', 'ch13-warning.jpg': '900x900', 'ch14-shelter.jpg': '800x600', 'di-fr12-anchoring.jpg': '604x309', 'di-fr12-dod6.jpg': '640x480', 'di-fr12-dod8.jpg': '800x600', 'di-mbs-elreno.jpg': '1000x750', 'di-pole-elreno.jpg': '960x1280', 'di-school.jpg': '800x600', 'di-sscanopy-moore.jpg': '800x533', 'oun-sounding-20130519-12z.jpg': '872x670', 'tuscaloosa-tds-srm.jpg': '756x567', 'tuscaloosa-tds-z.jpg': '755x583', 'type-cone.jpg': '1000x750', 'type-dustdevil.jpg': '536x782', 'type-landspout.jpg': '640x480', 'type-multivortex.jpg': '700x465', 'type-qlcs.jpg': '729x503', 'type-rainwrapped.jpg': '1000x665', 'type-rope.jpg': '1000x750', 'type-stovepipe.jpg': '1000x750', 'type-waterspout.jpg': '1000x597', 'type-wedge.jpg': '533x333' };
const w3Dim = f => { const d = W3_DIM[f] || '800x600'; const [w, h] = d.split('x'); return ` width="${w}" height="${h}" style="max-width:${w}px"`; };
/* W3b shared: arrow-key roving for a list of buttons (returns nothing; onMove gets the new index) */
const w3Arrows = (btns, onMove) => btns.forEach((b, i) => b.addEventListener('keydown', e => {
  const K = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  let j = -1;
  if (K) j = (i + K + btns.length) % btns.length;
  else if (e.key === 'Home') j = 0;
  else if (e.key === 'End') j = btns.length - 1;
  if (j < 0) return;
  e.preventDefault();
  onMove(j);
}));
/* 40. W3b T3: EF-scale damage assessor (ch11 §11.2) — DI photo -> observed DoD -> EXP/LB/UB -> rating */
(() => {
  const root = $('#ef-assessor'); if (!root) return;
  const tabsBox = $('.efa-tabs', root), stage = $('.efa-stage', root),
        readout = $('.efa-readout', root), descEl = $('.efa-desc', root);
  const EF_OF = v => v > 200 ? 'EF5' : v >= 166 ? 'EF4' : v >= 136 ? 'EF3' : v >= 111 ? 'EF2' : v >= 86 ? 'EF1' : v >= 65 ? 'EF0' : 'sub-EF0';
  const EFC = { EF0: '#8FA3C4', EF1: '#9DB1D0', EF2: '#F2A93B', EF3: '#F59E0B', EF4: '#F87171', EF5: '#EF4444', 'sub-EF0': '#64748E' };
  const XPCT = v => Math.max(2, Math.min(98, (v - 40) / 240 * 100));
  const D = (n, t, e, l, u) => [n, t, e, l, u];
  // EXP/LB/UB rungs: WSEC 2006 expert-elicitation DoD tables (mph, 3-s gust at 10 m);
  // FR12 DoD 6 LB and DoD 9 LB follow the values the chapter text quotes (~).
  const DIS = [
    { key: 'fr12', tab: 'Residence', name: 'One-/two-family residence (FR12, DI 2)',
      imgs: [['di-fr12-dod6.jpg', 'A one-family brick residence with most of its roof removed and brick stripped from exterior walls, but walls left standing — FR12 Degree of Damage 6 near Chickalah, Arkansas, 12 January 2006.'],
             ['di-fr12-dod8.jpg', 'Houses in a subdivision southwest of Vilonia, Arkansas after the 27 April 2014 EF4 tornado: nearly all walls collapsed with only small interior rooms such as closets and bathrooms left standing — FR12 Degree of Damage 8.']],
      cap: 'FR12 in the field: <strong>DoD 6</strong> — most of the roof gone, walls standing (Chickalah, AR, 12 Jan 2006) &middot; <strong>DoD 8</strong> — only small interior rooms left (Vilonia, AR, 27 Apr 2014 EF4). Images: NOAA/NWS Little Rock.',
      desc: 'Two NWS survey photos of one-/two-family residences. Left: a brick house near Chickalah, Arkansas (12 January 2006) with most of its roof structure removed and brick stripped from the walls, but the walls still standing — FR12 Degree of Damage 6. Right: a subdivision southwest of Vilonia, Arkansas after the 27 April 2014 EF4 tornado — nearly all walls flattened with only small interior rooms such as closets and bathrooms left standing — FR12 Degree of Damage 8.',
      anchor: true,
      dods: [D(1, 'Threshold of visible damage', 65, 53, 80),
             D(2, 'Loss of roof covering (<20%), gutters/awning; loss of vinyl or metal siding', 79, 63, 97),
             D(3, 'Broken glass in doors and windows', 96, 79, 114),
             D(4, 'Uplift of roof deck; significant roof loss (>20%); chimney collapse; garage doors fail', 97, 81, 116),
             D(5, 'Entire house shifted off its foundation', 121, 103, 141),
             D(6, 'Large sections of roof structure removed; most walls remain standing', 122, 103, 142),
             D(7, 'Exterior walls collapsed', 132, 113, 153),
             D(8, 'Most walls collapsed, except small interior rooms', 152, 127, 178),
             D(9, 'All walls collapsed', 170, 148, 198),
             D(10, 'Destruction of engineered/well-built residence; slab swept clean', 220, 200, 242)],
      note: 'FR12 is the survey&rsquo;s workhorse — and the indicator where the anchoring judgment bites hardest (&sect;11.4).' },
    { key: 'es', tab: 'School', name: 'Elementary school (ES, DI 15)',
      imgs: [['di-school.jpg', 'Plaza Towers Elementary School in Moore, Oklahoma photographed during the NWS damage survey on 21 May 2013: collapsed roof and walls across large portions of the single-story school, with the survey camera GPS and date stamp visible on the image.']],
      cap: 'Plaza Towers Elementary, Moore OK, during the NWS survey on 21 May 2013 — damage at the school was rated <strong>EF4 on construction</strong> (the tornado was EF5 elsewhere). Image: NOAA/NWS Norman (survey photo).',
      desc: 'Plaza Towers Elementary School in Moore, Oklahoma, photographed during the NWS damage survey on 21 May 2013: collapsed roof structure and walls across large portions of the single-story school, with the survey camera&rsquo;s GPS and date stamp overlay visible.',
      dods: [D(1, 'Threshold of visible damage', 65, 47, 80),
             D(2, 'Loss of roof covering (<20%)', 79, 66, 99),
             D(3, 'Broken windows', 87, 71, 106),
             D(4, 'Exterior door failures', 99, 85, 118),
             D(5, 'Uplift of some roof decking; significant roofing loss (>20%); rooftop HVAC lost', 101, 82, 121),
             D(6, 'Damage to or loss of wall cladding', 108, 92, 127),
             D(7, 'Uplift or collapse of roof structure', 125, 108, 148),
             D(8, 'Collapse of non-bearing walls', 139, 117, 162),
             D(9, 'Collapse of load-bearing walls', 153, 130, 180),
             D(10, 'Total destruction of a large section or the entire building', 176, 152, 203)],
      note: 'The school ladder tops out at DoD 10 EXP 176 — <strong>EF4 range</strong>: a school&rsquo;s EXP rungs cannot produce EF5 at all, one reason Plaza Towers capped at EF4 despite EF5 damage nearby (&sect;11.4).' },
    { key: 'mbs', tab: 'Metal bldg', name: 'Metal building system (MBS, DI 21)',
      imgs: [['di-mbs-elreno.jpg', 'A metal building system near El Reno, Oklahoma reduced to a collapsed tangle of rigid steel frames, purlins and insulation by the 31 May 2013 tornado.']],
      cap: 'Metal building system destroyed near El Reno OK, 31 May 2013 — the collapsed-frames rung that constrained the rural part of the track to EF3. Image: NOAA/NWS Norman.',
      desc: 'A metal building system near El Reno, Oklahoma, reduced to a collapsed tangle of rigid steel frames, purlins and scattered insulation by the 31 May 2013 tornado.',
      dods: [D(1, 'Threshold of visible damage', 67, 54, 83),
             D(2, 'Overhead doors collapsed inward or outward', 89, 75, 108),
             D(3, 'Metal roof or wall panels pulled from the building', 95, 78, 120),
             D(4, 'Column anchorage failed', 117, 96, 135),
             D(5, 'Buckling of roof purlins', 118, 95, 138),
             D(6, 'Failure of X-braces in the lateral load-resisting system', 138, 118, 158),
             D(7, 'Progressive collapse of rigid frames', 143, 120, 168),
             D(8, 'Total destruction of the building', 155, 132, 178)],
      note: 'MBS tops out at DoD 8 EXP 155 (<strong>EF3</strong>) — along El Reno&rsquo;s rural track, indicators like this capped the rating at EF3 while mobile radars measured ~296 mph: the &sect;11.5 discrepancy in one photo.' },
    { key: 'ssc', tab: 'Canopy', name: 'Service station canopy (SSC, DI 22)',
      imgs: [['di-sscanopy-moore.jpg', 'The canopy of a 7-Eleven service station in Moore, Oklahoma collapsed down onto its fuel pumps by the 20 May 2013 EF5 tornado.']],
      cap: 'Service-station canopy folded onto its pumps, Moore OK, 20 May 2013 — complete destruction, the canopy ladder&rsquo;s top rung. Image: NOAA/NWS Norman (survey photo).',
      desc: 'The canopy of a 7-Eleven service station in Moore, Oklahoma, folded down onto its fuel pumps by the 20 May 2013 EF5 tornado — the support columns failed and the entire canopy structure collapsed.',
      dods: [D(1, 'Threshold of visible damage', 63, 45, 79),
             D(2, 'Fascia material blown from the canopy', 78, 64, 96),
             D(3, 'Metal roof panels stripped from the canopy', 92, 74, 113),
             D(4, 'Columns bend or buckle under wind load', 109, 88, 135),
             D(5, 'Canopy collapse due to column foundation failure', 114, 90, 144),
             D(6, 'Complete destruction of the canopy', 133, 110, 163)],
      note: 'Canopies top out at DoD 6 EXP 133 (<strong>EF2</strong>) — a DI-limited ceiling: this canopy was flattened by an EF5, but the indicator alone can never say so (&sect;11.4).' },
    { key: 'etl', tab: 'Utility pole', name: 'Electrical transmission line / poles (ETL, DI 24)',
      imgs: [['di-pole-elreno.jpg', 'A concrete or steel transmission-line pole near El Reno, Oklahoma left leaning with its cross-arms twisted and conductors down after the 31 May 2013 tornado.']],
      cap: 'Transmission pole leaning, arms twisted, conductors down, near El Reno OK, 31 May 2013 — open-country indicators where buildings are scarce. Image: NOAA/NWS Norman.',
      desc: 'A concrete or steel transmission-line pole near El Reno, Oklahoma, left leaning with its cross-arms twisted and its conductors brought to the ground by the 31 May 2013 tornado.',
      dods: [D(1, 'Threshold of visible damage', 83, 70, 98),
             D(2, 'Broken wood cross member', 99, 80, 114),
             D(3, 'Wood poles leaning', 108, 85, 130),
             D(4, 'Broken wood poles', 118, 98, 142),
             D(5, 'Broken or bent steel or concrete poles', 138, 115, 149),
             D(6, 'Collapsed metal truss towers', 141, 116, 165)],
      note: 'The open-country workhorse: poles give calibrated winds where buildings are scarce — but even DoD 6 EXPs at 141 mph (<strong>EF3</strong>), so rural violent tornadoes cap out on indicators like this (&sect;11.4).' },
    { key: 'th', tab: 'Trees', name: 'Trees — hardwood (TH, DI 27)',
      imgs: [['ch14-shelter.jpg', 'A home near Lake Conway, Arkansas swept from above its basement by the 27 April 2014 Vilonia EF4 tornado, with snapped and debarked trees visible in the background.']],
      cap: 'Swept-slab home above a surviving basement, Lake Conway AR, 27 Apr 2014 — note the <strong>snapped, debarked trees</strong> behind it (TH DoD 4&ndash;5 territory). Image: NOAA/NWS Little Rock.',
      desc: 'A home near Lake Conway, Arkansas, swept entirely from above its basement by the 27 April 2014 Vilonia EF4 tornado; in the background, hardwood trees stand snapped and stripped of their bark — the tree damage indicator read in the same frame.',
      dods: [D(1, 'Small limbs broken (up to 1 in. diameter)', 60, 48, 72),
             D(2, 'Large branches broken (1&ndash;3 in. diameter)', 74, 61, 88),
             D(3, 'Trees uprooted', 91, 76, 118),
             D(4, 'Trunks snapped', 110, 93, 134),
             D(5, 'Debarked, with only stubs of the largest branches remaining', 143, 123, 167)],
      note: 'Hardwoods top out at DoD 5 debarking, EXP 143 (<strong>EF3</strong>) — and debarking needs flying debris to strip the bark, so forest tornadoes rarely show it. Softwoods (TS, DI 28) run a little weaker (DoD 5 EXP 131/112/153). Trees alone can never rate EF4/EF5.' }
  ];
  let di = 0, dod = -1;
  try { const sv = sc1.get('w3.efa', null);
    if (sv && Number.isInteger(sv.di) && sv.di >= 0 && sv.di < DIS.length) {
      di = sv.di;
      if (Number.isInteger(sv.dod) && sv.dod >= 0 && sv.dod < DIS[di].dods.length) dod = sv.dod;
    } } catch(_) {}
  const save = () => sc1.set('w3.efa', { di, dod });
  // DI tab strip
  const tabs = document.createElement('div');
  tabs.className = 'tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Damage indicator');
  DIS.forEach((d, i) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'tab'); b.dataset.di = i; b.textContent = d.tab;
    b.addEventListener('click', () => pickDI(i, false));
    tabs.appendChild(b);
  });
  tabsBox.appendChild(tabs);
  const tabBtns = $$('[role="tab"]', tabs);
  const syncTabs = () => tabBtns.forEach((b, i) => {
    b.setAttribute('aria-selected', String(i === di)); b.tabIndex = i === di ? 0 : -1;
  });
  w3Arrows(tabBtns, j => pickDI(j, true));
  const pickDI = (i, focus) => {
    di = i; dod = -1; syncTabs(); renderStage(); save();
    readout.textContent = `${DIS[i].name} — study the survey photo, then choose the Degree of Damage you observe.`;
    if (focus) tabBtns[i].focus({ preventScroll: true });
  };
  const pickDoD = (j, focus) => {
    dod = j; save();
    $$('.dod-opt', stage).forEach((b, k) => {
      b.setAttribute('aria-checked', String(k === j)); b.tabIndex = k === j ? 0 : -1;
    });
    showResult();
    if (focus) $$('.dod-opt', stage)[j].focus({ preventScroll: true });
  };
  const showResult = () => {
    const d = DIS[di], r = d.dods[dod], res = $('.efa-result', stage);
    if (!res) return;
    const [n, t, exp, lb, ub] = r, ef = EF_OF(exp);
    res.hidden = false;
    res.innerHTML = `
      <div class="efa-nums"><span>EXP <strong>${exp}</strong> mph</span><span class="lbub">LB ${lb} &middot; UB ${ub} mph</span></div>
      <div class="ef-di-bar" role="img" aria-label="Expected wind ${exp} mph, lower bound ${lb}, upper bound ${ub}"><span class="lb-ub" style="left:${XPCT(lb)}%;width:${XPCT(ub) - XPCT(lb)}%"></span><span class="exp-tick" style="left:${XPCT(exp)}%"></span></div>
      <div class="efa-verdict"><span class="efa-chip" style="background:${EFC[ef]}">${ef}</span><span>off the EXP rung (${exp} mph), typical construction</span></div>
      <p class="efa-why">Construction quality slides the verdict: a weak load path can produce this same damage near the <strong>${lb} mph LB</strong> (${EF_OF(lb)} territory); well-anchored construction holds out for the <strong>${ub} mph UB</strong> (${EF_OF(ub)}). ${d.note}</p>
      ${d.anchor ? `<div class="efa-anchor"><img src="${W3_IMG}di-fr12-anchoring.jpg"${w3Dim('di-fr12-anchoring.jpg')} alt="Two close-up NWS survey photos of foundation anchoring failures on swept-slab homes from the 27 April 2014 Vilonia tornado: a cut nail used instead of an anchor bolt, and an anchor bolt installed without washer or nut." loading="lazy"><p><strong>Why the bounds matter:</strong> Vilonia 2014 slabs were swept clean, but surveyors found cut nails and nut-less anchor bolts — load-path weak links that capped the rating below EF5. Same photo, different construction, different rung on the ladder. Image: NOAA/NWS Little Rock.</p></div>` : ''}`;
    readout.textContent = `${d.name}, DoD ${n} — ${t}. EXP ${exp} mph (lower bound ${lb}, upper bound ${ub}) gives ${ef} for typical construction.`;
  };
  const renderStage = () => {
    const d = DIS[di];
    const imgs = d.imgs.map(([f, a]) => `<img src="${W3_IMG}${f}" alt="${a}"${w3Dim(f)} loading="lazy">`).join('');
    stage.innerHTML = `<div class="efa-grid${d.imgs.length > 1 ? ' has-pair' : ''}">
      <figure class="efa-photo">
        ${d.imgs.length > 1 ? `<div class="efa-pair">${imgs}</div>` : imgs}
        <figcaption>${d.cap}</figcaption>
      </figure>
      <div>
        <p class="efa-pick" id="efa-pick">${d.name} — choose the Degree of Damage you observe:</p>
        <div class="efa-dods" role="radiogroup" aria-labelledby="efa-pick">
          ${d.dods.map((r, j) => `<button class="dod-opt" role="radio" aria-checked="${j === dod}" data-j="${j}" tabindex="${(dod < 0 ? j === 0 : j === dod) ? 0 : -1}"><span class="radio"></span><span><span class="dod-no">DoD ${r[0]}.</span> ${r[1]}</span></button>`).join('')}
        </div>
        <div class="efa-result" hidden></div>
      </div>
    </div>`;
    descEl.innerHTML = d.desc;
    const opts = $$('.dod-opt', stage);
    opts.forEach(b => b.addEventListener('click', () => pickDoD(+b.dataset.j, false)));
    w3Arrows(opts, j => pickDoD(j, true));
    if (dod >= 0) showResult();
  };
  syncTabs(); renderStage();
})();
/* 41. W3b T4: radar interpretation drills (ch01 §1.3) — scored spot-the-signature deck */
(() => {
  const root = $('#radar-drills'); if (!root) return;
  const stage = $('.drl-stage', root), controls = $('.drl-controls', root),
        readout = $('.drl-readout', root), descEl = $('.drl-desc', root);
  // schematic scope helpers (radar palette, static vector — reduced-motion safe by construction)
  const RINGS = [55, 110, 150].map(r => `<circle cx="240" cy="160" r="${r}" fill="none" stroke="#243349"/>`).join('');
  const DOT = '<circle cx="240" cy="160" r="3.5" fill="#7C8DB0"/><text x="252" y="164" font-size="11" fill="#7C8DB0">radar</text>';
  const SVG_TDS = `<svg viewBox="0 0 480 320" role="img" aria-label="Schematic dual-polarization radar panels: left, reflectivity showing a supercell hook echo with a bright magenta debris ball at the hook tip; right, a correlation-coefficient panel uniformly high except a ragged low blob at the same location">
    <rect width="480" height="320" fill="#0B1526"/>
    <rect x="8" y="8" width="226" height="274" rx="8" fill="#0A101D" stroke="#33455F"/>
    <rect x="246" y="8" width="226" height="274" rx="8" fill="#0A101D" stroke="#33455F"/>
    <text x="121" y="30" text-anchor="middle" font-size="12" fill="#C7D3E8">Reflectivity (Z)</text>
    <text x="359" y="30" text-anchor="middle" font-size="12" fill="#C7D3E8">Correlation (&rho;hv)</text>
    <ellipse cx="152" cy="112" rx="62" ry="46" fill="#00A000" opacity=".8"/>
    <ellipse cx="158" cy="106" rx="40" ry="30" fill="#F5D400" opacity=".85"/>
    <ellipse cx="162" cy="102" rx="22" ry="17" fill="#F00000" opacity=".9"/>
    <path d="M96 150 C82 162 80 184 92 196 C102 206 118 204 124 192" fill="none" stroke="#00A000" stroke-width="18" opacity=".8" stroke-linecap="round"/>
    <circle cx="98" cy="188" r="13" fill="#C000C0" opacity=".95"/>
    <text x="98" y="222" text-anchor="middle" font-size="11" fill="#E8EEF6">60+ dBZ ball</text>
    <ellipse cx="390" cy="122" rx="66" ry="52" fill="#3B82F6" opacity=".55"/>
    <path d="M336 178 C324 188 322 206 332 214 C342 222 356 218 360 206" fill="none" stroke="#3B82F6" stroke-width="14" opacity=".55" stroke-linecap="round"/>
    <circle cx="336" cy="198" r="14" fill="#F2A93B" opacity=".9"/>
    <circle cx="336" cy="198" r="19" fill="none" stroke="#F2A93B" stroke-width="1.5" stroke-dasharray="3 3"/>
    <text x="336" y="236" text-anchor="middle" font-size="11" fill="#F2A93B">&rho;hv &lt; 0.80</text>
    <text x="240" y="304" text-anchor="middle" font-size="11" fill="#9AAAC2">same scan, same spot — teaching schematic</text>
  </svg>`;
  const SVG_BOW = `<svg viewBox="0 0 480 320" role="img" aria-label="Schematic radar scope: a curved line of intense convective cells bowing forward toward the east, with a weak-echo channel cutting into the back of the arc's apex — a bow echo">
    <rect width="480" height="320" fill="#0B1526"/>${RINGS}${DOT}
    <path d="M150 46 C265 78 330 130 336 160 C330 190 265 242 150 274" fill="none" stroke="#00A000" stroke-width="34" opacity=".75" stroke-linecap="round"/>
    <path d="M196 66 C288 96 336 138 340 160 C336 182 288 224 196 254" fill="none" stroke="#F5D400" stroke-width="18" opacity=".8" stroke-linecap="round"/>
    <path d="M262 100 C318 128 338 150 340 160 C338 170 318 192 262 220" fill="none" stroke="#F00000" stroke-width="10" opacity=".85" stroke-linecap="round"/>
    <path d="M306 128 L352 160 L306 192 Z" fill="#0B1526" opacity=".9"/>
    <text x="368" y="150" font-size="11" fill="#F2A93B">apex</text>
    <text x="252" y="230" font-size="11" fill="#9AAAC2">rear-inflow notch</text>
    <text x="240" y="304" text-anchor="middle" font-size="11" fill="#9AAAC2">teaching schematic</text>
  </svg>`;
  const SVG_HAIL = `<svg viewBox="0 0 480 320" role="img" aria-label="Schematic radar scope: a compact intense hail core northeast of the radar with a narrow faint spike of echo extending farther out along the same radial — a three-body scatter spike">
    <rect width="480" height="320" fill="#0B1526"/>${RINGS}${DOT}
    <ellipse cx="330" cy="95" rx="40" ry="30" fill="#00A000" opacity=".8"/>
    <ellipse cx="334" cy="92" rx="26" ry="19" fill="#F5D400" opacity=".85"/>
    <ellipse cx="338" cy="89" rx="15" ry="11" fill="#F00000" opacity=".9"/>
    <ellipse cx="341" cy="87" rx="8" ry="6" fill="#C000C0" opacity=".95"/>
    <polygon points="352,80 436,34 360,98" fill="#C7D3E8" opacity=".3"/>
    <text x="400" y="30" font-size="11" fill="#C7D3E8">spike (downrange)</text>
    <text x="240" y="304" text-anchor="middle" font-size="11" fill="#9AAAC2">teaching schematic</text>
  </svg>`;
  const SVG_SIDE = `<svg viewBox="0 0 480 320" role="img" aria-label="Schematic radar scope: an intense compact hail core northeast of the radar, plus a faint smeared arc of echo at the same range but a different azimuth — a sidelobe ghost echo">
    <rect width="480" height="320" fill="#0B1526"/>${RINGS}${DOT}
    <ellipse cx="332" cy="93" rx="30" ry="22" fill="#F5D400" opacity=".85"/>
    <ellipse cx="336" cy="90" rx="17" ry="13" fill="#F00000" opacity=".9"/>
    <ellipse cx="339" cy="88" rx="9" ry="7" fill="#C000C0" opacity=".95"/>
    <path d="M296 216 A112 112 0 0 1 344 196" fill="none" stroke="#00A000" stroke-width="16" opacity=".35" stroke-linecap="round"/>
    <text x="320" y="244" text-anchor="middle" font-size="11" fill="#9AAAC2">faint arc — same range</text>
    <text x="240" y="304" text-anchor="middle" font-size="11" fill="#9AAAC2">teaching schematic</text>
  </svg>`;
  const SVG_BENIGN = `<svg viewBox="0 0 480 320" role="img" aria-label="Schematic radar scope: a storm cell with a smooth, weak, ragged-edged pendant hanging from its inflow flank; the small storm-relative velocity inset beside it shows a bland uniform field with no inbound-outbound couplet">
    <rect width="480" height="320" fill="#0B1526"/>${RINGS}${DOT}
    <ellipse cx="330" cy="130" rx="56" ry="42" fill="#00A000" opacity=".8"/>
    <ellipse cx="336" cy="124" rx="34" ry="25" fill="#F5D400" opacity=".8"/>
    <path d="M290 176 C276 192 276 214 290 224" fill="none" stroke="#00A000" stroke-width="14" opacity=".55" stroke-linecap="round"/>
    <rect x="356" y="216" width="112" height="80" rx="8" fill="#0A101D" stroke="#33455F"/>
    <ellipse cx="412" cy="256" rx="40" ry="24" fill="#34D399" opacity=".3"/>
    <text x="412" y="236" text-anchor="middle" font-size="10.5" fill="#9AAAC2">SRV: no couplet</text>
    <text x="240" y="304" text-anchor="middle" font-size="11" fill="#9AAAC2">teaching schematic</text>
  </svg>`;
  const ITEMS = [
    { kind: 'img', src: 'case-elreno-radar.jpg',
      alt: 'NWRT phased-array radar reflectivity at 2338 UTC 31 May 2013: the El Reno supercell with a hook echo curling around the record 2.6-mile-wide tornado during its mature phase.',
      cap: 'NWRT reflectivity, 2338 UTC 31 May 2013 — El Reno OK. Image: NOAA/NWS Norman &amp; NSSL National Weather Radar Testbed.',
      q: 'What is the curl of reflectivity wrapping the storm&rsquo;s inflow flank?',
      opts: ['Hook echo — precipitation wrapped around the mesocyclone', 'Bow echo — a line-scale arc with a rear-inflow notch', 'Sidelobe ghost echo', 'Hail spike (three-body scatter)'],
      correct: 0,
      why: 'A <strong>hook echo</strong>: rain wrapping cyclonically around the mesocyclone (&sect;1.2). The record 2.6-mile-wide tornado sat at the hook tip — yet the storm rated only EF3 because that hook spent its life over open country (&sect;11.5). Hooks are a warning signal, not a guarantee: many never produce a tornado.',
      desc: 'Real NWRT phased-array reflectivity from 2338 UTC 31 May 2013: a large supercell east of the radar with a pronounced curl of green-to-red reflectivity wrapping its southwest flank — the hook echo of the El Reno storm.' },
    { kind: 'pair', src: ['tuscaloosa-tds-z.jpg', 'tuscaloosa-tds-srm.jpg'],
      alt: ['KBMX 0.5-degree base reflectivity at 2238 UTC 27 April 2011: a tight hook echo with a high-reflectivity debris ball embedded at the hook tip as the Tuscaloosa-Birmingham EF4 crossed the county line.',
            'KBMX 0.5-degree storm-relative velocity at the same scan: an intense red-green gate-to-gate velocity couplet marking the EF4 tornado, co-located with the debris ball.'],
      cap: 'KBMX reflectivity + storm-relative velocity, 2238 UTC 27 Apr 2011 — Tuscaloosa&ndash;Birmingham EF4. Images: NOAA/NWS Birmingham.',
      q: 'The bright ball inside the hook sits exactly on the tight velocity pair. Together they are&hellip;',
      opts: ['A hail spike', 'A tornadic debris signature — debris ball co-located with a couplet', 'A sidelobe ghost echo', 'A benign appendage'],
      correct: 1,
      why: 'A <strong>TDS</strong>, pre-dual-pol style: KBMX was not yet dual-polarized in April 2011, so confirmation was the high-dBZ <strong>debris ball</strong> co-located with the gate-to-gate couplet. Today &rho;<sub>hv</sub> &lt; ~0.80 seals it (&sect;1.3). Caveats from Table 1: only ~16% of all tornadoes show one, and it appears <em>after</em> debris is lofted.',
      desc: 'Two real KBMX panels at 2238 UTC 27 April 2011: reflectivity with a tight hook and an embedded bright debris ball, and storm-relative velocity with an intense red-green couplet at the same location — the Tuscaloosa-Birmingham EF4.' },
    { kind: 'img', src: 'case-moore-radar.jpg',
      alt: 'KTLX storm-relative velocity at 2012 UTC 20 May 2013: bright inbound greens immediately adjacent to outbound reds — an intense gate-to-gate couplet marking the Moore EF5 tornado.',
      cap: 'KTLX storm-relative velocity, 2012 UTC 20 May 2013 — Moore OK EF5. Image: NOAA/NWS Norman.',
      q: 'Bright greens hard against bright reds, pixel-adjacent, on storm-relative velocity:',
      opts: ['Range-folded echo', 'A sidelobe artifact', 'A gate-to-gate velocity couplet — tornado-scale rotation', 'Ground clutter'],
      correct: 2,
      why: 'A <strong>gate-to-gate couplet</strong> — maximum inbound against maximum outbound across a few hundred meters is tornado-scale rotation (&sect;1.3). SRV subtracts the storm&rsquo;s translation and centers the pair; at this &Delta;V the Table 2 ladder reads &ldquo;tornado in progress.&rdquo; Confirm with depth, persistence, and (when lofted) a TDS.',
      desc: 'Real KTLX storm-relative velocity at 2012 UTC 20 May 2013: saturated green inbound pixels immediately adjacent to saturated red outbound pixels near the radar — the intense couplet of the Moore EF5.' },
    { kind: 'svg', svg: SVG_TDS,
      cap: 'Teaching schematic — a dual-pol panel pair in the &sect;1.3 scope palette.',
      q: 'Z shows a hook with a 60+ dBZ ball at its tip; &rho;<sub>hv</sub> is uniformly high <em>except</em> a ragged low blob at the same spot:',
      opts: ['A TDS — all four criteria co-located', 'The BWER (bounded weak echo region)', 'A hail core, nothing more', 'Ground clutter from a building'],
      correct: 0,
      why: 'A dual-pol <strong>TDS</strong>: the checklist needs all four co-located — &Delta;V &gt; ~50 kt, &rho;<sub>hv</sub> &lt; ~0.80 (tumbling debris; pure rain &asymp; 0.99), Z<sub>DR</sub> &asymp; 0 dB, Z &ge; ~45 dBZ (&sect;1.3). It confirms a <em>damaging tornado</em> within about one scan — and giant hail can fake the low &rho;<sub>hv</sub>, so co-location with the couplet is the test.',
      desc: 'Schematic: left, a reflectivity panel with a supercell hook and a magenta debris ball at the hook tip; right, a correlation-coefficient panel uniformly high except a ragged amber blob at the identical location.' },
    { kind: 'svg', svg: SVG_BOW,
      cap: 'Teaching schematic — an arc of cells on the scope.',
      q: 'An arc of intense cells bulges forward, with a weak channel cutting in behind the apex:',
      opts: ['A hook echo', 'A TDS', 'A sidelobe ghost', 'A bow echo'],
      correct: 3,
      why: 'A <strong>bow echo</strong>: a line-scale arc driven by its cold pool, the rear-inflow notch feeding the surge (&sect;7.5). The damaging straight-line winds ride the apex — and brief QLCS spin-ups fire along it (&sect;10.5). It is not a supercell hook: the scale is tens of kilometers and there is no co-located gate-to-gate couplet at a pendant tip.',
      desc: 'Schematic: a curved band of green-to-red cells bowing eastward across the scope with a dark weak-echo wedge cutting into the back of the arc at its apex.' },
    { kind: 'svg', svg: SVG_HAIL,
      cap: 'Teaching schematic — one intense core on the scope.',
      q: 'A compact 65-dBZ core, and a narrow weak spike continuing along the same radial <em>beyond</em> it:',
      opts: ['A debris ball', 'A hail spike (three-body scatter) — an artifact', 'A second tornado downrange', 'The BWER'],
      correct: 1,
      why: 'A <strong>hail spike</strong> (three-body scatter): the beam ricochets off giant hail to the ground and back, painting a faint spike at longer range along the same radial. It is an artifact of <em>hail</em>, not debris — no azimuthal couplet, no co-located low &rho;<sub>hv</sub>, and it always points directly away from the radar (&sect;1.3&rsquo;s lookalike gallery).',
      desc: 'Schematic: a tight magenta-cored hail cell northeast of the radar with a thin, faint spike of echo extending farther out along the same radial line, away from the radar.' },
    { kind: 'svg', svg: SVG_SIDE,
      cap: 'Teaching schematic — one intense core, one faint smear.',
      q: 'A violent little hail core — plus a faint smeared arc at the <em>same range</em>, a few dozen degrees over:',
      opts: ['A sidelobe ghost echo — an artifact', 'A second supercell at the same distance', 'A TDS', 'A hook echo'],
      correct: 0,
      why: 'A <strong>sidelobe ghost</strong>: antenna sidelobes hit the intense hail core and paint its echo at the same range on the wrong azimuth. The tells: identical range as the real core, much weaker, no storm continuity scan-to-scan, and no couplet. Strong hail cores are the classic parents of these false echoes.',
      desc: 'Schematic: an intense compact red-and-magenta core northeast of the radar, and a faint, thin green arc of echo at exactly the same range ring but rotated to a different azimuth.' },
    { kind: 'svg', svg: SVG_BENIGN,
      cap: 'Teaching schematic — one cell, one pendant, one velocity inset.',
      q: 'A smooth low-dBZ pendant hangs off the flank — but the SRV inset shows no inbound/outbound pair:',
      opts: ['A confirmed TDS', 'A gate-to-gate couplet', 'A benign appendage — a hook lookalike without rotation', 'A debris ball'],
      correct: 2,
      why: 'A <strong>benign appendage</strong>: ragged pendants show on reflectivity all the time; the discriminator is velocity. No gate-to-gate pair, no depth, no persistence — no warning. This is the base-rate trap of &sect;1.3 and &sect;13.4: only ~25% of mesocyclones are tornadic, and every warn-here would have fed the false-alarm ratio.',
      desc: 'Schematic: a green-yellow storm cell with a smooth, weak pendant curving from its inflow flank; beside it a small velocity inset shows a uniform bland field with no adjacent red-green couplet.' }
  ];
  const N = ITEMS.length;
  let idx = 0, answers = new Array(N).fill(-1);
  try { const sv = sc1.get('w3.drl', null);
    if (sv && Array.isArray(sv.a) && sv.a.length === N && sv.a.every(v => Number.isInteger(v) && v >= -1 && v < 4)) {
      answers = sv.a.slice();
      idx = answers.every(v => v >= 0) ? N - 1 : answers.findIndex(v => v < 0);
    } } catch(_) {}
  const completed = answers.every(v => v >= 0);
  const save = () => sc1.set('w3.drl', { a: answers });
  const score = () => answers.filter((a, i) => a === ITEMS[i].correct).length;
  const answered = () => answers.filter(a => a >= 0).length;
  const mediaFor = it => {
    if (it.kind === 'img') return `<div class="drl-media"><img src="${W3_IMG}${it.src}" alt="${it.alt}"${w3Dim(it.src)} loading="lazy"><div class="drl-cap">${it.cap}</div></div>`;
    if (it.kind === 'pair') return `<div class="drl-media"><div class="drl-pair"><img src="${W3_IMG}${it.src[0]}" alt="${it.alt[0]}"${w3Dim(it.src[0])} loading="lazy"><img src="${W3_IMG}${it.src[1]}" alt="${it.alt[1]}"${w3Dim(it.src[1])} loading="lazy"></div><div class="drl-cap">${it.cap}</div></div>`;
    return `<div class="drl-media">${it.svg}<div class="drl-cap">${it.cap}</div></div>`;
  };
  const dotsFor = () => `<span class="drl-dots" aria-hidden="true">${answers.map((a, i) => `<i class="${a < 0 ? '' : a === ITEMS[i].correct ? 'ok' : 'no'}"></i>`).join('')}</span>`;
  const render = () => {
    const it = ITEMS[idx], a = answers[idx];
    stage.innerHTML = `
      ${mediaFor(it)}
      <p class="drl-q" id="drl-q">${idx + 1} of ${N} — ${it.q}</p>
      <div class="drl-opts" role="radiogroup" aria-labelledby="drl-q">
        ${it.opts.map((o, j) => `<button class="dr-opt" role="radio" aria-checked="${j === a}" data-j="${j}" tabindex="${a < 0 ? (j === 0 ? 0 : -1) : (j === a ? 0 : -1)}" ${a >= 0 ? 'disabled' : ''}><span class="radio"></span><span>${o}</span><span class="mark"></span></button>`).join('')}
      </div>
      <div class="drl-why" hidden></div>
      <div class="drl-foot">
        <span class="drl-score">Scan ${idx + 1}/${N} · Score ${score()}/${answered()}</span>
        ${dotsFor()}
      </div>`;
    descEl.innerHTML = it.desc;
    controls.innerHTML = '';
    const opts = $$('.dr-opt', stage);
    opts.forEach(b => b.addEventListener('click', () => pick(+b.dataset.j)));
    // F2-D2: arrow keys move focus only (roving radio behavior); Enter/Space commits
    if (a < 0) w3Arrows(opts, j => { opts.forEach((b, k) => b.tabIndex = k === j ? 0 : -1); opts[j].focus(); });
    if (a >= 0) reveal(false);
    // deck navigation: back to any scan (review) + next once answered
    const nav = document.createElement('div');
    nav.className = 'tabs'; nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', 'Drill navigation');
    const back = document.createElement('button'); back.className = 'btn-step'; back.textContent = '← Prev scan';
    back.disabled = idx === 0;
    back.addEventListener('click', () => { idx--; render(); });
    const next = document.createElement('button'); next.className = 'btn-step primary';
    next.textContent = idx === N - 1 ? 'See summary →' : 'Next scan →';
    next.disabled = a < 0;
    next.addEventListener('click', () => { if (idx < N - 1) { idx++; render(); } else summary(); });
    controls.appendChild(back); controls.appendChild(next);
    const rst = document.createElement('button'); rst.className = 'btn-reset'; rst.textContent = 'Restart deck';
    rst.style.marginLeft = 'auto';
    rst.addEventListener('click', () => { answers = new Array(N).fill(-1); idx = 0; save(); render(); });
    controls.appendChild(rst);
  };
  const pick = j => {
    if (answers[idx] >= 0) return;
    answers[idx] = j; save();
    const it = ITEMS[idx], opts = $$('.dr-opt', stage);
    opts.forEach((b, k) => {
      b.disabled = true; b.tabIndex = k === j ? 0 : -1;
      b.setAttribute('aria-checked', String(k === j));
      if (k === it.correct) { b.classList.add('is-correct'); $('.mark', b).textContent = '✓'; }
      if (k === j && j !== it.correct) { b.classList.add('is-wrong'); $('.mark', b).textContent = '✗'; }
    });
    reveal(true);
    const next = $('.controls .btn-step.primary', root);
    if (next) { next.disabled = false; next.focus({ preventScroll: true }); }
    renderFoot();
  };
  const renderFoot = () => {
    const foot = $('.drl-foot', stage);
    if (foot) foot.innerHTML = `<span class="drl-score">Scan ${idx + 1}/${N} · Score ${score()}/${answered()}</span>${dotsFor()}`;
  };
  const reveal = announce => {
    const it = ITEMS[idx], a = answers[idx], why = $('.drl-why', stage);
    if (!why || a < 0) return;
    const ok = a === it.correct;
    why.hidden = false;
    why.innerHTML = `<span class="verd ${ok ? 'verd-a' : 'verd-r'}">${ok ? 'Correct' : 'Not quite'}</span> ${it.why}`;
    if (announce) readout.textContent = `${ok ? 'Correct' : 'Not quite'} — scan ${idx + 1} of ${N}. Score ${score()} of ${answered()} answered. ${idx === N - 1 ? 'That was the last scan — see your summary.' : 'Next scan when ready.'}`;
  };
  const summary = () => {
    const s = score();
    const band = s === N ? 'Perfect deck — you read the scope like the desk.' :
      s >= 6 ? 'Strong deck — the artifacts nearly got you.' :
      s >= 4 ? 'A start: the lookalikes (spike, ghost, appendage) are where warning desks bleed false alarms.' :
      'Rough deck — revisit §1.3’s couplet/TDS checklist and run it again.';
    stage.innerHTML = `<div class="drl-summary">
      <h5>Deck complete — ${s} / ${N}</h5>
      <p>${band} The drill&rsquo;s through-line: <strong>rotation is a velocity diagnosis, debris is a dual-pol diagnosis</strong>, and the artifacts (spike, ghost, appendage) all fail the co-location test. Operationally that discipline is the difference between POD and FAR (&sect;13.3&ndash;13.4).</p>
    </div>`;
    controls.innerHTML = '';
    const again = document.createElement('button'); again.className = 'btn-step primary'; again.textContent = 'Run the deck again';
    again.addEventListener('click', () => { answers = new Array(N).fill(-1); idx = 0; save(); render(); });
    controls.appendChild(again);
    readout.textContent = `Deck complete: ${s} of ${N} correct. ${band}`;
    if (!restored) again.focus({ preventScroll: true });
  };
  let restored = completed;
  if (completed) { summary(); restored = false; } else render();
})();
/* 42. W3b T5: warning decision simulator (ch13 §13.3) — scripted compressed-time scenarios, 3 gates, POD/FAR scorecard */
(() => {
  const root = $('#warn-sim'); if (!root) return;
  const levelsBox = $('.wsm-levels', root), envBox = $('.wsm-env', root), stage = $('.wsm-stage', root),
        controls = $('.wsm-controls', root), readout = $('.wsm-readout', root), descEl = $('.wsm-desc', root);
  const B = (x, y, rx, ry, c, o) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${c}" opacity="${o}"/>`;
  const CPL = (x, y, r, o) => `<circle cx="${x - r}" cy="${y}" r="${r}" fill="#34D399" opacity="${o || .9}"/><circle cx="${x + r}" cy="${y}" r="${r}" fill="#EF4444" opacity="${o || .9}"/>`;
  const HOOK = (x, y, s) => `<path d="M${x} ${y} c${-14 * s} ${12 * s} ${-16 * s} ${34 * s} ${-4 * s} ${44 * s} c${10 * s} ${8 * s} ${24 * s} ${4 * s} ${28 * s} ${-8 * s}" fill="none" stroke="#00A000" stroke-width="${16 * s}" opacity=".8" stroke-linecap="round"/>`;
  const scope = (cx, inner, title) => `
    <circle cx="${cx}" cy="158" r="128" fill="#0A101D" stroke="#243349"/>
    ${[43, 86, 128].map(r => `<circle cx="${cx}" cy="158" r="${r}" fill="none" stroke="#1B2740"/>`).join('')}
    ${inner}
    <circle cx="${cx}" cy="158" r="3" fill="#7C8DB0"/>
    <text x="${cx}" y="304" text-anchor="middle" font-size="12" fill="#C7D3E8">${title}</text>`;
  const frameSVG = (f, label) => `<svg viewBox="0 0 640 330" role="img" aria-label="${label}">
    <rect width="640" height="330" fill="#0B1526"/>
    ${scope(160, f.z, 'Reflectivity')}
    ${scope(480, f.v, 'Storm-relative velocity')}
    <text x="14" y="322" font-size="11" fill="#7C8DB0">range rings every 25 km · teaching schematic, compressed time</text>
  </svg>`;
  const L = 160, R = 480; // scope centers
  const LEVELS = {
    clear: {
      tab: 'Clear case', label: 'Clear case — classic cyclic supercell',
      env: [['0–6 km shear', '55 kt', 'deep in the supercell window'], ['0–1 km SRH', '250 m²/s²', 'above the ~150 sig-tor guideline'], ['MLCAPE', '3,200 J/kg', 'strong fuel'], ['LCL', '800 m', 'low — favorable (&sect;5.4)']],
      watch: 'PDS tornado watch in effect; discrete cells expected. SPC has been messaging this environment since morning.',
      frames: [
        { z: B(L + 55, 110, 48, 34, '#00A000', .8) + B(L + 60, 105, 30, 22, '#F5D400', .85) + B(L + 64, 100, 16, 12, '#F00000', .9),
          v: B(R + 40, 120, 60, 45, '#34D399', .2),
          t: '21:00', note: 'Scan 1/6 — Discrete right-mover 55 km northeast, 55 dBZ core with a tight inflow-flank gradient. Velocity is broad and unremarkable — for now.' },
        { z: B(L + 55, 110, 48, 34, '#00A000', .8) + B(L + 60, 105, 30, 22, '#F5D400', .85) + B(L + 64, 100, 16, 12, '#F00000', .9) + HOOK(L + 34, 138, 1),
          v: B(R + 40, 120, 60, 45, '#34D399', .2) + CPL(R + 40, 138, 9),
          t: '21:05', note: 'Scan 2/6 — A hook is starting to wrap on the inflow flank, and a weak couplet (ΔV ≈ 30 kt) has appeared at the hook tip — under the ~50 kt guideline, in an extreme environment.',
          gate: { torn: true, onsetIn: 2,
            reveal: 'Two scans later the tornado touches down (damage begins 21:15) and runs EF2–EF3 into town through scan 6. A warning here banks ~10 minutes of lead time — the desk&rsquo;s best trade of the day.' } },
        { z: B(L + 55, 110, 48, 34, '#00A000', .8) + B(L + 60, 105, 30, 22, '#F5D400', .85) + B(L + 64, 100, 16, 12, '#F00000', .9) + HOOK(L + 30, 136, 1.15),
          v: B(R + 40, 120, 60, 45, '#34D399', .2) + CPL(R + 38, 136, 13),
          t: '21:10', note: 'Scan 3/6 — Hook closed off; couplet jumped to ΔV ≈ 55 kt and is descending through the tilts — the tornadogenesis precursor from §1.3.' },
        { z: B(L + 55, 110, 48, 34, '#00A000', .8) + B(L + 60, 105, 30, 22, '#F5D400', .85) + B(L + 64, 100, 16, 12, '#F00000', .9) + HOOK(L + 30, 136, 1.15) + B(L + 26, 148, 11, 9, '#C000C0', .95),
          v: B(R + 40, 120, 60, 45, '#34D399', .2) + CPL(R + 36, 136, 18),
          t: '21:15', note: 'Scan 4/6 — Debris ball at the hook tip (60+ dBZ) co-located with a ΔV ≈ 90 kt couplet: TDS criteria met. A damaging tornado is on the ground NOW.',
          gate: { torn: true, onsetIn: 0,
            reveal: 'The tornado is on the ground this scan (EF2, strengthening). Warning here is a hit with zero lead time; holding is a live miss that GPRA accounting counts as POD = 0 for every track minute unwarned.' } },
        { z: B(L + 55, 110, 48, 34, '#00A000', .8) + B(L + 60, 105, 30, 22, '#F5D400', .85) + B(L + 64, 100, 16, 12, '#F00000', .9) + HOOK(L + 30, 136, 1.15) + B(L + 26, 148, 12, 10, '#C000C0', .95),
          v: B(R + 40, 120, 60, 45, '#34D399', .2) + CPL(R + 36, 136, 22),
          t: '21:20', note: 'Scan 5/6 — TDS persists; couplet now ΔV ≈ 105 kt and vertically stacked — the violent-tornado phase of the Table 2 ladder.',
          gate: { torn: true, onsetIn: 0,
            reveal: 'Still on the ground — EF3 through the north side of town. The warning continues to verify; this is where the &ldquo;considerable&rdquo; and &ldquo;catastrophic&rdquo; tags of §13.5 get attached.' } },
        { z: B(L + 58, 112, 46, 32, '#00A000', .8) + B(L + 62, 108, 28, 20, '#F5D400', .8) + HOOK(L + 34, 140, 0.9) + B(L + 30, 146, 7, 6, '#C000C0', .8),
          v: B(R + 40, 120, 60, 45, '#34D399', .2) + CPL(R + 38, 138, 10),
          t: '21:25', note: 'Scan 6/6 — Couplet occluding and weakening; debris still suspended aloft. The tornado ropes out over the next scan. Run complete — see your scorecard.' }
      ],
      debrief: 'Textbook flow: environment primed the desk, the couplet descended, the TDS confirmed. Even here the first gate was a judgment call — ΔV 30 kt is under the guideline — and warning on the environment plus trend is what bought the ~10 min of lead. GPRA tie: this is how POD gets earned, one early decision at a time (&sect;13.3).'
    },
    marginal: {
      tab: 'Marginal', label: 'Marginal — messy cluster, brief spin-up',
      env: [['0–6 km shear', '35 kt', 'marginal for supercells'], ['0–1 km SRH', '120 m²/s²', 'below the ~150 guideline'], ['MLCAPE', '1,400 J/kg', 'modest fuel'], ['LCL', '1,250 m', 'on the high side']],
      watch: 'No watch — an SPS mentions isolated strong storms. Marginal environments cluster both misses and false alarms (&sect;13.3).',
      frames: [
        { z: B(L + 40, 100, 34, 26, '#00A000', .75) + B(L + 70, 140, 40, 30, '#00A000', .75) + B(L + 20, 150, 30, 24, '#00A000', .7) + B(L + 44, 104, 16, 12, '#F5D400', .8),
          v: B(R + 45, 125, 66, 50, '#34D399', .18) + B(R + 70, 100, 20, 16, '#34D399', .25),
          t: '19:05', note: 'Scan 1/6 — Disorganized multicell cluster along a boundary; broad 45 dBZ cores, no organized rotation anywhere.' },
        { z: B(L + 40, 100, 34, 26, '#00A000', .75) + B(L + 70, 140, 40, 30, '#00A000', .75) + B(L + 20, 150, 30, 24, '#00A000', .7) + B(L + 44, 104, 16, 12, '#F5D400', .8) + HOOK(L + 96, 74, 0.55),
          v: B(R + 45, 125, 66, 50, '#34D399', .18) + CPL(R + 100, 72, 8),
          t: '19:10', note: 'Scan 2/6 — One scan shows a ΔV ≈ 35 kt couplet on the far cell — at 80 km range, on a single tilt, no hook, no persistence. The beam is ~1.5 km up out there (&sect;1.3).',
          gate: { torn: false, onsetIn: null,
            reveal: 'Next scan it is gone — non-uniform beam filling at range painted a one-scan phantom. No tornado develops; a warning here is a false alarm. This is exactly the marginal-environment FAR cluster of §13.3.' } },
        { z: B(L + 48, 104, 36, 26, '#00A000', .75) + B(L + 76, 146, 42, 30, '#00A000', .7) + B(L + 26, 156, 28, 22, '#00A000', .65),
          v: B(R + 50, 130, 66, 50, '#34D399', .18) + B(R + 82, 150, 26, 18, '#EF4444', .25),
          t: '19:15', note: 'Scan 3/6 — The couplet has collapsed. An outflow surge is undercutting the eastern cell. Nothing to act on.' },
        { z: B(L + 48, 104, 36, 26, '#00A000', .75) + B(L + 52, 106, 18, 13, '#F5D400', .8) + B(L + 76, 146, 42, 30, '#00A000', .7) + B(L + 26, 156, 28, 22, '#00A000', .65) + HOOK(L + 26, 128, 0.8),
          v: B(R + 50, 130, 66, 50, '#34D399', .18) + CPL(R + 30, 130, 13),
          t: '19:20', note: 'Scan 4/6 — New couplet on the NEAR cell: ΔV ≈ 50 kt at 40 km, appearing at progressively lower tilts two scans running, with a small appendage. The descending signature, at good range.',
          gate: { torn: true, onsetIn: 1,
            reveal: 'A brief EF1 tornado spins up next scan and stays down ~2 minutes (19:25–19:27), damaging roofs and snapping trees along a half-mile path. Close range plus the descending trend was the real signal — this one verifies.' } },
        { z: B(L + 48, 104, 36, 26, '#00A000', .75) + B(L + 52, 106, 18, 13, '#F5D400', .8) + B(L + 76, 146, 42, 30, '#00A000', .7) + HOOK(L + 24, 126, 0.9),
          v: B(R + 50, 130, 66, 50, '#34D399', .18) + CPL(R + 28, 128, 16),
          t: '19:25', note: 'Scan 5/6 — Couplet maxes at ΔV ≈ 55 kt with a tight appendage. No TDS: rural, debris-poor — remember, ~16% of tornadoes show one (&sect;1.3).' },
        { z: B(L + 56, 112, 40, 28, '#00A000', .65) + B(L + 84, 152, 44, 32, '#00A000', .6) + B(L + 30, 162, 30, 22, '#00A000', .55),
          v: B(R + 55, 135, 70, 52, '#34D399', .15),
          t: '19:30', note: 'Scan 6/6 — Circulation gone; the cluster is outflow-dominant and raining out.',
          gate: { torn: false, onsetIn: null,
            reveal: 'The tornado is already over and nothing re-develops. A warning now is a false alarm — and 56% of false alarms are issued after the day&rsquo;s last tornado (&sect;13.4).' } }
      ],
      debrief: 'The hardest real desk: one phantom at range, one genuine spin-up, one trap after the tornado dies. Marginal environments cluster both misses AND false alarms (&sect;13.3) — the skill is weighting range, trend and persistence over any single scan. GPRA tie: both errors are priced differently — a miss zeros out POD, a false alarm feeds the ~70% FAR of §13.4.'
    },
    null: {
      tab: 'Null-case trap', label: 'Null case — the line that never produced',
      env: [['0–6 km shear', '45 kt', 'looks favorable'], ['0–1 km SRH', '180 m²/s²', 'looks favorable'], ['MLCAPE', '2,500 J/kg', 'plenty of fuel'], ['LCL', '900 m', 'low — looks favorable']],
      watch: 'Tornado watch in effect. The environment card says yes — the storm has other ideas. Environments favor; storms decide (&sect;4.4).',
      frames: [
        { z: B(L + 60, 70, 34, 24, '#00A000', .75) + B(L + 50, 110, 36, 26, '#00A000', .75) + B(L + 42, 152, 34, 25, '#00A000', .75) + B(L + 36, 192, 30, 22, '#00A000', .7) + B(L + 54, 108, 18, 13, '#F5D400', .8),
          v: B(R + 60, 120, 30, 80, '#EF4444', .25) + B(R + 20, 130, 24, 80, '#34D399', .22),
          t: '18:10', note: 'Scan 1/6 — A line of storms along a boundary, surging east. Linear, for now: reds ahead, greens behind, no tight couplets.' },
        { z: B(L + 60, 70, 34, 24, '#00A000', .75) + B(L + 50, 110, 36, 26, '#00A000', .75) + B(L + 42, 152, 34, 25, '#00A000', .75) + B(L + 36, 192, 30, 22, '#00A000', .7) + B(L + 54, 108, 18, 13, '#F5D400', .8) + HOOK(L + 66, 92, 0.7),
          v: B(R + 60, 120, 30, 80, '#EF4444', .25) + B(R + 20, 130, 24, 80, '#34D399', .22) + CPL(R + 62, 96, 7, .55) + CPL(R + 56, 128, 7, .55) + CPL(R + 50, 160, 7, .55),
          t: '18:15', note: 'Scan 2/6 — A pendant on the line&rsquo;s north end looks hook-ish. Velocity shows little shear segments strung ALONG the gust front — not one gate-to-gate pair, and nothing with depth.',
          gate: { torn: false, onsetIn: null,
            reveal: 'Azimuthal shear along the front — the classic §1.3 mimic. It never consolidates, never deepens, and no tornado occurs. Warning here is a false alarm fed by a good-looking environment card.' } },
        { z: B(L + 78, 76, 36, 24, '#00A000', .75) + B(L + 66, 116, 38, 26, '#00A000', .75) + B(L + 56, 156, 36, 25, '#00A000', .75) + B(L + 46, 196, 32, 22, '#00A000', .7) + B(L + 70, 114, 20, 14, '#F5D400', .85) + B(L + 74, 112, 12, 9, '#F00000', .9) + `<polygon points="${L + 86},106 ${L + 132},82 ${L + 92},122" fill="#C7D3E8" opacity=".3"/>`,
          v: B(R + 66, 122, 32, 84, '#EF4444', .25) + B(R + 24, 132, 26, 84, '#34D399', .22),
          t: '18:20', note: 'Scan 3/6 — The line bows through the strongest corridor. A narrow spike trails the 65 dBZ core along the radial — a hail spike, an artifact, not debris (&sect;1.3).' },
        { z: `<path d="M${L + 96} ${56} C${L + 128} ${110} ${L + 128} ${190} ${L + 92} ${248}" fill="none" stroke="#00A000" stroke-width="30" opacity=".75" stroke-linecap="round"/>` + `<path d="M${L + 108} ${80} C${L + 128} ${120} ${L + 128} ${180} ${L + 104} ${226}" fill="none" stroke="#F5D400" stroke-width="16" opacity=".8" stroke-linecap="round"/>` + B(L + 118, 150, 16, 22, '#F00000', .85),
          v: CPL(R + 92, 120, 24, .5) + CPL(R + 96, 170, 24, .5),
          t: '18:25', note: 'Scan 4/6 — The bow apex shows a broad red/green couplet where the line crosses the boundary — but it spans 10+ km, sits on one tilt, and has no persistence.',
          gate: { torn: false, onsetIn: null,
            reveal: 'Gust-front shear again — broad, shallow, transient. The bow produces straight-line wind damage (a severe-thunderstorm problem), but no tornado, ever. The ~50 kt guideline exists for pairs that are gate-to-gate, not county-to-county (&sect;1.3).' } },
        { z: `<path d="M${L + 116} ${64} C${L + 142} ${114} ${L + 142} ${184} ${L + 112} ${240}" fill="none" stroke="#00A000" stroke-width="26" opacity=".6" stroke-linecap="round"/>` + `<path d="M${L + 124} ${92} C${L + 138} ${126} ${L + 138} ${176} ${L + 120} ${218}" fill="none" stroke="#F5D400" stroke-width="12" opacity=".55" stroke-linecap="round"/>`,
          v: B(R + 80, 130, 36, 90, '#EF4444', .2) + B(R + 30, 134, 28, 88, '#34D399', .18),
          t: '18:30', note: 'Scan 5/6 — The bow races ahead of its cold pool&rsquo;s balance; cells are weakening behind the gust front.' },
        { z: `<path d="M${L + 132} ${72} C${L + 152} ${116} ${L + 152} ${180} ${L + 128} ${232}" fill="none" stroke="#00A000" stroke-width="20" opacity=".45" stroke-linecap="round"/>`,
          v: B(R + 88, 132, 40, 92, '#EF4444', .15),
          t: '18:35', note: 'Scan 6/6 — Outflow-dominant; the gust front has outrun the convection. The environment card still looks tasty.',
          gate: { torn: false, onsetIn: null,
            reveal: 'No tornado ever occurred. Three correct rejections — and an honest desk admits this day looked warnable on paper. Some null days are indistinguishable in real time, which is why operational FAR sits near 70% (&sect;13.4).' } }
      ],
      debrief: 'The base-rate trap made playable: only ~25% of mesocyclones are tornadic (&sect;1.3), so a desk that warns every suspect signature mathematically lands near the national ~70&ndash;75% FAR — even on a watch day with a photogenic environment. GPRA tie: this is why the FAR goal exists at all, and why §13.4&rsquo;s cry-wolf debate matters (&sect;13.3&ndash;13.4).'
    }
  };
  const KEYS = Object.keys(LEVELS);
  let lvl = 'clear', frame = 0, dec = [], done = false, timer = null;
  try { const sv = sc1.get('w3.wsm', null);
    if (sv && LEVELS[sv.lvl] && Array.isArray(sv.dec) && sv.dec.length === 3 && sv.dec.every(v => typeof v === 'boolean')) {
      lvl = sv.lvl; dec = sv.dec.slice(); done = !!sv.done;
    } } catch(_) {}
  const save = () => sc1.set('w3.wsm', { lvl, dec, done });
  // ---- level tabs
  const tabs = document.createElement('div');
  tabs.className = 'tabs'; tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Scenario level');
  KEYS.forEach(k => {
    const b = document.createElement('button');
    b.setAttribute('role', 'tab'); b.dataset.lvl = k; b.textContent = LEVELS[k].tab;
    b.addEventListener('click', () => pickLevel(k, false));
    tabs.appendChild(b);
  });
  levelsBox.appendChild(tabs);
  const tabBtns = $$('[role="tab"]', tabs);
  const syncTabs = () => tabBtns.forEach(b => {
    const on = b.dataset.lvl === lvl;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
  });
  w3Arrows(tabBtns, j => pickLevel(KEYS[j], true));
  const pickLevel = (k, focus) => {
    stopPlay();
    lvl = k; frame = 0; dec = []; done = false; save();
    syncTabs(); renderEnv(); renderFrame();
    readout.textContent = `${LEVELS[k].label}. Environment card loaded — step the scans; three decision gates are coming.`;
    if (focus) tabBtns[KEYS.indexOf(k)].focus({ preventScroll: true });
  };
  const renderEnv = () => {
    const L = LEVELS[lvl];
    envBox.innerHTML = L.env.map(([k, v, n]) => `<div class="env-card"><div class="k">${k}</div><div class="v">${v}</div><div class="n">${n}</div></div>`).join('') +
      `<div class="wsm-watch">${L.watch}</div>`;
  };
  const cur = () => LEVELS[lvl].frames[frame];
  const gateNo = () => LEVELS[lvl].frames.slice(0, frame + 1).filter(f => f.gate).length - 1;
  const renderFrame = () => {
    const f = cur(), L = LEVELS[lvl], nf = L.frames.length;
    descEl.textContent = `${L.label}. ${f.note}`;
    const pendingGate = f.gate && dec.length <= gateNo();
    stage.innerHTML = frameSVG(f, `Radar scan ${frame + 1} of ${nf}, ${f.t}: ${f.note}`) +
      (pendingGate ? `<div class="wsm-gate">
        <h5>Decision gate ${gateNo() + 1} of 3 — ${f.t}</h5>
        <p>${f.note} <strong>Tornado warning for the next ~15 minutes?</strong></p>
        <div class="wsm-btns">
          <button class="btn-step primary" data-dec="warn">Issue tornado warning</button>
          <button class="btn-step" data-dec="hold">No warning — hold</button>
        </div>
      </div>` : '') +
      (f.gate && !pendingGate ? `<div class="wsm-truth"></div>` : '');
    if (f.gate && !pendingGate) showTruth(false);
    renderControls();
  };
  const renderControls = () => {
    const L = LEVELS[lvl], nf = L.frames.length, f = cur();
    const pendingGate = f.gate && dec.length <= gateNo();
    controls.innerHTML = '';
    const mk = (cls, txt, fn, dis) => { const b = document.createElement('button'); b.className = cls; b.innerHTML = txt; b.disabled = !!dis; b.addEventListener('click', fn); controls.appendChild(b); return b; };
    mk('btn-step', '&larr; Prev scan', () => { if (frame > 0) { frame--; renderFrame(); } }, frame === 0);
    mk('btn-step primary', frame === nf - 1 ? 'Scorecard &rarr;' : 'Next scan &rarr;', () => {
      if (done) { scorecard(true); return; }
      if (frame < nf - 1) {
        frame++; renderFrame();
        const gb = $('.wsm-gate [data-dec]', stage); if (gb) gb.focus({ preventScroll: true });
      } else { done = true; save(); scorecard(true); }
    }, pendingGate);
    if (motionOK() && !done) {
      const pb = mk('pill', '<span class="dot"></span>Play scans', () => togglePlay());
      pb.setAttribute('role', 'switch'); pb.setAttribute('aria-checked', String(!!timer));
    }
    const scan = document.createElement('span'); scan.className = 'wsm-scan'; scan.style.marginLeft = 'auto';
    scan.textContent = `Scan ${frame + 1}/${nf} · ${f.t}`;
    controls.appendChild(scan);
    if (pendingGate) {
      $$('[data-dec]', stage).forEach(b => b.addEventListener('click', () => decide(b.dataset.dec === 'warn')));
    }
  };
  const decide = warn => {
    const f = cur(), g = f.gate, gNo = gateNo();
    dec.push(warn); save();
    $$('[data-dec]', stage).forEach(b => { b.disabled = true; if ((b.dataset.dec === 'warn') === warn) b.style.outline = '2px solid var(--accent-teal)'; });
    const gate = $('.wsm-gate', stage);
    if (gate) {
      const v = document.createElement('div');
      v.className = 'wsm-truth'; v.style.borderLeftColor = 'var(--accent-amber)';
      gate.after(v);
    }
    showTruth(true);
    renderControls();
    const nx = $('.controls .btn-step.primary', root); if (nx && !nx.disabled) nx.focus({ preventScroll: true });
    const hit = warn && g.torn, fa = warn && !g.torn, miss = !warn && g.torn;
    readout.textContent = `Gate ${gNo + 1}: you ${warn ? 'warned' : 'held'} — ${hit ? 'a hit: the tornado verified.' : fa ? 'a false alarm: nothing produced.' : miss ? 'a miss: the tornado was unwarned.' : 'a correct rejection: no tornado.'}`;
  };
  const showTruth = announce => {
    const f = cur(), g = f.gate, box = $('.wsm-truth', stage);
    if (!box || !g) return;
    const gNo = gateNo(), warn = dec[gNo];
    const verdict = warn && g.torn ? ['HIT', 'var(--ok)'] : warn && !g.torn ? ['FALSE ALARM', 'var(--err)'] : !warn && g.torn ? ['MISS', 'var(--err)'] : ['CORRECT REJECTION', 'var(--ok)'];
    box.innerHTML = `<span class="verd ${verdict[0] === 'HIT' || verdict[0] === 'CORRECT REJECTION' ? 'verd-a' : 'verd-r'}">${verdict[0]}</span> ${g.reveal}`;
    if (announce) box.scrollIntoView({ block: 'nearest', behavior: motionOK() ? 'smooth' : 'auto' });
  };
  const stopPlay = () => { if (timer) { clearInterval(timer); timer = null; } };
  const togglePlay = () => {
    if (timer) { stopPlay(); renderControls(); return; }
    timer = setInterval(() => {
      const L = LEVELS[lvl], f = cur();
      const pendingGate = f.gate && dec.length <= gateNo();
      if (done || pendingGate) { stopPlay(); renderControls(); return; }
      if (frame >= L.frames.length - 1) {
        stopPlay(); done = true; save(); scorecard(true); return;
      }
      frame++; renderFrame();
      if (cur().gate && dec.length <= gateNo()) { const gb = $('.wsm-gate [data-dec]', stage); if (gb) gb.focus({ preventScroll: true }); }
    }, 2200);
    renderControls();
  };
  const scorecard = announce => {
    const L = LEVELS[lvl], gates = L.frames.filter(f => f.gate).map(f => f.gate);
    const hits = dec.filter((d, i) => d && gates[i].torn).length;
    const fas = dec.filter((d, i) => d && !gates[i].torn).length;
    const miss = dec.filter((d, i) => !d && gates[i].torn).length;
    const cn = dec.filter((d, i) => !d && !gates[i].torn).length;
    const pod = hits + miss > 0 ? hits / (hits + miss) : null;
    const far = hits + fas > 0 ? fas / (hits + fas) : null;
    const leads = dec.map((d, i) => d && gates[i].torn && gates[i].onsetIn > 0 ? gates[i].onsetIn * 5 : null).filter(v => v !== null);
    const lead = leads.length ? Math.max(...leads) : null;
    const pct = v => v === null ? '—' : Math.round(v * 100) + '%';
    const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    stage.innerHTML = frameSVG(L.frames[L.frames.length - 1], 'Final scan of the run') + `<div class="wsm-score">
      <h5>Run scorecard — ${L.label}</h5>
      <div class="wsm-grid">
        <div class="wsm-cell"><strong>${hits}</strong>${hits === 1 ? 'hit' : 'hits'}</div>
        <div class="wsm-cell"><strong>${miss}</strong>${miss === 1 ? 'miss' : 'misses'}</div>
        <div class="wsm-cell"><strong>${fas}</strong>false alarm${fas === 1 ? '' : 's'}</div>
        <div class="wsm-cell"><strong>${cn}</strong>correct rejection${cn === 1 ? '' : 's'}</div>
        <div class="wsm-cell"><strong>${pct(pod)}</strong>POD (run)</div>
        <div class="wsm-cell"><strong>${pct(far)}</strong>FAR (run)</div>
        <div class="wsm-cell"><strong>${lead === null ? '—' : '~' + lead + ' min'}</strong>lead on the catch</div>
      </div>
      <p><strong>Against the operational baselines (~, &sect;13.3):</strong> POD goal &ge;72% — national verified POD has run ~50&ndash;60% since 2012; FAR goal ~71&ndash;74% by fiscal year — national ~70&ndash;75%, met 9 of 12 years since FY2011. ${pod === null ? 'Your run had no tornado to detect, so POD is undefined — GPRA would record nothing here either way.' : ''}${far === null ? ' You issued no warnings, so FAR is undefined — no false alarms, but also no protection offered.' : ''} One three-gate run is anecdote, not statistics — but the trade you just felt is the real one.</p>
      <p>${L.debrief}</p>
      <p class="small" style="color:var(--text-faint)">The accounting is GPRA&rsquo;s (&sect;13.3): every unwarned tornado minute zeros into POD; every unverified warning feeds FAR; misses are priced far above false alarms, which is why the national ledger reads the way it does (&sect;13.4).</p>
    </div>`;
    renderControls();
    readout.textContent = `Run complete on ${L.label}: ${pl(hits, 'hit', 'hits')}, ${pl(miss, 'miss', 'misses')}, ${pl(fas, 'false alarm', 'false alarms')}, ${pl(cn, 'correct rejection', 'correct rejections')}. Run POD ${pct(pod)}, FAR ${pct(far)}${lead !== null ? `, lead time about ${lead} minutes` : ''}. Baselines: POD goal at least 72 percent, FAR goal about 72 to 74 percent.`;
  };
  // resume: a finished run re-opens on its scorecard; an untouched run starts at scan 1
  syncTabs(); renderEnv();
  if (done) { frame = LEVELS[lvl].frames.length - 1; renderFrame(); scorecard(false); readout.textContent = `Saved run on ${LEVELS[lvl].label} — scorecard below. Pick a level or step the scans to re-run.`; }
  else { renderFrame();
    /* the default level is active the moment the module runs — the static "Pick a
       level to load…" hint in the markup would otherwise linger as stale text */
    readout.textContent = `${LEVELS[lvl].label}. Environment card loaded — step the scans; three decision gates are coming.`; }
})();

/* 43. W3c T6: storm timeline explorer (ch15 §15.7) — arrow-key track, scroll-snap, position memory */
(() => {
  const root = $('#timeline-explorer'); if (!root) return;
  const track = $('#tlx-track'), cards = $$('.tlx-card', track);
  const pos = $('#tlx-pos'), readout = $('#tlx-readout');
  const prevB = $('#tlx-prev'), nextB = $('#tlx-next');
  const NAMES = {
    tristate: 'Tri-State Tornado, 18 March 1925',
    y1953: 'Waco and Flint, 1953',
    y1974: 'Super Outbreak, 3 to 4 April 1974',
    y1999: 'Bridge Creek–Moore, 3 May 1999',
    y2011: 'Super Outbreak, 25 to 28 April 2011',
    y2013: 'Moore and El Reno, May 2013',
    y2025: 'Enderlin, North Dakota, 20 June 2025',
  };
  let cur = 0, syncLock = false, lockTries = 0;
  const scrollToCard = (i, smooth) => {
    const c = cards[i];
    track.scrollTo({left: c.offsetLeft - track.offsetLeft - Math.max(0, (track.clientWidth - c.offsetWidth) / 2),
                    behavior: smooth && motionOK() ? 'smooth' : 'auto'});
  };
  const announce = i => {
    const c = cards[i], ev = c.dataset.ev;
    const rating = $('.tlx-rating', c), toll = $('.tlx-toll', c);
    pos.textContent = `${i + 1} / ${cards.length}`;
    readout.textContent = `Event ${i + 1} of ${cards.length}: ${NAMES[ev] || ev}. ` +
      `${rating ? rating.textContent + '. ' : ''}${toll ? toll.textContent : ''}`;
  };
  const select = (i, {focus = true, smooth = true, save = true} = {}) => {
    cur = clamp(i, 0, cards.length - 1);
    cards.forEach((c, j) => {
      c.tabIndex = j === cur ? 0 : -1;
      c.classList.toggle('cur', j === cur);
    });
    syncLock = true; lockTries = 0;      // ignore scroll-sync until the programmatic scroll lands
    scrollToCard(cur, smooth);
    announce(cur);
    if (focus) cards[cur].focus({preventScroll: true});
    if (save) sc1.set('tlx.last', cards[cur].dataset.ev);
  };
  track.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { e.preventDefault(); select(cur + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); select(cur - 1); }
    else if (e.key === 'Home') { e.preventDefault(); select(0); }
    else if (e.key === 'End') { e.preventDefault(); select(cards.length - 1); }
  });
  cards.forEach((c, j) => c.addEventListener('focus', () => {
    if (j !== cur) select(j, {focus: false});
  }));
  prevB.addEventListener('click', () => select(cur - 1));
  nextB.addEventListener('click', () => select(cur + 1));
  // keep the position chip honest on touch swipes (no focus change, no save)
  let st = null;
  const settle = () => {
    st = null;
    const mid = track.scrollLeft + track.clientWidth / 2;
    let best = 0, bd = Infinity;
    cards.forEach((c, j) => {
      const cc = c.offsetLeft - track.offsetLeft + c.offsetWidth / 2;
      const d = Math.abs(cc - mid);
      if (d < bd) { bd = d; best = j; }
    });
    if (syncLock) {
      // a select() scroll is still animating: wait for it to land, never override it
      if (best === cur || ++lockTries > 15) { syncLock = false; return; }
      st = setTimeout(settle, 120);
      return;
    }
    if (best !== cur) {
      cur = best;
      cards.forEach((c, j) => { c.tabIndex = j === cur ? 0 : -1; c.classList.toggle('cur', j === cur); });
      announce(cur);
      sc1.set('tlx.last', cards[cur].dataset.ev);
    }
  };
  track.addEventListener('scroll', () => { if (!st) st = setTimeout(settle, 180); }, {passive: true});
  // click-to-enlarge: card photos open the shared gallery lightbox (module 44)
  const tlxFigs = $$('.tlx-photo', root);
  if (tlxFigs.length) {
    const tlxItems = tlxFigs.map(f => {
      const im = $('img', f), cp = $('figcaption', f);
      return { src: im.getAttribute('src'), alt: im.alt,
               w: im.getAttribute('width'), h: im.getAttribute('height'),
               cap: cp ? cp.innerHTML : '' };
    });
    tlxFigs.forEach((f, i) => {
      const im = $('img', f);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'tlx-zoom';
      const h5 = $('h5', f.closest('.tlx-card') || f);
      b.setAttribute('aria-label', 'Enlarge photo' + (h5 ? ': ' + h5.textContent : ''));
      im.parentNode.insertBefore(b, im);
      b.appendChild(im);
      b.addEventListener('click', () => { if (window.sc1Lightbox) window.sc1Lightbox(tlxItems, i, 'Storm timeline', b); });
    });
  }
  // resume the last-viewed event (sc1:v1, additive)
  const saved = sc1.get('tlx.last', null);
  const si = saved ? cards.findIndex(c => c.dataset.ev === saved) : -1;
  select(si >= 0 ? si : 0, {focus: false, smooth: false, save: si >= 0});
  if (si > 0) readout.textContent += ' (Back where you left off — position remembered on this device.)';
})();

/* 44. W4: figure galleries — thumb strip + main view + swipe + shared lightbox.
   Data source: each gallery's static no-JS stack (.fgal-static .photo-item figures),
   which remains the complete fallback when JS is off (class-toggling pattern). */
(() => {
  const roots = $$('.fig-gallery');
  const SVG_L = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const SVG_R = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const SVG_Z = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // ---- shared lightbox (built on first use) ----
  let lb = null, lbImg, lbCap, lbPos, lbPrev, lbNext, lbClose;
  let lbItems = [], lbIdx = 0, lbReturn = null;
  const lbSync = () => {
    const it = lbItems[lbIdx];
    lbImg.src = it.src; lbImg.alt = it.alt;
    lbImg.setAttribute('width', it.w); lbImg.setAttribute('height', it.h);
    lbCap.innerHTML = it.cap;
    lbPos.textContent = (lbIdx + 1) + ' / ' + lbItems.length;
  };
  const lbMove = d => { lbIdx = (lbIdx + d + lbItems.length) % lbItems.length; lbSync(); };
  const lbOnKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); lbHide(); }
    else if (e.key === 'ArrowLeft' && lbItems.length > 1) { e.preventDefault(); lbMove(-1); }
    else if (e.key === 'ArrowRight' && lbItems.length > 1) { e.preventDefault(); lbMove(1); }
    else if (e.key === 'Tab') {           // focus trap: close <-> prev <-> next (hidden single-image controls drop out)
      const f = [lbClose, lbPrev, lbNext].filter(b => !b.hidden), i = f.indexOf(document.activeElement);
      e.preventDefault();
      const j = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i === f.length - 1 ? 0 : i + 1);
      f[j].focus();
    }
  };
  const lbHide = () => {
    lb.hidden = true;
    document.removeEventListener('keydown', lbOnKey, true);
    document.body.style.overflow = '';
    if (lbReturn) { lbReturn.focus({ preventScroll: true }); lbReturn = null; }
  };
  const lbShow = (items, idx, title, returnTo) => {
    if (!lb) {
      lb = document.createElement('div');
      lb.className = 'fgal-lb'; lb.hidden = true;
      lb.innerHTML =
        '<div class="fgal-lb-inner">' +
          '<img class="fgal-lb-img" alt="">' +
          '<p class="fgal-lb-cap"></p>' +
          '<div class="fgal-lb-bar">' +
            '<button type="button" class="pill fgal-lb-prev">' + SVG_L + ' Prev</button>' +
            '<span class="fgal-lb-pos" aria-hidden="true"></span>' +
            '<button type="button" class="pill fgal-lb-next">Next ' + SVG_R + '</button>' +
            '<button type="button" class="pill fgal-lb-close">Close (Esc)</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(lb);
      lbImg = $('.fgal-lb-img', lb); lbCap = $('.fgal-lb-cap', lb); lbPos = $('.fgal-lb-pos', lb);
      lbPrev = $('.fgal-lb-prev', lb); lbNext = $('.fgal-lb-next', lb); lbClose = $('.fgal-lb-close', lb);
      lbPrev.addEventListener('click', () => lbMove(-1));
      lbNext.addEventListener('click', () => lbMove(1));
      lbClose.addEventListener('click', lbHide);
      lb.addEventListener('click', e => { if (e.target === lb) lbHide(); });
    }
    lbItems = items; lbIdx = idx; lbReturn = returnTo || null;
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.setAttribute('aria-label', title + ' — full-screen photo viewer');
    // single-image view: Prev/Next and the "1 / 1" counter are meaningless — hide them
    const multi = lbItems.length > 1;
    lbPrev.hidden = !multi; lbNext.hidden = !multi; lbPos.hidden = !multi;
    lb.hidden = false;
    document.body.style.overflow = 'hidden';
    lbSync();
    lbClose.focus({ preventScroll: true });
    document.addEventListener('keydown', lbOnKey, true);
  };
  // shared with other widgets (timeline card photos) so any figure can offer click-to-enlarge
  window.sc1Lightbox = lbShow;
  if (!roots.length) return;
  // ---- one gallery ----
  roots.forEach(root => {
    const box = $('.fgal-static', root); if (!box) return;
    const figs = $$('.photo-item', box); if (!figs.length) return;
    const items = figs.map((f, i) => {
      const im = $('img', f), cp = $('figcaption', f);
      const strong = cp && cp.querySelector('strong');
      return {
        src: im.getAttribute('src'), alt: im.alt,
        w: im.getAttribute('width'), h: im.getAttribute('height'),
        cap: cp ? cp.innerHTML : '',
        label: strong ? strong.textContent.replace(/\.$/, '') : ('Photo ' + (i + 1)),
      };
    });
    const n = items.length;
    const title = ($('header h4', root) || {}).textContent || 'Photo gallery';
    root.classList.add('fgal-js');
    // main view + caption + thumb strip (all JS-built; no-JS keeps the static stack)
    const ui = document.createElement('div');
    ui.className = 'fgal-ui';
    ui.innerHTML =
      '<div class="fgal-main">' +
        '<img class="fgal-img" loading="lazy">' +
        '<button type="button" class="fgal-nav fgal-prev" aria-label="Previous photo">' + SVG_L + '</button>' +
        '<button type="button" class="fgal-nav fgal-next" aria-label="Next photo">' + SVG_R + '</button>' +
        '<button type="button" class="fgal-zoom" aria-label="Open full-screen view">' + SVG_Z + '<span>Full screen</span></button>' +
      '</div>' +
      '<p class="fgal-cap" aria-live="polite"></p>' +
      '<div class="fgal-thumbs" role="group" aria-label="Choose a photo"></div>';
    box.parentNode.insertBefore(ui, box);
    const mainImg = $('.fgal-img', ui), capEl = $('.fgal-cap', ui),
          thumbsBox = $('.fgal-thumbs', ui), mainBox = $('.fgal-main', ui);
    const thumbs = items.map((it, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'fgal-thumb';
      b.setAttribute('aria-label', (i + 1) + ' of ' + n + ': ' + it.label);
      const ti = document.createElement('img');
      ti.src = it.src; ti.alt = ''; ti.loading = 'lazy';
      ti.setAttribute('width', it.w); ti.setAttribute('height', it.h);
      b.appendChild(ti);
      b.addEventListener('click', () => select(i, { focus: false }));
      thumbsBox.appendChild(b);
      return b;
    });
    let cur = 0;
    const render = (scrollThumb = false) => {
      const it = items[cur];
      const apply = () => {
        mainImg.src = it.src; mainImg.alt = it.alt;
        mainImg.setAttribute('width', it.w); mainImg.setAttribute('height', it.h);
        mainImg.style.maxWidth = it.w ? it.w + 'px' : '';   // intrinsic cap: never upscale
        capEl.innerHTML = it.cap;
        mainImg.classList.remove('swap');
      };
      if (motionOK() && mainImg.src && mainImg.getAttribute('src') !== it.src) {
        mainImg.classList.add('swap');
        setTimeout(apply, 120);
      } else apply();                       // reduced motion: instant swap
      thumbs.forEach((b, j) => {
        b.tabIndex = j === cur ? 0 : -1;    // roving tabindex
        b.setAttribute('aria-current', String(j === cur));
        // F1-D1: never scrollIntoView at init — that hijacked the page scroll position;
        // only user-initiated thumb navigation nudges the strip (nearest, both axes)
        if (scrollThumb && j === cur) b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: motionOK() ? 'smooth' : 'auto' });
      });
    };
    const select = (i, { focus = false } = {}) => {
      cur = (i + n) % n;
      render(true);
      if (focus) thumbs[cur].focus({ preventScroll: true });
    };
    w3Arrows(thumbs, j => select(j, { focus: true }));
    $('.fgal-prev', ui).addEventListener('click', () => select(cur - 1));
    $('.fgal-next', ui).addEventListener('click', () => select(cur + 1));
    const zoomB = $('.fgal-zoom', ui);
    zoomB.addEventListener('click', () => lbShow(items, cur, title, zoomB));
    // touch swipe on the main view
    let tx = null, ty = null;
    mainBox.addEventListener('touchstart', e => {
      const t = e.changedTouches[0]; tx = t.clientX; ty = t.clientY;
    }, { passive: true });
    mainBox.addEventListener('touchend', e => {
      if (tx === null) return;
      const t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty;
      tx = ty = null;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) select(cur + (dx < 0 ? 1 : -1));
    }, { passive: true });
    cur = 0; render(false);   // init: no scrolling — the page must land at its own anchor
  });
})();

/* 39. site search page (multi-page edition) — client-side over assets/search-index.js */
(() => {
  const input = $('#site-search'); if (!input) return;
  const box = $('#search-results'), count = $('#search-count'), pop = $('#search-pop');
  const IDX = window.SEARCH_INDEX || [];
  const KIND = {chapter:'Chapter', section:'Section', glossary:'Glossary', takeaways:'Takeaways'};
  /* suggested queries shown for the 0-results state (and in the initial "Popular" block) */
  const SUGG = ['CAPE', 'hook echo', 'EF5'];
  const suggBtns = () => SUGG.map(s => `<button type="button" class="sugg" data-q="${s}">${s}</button>`).join('');
  const run = () => {
    const q = input.value.trim().toLowerCase();
    if (pop) pop.hidden = q.length > 0;   // the "Popular" block yields once a query starts
    if (q.length < 2) {
      box.innerHTML = '';
      count.textContent = q.length ? 'Keep typing — two letters minimum.' : `${IDX.length} entries indexed.`;
      return;
    }
    const terms = q.split(/\s+/).filter(Boolean);
    const scored = [];
    for (const e of IDX) {
      const t = e.t.toLowerCase(), s = e.s.toLowerCase(), x = (e.x || '').toLowerCase();
      let score = 0, allIn = true;
      for (const w of terms) {
        const inT = t.includes(w), inS = s.includes(w), inX = x.includes(w);
        if (!inT && !inS && !inX) { allIn = false; break; }
        if (inT) score += 10;
        if (t.startsWith(w)) score += 4;
        if (inS) score += 2;
        if (inX && !inS && !inT) score += 1;
      }
      if (allIn && score) scored.push([score, e]);
    }
    scored.sort((x, y) => y[0] - x[0]);
    count.textContent = `${scored.length} result${scored.length === 1 ? '' : 's'} for \u201C${input.value.trim()}\u201D`;
    box.innerHTML = scored.length
      ? scored.slice(0, 60).map(([, e]) =>
        `<a class="search-hit" href="${e.u}"><strong><span class="sk">${KIND[e.k] || ''}</span>${e.t}</strong><span>${e.s}</span></a>`
      ).join('')
      : '<div class="search-empty"><p><strong>No results.</strong> Try a shorter or more general term — or start from one of these:</p>' +
        `<div class="search-sugg">${suggBtns()}</div></div>`;
  };
  /* suggested-query chips (Popular block + 0-results state): fill the box and run */
  const onSugg = e => {
    const s = e.target.closest('.sugg[data-q]');
    if (!s) return;
    input.value = s.dataset.q; run(); input.focus();
  };
  if (pop) pop.addEventListener('click', onSugg);
  box.addEventListener('click', onSugg);
  input.addEventListener('input', run);
  const q0 = new URLSearchParams(location.search).get('q');
  if (q0) { input.value = q0; }
  run();
})();

/* 40. print: reveal <details> fallbacks while printing (#19; CSS covers most engines, this covers the rest) */
(() => {
  let opened = [];
  const open = () => { opened = $$('details:not([open])'); opened.forEach(d => d.setAttribute('open', '')); };
  const close = () => { opened.forEach(d => d.removeAttribute('open')); opened = []; };
  addEventListener('beforeprint', open);
  addEventListener('afterprint', close);
  try {
    const mq = matchMedia('print');
    const on = e => { e.matches ? open() : close(); };
    mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on);
  } catch(_) {}
})();

/* 41. chapter-visit tracking — NEW separate key sc1:visits:v1; never touches sc1:v1 (#18) */
(() => {
  const band = document.querySelector('.chapter-band[id]');
  if (!band) return;                       // only chapter pages have a chapter-band
  const m = /^ch(\d{1,2})$/.exec(band.id);
  if (!m) return;
  const KEY = 'sc1:visits:v1';
  let v = {};
  try { v = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch(_) { v = {}; }
  if (typeof v !== 'object') v = {};
  v['ch' + m[1]] = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch(_) {}
})();

/* 42. progress dashboard page (#18) — reads sc1:v1 (quiz answers) + sc1:visits:v1 (visits) */
(() => {
  const app = $('#progress-app'); if (!app) return;
  const QUIZ = {"1": ["q1", "q2", "q19"], "2": ["q3"], "3": ["q4"], "4": ["q8", "q9", "q11", "q10a", "q10b", "q10c"], "5": ["q5"], "6": ["q6", "q22"], "7": ["q16", "q20", "q12", "q13"], "8": ["q7", "q14a", "q14b", "q14c", "q14d", "q17", "q18"], "9": ["q24", "q23"], "10": ["q26", "q25"], "11": ["q27", "q28"], "12": ["q29"], "13": ["q31", "q30"], "14": ["q32", "q33"], "15": ["q21", "q15", "q34"]};
  const TITLES = {"1": "The Spinning Heart", "2": "Breathing In, Breathing Out", "3": "Fueling the Engine", "4": "Reading the Atmosphere", "5": "The Cold Side", "6": "Shear Makes the Spin", "7": "Tornadogenesis: The Research Frontier", "8": "Putting It All Together", "9": "Anatomy of a Tornado", "10": "Every Kind of Tornado", "11": "Rating the Beast", "12": "Where and When", "13": "Forecast to Warning", "14": "When It Hits", "15": "Case Studies: Cordova \u2014 and the events that shaped the science"};
  let store = {}, visits = {};
  try { store = JSON.parse(localStorage.getItem('sc1:v1') || '{}') || {}; } catch(_) { store = {}; }
  try { visits = JSON.parse(localStorage.getItem('sc1:visits:v1') || '{}') || {}; } catch(_) { visits = {}; }
  const chs = Object.keys(QUIZ).map(Number).sort((a, b) => a - b);
  let totalQ = 0, answered = 0, correct = 0;
  const rows = chs.map(n => {
    const ids = QUIZ[n] || [];
    let a = 0, c = 0;
    for (const id of ids) {
      const v = store['quiz.' + id];
      if (v && typeof v === 'object' && typeof v.ok === 'boolean') { a++; if (v.ok) c++; }
    }
    totalQ += ids.length; answered += a; correct += c;
    return {n, a, c, t: ids.length, visited: !!visits['ch' + n]};
  });
  const visitedCount = rows.filter(r => r.visited).length;
  /* most recently opened chapter gets the filled amber circle (legend on the page) */
  let curCh = 0, curT = 0;
  for (const k in visits) {
    const m = /^ch(\d{1,2})$/.exec(k);
    if (m && typeof visits[k] === 'number' && visits[k] > curT) { curT = visits[k]; curCh = +m[1]; }
  }
  const sum = $('#progress-summary'), tbl = $('#progress-table');
  const card = (big, lbl) => `<div class="prog-card"><span class="big">${big}</span><span class="lbl">${lbl}</span></div>`;
  if (answered === 0 && visitedCount === 0) {
    sum.innerHTML = '<div class="prog-empty"><p><strong>Nothing recorded yet.</strong> ' +
      'Start with <a href="chapters/ch01.html">Chapter 1 &mdash; The Spinning Heart</a>: chapters you open and ' +
      'quiz cards you answer will appear here automatically. Everything stays in this browser.</p></div>';
  } else {
    sum.innerHTML = '<div class="prog-cards">' +
      card(`${visitedCount} / 15`, 'Chapters visited') +
      card(`${answered} / ${totalQ}`, 'Quiz cards answered') +
      card(answered ? `${Math.round(100 * correct / answered)}%` : '&mdash;', 'Correct of answered') +
      card(`${correct} / ${answered || 0}`, 'Correct answers') +
      '</div>';
  }
  tbl.innerHTML = '<div class="prog-rows">' + rows.map(r => {
    const href = `chapters/ch${String(r.n).padStart(2, '0')}.html`;
    const stat = r.a === 0
      ? (r.visited ? 'no quiz answers yet' : 'not started')
      : `${r.a}/${r.t} answered \u00B7 ${r.c} correct`;
    const cls = (r.a > 0 && r.a === r.t && r.c === r.t) ? ' done' : (r.visited ? ' visited' : '');
    const curCls = r.n === curCh ? ' cur' : '';
    return `<div class="prog-row${cls}${curCls}"><a class="prog-ch" href="${href}"><span class="no">${r.n}</span>${TITLES[r.n] || ''}</a>` +
      `<span class="prog-stat">${stat}<span class="prog-visit">${r.visited ? 'visited' : ''}</span></span></div>`;
  }).join('') + '</div>';
})();

/* 44. W3c T7: unit converter popover (shell — present on every page) */
(() => {
  const pop = $('#ucv-pop'); if (!pop) return;
  const input = $('#ucv-input'), unit = $('#ucv-unit');
  const openers = [$('#ucv-open'), $('#ucv-open-tb')].filter(Boolean);
  const closeB = $('#ucv-close');
  const TO_KT = {kt: 1, mph: 1 / 1.150779448, kmh: 1 / 1.852, ms: 1 / 0.514444};
  const FROM_KT = {kt: 1, mph: 1.150779448, kmh: 1.852, ms: 0.514444};
  const fmt = v => (v >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('en-US');
  const rows = $$('#ucv-out li');
  const convert = () => {
    const raw = parseFloat(input.value), u = unit.value;
    rows.forEach(li => li.classList.toggle('sel', li.dataset.u === u));
    if (!isFinite(raw) || raw < 0) { rows.forEach(li => { $('.ucv-v', li).textContent = '\u2014'; }); return; }
    const kt = raw * TO_KT[u];
    rows.forEach(li => { $('.ucv-v', li).textContent = fmt(kt * FROM_KT[li.dataset.u]); });
  };
  let lastFocus = null, opener = null;
  const place = btn => {
    pop.hidden = false;
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let top = r.bottom + 8, left = r.left + r.width / 2 - w / 2;
    if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 8);
    pop.style.top = top + 'px';
    pop.style.left = clamp(left, 8, Math.max(8, innerWidth - w - 8)) + 'px';
  };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') {
      const f = $$('button, input, select', pop).filter(el => !el.disabled);
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  const onDoc = e => {
    if (pop.hidden) return;
    if (pop.contains(e.target)) return;
    if (opener && (e.target === opener || opener.contains(e.target))) return;
    close();
  };
  const open = btn => {
    opener = btn; lastFocus = document.activeElement;
    place(btn);
    btn.setAttribute('aria-expanded', 'true');
    input.value = sc1.get('ucv.val', '');
    unit.value = sc1.get('ucv.unit', 'kt');
    convert();
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDoc);
    input.focus(); input.select();
  };
  const close = () => {
    if (pop.hidden) return;
    pop.hidden = true;
    openers.forEach(b => b.setAttribute('aria-expanded', 'false'));
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', onDoc);
    if (lastFocus) lastFocus.focus();
  };
  openers.forEach(b => b.addEventListener('click', () => pop.hidden ? open(b) : close()));
  closeB.addEventListener('click', close);
  input.addEventListener('input', () => { convert(); sc1.set('ucv.val', input.value); });
  unit.addEventListener('change', () => { convert(); sc1.set('ucv.unit', unit.value); });
})();

/* 46. v7: enable the theme crossfade only after first paint — the .ui-ready class
   gates every chrome transition so there is no flash-of-transition on load.
   prefers-reduced-motion / data-motion="reduced" kill it via the global CSS. */
(() => {
  const on = () => requestAnimationFrame(() => requestAnimationFrame(() => {
    document.documentElement.classList.add('ui-ready');
  }));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', on);
  else on();
})();

/* 47. v8 A2: continue-reading card — visits-driven, homepage only; renders nothing without visits */
(() => {
  const hero = $('.hero.hero-photo'), home = $('.home-main');
  if (!hero || !home) return;
  const TITLES = {"1": "The Spinning Heart", "2": "Breathing In, Breathing Out", "3": "Fueling the Engine", "4": "Reading the Atmosphere", "5": "The Cold Side", "6": "Shear Makes the Spin", "7": "Tornadogenesis: The Research Frontier", "8": "Putting It All Together", "9": "Anatomy of a Tornado", "10": "Every Kind of Tornado", "11": "Rating the Beast", "12": "Where and When", "13": "Forecast to Warning", "14": "When It Hits", "15": "Case Studies: Cordova \u2014 and the events that shaped the science"};
  let visits = {};
  try { visits = JSON.parse(localStorage.getItem('sc1:visits:v1') || '{}') || {}; } catch(_) { visits = {}; }
  let best = 0, bestT = 0;
  for (const k in visits) {
    const m = /^ch(\d{1,2})$/.exec(k), t = visits[k];
    if (m && typeof t === 'number' && t > bestT && TITLES[+m[1]]) { bestT = t; best = +m[1]; }
  }
  if (!best) return;
  const a = document.createElement('a');
  a.className = 'continue-card';
  a.href = 'chapters/ch' + String(best).padStart(2, '0') + '.html';
  a.innerHTML = '<span class="cc-text"><span class="cc-eyebrow">Continue where you left off</span>' +
    '<span class="cc-title">Chapter ' + best + ' &middot; ' + TITLES[best] + '</span></span>' +
    '<span class="cc-arrow" aria-hidden="true">&rarr;</span>';
  hero.insertAdjacentElement('afterend', a);
})();

/* 48. v8 A3: visited checkmarks on homepage chapter cards (JS-only; no badges without JS) */
(() => {
  const home = $('.home-main'); if (!home) return;
  const cards = $$('a.ch-card[href]', home); if (!cards.length) return;
  let visits = {};
  try { visits = JSON.parse(localStorage.getItem('sc1:visits:v1') || '{}') || {}; } catch(_) { visits = {}; }
  cards.forEach(c => {
    const m = /chapters\/ch(\d{2})\.html$/.exec(c.getAttribute('href'));
    if (!m || !visits['ch' + (+m[1])]) return;
    const b = document.createElement('span');
    b.className = 'ch-visited';
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4 10-10" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>Visited';
    c.appendChild(b);
  });
})();

/* 49. v8 A4: hover/focus prefetch of chapter links — one <link rel="prefetch"> per URL, ever */
(() => {
  const seen = new Set();
  const warm = a => {
    const href = a.getAttribute('href');
    if (!href || seen.has(href)) return;
    seen.add(href);
    const l = document.createElement('link');
    l.rel = 'prefetch'; l.href = href;
    document.head.appendChild(l);
  };
  const on = e => {
    const t = e.target;
    const a = t && t.closest ? t.closest('.ch-card[href], .continue-card[href], .toc-ch a[href], .prevnext a[href]') : null;
    if (a) warm(a);
  };
  document.addEventListener('pointerover', on, {passive: true});
  document.addEventListener('focusin', on);
})();

/* 50. v8 B8: click-to-zoom for every photo-panel image, via the shared gallery
   lightbox (module 44 sets window.sc1Lightbox for every page). Scoped to
   figure.photo-panel that are NOT galleries — widget imagery (drills, assessor)
   is untouched. Without JS the images stay inline, exactly as before. */
(() => {
  if (typeof window.sc1Lightbox !== 'function') return;
  const panels = $$('figure.photo-panel:not(.fig-gallery)');
  if (!panels.length) return;
  const ICON = '<span class="pp-zoom-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
  panels.forEach(panel => {
    const grid = $('.photo-grid', panel); if (!grid) return;
    const figs = $$('.photo-item', grid); if (!figs.length) return;
    const h4 = $('header h4', panel);
    const title = h4 ? h4.textContent : 'Photo';
    const items = figs.map((f, i) => {
      const im = $('img', f), cp = $('figcaption', f);
      const strong = cp ? cp.querySelector('strong') : null;
      return {
        src: im.getAttribute('src'), alt: im.alt,
        w: im.getAttribute('width'), h: im.getAttribute('height'),
        cap: cp ? cp.innerHTML : '',
        label: strong ? strong.textContent.replace(/\.$/, '') : (title + ' — photo ' + (i + 1)),
      };
    });
    figs.forEach((f, i) => {
      const im = $('img', f);
      if (!im || im.closest('.pp-zoom')) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pp-zoom';
      b.setAttribute('aria-label', 'Enlarge photo: ' + items[i].label);
      im.parentNode.insertBefore(b, im);
      b.appendChild(im);
      b.insertAdjacentHTML('beforeend', ICON);
      b.addEventListener('click', () => window.sc1Lightbox(items, i, title, b));
    });
  });
})();

/* 51. v8 B7: scroll-spy for the sticky in-this-chapter chip bar — IntersectionObserver
   marks the section in view with aria-current="location" and nudges the chip into
   the strip's visible window (horizontal only; the page's scroll is never touched).
   Without JS the chips are simply a static row of links. */
(() => {
  const bar = $('.chap-chips'); if (!bar) return;
  const list = $('.chip-list', bar); if (!list) return;
  const chips = $$('a[href^="#"]', list); if (!chips.length) return;
  const pairs = chips.map(a => [a, document.getElementById(a.getAttribute('href').slice(1))])
                     .filter(p => p[1]);
  /* the right-edge fade only makes sense while the row actually overflows —
     gate the mask on scrollability so a fully-visible row never fades */
  const fit = () => list.classList.toggle('can-scroll', list.scrollWidth > list.clientWidth + 1);
  fit();
  addEventListener('resize', fit);
  if (!pairs.length || !('IntersectionObserver' in window)) return;
  const setCur = a => {
    chips.forEach(c => {
      if (c === a) c.setAttribute('aria-current', 'location');
      else c.removeAttribute('aria-current');
    });
    if (a && list.scrollWidth > list.clientWidth) {
      list.scrollTo({ left: a.offsetLeft - list.clientWidth / 2 + a.offsetWidth / 2,
                      behavior: motionOK() ? 'smooth' : 'auto' });
    }
  };
  const io = new IntersectionObserver(entries => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      const hit = pairs.find(p => p[1] === en.target);
      if (hit) setCur(hit[0]);
    });
  }, { rootMargin: '-15% 0px -70% 0px' });
  pairs.forEach(p => io.observe(p[1]));
  /* P2-1: no blind zone at the page top — before the first section crosses the
     observer's active band, the first chip is already current */
  setCur(pairs[0][0]);
  /* the last section can be too short to ever cross the observer's active band —
     near the page bottom, pin the last chip (rAF-throttled passive listener) */
  let ticking = false;
  addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      if (pairs[0][1].getBoundingClientRect().top > innerHeight * 0.15) {
        setCur(pairs[0][0]);      // still above the first section: pin chip one
        return;
      }
      if (innerHeight + scrollY >= document.documentElement.scrollHeight - 8) {
        setCur(pairs[pairs.length - 1][0]);
      }
    });
  }, { passive: true });
})();

/* 52. v8 C10: ←/→ previous/next chapter — only while reading (focus on the page body,
   breadcrumbs, chip bar, or the prev/next cards). Never fires from inputs, widgets,
   the drawer, or the open palette. */
(() => {
  const prev = $('.prevnext .prev'), next = $('.prevnext .next');
  if (!prev || !next) return;
  document.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const el = document.activeElement;
    if (el && el !== document.body && el !== document.documentElement) {
      if (!el.closest || !el.closest('.prevnext, .crumbs, .chap-chips')) return;
    }
    location.href = (e.key === 'ArrowLeft' ? prev : next).href;
  });
})();

/* 53. v8 C9/C12: command palette — Ctrl/Cmd-K, "/", the topbar search link and the
   sidebar search pill. search-index.js (446 KB) is lazy-loaded on first open so the
   per-page weight budget holds; search.html ships it eagerly and the same
   window.SEARCH_INDEX is reused. Scoring is identical to the search page (module 39),
   so palette results match search.html for the same query. Without JS the palette
   never renders and both openers stay plain links to search.html. */
(() => {
  const scrim = $('#pal-scrim'); if (!scrim) return;
  const input = $('#pal-input'), list = $('#pal-list'), status = $('#pal-status');
  const closeB = $('#pal-close');
  const openers = [$('#search-open-tb'), $('#search-open')].filter(Boolean);
  const base = location.pathname.indexOf('/chapters/') >= 0 ? '../' : '';
  const KIND = {chapter: 'Chapter', section: 'Section', glossary: 'Glossary', takeaways: 'Takeaways'};
  const QUICK = [
    ['Chapters', base + 'index.html#track1', 'All fifteen chapters, in two tracks'],
    ['Tools', base + 'tools.html', 'Drills, sketchers, simulators, study aids'],
    ['Glossary', base + 'glossary.html', 'Every term defined, plus flashcards'],
    ['Progress', base + 'progress.html', 'Your reading dashboard on this device'],
  ];
  let items = [], active = -1, lastFocus = null, idxP = null;
  const pageOf = u => {
    const m = /chapters\/ch(\d{2})\.html/.exec(u);
    if (m) return 'Ch ' + (+m[1]);
    if (u.indexOf('glossary') === 0) return 'Glossary';
    return '';
  };
  const loadIdx = () => {
    if (window.SEARCH_INDEX) return Promise.resolve(window.SEARCH_INDEX);
    if (!idxP) idxP = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = base + 'assets/search-index.js';
      s.onload = () => res(window.SEARCH_INDEX || []);
      s.onerror = () => { idxP = null; rej(new Error('search index failed to load')); };
      document.head.appendChild(s);
    });
    return idxP;
  };
  const score = (IDX, q) => {   // identical scoring to the search page
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];
    for (const e of IDX) {
      const t = e.t.toLowerCase(), s = e.s.toLowerCase(), x = (e.x || '').toLowerCase();
      let sc = 0, allIn = true;
      for (const w of terms) {
        const inT = t.includes(w), inS = s.includes(w), inX = x.includes(w);
        if (!inT && !inS && !inX) { allIn = false; break; }
        if (inT) sc += 10;
        if (t.startsWith(w)) sc += 4;
        if (inS) sc += 2;
        if (inX && !inS && !inT) sc += 1;
      }
      if (allIn && sc) out.push([sc, e]);
    }
    out.sort((a, b) => b[0] - a[0]);
    return out.map(p => p[1]);
  };
  const render = entries => {
    items = entries; active = entries.length ? 0 : -1;
    list.innerHTML = entries.map((e, i) =>
      '<li class="pal-opt" id="pal-opt-' + i + '" role="option" aria-selected="' + (i === active) + '" data-href="' + e.href + '">' +
        '<span class="pt">' + (e.k ? '<span class="pk">' + e.k + '</span>' : '') + '<span>' + e.t + '</span>' +
        (e.p ? '<span class="pp">' + e.p + '</span>' : '') + '</span>' +
        '<span class="ps">' + e.s + '</span></li>').join('');
    input.setAttribute('aria-activedescendant', active >= 0 ? 'pal-opt-' + active : '');
  };
  const quickLinks = () => render(QUICK.map(q => ({ t: q[0], href: q[1], s: q[2], k: '', p: '' })));
  const runSearch = () => {
    const q = input.value.trim();
    if (q.length < 2) {
      quickLinks();
      status.textContent = q.length ? 'Keep typing — two letters minimum.' : 'Quick links';
      return;
    }
    /* P1-3: while the 446KB index streams on a slow first open, show a visible
       loading row (and say so in the live region) instead of a dead empty list */
    if (!window.SEARCH_INDEX) {
      list.innerHTML = '<li class="pal-loading"><span class="pal-spin" aria-hidden="true"></span>Loading search index&hellip;</li>';
      status.textContent = 'Loading search index…';
    }
    loadIdx().then(IDX => {
      if (scrim.hidden) return;
      const hits = score(IDX, q).slice(0, 8)
        .map(e => ({ t: e.t, s: e.s, href: base + e.u, k: KIND[e.k] || '', p: pageOf(e.u) }));
      render(hits);
      status.textContent = hits.length
        ? hits.length + ' result' + (hits.length === 1 ? '' : 's') + ' — top matches first'
        : 'No results';
      if (!hits.length) {
        list.innerHTML = '<li class="pal-empty">No matches — try the <a href="' + base + 'search.html">full search page</a>.</li>';
      }
    }).catch(() => {
      if (scrim.hidden) return;
      status.textContent = 'Search unavailable.';
      list.innerHTML = '<li class="pal-empty">Search unavailable — open the <a href="' + base + 'search.html">search page</a>.</li>';
    });
  };
  const setActive = i => {
    if (!items.length) return;
    active = (i + items.length) % items.length;
    $$('.pal-opt', list).forEach((el, j) => el.setAttribute('aria-selected', String(j === active)));
    input.setAttribute('aria-activedescendant', 'pal-opt-' + active);
    const el = $('#pal-opt-' + active);
    if (el) {   // keep the active option in view inside the list only
      if (el.offsetTop < list.scrollTop) list.scrollTop = el.offsetTop;
      else if (el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = el.offsetTop + el.offsetHeight - list.clientHeight;
      }
    }
  };
  const go = () => { if (active >= 0 && items[active]) location.href = items[active].href; };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); go(); }
    else if (e.key === 'Tab') {   // focus trap: input <-> close button
      e.preventDefault();
      if (document.activeElement === input) closeB.focus(); else input.focus();
    }
  };
  const open = () => {
    if (!scrim.hidden) return;
    lastFocus = document.activeElement;
    scrim.hidden = false;
    openers.forEach(b => b.setAttribute('aria-expanded', 'true'));
    input.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
    input.value = '';
    quickLinks();
    status.textContent = 'Quick links';
    input.focus();
    document.addEventListener('keydown', onKey, true);
    loadIdx();   // warm the index while the user types
  };
  const close = () => {
    if (scrim.hidden) return;
    scrim.hidden = true;
    openers.forEach(b => b.setAttribute('aria-expanded', 'false'));
    input.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey, true);
    if (lastFocus) lastFocus.focus();
  };
  input.addEventListener('input', runSearch);
  list.addEventListener('click', e => {
    const opt = e.target.closest('.pal-opt');
    if (opt) location.href = opt.dataset.href;
  });
  list.addEventListener('pointermove', e => {
    const opt = e.target.closest('.pal-opt');
    if (opt && +opt.id.slice(8) !== active) setActive(+opt.id.slice(8));
  });
  scrim.addEventListener('pointerdown', e => { if (e.target === scrim) close(); });
  closeB.addEventListener('click', close);
  openers.forEach(b => b.addEventListener('click', e => {
    e.preventDefault();
    if (scrim.hidden) open(); else close();
  }));
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (scrim.hidden) open(); else close();
      return;
    }
    if (e.key === '/' && scrim.hidden && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = e.target;
      /* P1-2: never hijack "/" from interactive controls — typing slash into a quiz
         option, accordion/stepper button, radio or tab must not open the palette */
      if (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"], button, .quiz, [role="radio"], [role="tab"], [data-steps]')) return;
      e.preventDefault(); open();
    }
  });
})();

/* 54. warm the search index on idle — after first paint, fetch assets/search-index.js
   into the HTTP cache so the command palette opens instantly. The palette's lazy-load
   path (module 53) stays as the fallback; search.html ships the index eagerly and
   skips this via the SEARCH_INDEX guard. */
(() => {
  if (window.SEARCH_INDEX) return;
  const base = location.pathname.indexOf('/chapters/') >= 0 ? '../' : '';
  const warm = () => {
    try { fetch(base + 'assets/search-index.js').then(r => r.ok ? r.text() : '').catch(() => {}); } catch(_) {}
  };
  const idle = window.requestIdleCallback || (fn => setTimeout(fn, 2000));
  const go = () => idle(warm, { timeout: 2000 });
  if (document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true });
})();

/* 45. W3c T8: glossary flashcards (glossary.html) — flip, self-score, reshuffle; fc.* keys in sc1:v1 */
(() => {
  const deck = $('#fc-deck'); if (!deck) return;
  const TERMS = [["CAPE", "Convective available potential energy \u2014 integrated parcel buoyancy, J/kg (\u00a74.3)."], ["CIN", "Convective inhibition \u2014 the negative energy a parcel must overcome to reach its LFC; reported as a negative number (\u00a74.3)."], ["LCL", "Lifted condensation level \u2014 cloud base; low LCLs favor tornadoes (\u00a74.2)."], ["LFC", "Level of free convection \u2014 where the parcel first becomes positively buoyant (\u00a74.2)."], ["EL", "Equilibrium level \u2014 where the parcel goes neutrally buoyant near the tropopause (\u00a74.2)."], ["LI", "Lifted index \u2014 500-hPa environmental minus parcel temperature; more negative = more unstable (\u00a74.3)."], ["SRH500 / 0\u2013500 m SRH", "Storm-relative helicity in the lowest 500 m \u2014 the shallow layer that out-discriminates deeper layers for tornadoes; swaps into STP as \u201cSTPCIN500\u201d (\u00a76.3, \u00a74.5)."], ["SRH / ESRH", "Storm-relative helicity \u2014 streamwise spin available to a moving storm, m\u00b2/s\u00b2; ESRH integrates only through the effective inflow layer (\u00a76.3)."], ["STP", "Significant tornado parameter \u2014 multiplicative composite of CAPE, SRH, shear, LCL, CIN terms (\u00a74.5)."], ["SCP", "Supercell composite parameter \u2014 CAPE \u00d7 SRH \u00d7 shear; supercell likelihood, not tornado-specific (\u00a74.5)."], ["EHI", "Energy helicity index \u2014 (CAPE \u00d7 SRH)/160,000 at 0\u20131 or 0\u20133 km (\u00a74.5)."], ["Critical angle", "Angle between the near-surface storm-relative inflow and the lowest-500-m shear vector; \u224890\u00b0 = streamwise ingestion \u2014 an SPC heuristic with mixed large-sample verification (\u00a76.4)."], ["Effective inflow layer / EBS", "The parcels that can actually reach the updraft (CAPE \u2265 100, CIN \u2265 \u2212250 J/kg); effective bulk shear runs from its base to half the equilibrium-level height (\u00a74.5)."], ["Baroclinic", "Generated by horizontal temperature (density) gradients \u2014 how outflow boundaries manufacture horizontal spin (\u00a75.4)."], ["EBWD", "Effective bulk wind difference \u2014 deep shear measured across the effective inflow layer (\u00a74.5)."], ["DCAPE", "Downdraft CAPE \u2014 buoyancy energy available to rain-cooled downdrafts; drives outflow and damaging winds (\u00a74.3)."], ["PW", "Precipitable water \u2014 total column water vapor, in inches (\u00a74.3)."], ["BRN", "Bulk Richardson number \u2014 CAPE/shear\u00b2 balance; ~10\u201350 is the classic supercell window (\u00a74.5)."], ["EML", "Elevated mixed layer \u2014 the warm, dry \u201clid\u201d advected off elevated terrain that caps Plains soundings (\u00a74.9)."], ["\u03b8e", "Equivalent potential temperature \u2014 a parcel\u2019s temperature accounting for latent heat; the moisture-content tracer (\u00a73.1)."], ["SFC / ML / MU / EFF", "Parcel choices: surface-based, mixed-layer (lowest ~100 hPa), most-unstable, effective inflow layer (\u00a74.2)."], ["SARS", "Significant Analogue Research System \u2014 matches today\u2019s sounding to historical proximity soundings (\u00a74.6)."], ["NONTOR", "The non-tornado bin in sounding climatologies (NONTOR \u2192 EF5 stratification) (\u00a74.5)."], ["Hydrometeor loading", "The downward drag of rain and hail weight on air; differential loading can also generate streamwise vorticity (\u00a75.3, \u00a77.3)."], ["HP / LP", "High- / low-precipitation supercell subtypes (classic sits between) (\u00a72.1)."], ["QLCS", "Quasi-linear convective system \u2014 squall line; source of shallow mesovortex tornadoes (\u00a77.5)."], ["Mesovortex / bookend vortex", "Small, shallow circulations along a QLCS gust front (counter-rotating pairs at line ends) \u2014 the QLCS tornado source (\u00a77.5)."], ["MCS", "Mesoscale convective system \u2014 organized storm complex; derechos are its violent form (\u00a73.3)."], ["TDS", "Tornadic debris signature \u2014 dual-pol confirmation: low \u03c1hv, ~0 dB ZDR, co-located couplet and reflectivity (\u00a71.3)."], ["TVS", "Tornadic vortex signature \u2014 the automated radar gate-to-gate shear alarm; high false-alarm rate, especially in QLCS lines (\u00a71.3)."], ["ZDR / ZDR arc", "Differential reflectivity \u2014 drop oblateness proxy; the arc is a shallow high-ZDR band on the forward-flank inflow edge, correlated with low-level SRH (\u00a71.3)."], ["KDP / KDP foot", "Specific differential phase \u2014 liquid-water content proxy; the foot is the high-KDP core region (heavy rain + melting hail) (\u00a71.3)."], ["TORP", "Tornado Probability algorithm \u2014 experimental random-forest single-radar tornado guidance; not operational (\u00a71.3)."], ["TLV", "Tornado-like vortex \u2014 the simulation-world tornado proxy used in idealized studies (e.g., the SVC ensemble counts) (\u00a77.3)."], ["VCP", "Volume coverage pattern \u2014 the radar\u2019s tilt sequence; VCP 12 scans 14 tilts in ~4.1 min (\u00a71.3)."], ["Spectrum width (SW)", "Standard deviation of the velocity spectrum \u2014 a turbulence clue, not a meter; no validated tornadic threshold (\u00a71.3)."], ["SRM", "Storm-relative motion \u2014 velocity with the storm\u2019s motion subtracted; the QLCS interrogation tool (\u00a77.5)."], ["HSLC", "High-shear, low-CAPE \u2014 the regime that breaks STP; use SHERBE/STPC (\u00a78.3)."], ["Vortex patch", "A weak, amorphous blob of surface vertical vorticity \u2014 the Stage-2 raw material a tornado is organized from (\u00a77.1)."], ["Low-level mesocyclone (LLM)", "The mesocyclone near ~1 km AGL \u2014 intensifies latest, correlates best with tornadoes, and does the Stage-3 organizing (\u00a77.2)."], ["Streamwise vorticity current (SVC)", "A coherent tube of streamwise spin on the cool side of the forward-flank boundary, feeding the LLM \u2014 neither necessary nor sufficient for tornadoes (\u00a77.3)."], ["Tornado boundary layer", "The drag-slowed lowest few meters of a mature tornado, where friction reshapes the flow (\u00a77.6)."], ["Corner flow", "Where the tornado boundary layer turns abruptly upward into the core \u2014 the mature vortex\u2019s engine room (\u00a77.6)."], ["In-and-up mechanism", "Post-genesis maintenance: drag kills tangential speed, the pressure gradient hurls air inward, and it erupts upward \u2014 no pre-spun downdraft air needed (\u00a77.6)."], ["PDS", "Particularly dangerous situation \u2014 the high-end watch wording reserved for violent-tornado setups; formally \u226580% probability of \u22651 EF2\u2013EF5 tornado (\u00a78.2, \u00a713.1)."], ["Landspout", "A nonmesocyclone tornado: boundary vorticity (misocyclones) stretched by a rapidly growing cumulus updraft, before precipitation (\u00a710.2)."], ["Misocyclone", "A small, shallow vortex along a surface convergence boundary \u2014 the raw material of landspouts (\u00a710.2)."], ["Normalcy bias", "The tendency to interpret a warning as routine and seek confirmation before acting; a documented drag on protective response (\u00a714.6)."], ["NST parameter", "Non-supercell tornado parameter: 0\u20138 km shear \u00d7 0\u20133 km MLCAPE \u00d7 0\u20131 km lapse rate \u00d7 MLCIN \u00d7 surface vorticity (\u00a710.2)."], ["Waterspout", "Fair-weather type: the landspout mechanism over water (Special Marine Warnings); tornadic type: a supercell tornado over water, any rating (Tornado Warning if ashore) (\u00a710.3)."], ["Gustnado", "A shallow gust-front whirl with no cloud-base connection \u2014 usually not a tornado, not counted in tornado statistics (\u00a710.4)."], ["Suction vortex", "An intense subvortex orbiting within a parent tornado; peaks 1.2\u20131.5\u00d7 the axisymmetric wind (\u00a79.3)."], ["Satellite tornado", "A separate, discrete tornado orbiting a parent tornado or mesocyclone \u2014 not a suction vortex (\u00a79.3)."], ["Swirl ratio (S)", "Tangential momentum versus throughflow \u2014 the control knob from single-cell to two-cell to multiple vortices (\u00a79.2)."], ["Core radius / RMW", "Radius of maximum wind; core diameter = 2\u00d7RMW. Median 250\u2013500 m in the DOW climatology (\u00a79.1)."], ["Rope-out", "The dissipating stage\u2019s thin, tilted funnel \u2014 still dangerous, and not necessarily weakening (\u00a79.4)."], ["Condensation funnel vs debris cloud", "The funnel is condensation (pressure deficit vs humidity); the debris cloud tracks the surface damaging field \u2014 the wind outruns both (\u00a79.5)."], ["Damage indicator (DI)", "One of the EF scale\u2019s 28 rated structures/objects (buildings, trees, poles) (\u00a711.1)."], ["Degree of damage (DoD)", "A rung on a DI\u2019s damage ladder, carrying EXP/LB/UB wind values (\u00a711.1)."], ["EFU", "EF-unknown \u2014 the default when a tornado damages no ratable indicator (\u00a711.4)."], ["F-scale", "Fujita\u2019s 1971 scale: F0\u2013F5 operational, V = 14.1(F+2)1.5 mph; retired in the US in 2007 (\u00a711.3)."], ["TORRO scale", "UK T0\u2013T10 scale, V = 2.365(T+4)1.5 m/s; roughly T \u2248 2\u00d7F (\u00a711.3)."], ["IF scale", "International Fujita scale \u2014 ESSL\u2019s harmonized European scale, mandatory for ESWD ratings from Sep 2023; IF0\u2013IF5 with half-steps (\u00a711.3)."], ["EF5 drought", "The 2013\u20132025 span with no US EF5 rating (~0.3% likely by chance) \u2014 ended by Enderlin ND, 6 Oct 2025 (\u00a711.6)."], ["Tornado emergency", "The catastrophic IBW tag tier \u2014 exceedingly rare; reliable visual or strong radar evidence of a violent tornado (\u00a713.5)."], ["Impact-based warning (IBW)", "Warning format with hazard/source/impact lines and machine-readable damage-threat tags; national 2016 (\u00a713.5)."], ["Wireless Emergency Alert (WEA)", "Geo-targeted phone alerts; all tornado warnings trigger them (\u00a713.5)."], ["Probability of detection (POD)", "Share of a tornado\u2019s 1-minute track segments inside a valid warning; national goal \u226572% (\u00a713.3)."], ["False-alarm ratio (FAR)", "Share of warnings with no verified tornado; ~70\u201380% by era, goal ~71\u201374% (varies by fiscal year) (\u00a713.3)."], ["Lead time", "Issuance-to-tornado interval; unwarned segments count as zero (~13\u201314 min avg; ~17 min conditional) (\u00a713.3)."], ["Mesoscale discussion (MCD)", "SPC\u2019s event-driven short-fuse product (next ~6 h, emphasis 1\u20133 h) carrying watch-confidence tiers (\u00a713.1)."], ["Warn-on-Forecast / WoFS", "NSSL\u2019s experimental rapidly-updating 3-km storm-scale ensemble \u2014 the attempt to break the lead-time plateau (\u00a713.2)."], ["SAILS", "Supplemental Adaptive Intra-Volume Low-Level Scan \u2014 extra low-level sweeps per volume; raised positive-lead-time fractions sharply (\u00a713.6)."], ["Tornado Alley / Dixie Alley", "The Great Plains maximum, and the informal Southeast/Dixie maximum (strong tornadoes + casualties) (\u00a712.2)."], ["Expanding bull\u2019s-eye", "Growing built environments enlarging the tornado target \u2014 exposure growth can outweigh hazard change (\u00a712.3)."], ["Safe room", "A FEMA P-320/P-361 / ICC-500 shelter giving \u201cnear-absolute protection\u201d; debris test: 15-lb 2\u00d74 at 100 mph (\u00a714.4)."], ["Protective action decision model (PADM)", "The staged model of warning response: receive \u2192 comprehend \u2192 personalize \u2192 act \u2014 confirmation-seeking is the bottleneck (\u00a714.6)."], ["Chaser convergence", "Dozens of observer vehicles bunching around one storm \u2014 documented operationally; the drive is the deadliest part (\u00a714.7)."], ["mPING", "Crowdsourced precipitation-type reporting app \u2014 how observers become useful (\u00a714.7)."]];
  deck.hidden = false;
  const card = $('#fc-card'), front = $('#fc-term'), back = $('#fc-def');
  const pos = $('#fc-pos'), readout = $('#fc-readout');
  const flipB = $('#fc-flip'), knewB = $('#fc-knew'), didntB = $('#fc-didnt'), shufB = $('#fc-shuffle');
  let order = TERMS.map((_, i) => i);
  let idx = 0, flipped = false, sessK = 0, sessD = 0, done = false;
  const knownAll = () => TERMS.reduce((n, _, i) => n + (sc1.get('fc.' + (i + 1)) === 'k' ? 1 : 0), 0);
  const render = () => {
    const t = TERMS[order[idx]];
    front.textContent = t[0]; back.textContent = t[1];
    front.hidden = false; back.hidden = true;
    flipped = false;
    card.setAttribute('aria-pressed', 'false');
    card.setAttribute('aria-label', `Flashcard ${idx + 1} of ${TERMS.length}: ${t[0]}. Activate to reveal the definition.`);
    pos.textContent = `${idx + 1} / ${TERMS.length}`;
    knewB.disabled = didntB.disabled = true; flipB.disabled = false;
    const prev = sc1.get('fc.' + (order[idx] + 1));
    readout.textContent = `Card ${idx + 1} of ${TERMS.length} — term showing. Space or Enter flips it.` +
      (prev === 'k' ? ' You marked this one known before.' : prev === 'd' ? ' You marked this one as needing work before.' : '');
  };
  const flip = () => {
    if (flipped || done) return;
    flipped = true;
    card.classList.add('flip');
    setTimeout(() => {
      front.hidden = true; back.hidden = false;
      card.classList.remove('flip');
      card.setAttribute('aria-pressed', 'true');
      const t = TERMS[order[idx]];
      card.setAttribute('aria-label', `Definition of ${t[0]}: ${t[1]}. Arrow right: knew it. Arrow left: didn't.`);
    }, motionOK() ? 110 : 0);
    knewB.disabled = didntB.disabled = false;
    const t = TERMS[order[idx]];
    readout.textContent = `${t[0]} — definition: ${t[1]}  (Arrow right: knew it · arrow left: didn't.)`;
  };
  const score = ok => {
    if (done) return;
    if (!flipped) { flip(); return; }   // arrows flip first, score on the next press
    sc1.set('fc.' + (order[idx] + 1), ok ? 'k' : 'd');
    ok ? sessK++ : sessD++;
    const marked = TERMS[order[idx]][0];
    if (idx >= order.length - 1) {
      done = true;
      pos.textContent = `${order.length} / ${order.length}`;
      front.textContent = 'Deck complete'; back.hidden = true; front.hidden = false; flipped = false;
      card.setAttribute('aria-label', 'Deck complete. Reshuffle to go again.');
      knewB.disabled = didntB.disabled = flipB.disabled = true;
      readout.textContent = `Deck complete — this pass: ${sessK} knew it, ${sessD} didn't. All time: ${knownAll()} of ${TERMS.length} marked known. Reshuffle to go again.`;
      return;
    }
    idx++;
    render();
    readout.textContent = `Marked "${marked}" as ${ok ? 'known' : 'needs work'}. ` + readout.textContent;
  };
  const shuffle = () => {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    idx = 0; sessK = 0; sessD = 0; done = false;
    render();
    readout.textContent = `Deck reshuffled — ${TERMS.length} cards in a new order.`;
    card.focus();
  };
  card.addEventListener('click', flip);
  card.addEventListener('keydown', e => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); score(true); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); score(false); }
  });
  flipB.addEventListener('click', flip);
  knewB.addEventListener('click', () => score(true));
  didntB.addEventListener('click', () => score(false));
  shufB.addEventListener('click', shuffle);
  render();
})();
