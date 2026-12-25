// The moving parts of the combined page: the navy ground, the specialty tabs and the hero screen's story.

// ---- navy ground on the clinic day and the close (the kit's inverse ground) ----
document.getElementById('day').classList.add('ground-inverse');
document.querySelector('footer.closing').classList.add('ground-inverse');
const remeasure = () => dispatchEvent(new Event('resize'));   // scene.js measures its gap again
remeasure();
document.fonts?.ready.then(remeasure);

// ---- specialties: four tabs over one screen ----
const spec = document.querySelector('.spec');
const tabs = [...spec.querySelectorAll('[role="tab"]')];
const panels = tabs.map(t => document.getElementById(t.getAttribute('aria-controls')));
const pick = (i, moved) => tabs.forEach((t, k) => {
  t.setAttribute('aria-selected', String(k === i));
  t.tabIndex = k === i ? 0 : -1;
  panels[k].hidden = k !== i;
  panels[k].classList.toggle('is-in', k === i && moved);
});
tabs.forEach((t, i) => {
  t.addEventListener('click', () => pick(i, true));
  t.addEventListener('keydown', e => {
    const d = e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowRight' ? -1 : 0;   // right to left: the left arrow is next
    if (!d) return;
    e.preventDefault();
    const k = (i + d + tabs.length) % tabs.length;
    pick(k, true);
    tabs[k].focus();
  });
});
spec.classList.add('is-tabs');
pick(0, false);

