'use strict';
const $ = s => document.querySelector(s);
const KEY = 'zhanna-novel-v2';
const POS = { left:{1:500,2:500,3:370}, center:{1:960,2:960,3:960}, right:{1:1420,2:1420,3:1550} };

// ——— Хранилище (если браузер запретит LocalStorage, игра всё равно работает) ———
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(KEY + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); return true; } catch { return false; } }
};
const settings = Object.assign({ music:.6, sfx:.8, speed:35, skipAll:false, voice:true, voiceVol:1, voiceRate:1, voices:{}, lamps:true }, store.get('settings', {}));
const seen = new Set(store.get('seen', []));

let idx = 0, history = [], playing = false, typing = null, full = '', cardTimer = 0, autoTimer = 0;
let skipping = false, auto = false, cur = {}, speaking = false, warned = false, flags = {};
const BASE = { bg:'cg_desk', mood:'warm', show:[], music:'calm', amb:null, zoom:null, lamps:false, desk:false, graffiti:false, lit:false };
const ITEMS = { light:'Фонарик', paper:'Листок', drive:'Флешка', mop:'Швабра' };
const indexOf = label => STORY.findIndex(x => x.label === label);
const test = c => c[0] === '!' ? !flags[c.slice(1)] : !!flags[c];
const interactive = n => !!(n.choice || n.spot || n.pick || n.beam);
const musicLevel = () => settings.music * (speaking ? .35 : 1);   // музыка приглушается под голос

// ——— Звук ———
const audio = { music:null, amb:null, name:null, ambName:null };
function fade(a, to, done) {
  clearInterval(a.fader);
  const from = a.volume; let k = 0;
  a.fader = setInterval(() => {
    k = Math.min(1, k + .05);
    a.volume = Math.max(0, Math.min(1, from + (to - from) * k));
    if (k === 1) { clearInterval(a.fader); done && done(); }
  }, 60);
}
function loop(slot, key, name, file, vol) {
  if (audio[key] === name) return;
  audio[key] = name;
  const old = audio[slot];
  if (old) fade(old, 0, () => old.pause());
  audio[slot] = null;
  if (!name) return;
  const a = new Audio(file); a.loop = true; a.volume = 0;
  a.play().catch(() => {});
  audio[slot] = a; fade(a, vol);
}
const music = n => loop('music', 'name', n, `assets/music/${n}.mp3`, musicLevel());
const ambient = n => loop('amb', 'ambName', n, `assets/sounds/${n}.mp3`, settings.sfx * .35);
function sfx(n) {
  const a = new Audio(`assets/sounds/${n}.mp3`); a.volume = settings.sfx; a.play().catch(() => {});
}

// ——— Озвучка ———
function duck(on) {
  if (speaking === on) return;
  speaking = on;
  if (audio.music) fade(audio.music, musicLevel());
}
let record = null;   // своя запись реплики из assets/voice/
function hush() {
  if (record) { record.onended = record.onerror = null; record.pause(); record = null; }
  Voice.stop(); duck(false);
}
// Ищем файл с номером реплики; если записи нет, читает голос браузера
function playRecord(i, fallback, types = ['m4a', 'mp3', 'wav']) {
  if (!types.length) return fallback();
  const a = new Audio(`assets/voice/${String(i + 1).padStart(3, '0')}.${types[0]}`);
  record = a; a.volume = settings.voiceVol;
  const next = () => { if (record !== a) return; a.onerror = null; record = null; playRecord(i, fallback, types.slice(1)); };
  a.onerror = next;
  a.onended = () => { if (record !== a) return; record = null; voiceDone(); };
  a.play().catch(next);
}
function voiceDone() {
  duck(false);
  if (auto && !typing) { clearTimeout(autoTimer); autoTimer = setTimeout(advance, 700); }
}
function say(n) {
  hush();
  if (!settings.voice || skipping) return;
  duck(true);
  playRecord(STORY.indexOf(n), () => speakLine(n));
}
function speakLine(n) {
  if (!Voice.supported) return duck(false);
  if (!warned && !Voice.list().length) { warned = true; toast('Русский голос не найден — см. «Настройки»'); }
  const role = n.w === 'think' ? 'alexey' : n.w || 'narrator';
  Voice.speak(n.t, role, n.tone || (n.w === 'think' ? 'think' : null),
    { volume:settings.voiceVol, rate:settings.voiceRate, chosen:settings.voices[role] },
    voiceDone);
}
function markVoice() { $('#btnVoice').classList.toggle('active', settings.voice); }
function toggleVoice() {
  settings.voice = !settings.voice; store.set('settings', settings); markVoice();
  if (!settings.voice) { hush(); if (auto && !typing) autoTimer = setTimeout(advance, 900); }
  else if (playing && !interactive(STORY[idx])) say(STORY[idx]);
}

