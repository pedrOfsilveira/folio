import * as THREE from 'three';
import { putBook } from './store.js';

const colors = { Honey: '#ffe894', Rose: '#ffb9c5', Mint: '#afe4c0', Sky: '#b9dcff' };
const clamp = (n, max) => Math.max(0, Math.min(max, n));

function size(note, aspect) {
  const w = Math.min(note.folded ? .14 : .39, (note.folded ? .15 : .44) / aspect);
  return [w, w * aspect * (note.folded ? .55 : .92)];
}
function place(reader, note, u, v) {
  const [w, h] = size(note, reader.ink.aspect);
  return { ...note, x: clamp(u, 1 - w), y: clamp(v, 1 - h) };
}

function sketch(ctx, paths) {
  ctx.strokeStyle = '#332d28';
  ctx.lineWidth = 3;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const path of paths) {
    if (!path.length) continue;
    ctx.beginPath();
    ctx.moveTo(path[0], path[1]);
    for (let i = 2; i < path.length; i += 2) ctx.lineTo(path[i], path[i+1]);
    ctx.stroke();
  }
}

function paint(ctx, note, width, height) {
  const [w, h] = size(note, width / height);
  ctx.save();
  ctx.translate(note.x * width, note.y * height);
  ctx.scale(w * width / 400, h * height / 368);
  const color = colors[note.color] || colors.Honey;
  ctx.shadowColor = '#251a1166';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0,0);
  ctx.lineTo(400,0);
  ctx.lineTo(400,316);
  ctx.lineTo(348,368);
  ctx.lineTo(0,368);
  ctx.closePath();
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#50360f12';
  ctx.fillRect(0,0,400,42);
  ctx.fillStyle = '#ffffffaa';
  ctx.beginPath();
  ctx.moveTo(348,368);
  ctx.lineTo(348,316);
  ctx.lineTo(400,316);
  ctx.fill();
  ctx.fillStyle = '#342a20';
  if (note.folded) {
    ctx.fillRect(90,130,205,24);
    ctx.fillRect(90,212,141,24);
  } else {
    ctx.font = '32px Georgia, serif';
    const lines = [];
    for (const paragraph of note.text.split('\n')) {
      let row = '';
      for (const char of paragraph) {
        if (ctx.measureText(row + char).width > 350) {
          const split = row.lastIndexOf(' ') + 1 || row.length;
          lines.push(row.slice(0, split));
          row = row.slice(split);
        }
        row += char;
      }
      lines.push(row);
    }
    const limit = note.paths.length ? 4 : 7;
    lines.slice(0, limit).forEach((line, i) => {
      if (i === limit - 1 && lines.length > limit) line = line.slice(0, -1) + '…';
      ctx.fillText(line, 21, 72 + i * 40, 351);
    });
    if (note.paths.length) {
      ctx.translate(20, note.text ? 207 : 100);
      ctx.scale(.9, .9);
      sketch(ctx, note.paths);
    }
  }
  ctx.restore();
}

// One transparent atlas for both faces, allocated only while the leaf is in use.
export function noteTexture(leaf, notes, front, back, aspect) {
  const visible = notes?.filter(n => n.page === front || n.page === back);
  if (!visible?.length) {
    leaf.noteMap?.dispose();
    leaf.noteMap = leaf.noteList = null;
    return null;
  }
  if (leaf.noteMap && leaf.noteList === notes && leaf.noteFront === front && leaf.noteBack === back) return leaf.noteMap;
  const c = leaf.noteMap?.image || document.createElement('canvas');
  const w = 768, h = Math.min(2048, Math.round(w / aspect));
  if (c.width !== w * 2 || c.height !== h) {
    c.width = w * 2;
    c.height = h;
  }
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  for (const note of visible) {
    ctx.save();
    if (note.page === back) ctx.translate(w, 0);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    paint(ctx, note, w, h);
    ctx.restore();
  }
  leaf.noteList = notes;
  leaf.noteFront = front;
  leaf.noteBack = back;
  leaf.noteMap ||= new THREE.CanvasTexture(c);
  leaf.noteMap.colorSpace = THREE.SRGBColorSpace;
  leaf.noteMap.needsUpdate = true;
  return leaf.noteMap;
}

export function armNote(r, on) {
  if (r.placingNote && !on) r.app.ui.hideToast();
  r.placingNote = on;
  document.getElementById('rb-note').setAttribute('aria-pressed', String(on));
  if (on) {
    if (r.tool) r.setTool(null);
    r.dropPicked();
    r.app.ui.toast('Tap the page to place a sticky note', 3500);
  }
}

function update(r, note, remove = false) {
  const meta = r.meta;
  const rest = (meta.stickies || []).filter(n => n.id !== note.id);
  meta.stickies = remove ? rest : [...rest, note];
  r.onInkChanged(note.page);
  putBook(meta).catch(() => r.app.ui.toast('Could not save sticky notes', 5000));
}