// ---- the hero screen: it answers the three questions in turn, then the day moves on ----
// Each beat is [ms it stays, fn]. The state is drawn again at every beat, so nothing can drift.
const screen = document.querySelector('.hero__screen');
const $ = s => screen.querySelector(s);
const note = $('.hero__note');
const qs = Object.fromEntries([...document.querySelectorAll('[data-q]')].map(q => [q.dataset.q, q]));
const ar = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);
const money = new Intl.NumberFormat('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

const start = () => ({
  cash: 245.5, done: 4, coming: 6, remind: 3,
  wait: [
    { who: 'سارة المومني', what: 'فحص · د. عمر', min: 18 },
    { who: 'يوسف الكردي', what: 'تقويم · د. هبة', min: 6 },
  ],
  now: [
    { who: 'عمر القاسم', what: 'حشوة · د. هبة' },
    { who: 'ليلى حداد', what: 'تنظيف أسنان · د. عمر' },
  ],
  pay: [{ who: 'خالد الزعبي', what: 'فحص · د. عمر', due: 20 }],
  soon: [
    { at: '١١:٠٠', who: 'هاني بركات', what: 'تركيب تاج · د. عمر' },
    { at: '١١:٣٠', who: 'ريم الحسن', what: 'تنظيف أسنان · د. هبة' },
  ],
  docs: { 'د. هبة': 'مع عمر القاسم', 'د. عمر': 'مع ليلى حداد' },
});
const row = (p, extra, act) => `<div class="now__row${p.fresh ? ' is-new' : ''}"><div><b>${p.who}</b><small>${p.what}${extra}</small></div>${act}</div>`;
const draw = s => {
  const group = (cls, name, list, html) => list.length ? `<div class="now__group ${cls}"><small>${name} <span class="num">${ar(list.length)}</span></small>${list.map(html).join('')}</div>` : '';
  $('.now').innerHTML =
    group('is-wait', 'ينتظرون', s.wait, (p, i) => row(p, ` · <em>ينتظر <span class="num">${ar(p.min)}</span> د</em>`, `<span class="act${i ? '' : ' act--main'}">استدعاء</span>`)) +
    group('', 'عند الطبيب', s.now, p => row(p, '', '<span class="act">إنهاء الجلسة</span>')) +
    group('', 'للدفع', s.pay, p => row(p, '', `<span class="num amount">${ar(p.due)} د.أ</span><span class="act act--ink">تحصيل</span>`));
  $('.soon').innerHTML = `<div class="soon__tabs"><span>قادمون <span class="num">${ar(s.coming)}</span></span><span>تذكيرات للإرسال <span class="num">${ar(s.remind)}</span></span></div>` +
    s.soon.map(p => `<div class="now__row${p.fresh ? ' is-new' : ''}"><span class="num">${p.at}</span><div><b>${p.who}</b><small>${p.what}</small></div><span class="act">وصل</span></div>`).join('');
  const n = [s.coming, s.wait.length, s.now.length, s.done + s.pay.length];
  screen.querySelectorAll('.count b').forEach((b, i) => { b.textContent = ar(n[i]); });
  const sum = n.reduce((a, b) => a + b, 0), len = 2 * Math.PI * 26;
  $('.ring b').textContent = ar(sum);
  let at = 0;
  screen.querySelectorAll('.ring circle').forEach((c, i) => {
    const part = n[i] / sum * len;
    c.style.strokeDasharray = `${Math.max(0, part - 2)} ${len}`;
    c.style.strokeDashoffset = -at;
    at += part;
  });
  $('.docs').innerHTML = '<h4>الأطباء الآن</h4>' + Object.entries(s.docs).map(([d, w]) => `<p><b>${d}</b><span>${w}</span></p>`).join('');
  [s.wait, s.now, s.pay, s.soon].flat().forEach(p => { p.fresh = false; });
};
const cashAt = v => { $('.cash b').textContent = `${money.format(v)} د.أ`; };
let raf = 0;
const cashTo = (from, to) => {
  const t0 = performance.now();
  const step = t => {
    const p = Math.min(1, (t - t0) / 550);
    cashAt(from + (to - from) * (1 - (1 - p) ** 3));
    if (p < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
};
const spots = { wait: '.is-wait', now: '.docs', cash: '.till' };
// light one question and the place on the screen that answers it
const ask = k => {
  Object.entries(qs).forEach(([n, q]) => q.classList.toggle('is-on', n === k));
  ['.docs', '.till', '.now'].forEach(s => $(s).classList.remove('is-asked'));
  if (k) $(k === 'wait' ? '.now' : spots[k]).classList.add('is-asked');
};
// ---- the card beside the lists: what this step means, in figures ----
const chapters = [];
let now = 0;
const say = (title, body, cls = '') => {
  note.className = `hero__note is-in ${cls}`;
  note.innerHTML = `<header><b>${title}</b><span class="num">${ar(now + 1)}/${ar(chapters.length)}</span></header><div>${body}</div>`;
};
const line = (name, value, share) => `<p><span>${name}</span><b class="num">${value}</b>${share ? `<i style="--w:${share}%"></i>` : ''}</p>`;
const press = who => {
  const r = [...$('.now').querySelectorAll('.now__row')].find(x => x.querySelector('b').textContent === who);
  r?.querySelector('.act').classList.add('is-press');
};

// Each chapter: its beats [ms they stay, fn], and what it leaves behind for the next one (after).
let s = start();
const endVisit = () => {
  const p = s.now.shift();
  s.pay.unshift({ ...p, due: 35, fresh: true });
  s.docs['د. هبة'] = 'متاحة الآن';
};
const paid = () => { s.pay.shift(); s.done += 1; s.cash = 280.5; };
const booked = () => { s.coming += 1; s.soon.unshift({ at: '١٠:٤٥', who: 'مازن عودة', what: 'فحص · د. هبة', fresh: true }); };
chapters.push(
  { beats: [[2900, () => { ask('wait'); say('مريضان ينتظران', line('سارة المومني', '١٨ دقيقة', 90) + line('يوسف الكردي', '٦ دقائق', 30) + '<small>الأطول انتظارًا أولًا</small>'); }]] },
  { beats: [[2700, () => { ask('now'); say('كل طبيب ومن عنده', line('د. هبة', 'عمر القاسم') + line('د. عمر', 'ليلى حداد') + '<small>تعرف من يفرغ قبل أن تسأل</small>'); }]] },
  { beats: [[2900, () => { ask('cash'); say('٢٤٥٫٥٠ د.أ حتى الآن', line('نقدًا', '١٤٠٫٠٠', 57) + line('بطاقة', '٦٥٫٥٠', 27) + line('كليك', '٤٠٫٠٠', 16)); }]] },
  { after: () => { endVisit(); paid(); }, beats: [
    [500, () => { ask(null); say('انتهت جلسة عمر', '<small>الطبيب يضغط «إنهاء الجلسة»</small>'); press('عمر القاسم'); }],
    [1700, () => { endVisit(); draw(s); say('الفاتورة جاهزة', line('حشوة · عمر القاسم', '٣٥ د.أ') + '<small>وصلت الاستقبال دون ورق</small>'); }],
    [450, () => press('عمر القاسم')],
    [2300, () => { const from = s.cash; paid(); draw(s); ask('cash'); cashTo(from, s.cash); say('دُفعت ٣٥ د.أ نقدًا', line('صندوق اليوم', '٢٨٠٫٥٠ د.أ') + '<small>أُضيفت إلى الصندوق وحدها</small>'); }],
  ] },
  { after: () => { s.remind -= 1; }, beats: [
    [2300, () => { ask(null); s.remind -= 1; draw(s); say('تذكير بموعد الغد', '<q>مرحبًا نور، موعدك غدًا ١٠:٣٠ مع د. هبة. للتأكيد أو الإلغاء ردّي على هذه الرسالة.</q>', 'is-wa'); }],
    [2100, () => say('نور أكدت موعدها', '<q>مرحبًا نور، موعدك غدًا ١٠:٣٠ مع د. هبة. للتأكيد أو الإلغاء ردّي على هذه الرسالة.</q><q class="is-reply">أكيد، شكرًا</q>', 'is-wa')],
  ] },
  { after: booked, beats: [
    [3000, () => { ask(null); booked(); draw(s); say('حجز جديد دون مكالمة', line('مازن عودة', 'فحص') + line('اليوم ١٠:٤٥', 'د. هبة') + '<small>حجز بنفسه من صفحة العيادة</small>'); }],
  ] },
);

// ---- playing it: on its own while in view, by step on request, and it stops when asked ----
const story = document.querySelector('.story');
const steps = [...story.querySelectorAll('[data-chapter]')];
const pauseBtn = story.querySelector('.story__pause');
let timer = 0, beat = 0, playing = false, visible = false, paused = reduced.matches;
const mark = () => {
  steps.forEach((b, i) => {
    b.classList.toggle('is-done', i < now);
    b.classList.toggle('is-on', i === now);
    if (i === now) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
  steps[now].style.setProperty('--ms', `${chapters[now].beats.reduce((a, [ms]) => a + ms, 0)}ms`);
};
// stand at the start of chapter k, with everything before it already done
const open = k => {
  cancelAnimationFrame(raf);
  now = k; beat = 0; s = start();
  chapters.slice(0, k).forEach(c => c.after?.());
  s.now.concat(s.pay, s.soon).forEach(p => { p.fresh = false; });
  draw(s); cashAt(s.cash); ask(null); mark();
};
const tick = () => {
  const [ms, fn] = chapters[now].beats[beat++];
  fn();
  timer = setTimeout(() => {
    if (beat < chapters[now].beats.length) return tick();
    if (paused) return;                       // a step picked while paused plays to its end and stays
    open((now + 1) % chapters.length);
    tick();
  }, ms);
};
const sync = () => {
  const should = visible && !document.hidden && !paused;
  story.classList.toggle('is-paused', !should);
  if (should === playing) return;
  playing = should;
  clearTimeout(timer);
  if (should) { open(now); tick(); }
};
steps.forEach((b, i) => b.addEventListener('click', () => { clearTimeout(timer); open(i); tick(); }));
pauseBtn.addEventListener('click', () => {
  paused = !paused;
  pauseBtn.setAttribute('aria-label', paused ? 'تشغيل العرض' : 'إيقاف العرض');
  story.classList.toggle('is-stopped', paused);
  sync();
});
story.hidden = false;
if (paused) { story.classList.add('is-stopped'); pauseBtn.setAttribute('aria-label', 'تشغيل العرض'); }
open(0);
chapters[0].beats[0][1]();
new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }, { threshold: 0.2 }).observe(screen);
document.addEventListener('visibilitychange', sync);