// ——— Куда идти дальше: переходы, условия и служебные прыжки ———
function nextIndex(i) {
  const from = STORY[i];
  let j = from.goto ? indexOf(from.goto) : i + 1;
  while (j < STORY.length) {
    const n = STORY[j];
    if (n.jump) j = indexOf(n.goto);
    else if (n.if && !test(n.if)) j++;
    else break;
  }
  return j;
}

function setBackground(name, zoom) {
  const box = $('#bgs');
  let el = box.lastElementChild;
  if (!el || el.dataset.name !== name) {
    el = document.createElement('div');
    el.className = 'bg'; el.dataset.name = name;
    el.style.backgroundImage = `url(assets/backgrounds/${name}.jpg)`;
    box.append(el);
    void el.offsetWidth; el.classList.add('on');
    while (box.children.length > 2) box.firstElementChild.remove();
  }
  if (el.dataset.zoom !== String(zoom)) {
    el.dataset.zoom = String(zoom);
    el.className = 'bg on' + (zoom ? ' z-' + zoom : '');
  }
}

function setSprites(list, speaker) {
  const box = $('#sprites');
  const who = speaker === 'think' ? 'alexey' : speaker;
  const cast = list.map(([id, pos]) => {
    let [name, pose] = id.split(':');
    if (name === 'liza' && pose === 'norm' && flags.hit) pose = 'hold';
    return { name, pose, pos };
  });
  const names = cast.map(x => x.name);
  [...box.children].forEach(el => {
    if (!names.includes(el.dataset.name) && !el.dataset.gone) {
      el.dataset.gone = 1; el.classList.remove('on'); setTimeout(() => el.remove(), 700);
    }
  });
  for (const { name, pose, pos } of cast) {
    let el = box.querySelector(`[data-name="${name}"]:not([data-gone])`);
    const fresh = !el;
    if (fresh) {
      el = document.createElement('div'); el.className = 'sprite'; el.dataset.name = name;
      el.innerHTML = '<img alt="">';
      box.append(el);
    }
    const img = el.querySelector('img'), src = `assets/characters/${name}_${pose}.png`;
    if (img.getAttribute('src') !== src) {
      img.setAttribute('src', src);
      if (!fresh) img.animate([{ opacity:.25 }, { opacity:1 }], 260);
    }
    el.style.left = POS[pos][list.length] + 'px';
    if (fresh) void el.offsetWidth;
    el.classList.add('on');
    el.classList.toggle('dim', !!who && names.includes(who) && who !== name);
  }
}

