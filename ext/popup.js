const DEFAULTS = {
  enabled: true,
  engine: 'full',
  mode: 'depth',
  depth: 20,
  seconds: 2,
  multipv: 3,
  side: 'auto',
  evalBar: true,
  panel: true,
  grade: true,
  threat: false,
  followup: true,
  highlight: true,
  myTurnOnly: false,
  reveal: 'always'
};
const $ = (id) => document.getElementById(id);
const save = (obj) => chrome.storage.sync.set(obj);
const TOGGLES = ['enabled', 'evalBar', 'panel', 'grade', 'threat', 'followup', 'highlight', 'myTurnOnly'];

function setSeg(id, value) {
  for (const b of $(id).querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === value);
}

function showReveal(v) {
  $('revealHint').textContent = v === 'hint' ? 'Hidden until you press H on the page' : 'Arrows appear right away';
}

function showMode(mode) {
  $('depthBox').classList.toggle('hidden', mode !== 'depth');
  $('timeBox').classList.toggle('hidden', mode !== 'time');
}

function showEngineHint(engine) {
  const cores = navigator.hardwareConcurrency || 4;
  $('engineHint').textContent =
    engine === 'full'
      ? `Full NNUE · ${Math.max(1, Math.min(cores - 1, 16))} thread${Math.max(1, Math.min(cores - 1, 16)) === 1 ? '' : 's'}`
      : 'Lite NNUE · 1 thread, saves battery';
}

chrome.storage.sync.get(DEFAULTS, (s) => {
  for (const k of TOGGLES) $(k).checked = !!s[k];
  setSeg('engineSeg', s.engine);
  setSeg('modeSeg', s.mode);
  showMode(s.mode);
  showEngineHint(s.engine);
  $('depth').value = s.depth;
  $('depthVal').textContent = s.depth;
  $('seconds').value = s.seconds;
  $('secondsVal').textContent = s.seconds + 's';
  $('multipv').value = String(s.multipv);
  $('side').value = s.side;
  setSeg('revealSeg', s.reveal);
  showReveal(s.reveal);
});

for (const k of TOGGLES) $(k).addEventListener('change', (e) => save({ [k]: e.target.checked }));

$('engineSeg').addEventListener('click', (e) => {
  const v = e.target.dataset && e.target.dataset.v;
  if (!v) return;
  setSeg('engineSeg', v);
  showEngineHint(v);
  save({ engine: v });
});
$('modeSeg').addEventListener('click', (e) => {
  const v = e.target.dataset && e.target.dataset.v;
  if (!v) return;
  setSeg('modeSeg', v);
  showMode(v);
  save({ mode: v });
});

$('depth').addEventListener('input', (e) => ($('depthVal').textContent = e.target.value));
$('depth').addEventListener('change', (e) => save({ depth: +e.target.value }));
$('seconds').addEventListener('input', (e) => ($('secondsVal').textContent = e.target.value + 's'));
$('seconds').addEventListener('change', (e) => save({ seconds: +e.target.value }));
$('multipv').addEventListener('change', (e) => save({ multipv: +e.target.value }));
$('side').addEventListener('change', (e) => save({ side: e.target.value }));
$('revealSeg').addEventListener('click', (e) => {
  const v = e.target.dataset && e.target.dataset.v;
  if (!v) return;
  setSeg('revealSeg', v);
  showReveal(v);
  save({ reveal: v });
});
