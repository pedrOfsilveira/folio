function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private storage */ }
}

export function readingTime(id) {
  const days = Object.values(read('folio.time.' + id));
  const seconds = Math.floor(days.reduce((sum, value) => sum + Number(value), 0) / 1000);
  const time = seconds < 60 ? seconds + ' sec' : Math.floor(seconds / 60) + ' min';
  return time + ' read · ' + days.length + (days.length === 1 ? ' day' : ' days');
}

// Count foreground reading only. Stop after two minutes without input.
export function startClock(app) {
  let active, last = performance.now(), input = last;
  function tick() {
    const now = performance.now();
    const id = app.reader?.phase === 'reading' && app.reader.meta.id;
    if (id && id === active && !document.hidden && now - input < 120000 && now - last < 10000) {
      const key = 'folio.time.' + id;
      const days = read(key);
      const day = new Date().toDateString();
      days[day] = (Number(days[day]) || 0) + Math.round(now - last);
      save(key, days);
    }
    active = id;
    last = now;
  }
  for (const type of ['keydown', 'pointerdown', 'wheel', 'touchmove']) {
    window.addEventListener(type, () => { input = performance.now(); }, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => { last = input = performance.now(); });
  window.addEventListener('pagehide', tick);
  setInterval(tick, 3000);
}