// ——— Визуальные эффекты ———
function restartClass(el, c) { el.classList.remove(c); void el.offsetWidth; el.classList.add(c); setTimeout(() => el.classList.remove(c), 7000); }
function add(cls, style = '', html = '') {
  const e = document.createElement('div'); e.className = cls; e.style.cssText = style; e.innerHTML = html;
  $('#effects').append(e); return e;
}
function effect(name) {
  $('#effects').innerHTML = '';
  $('#world').classList.remove('shake', 'heat', 'wake', 'dizzy');
  if (!name) return;
  if (name === 'shake') restartClass($('#world'), 'shake');
  if (name === 'heat' || name === 'wake' || name === 'dizzy') restartClass($('#world'), name);
  if (name === 'aim') add('aim', '', '<i></i>');
  if (name === 'eyes' || name === 'roar') add('eyes', '', '<i></i><i></i>');
  if (name === 'roar') { add('roar', '', 'ЕСТЬ ЧЁ ПОХАВАТЬ?!'); restartClass($('#world'), 'shake'); }
  if (name === 'bonk') { add('bonk', '', '<b>БОНК</b><i>★</i><i>★</i><i>★</i>'); restartClass($('#world'), 'shake'); }
  if (name.startsWith('got:')) notify(name.slice(4));
  if (name === 'stink' || name === 'poison') for (let i = 0; i < (name === 'poison' ? 7 : 2); i++)
    add('cloud', `left:${name === 'poison' ? i * 260 - 300 : 700 + i * 300}px;top:${180 + (i % 3) * 170}px;animation-delay:${i * .18}s`);
  if (name === 'poison') restartClass($('#world'), 'shake');
  if (name === 'money') for (let i = 0; i < 40; i++)
    add('cash', `left:${Math.random() * 1860}px;animation-delay:${Math.random() * 2}s`, '$');
  if (name === 'blackout') $('#flash').animate([{opacity:1, background:'#000'}, {opacity:0, background:'#000'}], 1600);
  if (name === 'phone') add('phone', '', '<b>Brawl Stars</b><span>Друзья в сети: 0</span><span>Поиск игроков…</span>');
  if (name === 'phone2031') add('phone die', '', '<b>06:00</b><span>14 июля 2031 года</span><span>Заряд: 1%</span>');
}

function showCard(card) {
  const el = $('#card');
  clearTimeout(cardTimer);
  if (!card) { el.classList.remove('on'); return; }
  el.querySelector('b').textContent = card[0];
  el.querySelector('span').textContent = card[1];
  el.classList.add('on');
  cardTimer = setTimeout(closeCard, skipping ? 150 : 2600);
}
function closeCard() { clearTimeout(cardTimer); $('#card').classList.remove('on'); say(STORY[idx]); type(); }

// ——— Предметы ———
let noteTimer;
function notify(item) {
  const el = $('#notify');
  el.innerHTML = `<svg><use href="#i-${item}"/></svg><span><small>Получено</small><b>${ITEMS[item]}</b></span>`;
  el.classList.add('on'); sfx('pickup');
  clearTimeout(noteTimer); noteTimer = setTimeout(() => el.classList.remove('on'), 3200);
}
function showBag() {
  $('#bag').innerHTML = Object.keys(ITEMS).filter(k => flags[k])
    .map(k => `<span title="${ITEMS[k]}"><svg><use href="#i-${k}"/></svg></span>`).join('');
}
function take(item) {
  const first = !flags.took;
  flags[item] = true; flags.took = true;
  if (first && item !== 'paper') { flags.paper_gone = flags.gone_now = true; flew = true; sfx('whoosh'); }
  notify(item); showBag();
  render(indexOf('r_' + item));
}
let flew = false;
function setDesk(n) {
  $('#desk').classList.toggle('on', !!cur.desk);
  $('#desk').classList.toggle('picking', !!n.pick);
  for (const b of $('#desk').querySelectorAll('button')) {
    const k = b.dataset.item, gone = !!(flags[k] || (k === 'paper' && flags.paper_gone));
    b.classList.toggle('flyaway', k === 'paper' && flew);
    b.classList.toggle('gone', gone && !(k === 'paper' && flew));
    b.disabled = !n.pick || gone;
  }
  flew = false;
}

