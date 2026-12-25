// The clinic-day scene (section[data-scene]). Live where the whole step fits (360px wide and 640px tall on a
// phone, 660px tall on anything wider), without reduced motion; from 1024px wide the steps sit beside the screen, below that the step in hand sits under it.
// Live, the section is (100% + 85% per step + 45%) of a screen tall, its stage sticks, and the
// visitor's own scroll moves through the steps. Nothing runs on a timer, so a step can never be left
// half done: scroll back and it plays back. At rest every step stands with its screen (CSS).
const root = document.querySelector('[data-scene]');
if (root) {
  const steps = [...root.querySelectorAll('.scene__step')];
  const figs = steps.map(s => s.querySelector('.scene__visual'));
  const homes = figs.map(f => f.parentElement);
  const frame = root.querySelector('.scene__frame');
  const PER = 0.85; // a screen's share of scroll for each step (matches the CSS height)
  // measured on the small viewport (100svh), which stays put while a phone's address bar slides away
  const probe = document.createElement('i');
  probe.style.cssText = 'position:fixed;top:0;width:0;height:100svh;visibility:hidden;pointer-events:none';
  root.append(probe);
  const fits = () => innerWidth >= 360 && probe.offsetHeight >= (innerWidth < 640 ? 640 : 660);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  root.style.setProperty('--steps', String(steps.length));
  let live = false, on = -1, raf = 0;

  // the WhatsApp thread inside its step: the reminder at once, the reply, then "confirmed"
  const waStage = t => (t < 0.35 ? 1 : t < 0.6 ? 2 : 3);

  const update = () => {
    raf = 0;
    const n = steps.length;
    const pos = Math.max(0, -root.getBoundingClientRect().top) / (innerHeight * PER);
    const i = Math.min(n - 1, Math.floor(pos));
    const t = Math.min(1, pos - i);
    root.style.setProperty('--p', String(Math.min(1, pos / n)));   // the rail ends full inside the last hold
    if (i !== on) {
      on = i;
      steps.forEach((s, j) => s.classList.toggle('is-on', j === i));
      figs.forEach((f, j) => f.classList.toggle('is-on', j === i));
    }
    figs.forEach((f, j) => {
      if (!f.querySelector('.wa')) return;
      f.dataset.wa = String(j < i ? 3 : j > i ? 0 : i === n - 1 ? 3 : waStage(t));
    });
  };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };

  // the stage fills the screen while it holds, so it ends on empty space under its content; pull the next
  // section up by that much, so the gap after the scene matches the page's gap between sections
  const stage = root.querySelector('.scene__stage');
  const grid = root.querySelector('.scene__grid');
  const fitGap = () => {
    if (!live) { root.style.marginBottom = ''; return; }
    const empty = stage.getBoundingClientRect().bottom - grid.getBoundingClientRect().bottom;
    root.style.marginBottom = `${-Math.max(0, Math.round(empty))}px`;
  };

  const go = () => {
    if (live) return;
    live = true;
    figs.forEach(f => frame.append(f));
    frame.removeAttribute('aria-hidden');
    root.classList.add('is-live');
    on = -1;
    update();
    fitGap();
    addEventListener('scroll', onScroll, { passive: true });
  };
  const rest = () => {
    if (!live) return;
    live = false;
    removeEventListener('scroll', onScroll);
    root.classList.remove('is-live');
    frame.setAttribute('aria-hidden', 'true');
    figs.forEach((f, j) => { homes[j].append(f); f.classList.remove('is-on'); delete f.dataset.wa; });
    steps.forEach(s => s.classList.remove('is-on'));
    root.style.removeProperty('--p');
    fitGap();
  };
  const sync = () => (fits() && !reduced.matches ? go() : rest());
  reduced.addEventListener('change', sync);
  addEventListener('resize', () => { sync(); onScroll(); fitGap(); }, { passive: true });
  sync();
  document.fonts?.ready.then(fitGap);   // the words' final size changes the stage's content height
}