export function noteDown(r, hit) {
  if (!hit || r.tool) return false;
  if (r.placingNote) {
    armNote(r, false);
    const note = { id: crypto.randomUUID(), page: hit.page, text: '', paths: [], color: 'Honey' };
    const [w,h] = size(note, r.ink.aspect);
    r.gesture = { mode: 'note', fresh: true, note: place(r, note, hit.u - w/2, hit.v - h/2) };
    return true;
  }
  const note = r.meta.stickies?.findLast(n => {
    const [w,h] = size(n, r.ink.aspect);
    return n.page === hit.page && hit.u >= n.x && hit.u <= n.x+w && hit.v >= n.y && hit.v <= n.y+h;
  });
  if (!note) return false;
  r.gesture = { mode: 'note', note, dx: hit.u - note.x, dy: hit.v - note.y };
  return true;
}

export function moveNote(r, g, p) {
  if (g.fresh || (!g.moved && Math.hypot(p.x-p.x0, p.y-p.y0) < 5)) return;
  const hit = r.hitPage(p.x,p.y);
  if (hit?.page !== g.note.page) return;
  g.moved = place(r, g.note, hit.u - g.dx, hit.v - g.dy);
  r.notePreview = [...r.meta.stickies.filter(n => n.id !== g.note.id), g.moved];
  r.onInkChanged(hit.page);
}

export function finishNote(r, cancel) {
  const { note, fresh, moved } = r.gesture;
  r.gesture = null;
  r.notePreview = null;
  if (cancel) return r.onInkChanged(note.page);
  if (moved) return update(r, moved);
  edit(r, note, fresh);
}

function edit(r, note, fresh) {
  const dialog = document.createElement('dialog');
  dialog.id = 'sticky-editor';
  dialog.setAttribute('aria-label', 'Sticky note');
  dialog.innerHTML = `<form>
    <header><strong></strong><button type="button" id="sticky-cancel">Cancel</button></header>
    <textarea maxlength="500" aria-label="Note text" placeholder="Write a note…" autofocus></textarea>
    <canvas width="400" height="150" aria-label="Draw on your note"></canvas>
    <div class="sketch-bar"><span>Draw above</span><button type="button" id="sticky-undo">Undo stroke</button></div>
    <div class="sticky-colors">${Object.entries(colors).map(([name, color]) =>
      `<button type="button" aria-label="${name}" title="${name}" style="background:${color}"></button>`).join('')}
      <label><input type="checkbox"> Fold note</label></div>
    <footer><button type="button" id="sticky-delete">Delete</button><button id="sticky-save">Save note</button></footer>
  </form>`;
  document.body.append(dialog);
  const q = sel => dialog.querySelector(sel);
  const text = q('textarea'), fold = q('input'), canvas = q('canvas'), ctx = canvas.getContext('2d');
  q('strong').textContent = 'Sticky note · ' + r.pageName(note.page);
  text.value = note.text;
  fold.checked = !!note.folded;
  const paths = note.paths.slice();
  let color, pointer = null;
  const buttons = dialog.querySelectorAll('.sticky-colors button');
  function choose(name) {
    color = name;
    dialog.style.backgroundColor = colors[name];
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.title === name));
  }
  for (const b of buttons) b.onclick = () => choose(b.title);
  choose(note.color);
  function refresh() {
    ctx.clearRect(0,0,400,150);
    sketch(ctx, paths);
    q('#sticky-undo').disabled = !paths.length;
    q('#sticky-save').disabled = !text.value.trim() && !paths.length;
  }
  text.oninput = refresh;
  q('#sticky-undo').onclick = () => { paths.pop(); refresh(); };
  function point(e) {
    const box = canvas.getBoundingClientRect();
    const x = Math.round(clamp((e.clientX - box.left)/box.width, 1)*400);
    const y = Math.round(clamp((e.clientY - box.top)/box.height, 1)*150);
    return [x,y];
  }
  canvas.onpointerdown = e => {
    if (pointer !== null) return;
    canvas.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    const [x,y] = point(e);
    paths.push([x,y,x+.1,y]);
    refresh();
  };
  canvas.onpointermove = e => {
    if (pointer !== e.pointerId) return;
    paths.at(-1).push(...point(e));
    refresh();
  };
  canvas.onlostpointercapture = e => { if (pointer === e.pointerId) pointer = null; };
  q('#sticky-cancel').onclick = () => dialog.close();
  const del = q('#sticky-delete');
  del.hidden = fresh;
  del.onclick = () => {
    if (del.textContent === 'Delete') { del.textContent = 'Confirm delete'; return; }
    update(r, note, true);
    dialog.close();
  };
  q('form').onsubmit = e => {
    e.preventDefault();
    update(r, place(r, { ...note, paths, color, text: text.value.trim(), folded: fold.checked }, note.x, note.y));
    dialog.close();
  };
  dialog.onkeydown = e => {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') q('#sticky-save').click();
  };
  dialog.onclose = () => { dialog.remove(); r.app.ui.pokeChrome(); };
  refresh();
  dialog.showModal();
}