// ——— Луч фонарика ———
let beamOn = false, beamTimer = null;
const TARGET = { x:960, y:290 };
function setBeam(n) {
  const el = $('#beam');
  clearTimeout(beamTimer); beamTimer = null; beamOn = !!n.beam;
  el.classList.toggle('on', !!n.beam || cur.lit);
  el.classList.toggle('aiming', !!n.beam);
  el.style.setProperty('--x', (n.beam ? 420 : TARGET.x) + 'px');
  el.style.setProperty('--y', (n.beam ? 620 : TARGET.y) + 'px');
}
function moveBeam(e) {
  if (!beamOn || modalOpen()) return;
  const r = $('#stage').getBoundingClientRect(), k = 1920 / r.width;
  const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
  $('#beam').style.setProperty('--x', x + 'px'); $('#beam').style.setProperty('--y', y + 'px');
  const near = Math.hypot(x - TARGET.x, y - TARGET.y) < 220;
  if (near && !beamTimer) beamTimer = setTimeout(found, 800);
  if (!near) { clearTimeout(beamTimer); beamTimer = null; }
}
function found() {
  if (!beamOn || !playing || modalOpen()) { beamTimer = null; return; }
  beamOn = false; render(nextIndex(idx));
}

// ——— Мигающие лампы ———
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
let lampTimer;
function lamps() {
  const el = $('#lamps');
  const active = playing && cur.lamps && !cur.lit && !beamOn && settings.lamps && !calmMotion.matches && !modalOpen() && !skipping;
  if (active) {
    const long = Math.random() < .14, deep = long ? .72 : .25 + Math.random() * .35;
    el.animate(long
      ? [{ opacity:0 }, { opacity:deep, offset:.08 }, { opacity:deep, offset:.75 }, { opacity:0 }]
      : [{ opacity:0 }, { opacity:deep, offset:.2 }, { opacity:.05, offset:.55 }, { opacity:deep * .7, offset:.7 }, { opacity:0 }],
      long ? 900 : 420);
    if (Math.random() < .45) sfx('buzz');
  }
  lampTimer = setTimeout(lamps, 900 + Math.random() * 3200);
}

// ——— Обложка меню меняется по ходу истории ———
function setArt(name) {
  if (name) store.set('art', name);
  const art = store.get('art', 'play');
  $('#menu').dataset.art = art;
}

// ——— Диалоги ———
function render(i, { silent = false, restore = null } = {}) {
  idx = i;
  hush();
  clearTimeout(autoTimer); clearInterval(typing); typing = null;
  const n = STORY[i];
  if (restore) { cur = { ...BASE, ...restore.st }; flags = { ...restore.flags }; }
  else {
    if (n.bg && n.bg !== cur.bg) cur.zoom = null;
    for (const p in BASE) if (n[p] !== undefined) cur[p] = n[p];
  }
  if (n.pick) flags.gone_now = false;
  if (n.art) setArt(n.art);
  $('#game').dataset.mood = cur.mood;
  setBackground(cur.bg, cur.zoom);
  setSprites(cur.desk || n.intro ? [] : cur.show, n.w);
  music(cur.music); ambient(cur.amb);
  setDesk(n); setBeam(n); showBag();
  $('#graffiti').classList.toggle('on', cur.graffiti);
  $('#choices').innerHTML = '';
  $('#intro').classList.toggle('on', !!n.intro);
  $('#sprites').classList.toggle('away', !!(n.choice || n.spot));
  $('#textbox').classList.toggle('hidden', interactive(n) || !!n.intro);

  if (interactive(n)) {
    effect(null); showCard(null); stopModes();
    showActions(n);
    autosave(); return;
  }

  const who = n.w ? NAMES[n.w] : null;
  $('#speaker').textContent = who ? who[0] : '';
  $('#speaker').style.color = who ? who[1] : '';
  $('#textbox').classList.toggle('narr', !who || n.w === 'think');
  full = n.w && n.w !== 'think' ? `— ${n.t}` : n.t;
  $('#text').textContent = '';
  $('#textbox').classList.remove('done');
  effect(skipping ? null : n.fx);
  if (n.sfx && !skipping) sfx(n.sfx);
  if (!silent) history.push([who ? who[0] : n.intro ? n.intro.name : '', n.t, who ? who[1] : '#ffc861']);
  if (n.intro) {
    const [name, pose] = n.intro.who.split(':');
    $('#intro img').src = `assets/characters/${name}_${pose}.png`;
    $('#intro').dataset.who = name;
    $('#intro b').textContent = n.intro.name;
    $('#intro em').textContent = n.intro.sub;
    $('#intro p').textContent = n.t;
  }
  autosave();
  showCard(n.card);
  if (!n.card) { say(n); n.intro ? finish() : type(); }
}

