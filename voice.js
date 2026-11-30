'use strict';
/* Озвучка голосами самого браузера (Web Speech API).
   Если русских голосов меньше, чем персонажей, их различают высота и темп. */
const Voice = (() => {
  const synth = window.speechSynthesis;
  // pitch — высота, rate — темп, sex — какой голос предпочесть
  const CAST = {
    narrator:{ name:'Рассказчик', sex:'f', pitch:.95, rate:.98, sample:'Ничего не предвещало беды.' },
    alexey:{ name:'Лёша', sex:'m', pitch:.9, rate:1.08, sample:'Опа, кто у нас тут!' },
    shamil:{ name:'Шамиль', sex:'m', pitch:.65, rate:.92, sample:'Дай ещё пять минут поспать.' },
    liza:{ name:'Лиза', sex:'f', pitch:1.3, rate:.95, sample:'Жанна… Б в другой стороне.' },
    zhanna:{ name:'Жанна', sex:'f', pitch:1.15, rate:1.18, sample:'Элитную! Баварскую! Колбасу!' },
    artemy:{ name:'Артемий', sex:'m', pitch:.78, rate:.9, sample:'Спокойно. VPN есть.' },
    teacher:{ name:'Преподаватель', sex:'f', pitch:.85, rate:.92, sample:'Перерыв.' },
    guard:{ name:'Охранник', sex:'m', pitch:.35, rate:.75, sample:'Есть чё похавать?' }
  };
  const TONES = {
    shout:{ pitch:1.12, rate:1.12, vol:1 },
    panic:{ pitch:1.18, rate:1.22, vol:1 },
    whisper:{ pitch:.9, rate:.85, vol:.45 },
    sleepy:{ pitch:.85, rate:.72, vol:.8 },
    grim:{ pitch:.85, rate:.87, vol:.9 },
    think:{ pitch:.95, rate:.95, vol:.65 }
  };
  const MALE = /yuri|юрий|pavel|павел|dmitr|дмитр|maxim|максим|eddy|reed|rocko|grandpa|(^|[^fe])male/i;
  const FEMALE = /milena|милена|katya|катя|irina|ирина|svetlana|светлана|google|flo|sandy|shelley|grandma|female/i;
  const NOVELTY = /eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;   // «игрушечные» голоса macOS
  let voices = [], token = 0, live = [], watchdog = 0;

  function refresh() {
    voices = synth ? synth.getVoices().filter(v => /^ru/i.test(v.lang)) : [];
    voices.sort((a, b) => NOVELTY.test(a.name) - NOVELTY.test(b.name));
  }
  if (synth) { refresh(); synth.addEventListener?.('voiceschanged', refresh); }

  function pick(role, chosen) {
    const own = voices.find(v => v.voiceURI === chosen);
    if (own) return own;
    const good = voices.filter(v => !NOVELTY.test(v.name));
    const pool = good.length ? good : voices;
    const re = CAST[role].sex === 'm' ? MALE : FEMALE;
    return pool.find(v => re.test(v.name)) || pool[0] || null;
  }

  function stop() {
    token++; live = []; clearTimeout(watchdog);
    synth?.cancel();
  }

  // Говорим по предложениям: длинные фразы некоторые браузеры обрывают
  function speak(text, role, tone, opt, done) {
    stop();
    if (!synth) return done?.();
    const my = token, c = CAST[role], t = TONES[tone] || { pitch:1, rate:1, vol:1 };
    const voice = pick(role, opt.chosen);
    const male = voice && MALE.test(voice.name);
    // женским голосом за парня говорим заметно ниже
    const shift = c.sex === 'm' && !male ? .75 : 1;
    const clean = text.replace(/\([^)]*\)/g, '').replace(/I have been waiting/g, 'ай хэв бин вэйтинг')
      .replace(/Roblox/g, 'Роблокс').replace(/[«»"]/g, '').replace(/VPN/g, 'вэ пэ эн')
      .replace(/Brawl Stars/g, 'Бравл Старс').replace(/ВЕЛИКОГО ДИКТАТОРА МИСТЕРА ШТРАУСА АРТЕМИЯ ТРЕТЬЕГО/, 'великого диктатора мистера Штрауса Артемия Третьего')
      .replace(/ЕСТЬ ЧЁ ПОХАВАТЬ/, 'есть чё похавать');
    const parts = clean.match(/[^.!?…]+[.!?…]*/g)?.map(x => x.trim()).filter(x => /[а-яёa-z0-9]/i.test(x)) || [];
    if (!parts.length) return done?.();
    const end = () => { if (my !== token) return; token++; clearTimeout(watchdog); done?.(); };
    parts.forEach((part, k) => {
      const u = new SpeechSynthesisUtterance(part);
      u.lang = 'ru-RU';
      if (voice) u.voice = voice;
      u.pitch = Math.max(.1, Math.min(2, c.pitch * t.pitch * shift));
      u.rate = Math.max(.5, Math.min(1.8, c.rate * t.rate * opt.rate));
      u.volume = Math.max(0, Math.min(1, opt.volume * t.vol));
      if (k === parts.length - 1) { u.onend = end; u.onerror = end; }
      live.push(u);            // держим ссылку, иначе событие onend может потеряться
      synth.speak(u);
    });
    // страховка на случай, если браузер так и не сообщит об окончании
    watchdog = setTimeout(end, 4000 + clean.length * 130);
  }

  return { CAST, speak, stop, refresh, supported:!!synth, list:() => { refresh(); return voices; } };
})();