function button(label, action, cls = '') {
  const b = document.createElement('button');
  b.textContent = label; b.className = cls;
  b.onclick = e => { e.stopPropagation(); sfx('click'); action(); };
  $('#choices').append(b);
}
function heading(text) { const h = document.createElement('h4'); h.textContent = text; $('#choices').append(h); }
function showActions(n) {
  $('#choices').className = n.choice ? '' : 'low';
  if (n.choice) {
    heading(n.choice);
    for (const [label, target, set, need] of n.options) {
      if (need && !flags[need]) continue;
      button(label, () => {
        history.push(['Выбор', label, '#ffc861']);
        if (set) flags[set] = true;
        render(indexOf(target));
      });
    }
  } else if (n.spot) {
    heading(n.spot);
    button('Парта Артемия', () => render(indexOf('desk_open')), 'hot');
    button('Выйти из кабинета', () => render(indexOf('corridor')), 'leave');
  } else if (n.pick) {
    const left = ['light', 'paper', 'drive'].filter(k => !flags[k] && !(k === 'paper' && flags.paper_gone));
    heading(left.length ? n.pick : 'Больше здесь брать нечего');
    button('Отойти от парты', () => render(indexOf(flags.took ? 'corridor' : 'refuse')), 'leave');
  } else if (n.beam) {
    heading(n.beam);
    button('Навести луч на шорох', found, 'leave');
  }
}

function type() {
  clearInterval(typing);
  if (skipping || settings.speed >= 100) return finish();
  let k = 0;
  typing = setInterval(() => {
    $('#text').textContent = full.slice(0, ++k);
    if (k >= full.length) finish();
  }, Math.max(8, 70 - settings.speed * .65));
}
function finish() {
  clearInterval(typing); typing = null;
  $('#text').textContent = full;
  $('#textbox').classList.add('done');
  const wasSeen = seen.has(idx);
  seen.add(idx); store.set('seen', [...seen]);
  if (skipping) {
    if (!settings.skipAll && !wasSeen) { stopModes(); toast('Дальше новый текст'); return; }
    autoTimer = setTimeout(advance, 110);
  } else if (auto && !speaking) autoTimer = setTimeout(advance, settings.voice && Voice.list().length ? 900 : 1500 + full.length * 35);
}

function advance() {
  if (!playing || modalOpen() || interactive(STORY[idx])) return;
  if ($('#card').classList.contains('on')) return closeCard();
  if (typing) return finish();
  const i = nextIndex(idx);
  if (i >= STORY.length) return ending();
  render(i);
}

function stopModes() { skipping = auto = false; clearTimeout(autoTimer); markModes(); }
function markModes() { $('#btnSkip').classList.toggle('active', skipping); $('#btnAuto').classList.toggle('active', auto); }
function toggleSkip() {
  const on = !skipping; stopModes();
  if (on) hush();
  if (!on || interactive(STORY[idx])) return;
  const j = nextIndex(idx);
  if (!settings.skipAll && !seen.has(j) && STORY[j] && !interactive(STORY[j])) return toast('Следующий текст ещё не прочитан');
  skipping = true; markModes(); advance();
}
function toggleAuto() {
  const on = !auto; stopModes(); auto = on; markModes();
  if (on && !typing && !speaking) autoTimer = setTimeout(advance, 900);
}

// ——— Сохранения ———
const snapshot = () => ({ i:idx, st:{ ...cur }, flags:{ ...flags }, history:history.slice(-200), time:Date.now() });
function autosave() { store.set('auto', snapshot()); }
function latest() {
  return [store.get('auto'), ...store.get('slots', [])].filter(Boolean).sort((a, b) => b.time - a.time)[0];
}
function loadSave(d) {
  closeModal(); enterGame();
  history = [...d.history];
  $('#bgs').innerHTML = ''; $('#sprites').innerHTML = '';
  render(Math.min(d.i, STORY.length - 1), { silent:true, restore:d });
}

// ——— Экраны ———
function enterGame() {
  playing = true; stopModes();
  $('#menu').classList.add('hidden'); $('#end').classList.add('hidden');
}
function newGame() {
  closeModal(); enterGame(); history = []; flags = {}; cur = { ...BASE }; setArt('play');
  $('#bgs').innerHTML = ''; $('#sprites').innerHTML = '';
  render(0);
}
function toMenu() {
  playing = false; stopModes(); closeModal(); hush();
  clearInterval(typing); typing = null; showCard(null); effect(null); setArt(); beamOn = false;
  $('#notify').classList.remove('on');
  $('#end').classList.add('hidden'); $('#menu').classList.remove('hidden');
  $('#btnContinue').disabled = !latest();
  ambient(null); music('calm');
}
function ending() {
  playing = false; stopModes(); hush(); ambient(null); music('dark');
  $('#end').classList.remove('hidden');
}

const modalOpen = () => !$('#modal').classList.contains('hidden');
function openModal(title) {
  stopModes(); hush();
  $('#modalTitle').textContent = title; $('#modalBody').innerHTML = '';
  $('#modal').classList.remove('hidden');
  return $('#modalBody');
}
function closeModal() {
  if (!modalOpen()) return;
  $('#modal').classList.add('hidden'); hush();
}

function showHistory() {
  const b = openModal('История диалогов');
  for (const [who, text, color] of history) {
    const p = document.createElement('p'); p.className = 'line';
    if (who) { const n = document.createElement('b'); n.textContent = who; n.style.color = color; p.append(n); }
    p.append(text); b.append(p);
  }
  b.scrollTop = b.scrollHeight;
}

function showSlots(mode) {
  const b = openModal(mode === 'save' ? 'Сохранить игру' : 'Загрузить игру');
  const grid = document.createElement('div'); grid.className = 'slots'; b.append(grid);
  const slots = store.get('slots', []);
  const items = [0,1,2,3,4,5].map(k => ({ k, d:slots[k], name:`Ячейка ${k + 1}` }));
  if (mode === 'load') items.unshift({ d:store.get('auto'), name:'Автосохранение' });
  for (const { k, d, name } of items) {
    const el = document.createElement('button'); el.className = 'slot';
    const label = document.createElement('span');
    if (d) {
      el.style.backgroundImage = `url(assets/backgrounds/${d.st.bg}.jpg)`;
      const n = STORY[d.i], line = n.t || n.choice || n.pick || n.spot || n.beam;
      label.textContent = `${name} · ${new Date(d.time).toLocaleString('ru-RU')} — ${line.slice(0, 60)}…`;
    } else label.textContent = `${name} · пусто`;
    el.append(label);
    el.disabled = mode === 'load' && !d;
    el.onclick = () => {
      if (mode === 'load') return loadSave(d);
      slots[k] = snapshot();
      const ok = store.set('slots', slots);
      showSlots('save'); toast(ok ? 'Игра сохранена' : 'Браузер не разрешил сохранение');
    };
    grid.append(el);
  }
}

function showSettings() {
  const b = openModal('Настройки');
  const rows = [['music','Музыка',0,1,.01],['sfx','Звуки',0,1,.01],['speed','Скорость текста',0,100,1]];
  for (const [key, name, min, max, step] of rows) {
    const r = document.createElement('label'); r.className = 'row';
    r.innerHTML = `<span>${name}</span><input type="range" id="s-${key}" min="${min}" max="${max}" step="${step}"><output></output>`;
    const input = r.querySelector('input'), out = r.querySelector('output');
    const shown = () => out.textContent = Math.round(settings[key] / max * 100) + '%';
    input.value = settings[key]; shown();
    input.oninput = () => {
      settings[key] = +input.value; shown(); store.set('settings', settings);
      if (audio.music) { clearInterval(audio.music.fader); audio.music.volume = musicLevel(); }
      if (audio.amb) { clearInterval(audio.amb.fader); audio.amb.volume = settings.sfx * .35; }
    };
    b.append(r);
  }
  const c = document.createElement('label'); c.className = 'row';
  c.innerHTML = '<span>Пропускать всё</span><span><input type="checkbox" id="s-skipAll"> включая непрочитанное</span>';
  const box = c.querySelector('input'); box.checked = settings.skipAll;
  box.onchange = () => { settings.skipAll = box.checked; store.set('settings', settings); };
  b.append(c);
  const l = document.createElement('label'); l.className = 'row';
  l.innerHTML = '<span>Мигание ламп</span><span><input type="checkbox" id="s-lamps"> включено</span>';
  l.querySelector('input').checked = settings.lamps;
  l.querySelector('input').onchange = e => { settings.lamps = e.target.checked; store.set('settings', settings); };
  b.append(l);
  voiceSettings(b);
}

function voiceSettings(b) {
  const head = document.createElement('h4'); head.textContent = 'Озвучка'; b.append(head);
  const save = () => store.set('settings', settings);
  const on = document.createElement('label'); on.className = 'row';
  on.innerHTML = '<span>Читать вслух</span><span><input type="checkbox" id="s-voice"> включено</span>';
  on.querySelector('input').checked = settings.voice;
  on.querySelector('input').onchange = e => { settings.voice = e.target.checked; save(); markVoice(); if (!settings.voice) hush(); };
  b.append(on);
  for (const [key, name, min, max] of [['voiceVol','Громкость голоса',0,1], ['voiceRate','Темп речи',.6,1.5]]) {
    const r = document.createElement('label'); r.className = 'row';
    r.innerHTML = `<span>${name}</span><input type="range" id="s-${key}" min="${min}" max="${max}" step="0.05"><output></output>`;
    const input = r.querySelector('input'), out = r.querySelector('output');
    const shown = () => out.textContent = Math.round(settings[key] * 100) + '%';
    input.value = settings[key]; shown();
    input.oninput = () => { settings[key] = +input.value; shown(); save(); };
    b.append(r);
  }
  const list = Voice.list();
  if (!list.length) {
    const p = document.createElement('p'); p.className = 'line';
    p.textContent = 'Русский голос не найден. На Mac: Системные настройки → Универсальный доступ → Устный контент (или «Чтение и озвучивание») → Системный голос → Управлять голосами → Русский. Скачайте «Милена» и «Юрий» и перезапустите браузер.';
    b.append(p);
  }
  for (const [role, c] of Object.entries(Voice.CAST)) {
    const r = document.createElement('div'); r.className = 'row';
    const label = document.createElement('span'); label.textContent = c.name;
    const sel = document.createElement('select'); sel.id = 'v-' + role; sel.setAttribute('aria-label', 'Голос: ' + c.name);
    sel.add(new Option('Подобрать автоматически', ''));
    for (const v of list) sel.add(new Option(v.name, v.voiceURI));
    sel.value = settings.voices[role] || '';
    sel.onchange = () => { settings.voices[role] = sel.value; save(); };
    const test = document.createElement('button'); test.textContent = '▶'; test.title = 'Прослушать';
    test.onclick = () => Voice.speak(c.sample, role, null, { volume:settings.voiceVol, rate:settings.voiceRate, chosen:settings.voices[role] });
    r.append(label, sel, test); b.append(r);
  }
}

function confirmBox(title, yes, action) {
  const b = openModal(title);
  const btn = document.createElement('button'); btn.className = 'big'; btn.textContent = yes; btn.onclick = action;
  b.append(btn);
}

function fullscreen() {
  const d = document, el = d.documentElement;
  if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
  else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
}

let toastTimer;
function toast(t) {
  const el = $('#toast'); el.textContent = t; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 1800);
}

// ——— Управление ———
const ACTIONS = {
  voice:toggleVoice, start:newGame, continue:() => { const d = latest(); d && loadSave(d); }, next:() => { stopModes(); advance(); },
  history:showHistory, skip:toggleSkip, auto:toggleAuto, save:() => showSlots('save'), load:() => showSlots('load'),
  settings:showSettings, full:fullscreen, close:closeModal, menu:toMenu,
  restart:() => playing ? confirmBox('Начать главу заново?', 'Да, начать заново', newGame) : newGame()
};
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) { e.stopPropagation(); b.blur(); sfx('click'); ACTIONS[b.dataset.act](); return; }
  if (e.target.closest('#textbox, #world, #card, #intro')) { if (skipping) stopModes(); else advance(); }
});
document.addEventListener('keydown', e => {
  if (!$('#splash').classList.contains('hidden')) return $('#splash').click();
  if (e.code === 'Escape') return modalOpen() ? closeModal() : playing && showSettings();
  if (e.code === 'KeyF' && !e.metaKey && !e.ctrlKey) return fullscreen();
  if (modalOpen() || !playing || e.repeat) return;
  if ((e.code === 'Space' || e.code === 'Enter') && !e.target.closest('button')) { e.preventDefault(); ACTIONS.next(); }
  if (e.code === 'KeyH') showHistory();
  if (e.code === 'KeyS') toggleSkip();
});
$('#splash').onclick = e => { e.stopPropagation(); $('#splash').classList.add('hidden'); music('calm'); };

function resize() {
  const k = Math.min(innerWidth / 1920, innerHeight / 1080);
  $('#stage').style.transform = `translate(-50%,-50%) scale(${k})`;
}
addEventListener('resize', resize); resize();

// ——— Пылинки: золотые днём, серые после скачка, зелёные у яда ———
const ctx = $('#particles').getContext('2d');
const dust = Array.from({ length:110 }, () => ({ x:Math.random() * 1920, y:Math.random() * 1080, r:Math.random() * 2.6 + .6, p:Math.random() * 7 }));
const COLORS = { warm:'255,225,150', heat:'255,230,190', cold:'170,200,205', toxic:'140,255,120', interrogate:'230,225,200', memory:'255,240,210', sleep:'150,160,190' };
(function tick(t) {
  ctx.clearRect(0, 0, 1920, 1080);
  const c = COLORS[cur.mood] || COLORS.warm;
  for (const d of dust) {
    d.y += (cur.mood === 'toxic' ? -.6 : .18) * d.r / 2; d.x += Math.sin(t / 2000 + d.p) * .35;
    if (d.y > 1085) d.y = -5; if (d.y < -5) d.y = 1085;
    ctx.fillStyle = `rgba(${c},${.18 + .22 * Math.sin(t / 900 + d.p) ** 2})`;
    ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.fill();
  }
  requestAnimationFrame(tick);
})(0);

// Предзагрузка картинок, чтобы переходы были без мигания
['title','cg_desk','cg_stand','cg_laptop','cg_top','cg_bag','classroom','ruins','statue','corridor','courtyard','door']
  .forEach(n => new Image().src = `assets/backgrounds/${n}.jpg`);
new Set(STORY.flatMap(n => [...(n.show || []).map(x => x[0]), n.intro?.who].filter(Boolean)))
  .forEach(id => new Image().src = `assets/characters/${id.replace(':', '_')}.png`);
$('#desk').querySelectorAll('button').forEach(b => b.onclick = e => { e.stopPropagation(); take(b.dataset.item); });
$('#stage').addEventListener('pointermove', moveBeam);
$('#stage').addEventListener('pointerdown', moveBeam);
setArt(); lamps();
$('#btnContinue').disabled = !latest();
markVoice();
addEventListener('pagehide', () => Voice.stop());
