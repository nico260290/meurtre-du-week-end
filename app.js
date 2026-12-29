(() => {
'use strict';
const M = window.MDW;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const same = (a, b) => { a = norm(a); b = norm(b); return !!a && !!b && (a === b || a.includes(b) || b.includes(a)); };
const arr = x => Array.isArray(x) ? x.filter(v => v != null) : (x ? [x] : []);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const txt = v => typeof v === 'string' ? v : (v == null ? '' : Array.isArray(v) ? v.join('\n') : String(v));

/* Le même code sert à deux endroits : dans Claude (artifact), qui écrit les enquêtes, et sur le site du jeu,
   où l'on joue à plusieurs téléphones sans compte. Là, relais.js est chargé et remplace la base de Claude. */
const R = window.MDWRelais || null;
const SITE = 'https://nico260290.github.io/meurtre-du-week-end/';
const mkCle = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');

/* ---------- capacités de la page ---------- */
const cap = { sample: null, tts: null, db: null, uid: null, room: null, canEdit: null, canWrite: null };
const use = n => { try { return Promise.resolve(window.claude?.use?.(n) ?? null).catch(() => null); } catch { return Promise.resolve(null); } };
const pSample = use('sample');
pSample.then(s => { cap.sample = s; });
use('tts').then(t => { cap.tts = t; });
if (R) Object.assign(cap, { db: R.db, uid: R.uid, canEdit: true, canWrite: true, dbDone: true });
else (async () => {
  const [db, user] = await Promise.all([use('db'), use('user')]);
  try {
    const id = db && user ? await user.id() : null;
    if (id) {
      cap.uid = id; cap.db = db;
      try { cap.canEdit = await user.canEdit(); } catch { cap.canEdit = null; }
      try { cap.canWrite = await user.can('data.write'); } catch { cap.canWrite = null; }
      watchParties();
    }
  } catch (e) { console.warn('db', e); }
  cap.dbDone = true;
  onCaps();
  if (cap.db) {
    if (S.tel?.pid) telSignal();
    try { await loadFromDb(); } catch (e) { console.warn('db', e); }
  }
})();
use('room').then(r => { if (!r) return; cap.room = r; startRoom(); });

/* ---------- état ---------- */
const S = { view: 'accueil', games: {}, curId: null, draft: null, tab: 'acte', gen: null, tel: null };
const G = () => S.games[S.curId];
const LS = 'mdw-v1';

function defaultDraft() {
  return {
    exemple: true,
    joueurs: [
      { prenom: 'Camille', age: 34, genre: 'F', trait: 'toujours en retard, fan de vin nature' },
      { prenom: 'Hugo', age: 36, genre: 'H', trait: 'ancien rugbyman, cuisine très mal' },
      { prenom: 'Inès', age: 12, genre: 'F', trait: 'veut devenir détective' },
      { prenom: 'Paul', age: 9, genre: 'H', trait: 'adore les dinosaures' },
      { prenom: 'Jo', age: 71, genre: 'F', trait: 'championne de belote, très mauvaise perdante' },
      { prenom: 'Karim', age: 40, genre: 'H', trait: 'parle trop fort au téléphone' }
    ],
    ton: 'auto', decor: 'manoir', details: '', duree: 'classique', mode: 'joueur'
  };
}

function lsLoad() { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } }
function lsSave() { try { localStorage.setItem(LS, JSON.stringify({ games: S.games, curId: S.curId, draft: S.draft, tel: S.tel })); } catch { /* stockage indisponible */ } }

let dbTimer = null, dbBusy = false;
const dbDirty = new Set();
function save(g) {
  if (g) { g.updatedAt = Date.now(); dbDirty.add(g.id); if (g.multi) schedulePub(g); }
  lsSave();
  clearTimeout(dbTimer);
  dbTimer = setTimeout(flushDb, 900);
}
async function flushDb() {
  if (R) return;                 // sur le site, les parties restent dans ce navigateur
  if (!cap.db || !cap.uid || dbBusy) return;
  dbBusy = true;
  try {
    for (const id of [...dbDirty]) {
      dbDirty.delete(id);
      const g = S.games[id];
      const ref = cap.db.doc(`data/users/${cap.uid}/${id}`);
      if (!g) await ref.delete();
      else await ref.set({ titre: g.sc?.titre || '', updatedAt: g.updatedAt || Date.now(), json: JSON.stringify(g) });
    }
  } catch (e) { console.warn('db', e); }
  dbBusy = false;
  if (dbDirty.size) setTimeout(flushDb, 1500);
}
async function loadFromDb() {
  const snap = await cap.db.collection(`data/users/${cap.uid}`).get();
  if (snap?.metadata?.fromCache) return;
  const inDb = new Set();
  let changed = false;
  for (const d of snap?.docs || []) {
    const v = d.data?.();
    if (!v?.json) continue;
    let g; try { g = JSON.parse(v.json); } catch { continue; }
    if (!g?.id) continue;
    inDb.add(g.id);
    const local = S.games[g.id];
    if (!local || (g.updatedAt || 0) > (local.updatedAt || 0)) { S.games[g.id] = g; changed = true; }
  }
  for (const id of Object.keys(S.games)) if (!inDb.has(id)) dbDirty.add(id);
  if (changed) { lsSave(); if (S.view === 'accueil') render(); }
  if (dbDirty.size) flushDb();
}

/* ---------- petites aides d'interface ---------- */
let toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2600); }

let actx;
function chime() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    [523, 659, 784].forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + i * .22;
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(.25, t0 + .02); g.gain.exponentialRampToValueAtTime(.0001, t0 + .5);
      o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + .55);
    });
  } catch { /* son indisponible */ }
}
document.addEventListener('click', () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); } catch { } }, { once: true });

/* confirmation en deux clics, sans boîte de dialogue */
function armed(btn, label) {
  if (btn.dataset.armed === '1') { btn.dataset.armed = ''; return true; }
  btn.dataset.orig = btn.textContent; btn.dataset.armed = '1'; btn.textContent = label;
  setTimeout(() => { if (btn.dataset.armed === '1') { btn.dataset.armed = ''; btn.textContent = btn.dataset.orig; } }, 4000);
  return false;
}

/* lecture à voix haute */
let speaking = null;
const canSpeak = () => !!cap.tts || 'speechSynthesis' in window;
function stopSpeak() {
  try { cap.tts?.stop?.(); } catch { }
  try { window.speechSynthesis?.cancel(); } catch { }
  if (speaking) { speaking.textContent = 'Lire à voix haute'; speaking = null; }
}
function say(text, btn) {
  if (speaking === btn) { stopSpeak(); return; }
  stopSpeak();
  const parts = txt(text).split(/\n+/).map(s => s.trim()).filter(Boolean);
  if (!parts.length) return;
  speaking = btn; btn.textContent = 'Arrêter la lecture';
  const done = () => { if (speaking === btn) { btn.textContent = 'Lire à voix haute'; speaking = null; } };
  if (cap.tts) {
    cap.tts.speak(parts.map(p => ({ text: p.slice(0, 1900), language: 'fr' }))).then(done, () => { done(); });
    return;
  }
  try {
    const vs = speechSynthesis.getVoices().filter(v => /^fr/i.test(v.lang));
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p); u.lang = 'fr-FR'; u.rate = .98;
      if (vs[0]) u.voice = vs[0];
      if (i === parts.length - 1) { u.onend = done; u.onerror = done; }
      speechSynthesis.speak(u);
    });
  } catch { done(); toast('Lecture à voix haute indisponible ici.'); }
}
const sayBtn = k => canSpeak() ? `<button class="btn ghost sm" type="button" data-a="say" data-k="${k}">Lire à voix haute</button>` : '';

/* ---------- navigation ---------- */
const PHASE_VIEW = { prepa: 'prepa', distrib: 'jeu', jeu: 'jeu', vote: 'vote', fin: 'fin' };
function show(v) {
  stopSpeak();
  if (S.view === 'gen' && v !== 'gen' && v !== 'prepa' && S.gen) { S.gen.ctl.abort(); genStop(); }
  S.view = v;
  document.querySelectorAll('.view').forEach(e => { e.hidden = e.id !== 'v-' + v; });
  $('#topbar').hidden = v === 'accueil';
  window.scrollTo(0, 0);
  render();
}
function render() {
  hostSync(); telSync();
  const f = { accueil: rAccueil, config: rConfig, prepa: rPrepa, jeu: rJeu, vote: rVote, fin: rFin, tel: rTel }[S.view];
  if (f) f();
  const g = G();
  $('#top-info').textContent = S.view === 'tel' ? (T.pub?.titre || '') : (S.view !== 'config' && S.view !== 'gen' && g) ? g.sc.titre : '';
}
/* une capacité vient d'arriver : on rafraîchit ce qui en dépend */
function onCaps() {
  if (['accueil', 'prepa', 'tel'].includes(S.view) && $('#ov').hidden) render();
  else { hostSync(); telSync(); }
  if (pubQueue.size) flushPub();
}
function openGame(id) {
  if (!S.games[id]) return;
  S.curId = id; S.tab = 'acte'; lsSave();
  show(PHASE_VIEW[S.games[id].phase] || 'prepa');
}

/* ---------- accueil ---------- */
const PHASE_TXT = { prepa: 'Prête à jouer', distrib: 'Distribution des fiches', jeu: 'Partie en cours', vote: 'Accusation en cours', fin: 'Terminée' };
function rAccueil() {
  const list = Object.values(S.games).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  $('#saved-wrap').hidden = !list.length;
  const cur = G();
  $('#resume-btn').hidden = !(cur && cur.phase !== 'fin');
  if (location.hash === '#coller') $('#coller').hidden = false;
  $('#saved').innerHTML = list.map(g => {
    const d = new Date(g.createdAt || Date.now());
    const tone = M.TONS[g.sc.ton]?.label || '';
    return `<div class="card">
      <h3>${esc(g.sc.titre)}</h3>
      <p class="mute small">${esc(PHASE_TXT[g.phase] || '')} · ${g.sc.persos.length} joueurs · ${esc(tone)} · ${d.toLocaleDateString('fr-FR')}</p>
      <p>${esc(g.sc.accroche)}</p>
      <div class="row"><button class="btn sm" type="button" data-a="open" data-id="${esc(g.id)}">${g.phase === 'fin' ? 'Revoir' : 'Ouvrir'}</button>
      ${R ? '' : `<button class="btn ghost sm" type="button" data-a="emporter" data-id="${esc(g.id)}">Jouer à plusieurs</button>`}
      <button class="btn ghost sm" type="button" data-a="del" data-id="${esc(g.id)}">Supprimer</button></div>
    </div>`;
  }).join('');
  rJoin();
}
/* parties ouvertes par d'autres, à rejoindre depuis son téléphone */
function rJoin() {
  const box = $('#join'); if (!box) return;
  const now = Date.now();
  const open = J.list.filter(x => !S.games[x.id] && x.phase !== 'fin' && now - (x.updatedAt || 0) < 86400000 && x.id !== S.tel?.gid)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 6);
  const mine = S.tel && J.list.find(x => x.id === S.tel.gid);
  let h = '';
  if (S.tel) h += `<div class="card"><div><p class="who" style="margin:0">Votre partie en cours</p><h3>${esc(mine?.titre || 'Partie à plusieurs téléphones')}</h3></div><button class="btn sm" type="button" data-a="tel-resume">Revenir à ma partie</button></div>`;
  if (open.length) h += `<p class="who" style="margin:8px 0 0">Une partie vous attend</p>` + open.map(x => `<div class="card"><div><h3>${esc(x.titre)}</h3><p class="mute small" style="margin:0">Partie <span class="code">${esc(x.code)}</span> · ${x.n} joueurs</p></div><button class="btn sm" type="button" data-a="join" data-id="${esc(x.id)}">Rejoindre</button></div>`).join('');
  box.innerHTML = h;
  box.hidden = !h;
}

/* ---------- configuration ---------- */
function autoTon(js) {
  const ages = js.map(j => +j.age).filter(a => a > 0);
  const min = ages.length ? Math.min(...ages) : 30;
  return { ton: min < 10 ? 'enfants' : min < 14 ? 'famille' : min < 18 ? 'ados' : 'adultes', min };
}
const TON_ORDER = ['enfants', 'famille', 'ados', 'adultes'];
function rConfig() {
  const d = S.draft || (S.draft = defaultDraft());
  $('#players').innerHTML = d.joueurs.map((j, i) => `
    <div class="pl" data-i="${i}">
      <input type="text" id="pl-n-${i}" data-f="prenom" value="${esc(j.prenom)}" placeholder="Prénom" aria-label="Prénom du joueur ${i + 1}" autocomplete="off">
      <input type="number" id="pl-a-${i}" data-f="age" value="${esc(j.age)}" min="3" max="110" inputmode="numeric" placeholder="Âge" aria-label="Âge du joueur ${i + 1}">
      <select id="pl-g-${i}" class="g" data-f="genre" aria-label="Personnage du joueur ${i + 1}">
        <option value="" ${!j.genre ? 'selected' : ''}>Au choix</option>
        <option value="F" ${j.genre === 'F' ? 'selected' : ''}>Féminin</option>
        <option value="H" ${j.genre === 'H' ? 'selected' : ''}>Masculin</option>
      </select>
      <input type="text" id="pl-t-${i}" class="t" data-f="trait" value="${esc(j.trait)}" placeholder="Trait ou anecdote" aria-label="Trait du joueur ${i + 1}" autocomplete="off">
      <button class="x" type="button" data-a="rm-pl" data-i="${i}" aria-label="Retirer ce joueur" ${d.joueurs.length <= 3 ? 'disabled' : ''}>×</button>
    </div>`).join('');
  $('#ex-note').hidden = !d.exemple;
  $('#add-pl').disabled = d.joueurs.length >= 12;
  $('#decors').innerHTML = M.DECORS.map(x => `<label><input type="radio" name="decor" value="${x.id}" ${d.decor === x.id ? 'checked' : ''}><span>${esc(x.label)}</span></label>`).join('');
  $('#cfg-duree').innerHTML = Object.entries(M.DUREES).map(([k, v]) => `<option value="${k}" ${d.duree === k ? 'selected' : ''}>${v.label} (${v.detail})</option>`).join('');
  $('#cfg-details').value = d.details || '';
  $('#cfg-mode').value = d.mode || 'joueur';
  $('#cfg-err').textContent = '';
  updTon();
}
function updTon() {
  const d = S.draft;
  const a = autoTon(d.joueurs);
  const sel = $('#cfg-ton');
  sel.innerHTML = `<option value="auto">Automatique : ${M.TONS[a.ton].label}</option>` +
    TON_ORDER.map(k => `<option value="${k}" ${d.ton === k ? 'selected' : ''}>${M.TONS[k].label} (${M.TONS[k].dès})</option>`).join('');
  if (d.ton === 'auto') sel.value = 'auto';
  const t = d.ton === 'auto' ? a.ton : d.ton;
  const warn = TON_ORDER.indexOf(t) > TON_ORDER.indexOf(a.ton) ? ' Attention : c\'est plus corsé que ce que recommande l\'âge du plus jeune.' : '';
  $('#ton-note').textContent = `Le plus jeune a ${a.min} ans. Ton ${M.TONS[t].label} : ${M.TONS[t].court}.${warn}`;
  $('#pl-count').textContent = `${d.joueurs.length} joueur${d.joueurs.length > 1 ? 's' : ''} sur 12 maximum`;
}
function onCfgInput(e) {
  const d = S.draft; if (!d) return;
  const row = e.target.closest('.pl');
  if (row) {
    const i = +row.dataset.i, f = e.target.dataset.f;
    if (f) d.joueurs[i][f] = f === 'age' ? (e.target.value === '' ? '' : +e.target.value) : e.target.value;
    if (d.exemple) { d.exemple = false; $('#ex-note').hidden = true; }
    if (f === 'age') updTon();
  } else if (e.target.name === 'decor') d.decor = e.target.value;
  else if (e.target.id === 'cfg-ton') { d.ton = e.target.value; updTon(); }
  else if (e.target.id === 'cfg-duree') d.duree = e.target.value;
  else if (e.target.id === 'cfg-mode') d.mode = e.target.value;
  else if (e.target.id === 'cfg-details') d.details = e.target.value;
  lsSave();
}
function readCfg(min = 3, max = 12) {
  const d = S.draft;
  const js = d.joueurs.map(j => ({ prenom: String(j.prenom || '').trim(), age: Math.round(+j.age), genre: j.genre || '', trait: String(j.trait || '').trim() }));
  const err = m => { $('#cfg-err').textContent = m; return null; };
  if (js.length < min || js.length > max) return err(`Il faut entre ${min} et ${max} joueurs pour cette option.`);
  if (js.some(j => !j.prenom)) return err('Chaque joueur a besoin d\'un prénom.');
  if (js.some(j => !(j.age >= 3 && j.age <= 110))) return err('Indiquez un âge entre 3 et 110 ans pour chaque joueur.');
  const seen = new Set();
  for (const j of js) { const k = norm(j.prenom); if (seen.has(k)) return err(`Deux joueurs s'appellent « ${j.prenom} » : ajoutez une initiale pour les distinguer.`); seen.add(k); }
  const ton = d.ton === 'auto' ? autoTon(js).ton : d.ton;
  if (d.mode === 'joueur' && !js.some(j => j.age >= 12)) return err('Pour qu\'un joueur soit le coupable, il faut au moins un joueur de 12 ans ou plus. Choisissez « tout le monde enquête ».');
  $('#cfg-err').textContent = '';
  return { joueurs: js, ton, decor: d.decor, details: String(d.details || '').trim(), duree: d.duree, mode: d.mode };
}

/* ---------- génération ---------- */
const QUILL = {
  enfants: ['On choisit le trésor…', 'On cache des empreintes…', 'On invente des cachettes…', 'On écrit les invitations…', 'On brouille les pistes…', 'On vérifie que tout se tient…'],
  autres: ['On choisit la victime…', 'On règle la chronologie à la minute…', 'On distribue les secrets…', 'On glisse de fausses pistes…', 'On rédige les alibis…', 'On écrit les invitations…', 'On vérifie que tout se tient…']
};
let quillT, progT;
const ETAPES = [['bible', 'L\'intrigue et le coupable'], ['plan', 'Le plan des indices'], ['fiches', 'Les fiches et les indices secrets'], ['deroule', 'Les actes et la solution']];
const prog = {};
function genUI(cfg) {
  $('#bars').innerHTML = ETAPES.map(([k, l]) => `<div><div class="row" style="justify-content:space-between"><span>${l}</span><span class="mute small" id="pc-${k}">en attente</span></div><div class="bar"><i id="b-${k}"></i></div></div>`).join('');
  $('#gen-err').textContent = ''; $('#gen-retry').hidden = true; $('#gen-demo').hidden = true;
  const qs = cfg.ton === 'enfants' ? QUILL.enfants : QUILL.autres;
  let i = 0; $('#quill').textContent = qs[0];
  genStop();
  for (const [k] of ETAPES) prog[k] = {};
  quillT = setInterval(() => { $('#quill').textContent = qs[++i % qs.length]; }, 3800);
  progT = setInterval(() => ETAPES.forEach(([k]) => rProg(k)), 1000);
}
function genStop() { clearInterval(quillT); clearInterval(progT); }
/* v : 0 = Claude réfléchit encore ; entre 0 et 1 = il écrit */
function setProg(k, v, done) {
  const p = prog[k] || (prog[k] = {});
  p.t0 = p.t0 || Date.now(); p.x = done ? 1 : Math.min(.96, v); p.done = !!done;
  rProg(k);
}
function rProg(k) {
  const b = $('#b-' + k), t = $('#pc-' + k), p = prog[k]; if (!b || !p?.t0) return;
  const s = Math.round((Date.now() - p.t0) / 1000), duree = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`;
  b.style.width = Math.round(p.x * 100) + '%';
  t.textContent = p.done ? 'terminé' : p.x > 0 ? Math.round(p.x * 100) + ' %' : `Claude réfléchit… ${duree}`;
}
function parseJSON(t) {
  if (!t) return null;
  let s = String(t).replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  s = s.slice(a, b + 1);
  try { return JSON.parse(s); } catch { }
  try { return JSON.parse(s.replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
}
/* Demande un JSON à Claude et le vérifie. verif(v) rend la liste des défauts ; un défaut qui commence par « ! »
   empêche de jouer. Une réponse coupée, illisible ou défectueuse est redemandée, avec la raison. À la fin, une
   réponse jouable avec de petits défauts vaut mieux qu'un échec. */
async function askJSON(sample, prompt, onP, signal, verif) {
  let entree = prompt, why = '', best = null, pannes = 0;
  for (let essai = 0; essai < 3; essai++) {
    onP(0);
    let res;
    try {
      res = await sample(entree, { modelTier: 'complex', cache: false, signal, onText: ({ text }) => { const n = (text || '').length; onP(n > 40 ? n : 0); } });
    } catch (e) {
      if (signal.aborted || e?.code === 'not_granted' || ++pannes > 3) throw e;
      await sleep(e?.code === 'rate_limited' ? 15000 * pannes : 4000 * pannes);
      if (signal.aborted) throw e;
      essai--; continue;         // une panne passagère ne compte pas comme un essai
    }
    const v = parseJSON(res?.text);
    if (!v) {
      why = res?.truncated ? 'coupée avant la fin' : 'illisible';
      entree = prompt + `\n\nIMPORTANT : une première réponse a été ${why}. Réfléchis brièvement, écris plus court, et termine bien l'objet JSON.`;
      continue;
    }
    const defauts = verif(v), graves = defauts.filter(d => d[0] === '!');
    if (!defauts.length) return v;
    console.warn('à corriger', defauts);
    if (!graves.length && (!best || defauts.length < best.n)) best = { v, n: defauts.length };
    if (best && essai >= 1) break;
    why = 'incomplète';
    entree = [{ role: 'user', content: prompt }, { role: 'assistant', content: res.text },
      { role: 'user', content: `Ta réponse a ces défauts :\n${defauts.map(d => '- ' + d.replace(/^!/, '')).join('\n')}\nRéponds de nouveau par l'objet JSON COMPLET, corrigé, sans rien changer au reste.` }];
  }
  if (best) return best.v;
  throw { code: 'bad_json', message: `La réponse de Claude était ${why}.` };
}
function chunks(a, n) { const k = Math.ceil(a.length / n), size = Math.ceil(a.length / k), r = []; for (let i = 0; i < a.length; i += size) r.push(a.slice(i, i + size)); return r; }

/* ce que la page vérifie avant d'accepter chaque étape */
const lui = (l, prenom) => arr(l).find(p => norm(p?.joueur) === norm(prenom)) || arr(l).find(p => same(p?.joueur, prenom));
/* ce qui désigne ce personnage à coup sûr : son nom entier ou son prénom (un nom de famille peut être un mot courant : Fougère, Tonnerre…) */
const nomsDe = nom => { const m = norm(nom).split(' ').filter(x => !/^(m|mr|mme|mlle|le|la|les|l|de|du|dr|docteur|tonton|tata|tante|oncle|mamie|papi|papy|professeur|capitaine|commandant|lady|lord|baron|baronne|comte|comtesse|sir|miss|madame|monsieur|mademoiselle)$/.test(x)); return [norm(nom), m[0]].filter(x => x && x.length > 2); };
const cite = (o, mots) => { const t = ` ${norm(JSON.stringify(o))} `; return mots.some(m => t.includes(` ${m} `)); };
const VERIF = {
  bible: (cfg, cad) => v => {
    const d = [], manque = cfg.joueurs.filter(j => !lui(v.personnages, j.prenom)?.nom).map(j => j.prenom);
    if (!v.verite?.coupable || !v.victime?.nom) d.push('!il manque la vérité ou la victime');
    if (manque.length) d.push('!il manque le personnage de : ' + manque.join(', '));
    else if (cad.coupable && !same(lui(v.personnages, cad.coupable).nom, v.verite?.coupable)) d.push(`le coupable doit être le personnage joué par ${cad.coupable}`);
    return d;
  },
  plan: (cfg, cad, bible) => v => {
    const d = [], pl = arr(v.plan_indices), A = M.DUREES[cfg.duree].actes;
    if (!pl.length) return ['!plan_indices est vide'];
    for (const j of cfg.joueurs) for (const a of cad.prives[j.prenom]) if (!pl.some(c => +c.acte === a && norm(c.pour) === norm(j.prenom))) d.push(`il manque l'indice privé de ${j.prenom} à l'acte ${a}`);
    for (let a = 1; a <= A; a++) if (!pl.some(c => +c.acte === a && norm(c.pour) === 'public')) d.push(`il manque les indices publics de l'acte ${a}`);
    /* suspense : au dernier acte, le coupable ne doit pas déjà être le plus visé, et deux innocents restent à disculper */
    const cp = bible.verite?.coupable, vises = {};
    pl.filter(c => +c.acte < A && norm(c.accable)).forEach(c => { const k = same(c.accable, cp) ? 'cp' : norm(c.accable); vises[k] = (vises[k] || 0) + 1; });
    const { cp: contre = 0, ...autres } = vises, max = Math.max(0, ...Object.values(autres));
    if (contre > max) d.push(`avant l'acte ${A}, ${contre} indices accablent ${cp} et ${max} au plus chaque innocent : déplace à l'acte ${A} ce qui trahit le coupable, ou renforce les soupçons sur d'autres`);
    if (arr(v.disculpations).filter(x => +x.acte === A && !same(x.personnage, cp)).length < 2) d.push(`au moins 2 innocents bien suspects ne doivent être disculpés qu'à l'acte ${A}`);
    for (const k of ['moyens', 'mobiles']) if (arr(v.accusation?.[k]).length !== 4) d.push(`!l'accusation doit proposer 4 ${k}`);
    return d;
  },
  fiches: (grp, cad) => v => grp.flatMap(j => {
    const p = lui(v.personnages, j.prenom);
    if (!p?.fiche?.qui_tu_es) return ['!il manque la fiche de ' + j.prenom];
    const pr = arr(p.indices_prives).filter(c => txt(c.contenu) || arr(c.messages).length);
    return cad.prives[j.prenom].filter(a => !pr.some(c => +c.acte === a)).map(a => `il manque l'indice privé de ${j.prenom} à l'acte ${a}`);
  }),
  deroule: (cfg, bible) => v => {
    const d = [], A = M.DUREES[cfg.duree].actes, actes = arr(v.actes), mots = nomsDe(bible.verite?.coupable);
    if (actes.length !== A) d.push(`!il faut exactement ${A} actes`);
    actes.forEach((a, i) => { if (!arr(a.indices_publics).length) d.push(`l'acte ${i + 1} n'a aucun indice public`); });
    if (!txt(v.solution?.recit) || !txt(v.introduction)) d.push('!il manque l\'introduction ou la solution');
    const f = actes[A - 1];
    if (f && cite([f.narration, f.consigne, f.indices_publics], mots)) d.push(`au dernier acte, la narration, la consigne ou un indice public nomme ${bible.verite.coupable} : la preuve finale ne doit donner ni son nom ni son image`);
    if (cite(arr(v.coups_de_pouce), mots)) d.push('les coups de pouce ne doivent pas nommer le coupable');
    return d;
  }
};

/* L'écriture en cours est gardée dans ce navigateur : « Réessayer », ou relancer le même groupe, reprend où elle s'était arrêtée. */
const LSG = LS + '-ecriture';
const genLire = cfg => { try { const g = JSON.parse(localStorage.getItem(LSG)); return g && Date.now() - g.at < 24 * 3600000 && JSON.stringify(g.cfg) === JSON.stringify(cfg) ? g : null; } catch { return null; } };
const genGarder = g => { try { g ? localStorage.setItem(LSG, JSON.stringify({ cfg: g.cfg, at: Date.now(), cad: g.cad, fait: g.fait })) : localStorage.removeItem(LSG); } catch { /* stockage indisponible */ } };

async function startGen(cfg) {
  const ctl = new AbortController(), garde = genLire(cfg);
  const deja = Object.values(S.games).filter(g => g.sc && !g.sc.demo).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(g => `${g.sc.titre} : ${g.sc.accroche}`);
  const gen = S.gen = { cfg, ctl, cad: garde?.cad || M.cadrage(cfg, deja), fait: garde?.fait || {} };
  const { cad, fait } = gen;
  show('gen'); genUI(cfg);
  const sample = await Promise.race([pSample, sleep(20000).then(() => 'wait')]);
  if (ctl.signal.aborted) return;
  if (!sample || sample === 'wait') {
    S.gen = null;
    genFail('L\'écriture d\'une enquête n\'est possible que dans Claude (page ouverte depuis claude.ai ou l\'appli Claude). En attendant, vous pouvez jouer l\'enquête de démonstration.', true);
    return;
  }
  const n = cfg.joueurs.length, du = M.DUREES[cfg.duree];
  let veille = null;
  try { veille = await navigator.wakeLock?.request('screen'); } catch { /* l'écran peut s'éteindre : l'écriture reprendra */ }
  const etape = async (cle, prompt, attendu, suivi, verif) => {
    if (!fait[cle]) { fait[cle] = await askJSON(sample, prompt, len => suivi(len / attendu), ctl.signal, verif); genGarder(gen); }
    return fait[cle];
  };
  try {
    const bible = await etape('bible', M.promptIntrigue(cfg, cad), 6000 + 1300 * n, x => setProg('bible', x), VERIF.bible(cfg, cad));
    setProg('bible', 1, true);
    const plan = await etape('plan', M.promptPlan(cfg, cad, bible), 5000 + 1100 * n, x => setProg('plan', x), VERIF.plan(cfg, cad, bible));
    setProg('plan', 1, true);
    const groups = chunks(cfg.joueurs, 4), lens = groups.map(() => 0);
    const suite = await Promise.allSettled([
      etape('deroule', M.promptDeroule(cfg, cad, bible, plan), 7000 + 2800 * du.actes, x => setProg('deroule', x), VERIF.deroule(cfg, bible)).then(() => setProg('deroule', 1, true)),
      ...groups.map((grp, i) => etape('fiches' + i, M.promptFiches(cfg, cad, bible, plan, grp), 5600 * grp.length, x => { lens[i] = Math.min(1, x); setProg('fiches', lens.reduce((a, b) => a + b, 0) / groups.length); }, VERIF.fiches(grp, cad)).then(() => { lens[i] = 1; }))
    ]);
    const rate = suite.find(r => r.status === 'rejected');
    if (rate) throw rate.reason;
    setProg('fiches', 1, true);
    const sc = assemble(cfg, { ...bible, accusation: plan.accusation }, groups.map((_, i) => fait['fiches' + i]), fait.deroule, cad);
    genStop(); genGarder(null);
    S.gen = null;
    newGame(cfg, sc);
    show('prepa');
  } catch (e) {
    if (ctl.signal.aborted) return;
    console.warn(e);
    const m = e?.code === 'not_granted' ? 'La page n\'a pas reçu l\'autorisation d\'utiliser Claude.'
      : e?.code === 'rate_limited' ? 'Claude est très sollicité en ce moment : réessayez dans une minute.'
        : (e?.message || 'Quelque chose s\'est mal passé pendant l\'écriture.');
    genFail(m + (fait.bible ? ' Ce qui est déjà écrit est gardé : « Réessayer » reprend à partir de là.' : ''));
  } finally { veille?.release?.().catch?.(() => { }); }
}

function genFail(m, demo) {
  genStop();
  $('#quill').textContent = '';
  $('#gen-err').textContent = m;
  $('#gen-retry').hidden = !S.gen;
  $('#gen-demo').hidden = !demo;
}

/* ---------- assemblage d'un scénario ---------- */
const TYPES = { sms: 'Messages', lettre: 'Lettre', note: 'Note manuscrite', rapport: 'Rapport', releve: 'Relevé', photo: 'Photo', temoignage: 'Témoignage', objet: 'Pièce à conviction', document: 'Document' };
function cleanClue(c) {
  c = c || {};
  let t = norm(c.type).split(' ')[0];
  if (/mail|courriel|message/.test(t)) t = 'lettre';
  if (/journal|registre|extrait/.test(t)) t = 'releve';
  if (!TYPES[t]) t = 'document';
  const messages = arr(c.messages).map(m => ({ de: txt(m.de), heure: txt(m.heure), texte: txt(m.texte) })).filter(m => m.texte);
  return { type: t, titre: txt(c.titre) || TYPES[t], auteur: txt(c.auteur), contenu: txt(c.contenu), messages };
}
const sansNumero = t => txt(t).replace(/^\s*acte\s+(\d+|[ivx]+)\s*[:.–—-]\s*/i, '');   // « Acte 2 : La clé » → « La clé »
function assemble(cfg, b, parts, d, cad) {
  const fl = parts.flatMap(p => arr(p?.personnages));
  const bp = arr(b.personnages);
  const used = new Set();
  const persos = cfg.joueurs.map((j, i) => {
    const libres = bp.filter(p => !used.has(p)), x = lui(libres, j.prenom) || libres[0] || {};
    used.add(x);
    const f = lui(fl, j.prenom) || fl.find(p => x.nom && same(p.joueur, x.nom)) || {};
    const fi = f.fiche || {};
    return {
      id: 'p' + i, joueur: j.prenom, age: j.age, nom: txt(x.nom) || j.prenom, ageP: x.age || '', role: txt(x.role), coupable: !!x.coupable,
      invitation: txt(f.invitation), costume: txt(f.costume), accessoire: txt(f.accessoire), pub: txt(f.presentation_publique) || txt(x.role),
      fiche: {
        qui_tu_es: txt(fi.qui_tu_es) || txt(x.role), lien_victime: txt(fi.lien_victime) || txt(x.lien_victime),
        ta_soiree: arr(fi.ta_soiree).map(t => ({ heure: txt(t.heure), action: txt(t.action) })),
        ce_que_tu_sais: arr(fi.ce_que_tu_sais).map(txt), ton_secret: txt(fi.ton_secret) || txt(x.secret), objectifs: arr(fi.objectifs).map(txt),
        a_cacher: txt(fi.a_cacher), conseils_de_jeu: txt(fi.conseils_de_jeu), version_officielle: txt(fi.version_officielle), comment_t_en_sortir: txt(fi.comment_t_en_sortir)
      }
    };
  });
  const v = b.verite || {};
  const pnj = arr(b.personnages_non_joues).filter(p => p && p.nom && !same(p.nom, b.victime?.nom)).map(p => ({ nom: txt(p.nom), role: txt(p.role), description: txt(p.description) }));
  const cp = persos.find(p => same(p.nom, v.coupable));
  if (cp) persos.forEach(p => { p.coupable = p === cp; });
  else if (pnj.some(p => same(p.nom, v.coupable))) persos.forEach(p => { p.coupable = false; });
  else if (!persos.some(p => p.coupable) && txt(v.coupable)) pnj.push({ nom: txt(v.coupable), role: 'Présent ce soir-là', description: '' });
  const resolve = who => (lui(persos, who) || persos.find(p => same(p.nom, who)))?.id || null;
  const du = M.DUREES[cfg.duree];
  const actes = arr(d.actes).map((a, ai) => {
    const publics = arr(a.indices_publics).map(cleanClue);
    const prives = [];
    for (const c of arr(a.indices_prives)) {
      const pour = resolve(c.pour);
      if (pour) prives.push({ ...cleanClue(c), pour }); else publics.push(cleanClue(c));
    }
    return { titre: sansNumero(a.titre) || `Acte ${ai + 1}`, duree_min: +a.duree_min > 0 ? +a.duree_min : du.min, narration: txt(a.narration), consigne: txt(a.consigne), publics, prives };
  });
  parts.flatMap(p => arr(p?.personnages)).forEach(f => {
    const j = cfg.joueurs.find(x => norm(x.prenom) === norm(f.joueur)) || cfg.joueurs.find(x => same(x.prenom, f.joueur)), pour = j && resolve(j.prenom);
    if (pour) arr(f.indices_prives).forEach((c, k) => {
      const a = actes[(+c.acte || cad?.prives[j.prenom]?.[k] || 1) - 1] || actes[actes.length - 1];
      if (txt(c.contenu) || arr(c.messages).length) a.prives.push({ ...cleanClue(c), pour });
    });
  });
  M.equipes(cfg.joueurs, actes.length).forEach((eq, i) => { actes[i].equipes = eq; });
  const sol = d.solution || {};
  const acc = b.accusation || {};
  return finish({
    titre: txt(b.titre) || 'Le Meurtre du Week-end', accroche: txt(b.accroche), ton: cfg.ton,
    cadre: { lieu: txt(b.cadre?.lieu), date: txt(b.cadre?.date), occasion: txt(b.cadre?.occasion), huis_clos: txt(b.cadre?.huis_clos) },
    victime: { nom: txt(b.victime?.nom), portrait: txt(b.victime?.portrait) },
    crime: { nature: txt(b.crime?.nature), decouverte: txt(b.crime?.decouverte), faits_publics: txt(b.crime?.faits_publics) },
    persos, pnj, introduction: txt(d.introduction), actes,
    coups: arr(d.coups_de_pouce).map(txt).filter(Boolean),
    solution: {
      coupable: txt(v.coupable), recit: txt(sol.recit) || txt(v.deroulement), preuves: arr(sol.preuves).map(txt),
      innocents: arr(sol.innocents).map(x => ({ personnage: txt(x.personnage), secret_revele: txt(x.secret_revele), pourquoi_innocent: txt(x.pourquoi_innocent) }))
    },
    epilogue: txt(d.epilogue),
    accusation: { moyens: arr(acc.moyens).map(txt), moyen_vrai: +acc.moyen_vrai || 0, mobiles: arr(acc.mobiles).map(txt), mobile_vrai: +acc.mobile_vrai || 0 },
    verite: { deroulement: txt(v.deroulement), mobile: txt(v.mobile), moyen: txt(v.moyen), dissimulation: txt(v.dissimulation) }
  });
}
function finish(sc) {
  sc.actes.forEach((a, ai) => { a.publics.forEach((c, k) => { c.id = `a${ai}u${k}`; }); a.prives.forEach((c, k) => { c.id = `a${ai}v${k}`; }); });
  return sc;
}

function buildDemo(cfg) {
  const D = M.DEMO, n = cfg.joueurs.length;
  const chars = D.persos.slice(0, n);
  const pool = cfg.joueurs.slice();
  const take = j => { pool.splice(pool.indexOf(j), 1); return j; };
  const assign = {};
  const GEN = { hector: 'H', margaux: 'F', basile: 'H', capucine: 'F', leon: 'H', gisele: 'F' };
  const pick = (cands, id) => cands.find(j => !j.genre || j.genre === GEN[id]) || cands[0];
  const byAge = (a, b) => b.age - a.age;
  const grown = pool.filter(j => j.age >= 12).sort(byAge);
  assign.basile = take(pick(grown.length ? grown : pool.slice().sort(byAge), 'basile'));
  if (chars.some(c => c.id === 'leon')) {
    const kids = pool.filter(j => j.age < 14).sort((a, b) => a.age - b.age);
    assign.leon = take(kids.length ? pick(kids, 'leon') : pool.slice().sort((a, b) => a.age - b.age)[0]);
  }
  for (const c of chars) if (!assign[c.id]) assign[c.id] = take(pick(pool, c.id));
  const persos = chars.map(c => ({ ...JSON.parse(JSON.stringify(c)), joueur: assign[c.id].prenom, age: assign[c.id].age }));
  const ids = new Set(persos.map(p => p.id));
  const sc = JSON.parse(JSON.stringify({
    titre: D.titre, accroche: D.accroche, ton: D.ton, cadre: D.cadre, victime: D.victime, crime: D.crime,
    introduction: D.introduction, coups: D.coups, solution: D.solution, epilogue: D.epilogue, accusation: D.accusation, verite: {}
  }));
  sc.persos = persos;
  sc.pnj = D.persos.slice(n).map(c => ({ nom: c.nom, role: c.role, description: c.pub }));
  sc.actes = D.actes.map(a => ({ ...JSON.parse(JSON.stringify(a)), prives: a.prives.filter(c => ids.has(c.pour)).map(c => ({ ...c })) }));
  sc.demo = true;
  return finish(sc);
}

function newGame(cfg, sc, plus) {
  const g = { ...(R ? { multi: true, code: mkCode(), remote: {} } : {}), id: uid(), createdAt: Date.now(), updatedAt: Date.now(), cfg, sc, phase: 'prepa', seen: {}, acte: 0, timer: null, delivered: {}, hints: 0, votes: {}, step: 0, overAt: {}, ...plus };
  S.games[g.id] = g; S.curId = g.id; S.tab = 'acte';
  save(g);
  return g;
}

/* ---------- rendus partagés ---------- */
/* grands groupes : chaque acte commence en petites équipes, puis tout le monde se retrouve */
function equipesHtml(a, moi) {
  const eq = arr(a.equipes).map(e => Array.isArray(e) ? e : txt(e).split(', ')); if (!eq.length) return '';
  const min = Math.max(5, Math.round((+a.duree_min || 20) / 2)), mienne = moi && eq.find(e => e.some(x => norm(x) === norm(moi)));
  if (mienne) return `<p class="note eq" style="margin-top:16px"><b>Ton équipe pour les ${min} premières minutes :</b> ${mienne.filter(x => norm(x) !== norm(moi)).map(esc).join(', ')} et toi. Comparez vos indices, puis retrouvez les autres.</p>`;
  return `<div class="note eq" style="margin-top:16px"><b>Les ${min} premières minutes, en petites équipes :</b>${list(eq.map(e => e.join(', ')))}Ensuite, tout le monde se retrouve.</div>`;
}
function docHtml(c, o = {}) {
  const t = TYPES[c.type] ? c.type : 'document';
  let body;
  if (t === 'sms' && c.messages?.length) {
    const first = c.messages[0].de;
    body = (c.contenu ? `<p class="small">${esc(c.contenu)}</p>` : '') +
      c.messages.map(m => `<div class="bub ${same(m.de, first) ? '' : 'me'}"><small>${esc(m.de)}${m.heure ? ' · ' + esc(m.heure) : ''}</small>${esc(m.texte)}</div>`).join('');
  } else body = `<div class="body">${esc(c.contenu)}</div>`;
  return `<article class="doc ${t}">${o.isNew ? '<span class="new">Nouveau</span>' : ''}${o.priv ? '<span class="tag">Privé</span>' : ''}<div class="kind">${TYPES[t]}</div><h4>${esc(c.titre)}</h4>${body}${c.auteur ? `<div class="by">${esc(c.auteur)}</div>` : ''}</article>`;
}
const list = a => a.length ? `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
/* ce qu'une fiche affiche en plus du personnage : la victime, la vérité (pour le coupable), les indices privés reçus */
function ficheCtx(g, p) {
  return { vict: g.sc.victime?.nom, verite: p.coupable ? g.sc.verite : null, mine: g.sc.actes.flatMap(a => a.prives).filter(c => c.pour === p.id && g.delivered[c.id]) };
}
function ficheHtml(p, ctx) {
  const f = p.fiche || {}, vict = ctx.vict || 'la victime', mine = arr(ctx.mine), v = ctx.verite || {};
  const guilty = p.coupable ? `<div class="guilty">
      <h3>C'est toi le coupable.</h3>
      <p>Personne ne le sait. Ton but : ne pas être démasqué, et faire porter les soupçons sur quelqu'un d'autre.</p>
      ${v.deroulement ? `<p><b>Ce qui s'est vraiment passé :</b> ${esc(v.deroulement)}</p>` : ''}
      ${v.mobile ? `<p><b>Ton mobile :</b> ${esc(v.mobile)}</p>` : ''}
      ${f.version_officielle ? `<p><b>Ta version officielle :</b> ${esc(f.version_officielle)}</p>` : ''}
      ${f.comment_t_en_sortir ? `<p><b>Pour t'en sortir :</b> ${esc(f.comment_t_en_sortir)}</p>` : ''}
    </div>` : `<p class="small" style="color:#6b5546">Tu n'as pas commis le crime… mais tout le monde a quelque chose à cacher.</p>`;
  return `<article class="fiche">
    <span class="stamp">Fiche secrète de ${esc(p.joueur)}</span>
    <h2 style="margin-top:12px">${esc(p.nom)}</h2>
    <p><b>${esc(p.role)}</b>${p.ageP ? `, ${esc(p.ageP)} ans` : ''}</p>
    ${guilty}
    ${f.qui_tu_es ? `<h3>Qui tu es</h3><p>${esc(f.qui_tu_es)}</p>` : ''}
    ${f.lien_victime ? `<h3>Toi et ${esc(vict)}</h3><p>${esc(f.lien_victime)}</p>` : ''}
    ${f.ta_soiree?.length ? `<h3>Ta soirée</h3><div class="tl">${f.ta_soiree.map(t => `<b>${esc(t.heure)}</b><span>${esc(t.action)}</span>`).join('')}</div>` : ''}
    ${f.ce_que_tu_sais?.length ? `<h3>Ce que tu sais</h3>${list(f.ce_que_tu_sais)}` : ''}
    ${f.ton_secret || f.a_cacher ? `<div class="secret" style="margin-top:18px">${f.ton_secret ? `<h3>Ton secret</h3><p>${esc(f.ton_secret)}</p>` : ''}${f.a_cacher ? `<p><b>À ne pas avouer trop vite :</b> ${esc(f.a_cacher)}</p>` : ''}</div>` : ''}
    ${f.objectifs?.length ? `<h3>Tes objectifs</h3>${list(f.objectifs)}` : ''}
    ${f.conseils_de_jeu ? `<h3>Comment jouer ton rôle</h3><p>${esc(f.conseils_de_jeu)}</p>` : ''}
    ${mine.length ? `<h3>Tes indices privés</h3><div class="docs">${mine.map(c => docHtml(c, { priv: 1 })).join('')}</div>` : ''}
  </article>`;
}
function castHtml(sc) {
  const v = sc.victime || {};
  return `<div class="cast">
    ${v.nom ? `<div class="card" style="border-color:var(--red)"><p class="who" style="color:var(--red)">La victime</p><h3>${esc(v.nom)}</h3><p>${esc(v.portrait)}</p></div>` : ''}
    ${sc.persos.map(p => `<div class="card"><p class="who">Joué par ${esc(p.joueur)}</p><h3>${esc(p.nom)}</h3><p class="mute">${esc(p.role)}${p.ageP ? ', ' + esc(p.ageP) + ' ans' : ''}</p><p>${esc(p.pub)}</p></div>`).join('')}
    ${sc.pnj.map(p => `<div class="card"><p class="who" style="color:var(--mute)">Personnage non joué</p><h3>${esc(p.nom)}</h3><p class="mute">${esc(p.role)}</p><p>${esc(p.description)}</p></div>`).join('')}
  </div>`;
}

/* ---------- préparation ---------- */
function rPrepa() {
  const g = G(); if (!g) return show('accueil');
  const sc = g.sc, du = M.DUREES[g.cfg.duree] || M.DUREES.classique;
  const facts = [`${sc.persos.length} joueurs`, `ton ${M.TONS[sc.ton]?.label || ''}`, `${sc.actes.length} actes`, du.detail.split('·')[0].trim()];
  $('#prepa').innerHTML = `
    <p class="mute">${sc.demo ? 'Enquête de démonstration' : 'Votre enquête est écrite'}</p>
    <h1>${esc(sc.titre)}</h1>
    <p style="font-size:20px;max-width:36em">${esc(sc.accroche)}</p>
    ${sc.cadre.lieu || sc.cadre.occasion ? `<p style="max-width:44em">${esc(sc.cadre.lieu)}${sc.cadre.lieu && sc.cadre.occasion ? '<br>' : ''}${esc(sc.cadre.occasion)}</p>` : ''}
    <p class="mute">${facts.map(esc).join(' · ')}</p>
    <p class="note">Rien sur cette page ne dévoile l'intrigue : l'organisateur peut la lire, même s'il joue.</p>
    ${R ? `<div style="height:14px"></div>${multiCard(g)}` : ''}

    <h2 style="margin-top:36px">Le casting</h2>
    ${castHtml(sc)}

    <h2 style="margin-top:40px">Les invitations</h2>
    <p class="mute">À envoyer à chacun en message privé quelques jours avant : copiez, puis collez dans WhatsApp ou par SMS. Elles donnent le personnage, la tenue et l'accessoire, sans rien dévoiler.${R && g.multi ? ' Le lien de jeu personnel de chaque joueur est ajouté à la fin.' : ''}</p>
    <div class="docs">${sc.persos.map(p => `<article class="doc lettre"><div class="kind">Pour ${esc(p.joueur)}</div><h4>${esc(p.nom)}</h4><div class="body" style="font-size:21px">${esc(p.invitation || p.pub)}</div><div class="row" style="margin-top:12px"><button class="btn sm" type="button" data-a="copy" data-id="${p.id}">Copier l'invitation${R && g.multi ? ' et son lien' : ''}</button></div></article>`).join('')}</div>

    <h2 style="margin-top:40px">Tenues et accessoires</h2>
    <table class="stack"><thead><tr><th>Joueur</th><th>Personnage</th><th>Tenue</th><th>Accessoire</th></tr></thead>
    <tbody>${sc.persos.map(p => `<tr><td>${esc(p.joueur)}</td><td>${esc(p.nom)}</td><td>${esc(p.costume)}</td><td>${esc(p.accessoire)}</td></tr>`).join('')}</tbody></table>

    <h2 style="margin-top:40px">Le soir venu</h2>
    ${R ? '' : multiCard(g)}
    <div class="steps">
      <div><b>Le téléphone au centre</b>Chargé, son activé : il lit la narration, sonne à la fin de chaque acte et garde les indices.</div>
      ${g.multi ? `<div><b>Les fiches</b>Chacun lit la sienne sur son téléphone, sans la montrer. Ceux qui n'en ont pas la lisent sur celui-ci.</div>
      <div><b>Les actes</b>${sc.actes.length} actes minutés. Les indices privés arrivent directement sur le téléphone de chacun, qui choisit d'en parler… ou pas.</div>`
      : `<div><b>Les fiches</b>On se passe le téléphone : chacun lit la sienne seul, environ cinq minutes en tout.</div>
      <div><b>Les actes</b>${sc.actes.length} actes minutés. Les indices privés se lisent en cachette, puis chacun choisit d'en parler… ou pas.</div>`}
      <div><b>Papier et crayons</b>Pour prendre des notes : les meilleurs enquêteurs notent les heures.</div>
    </div>
    <div class="foot">
      <button class="btn ghost" type="button" data-a="home">Accueil</button>
      <button class="btn" type="button" data-a="to-distrib">Commencer : distribuer les fiches</button>
    </div>`;
}

/* lien d'invitation : la clé est après le « # », que les navigateurs n'envoient à aucun serveur */
const lienDe = (g, pid) => `${location.origin}${location.pathname}#j=${g.id}.${g.cle}${pid ? '.' + pid : ''}`;
function siteCard(g) {
  if (!g.multi) return `<div class="card mc"><h3>Un téléphone par joueur ?</h3>
    <p>Pour l'instant, on se passe ce téléphone. Chacun peut aussi recevoir sa fiche, ses indices privés et voter sur le sien, avec un simple lien.</p>
    <button class="btn" type="button" data-a="multi-on">Jouer chacun sur son téléphone</button></div>`;
  const r = g.remote || {}, n = Object.keys(r).length;
  return `<div class="card mc on"><h3>Chacun sur son téléphone</h3>
    <ol>
      <li>Envoyez ce lien à vos invités. Ils l'ouvrent dans leur navigateur : ni compte, ni installation.</li>
      <li>Chacun touche son prénom. Ceux qui n'ont pas de téléphone jouent sur celui-ci.</li>
      <li>Ce téléphone mène la partie : pendant le jeu, gardez cette page ouverte.</li>
    </ol>
    <div class="field"><label for="lien">Lien pour tout le groupe</label><input type="text" id="lien" readonly value="${esc(lienDe(g))}"></div>
    <div class="row" style="margin-bottom:18px"><button class="btn" type="button" data-a="lien-part">Envoyer le lien</button><button class="btn ghost" type="button" data-a="lien-copie">Copier le lien</button></div>
    <p class="who" style="margin:0 0 8px">${n} connecté${n > 1 ? 's' : ''} sur ${g.sc.persos.length}</p>
    <div class="privs">${g.sc.persos.map(p => `<div class="priv ${r[p.id] ? 'ok' : ''}"><span><b>${esc(p.joueur)}</b>${r[p.id] ? ' · <span class="okt">connecté</span>' : ''}</span></div>`).join('')}</div>
    <p class="mute small" style="margin:12px 0">Pour jouer à distance, appelez-vous à côté en visio ou en vocal. Ne publiez pas ce lien : il ouvre toute la partie.</p>
    <button class="btn ghost sm" type="button" data-a="multi-off">Revenir à un seul téléphone</button></div>`;
}
/* dans Claude : emporter l'enquête sur le site du jeu */
const exportCard = g => `<div class="card mc on"><h3>Un téléphone par joueur, sans compte Claude</h3>
    <p>La partie se joue sur le site du jeu : vos invités ouvrent un simple lien, sans compte ni installation.</p>
    <ol>
      <li><button class="btn sm" type="button" data-a="exporter" data-id="${esc(g.id)}">Copier l'enquête</button></li>
      <li><a class="btn sm lk" href="${SITE}#coller" target="_blank" rel="noopener">Ouvrir le site du jeu</a></li>
      <li>Là-bas, touchez « Coller mon enquête », puis envoyez le lien à vos invités.</li>
    </ol>
    <label class="field exp" hidden>Copie automatique impossible : sélectionnez tout ce texte et copiez-le.<textarea readonly></textarea></label>
    <p class="mute small" style="margin:0">Ce qui est copié est brouillé : vous ne risquez pas de lire la solution.</p></div>`;
function multiCard(g) {
  return R ? siteCard(g) : exportCard(g) + claudeCard(g);
}
function claudeCard(g) {
  if (!cap.db) return '';
  if (cap.canEdit === false && !g.multi) return `<div class="card mc"><h3>Un téléphone par joueur</h3><p class="mute" style="margin:0">Seul le propriétaire de cette page peut lancer une partie sur plusieurs téléphones. Ici, on se passe le téléphone.</p></div>`;
  if (!g.multi) return `<div class="card mc"><h3>Tout le monde a un compte Claude ?</h3>
    <p>La partie peut aussi se jouer ici, dans Claude, chacun sur son téléphone. Sans rien de tout ça, on se passe simplement ce téléphone.</p>
    <button class="btn ghost" type="button" data-a="multi-on">Jouer dans Claude à plusieurs téléphones</button></div>`;
  const r = g.remote || {};
  return `<div class="card mc on"><h3>Chacun sur son téléphone · partie <span class="code">${esc(g.code)}</span></h3>
    <ol>
      <li>Partagez cette page avec chaque joueur depuis le bouton <b>Partager</b> de Claude, de préférence en l'invitant par e-mail.</li>
      <li>Chacun l'ouvre sur son téléphone, connecté à son compte Claude, touche <b>Rejoindre</b> sur la partie <span class="code">${esc(g.code)}</span> puis choisit son prénom.</li>
      <li>Ceux qui n'ont pas de téléphone jouent sur celui-ci, comme avant.</li>
    </ol>
    <div class="privs">${g.sc.persos.map(p => `<div class="priv ${r[p.id] ? 'ok' : ''}"><span><b>${esc(p.joueur)}</b>${r[p.id] ? ' · <span class="okt">connecté</span>' : ''}</span></div>`).join('')}</div>
    <p class="mute small" style="margin:12px 0">Un joueur peut suivre la partie sans apparaître « connecté » : selon la façon dont la page lui est partagée, son téléphone ne peut pas toujours répondre. Il votera alors sur celui-ci.</p>
    <button class="btn ghost sm" type="button" data-a="multi-off">Revenir à un seul téléphone</button></div>`;
}

/* ---------- jeu ---------- */
function rJeu() {
  const g = G(); if (!g) return show('accueil');
  if (g.phase === 'distrib') return rDistrib(g);
  const sc = g.sc, i = g.acte, a = sc.actes[i], n = sc.actes.length;
  if (!a) { g.phase = 'vote'; save(g); return show('vote'); }
  const revealed = sc.actes.slice(0, i + 1).flatMap(x => x.publics);
  const tabs = [['acte', `Acte ${i + 1}`], ['dossier', `Dossier (${revealed.length})`], ['cast', 'Personnages'], ['fiches', 'Revoir une fiche']];
  let body = '';
  if (S.tab === 'acte') {
    const left = a.prives.filter(c => !g.delivered[c.id]).length;
    body = `
      ${i === 0 && sc.introduction ? `<h3>Prologue</h3><div class="narr">${esc(sc.introduction)}<div class="row">${sayBtn('intro')}</div></div><div style="height:22px"></div>` : ''}
      <div class="narr">${esc(a.narration)}<div class="row">${sayBtn('narr')}</div></div>
      ${a.consigne ? `<p style="margin-top:16px"><b>Ce que vous faites maintenant :</b> ${esc(a.consigne)}</p>` : ''}
      ${equipesHtml(a)}
      ${a.publics.length ? `<h3 style="margin-top:28px">Nouveaux indices</h3><div class="docs">${a.publics.map(c => docHtml(c, { isNew: 1 })).join('')}</div>` : ''}
      ${a.prives.length && g.multi ? `<h3 style="margin-top:32px">Indices privés</h3>
        <p class="mute small">Envoyés sur le téléphone de chacun. Pour un joueur sans téléphone : « Lui montrer ».</p>
        <div class="privs">${a.prives.map(c => { const p = sc.persos.find(x => x.id === c.pour); return `<div class="priv"><span>Pour <b>${esc(p?.joueur)}</b>${g.remote?.[c.pour] ? ' · <span class="okt">sur son téléphone</span>' : ''}</span><button class="btn ghost sm" type="button" data-a="priv" data-id="${c.id}">Lui montrer</button></div>`; }).join('')}</div>` : ''}
      ${a.prives.length && !g.multi ? `<h3 style="margin-top:32px">Indices privés</h3>
        <p class="mute small">Chacun lit le sien en cachette, puis décide d'en parler… ou pas. ${left ? `Encore ${left} à lire.` : 'Tous lus.'}</p>
        <div class="privs">${a.prives.map(c => { const p = sc.persos.find(x => x.id === c.pour); const d = g.delivered[c.id]; return `<div class="priv ${d ? 'done' : ''}"><span>Pour <b>${esc(p?.joueur)}</b></span><button class="btn ${d ? 'ghost ' : ''}sm" type="button" data-a="priv" data-id="${c.id}">${d ? 'Revoir' : 'Lui montrer'}</button></div>`; }).join('')}</div>` : ''}
      ${g.hints ? `<h3 style="margin-top:28px">Coups de pouce</h3><div class="note">${list(sc.coups.slice(0, g.hints))}</div>` : ''}
      <div class="foot">
        <div class="row">
          ${i > 0 ? '<button class="btn ghost sm" type="button" data-a="prev">Acte précédent</button>' : ''}
          ${sc.coups.length > g.hints ? `<button class="btn ghost sm" type="button" data-a="hint">Coup de pouce (${sc.coups.length - g.hints} restant${sc.coups.length - g.hints > 1 ? 's' : ''})</button>` : ''}
        </div>
        <button class="btn" type="button" data-a="next">${i < n - 1 ? `Passer à l'acte ${i + 2}` : 'Passer à l\'accusation'}</button>
      </div>`;
  } else if (S.tab === 'dossier') {
    body = sc.actes.slice(0, i + 1).map((x, k) => x.publics.length ? `<h3 style="margin-top:20px">Acte ${k + 1} · ${esc(sansNumero(x.titre))}</h3><div class="docs">${x.publics.map(c => docHtml(c)).join('')}</div>` : '').reverse().join('') +
      `<h3 style="margin-top:28px">Les faits</h3><div class="note">${esc(sc.crime.decouverte)} ${esc(sc.crime.faits_publics)}</div>`;
  } else if (S.tab === 'cast') {
    body = castHtml(sc);
  } else {
    body = `<p class="mute">Seul le joueur concerné regarde : le téléphone demande de le lui passer d'abord.</p>
      <div class="privs">${sc.persos.map(p => `<div class="priv"><span><b>${esc(p.joueur)}</b> · ${esc(p.nom)}</span><button class="btn ghost sm" type="button" data-a="fiche" data-id="${p.id}">Revoir</button></div>`).join('')}</div>`;
  }
  $('#jeu').innerHTML = `
    <div class="acthead">
      <div>
        <p class="mute" style="margin:0">Acte ${i + 1} sur ${n}</p>
        <h2>${esc(sansNumero(a.titre))}</h2>
        <div class="dots" aria-hidden="true">${sc.actes.map((_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div>
      </div>
      <div class="timer" id="timer"><div class="t" id="tt" aria-live="off">--:--</div>
        <div class="row" style="justify-content:center;margin-top:6px"><button class="btn ghost sm" type="button" data-a="t-pause" id="t-pause">Pause</button><button class="btn ghost sm" type="button" data-a="t-add">+5 min</button></div>
      </div>
    </div>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${S.tab === k}" data-a="tab" data-t="${k}">${l}</button>`).join('')}</div>
    ${body}`;
  tick();
}
function rDistrib(g) {
  const sc = g.sc;
  const next = sc.persos.find(p => !g.seen[p.id]);
  const nSeen = sc.persos.filter(p => g.seen[p.id]).length;
  if (g.multi) {
    const r = g.remote || {};
    $('#jeu').innerHTML = `
    <p class="mute">${esc(sc.titre)}</p>
    <h2>Distribution des fiches</h2>
    <p>Chacun lit sa fiche sur son téléphone${R ? '' : ` (partie <span class="code">${esc(g.code)}</span>)`}. Pour ceux qui n'en ont pas, passez-leur celui-ci.</p>
    <div class="privs">${sc.persos.map(p => { const st = r[p.id]?.lu ? 'lue sur son téléphone' : g.seen[p.id] ? 'lue' : r[p.id] ? 'connecté' : ''; return `<div class="priv ${r[p.id] ? 'ok' : ''}"><span><b>${esc(p.joueur)}</b>${st ? ` · <span class="okt">${st}</span>` : ''}</span><button class="btn ghost sm" type="button" data-a="fiche" data-id="${p.id}">${g.seen[p.id] ? 'Revoir ici' : 'Lire ici'}</button></div>`; }).join('')}</div>
    <p class="mute small" style="margin-top:12px">${nSeen} sur ${sc.persos.length} ont signalé avoir lu leur fiche. Un téléphone qui ne peut pas répondre n'apparaît pas ici : demandez simplement si tout le monde est prêt.</p>
    <div class="foot">
      <button class="btn ghost" type="button" data-a="back-prepa">Revenir à la préparation</button>
      <button class="btn" type="button" data-a="start-game">Lancer le prologue</button>
    </div>`;
    return;
  }
  $('#jeu').innerHTML = `
    <p class="mute">${esc(sc.titre)}</p>
    <h2>Distribution des fiches</h2>
    <p>Chacun prend le téléphone à son tour, lit sa fiche seul, puis la cache avant de le passer. ${nSeen} sur ${sc.persos.length} ont lu la leur.</p>
    ${next ? `<button class="btn" type="button" data-a="fiche" data-id="${next.id}" style="margin:8px 0 24px">Passer le téléphone à ${esc(next.joueur)}</button>` : '<p class="note">Tout le monde a lu sa fiche. Rangez les téléphones, servez à boire : on peut commencer.</p>'}
    <div class="privs">${sc.persos.map(p => `<div class="priv ${g.seen[p.id] ? 'done' : ''}"><span><b>${esc(p.joueur)}</b>${g.seen[p.id] ? ' · lue' : ''}</span><button class="btn ghost sm" type="button" data-a="fiche" data-id="${p.id}">${g.seen[p.id] ? 'Revoir' : 'Lire'}</button></div>`).join('')}</div>
    <div class="foot">
      <button class="btn ghost" type="button" data-a="back-prepa">Revenir à la préparation</button>
      <button class="btn" type="button" data-a="start-game" ${next ? 'data-warn="1"' : ''}>Lancer le prologue</button>
    </div>`;
}

/* minuteur */
function startTimer(g) { const a = g.sc.actes[g.acte]; g.timer = { end: Date.now() + (a?.duree_min || 15) * 60000, left: null }; }
function tick() {
  const g = G(), el = $('#tt'); if (!el || !g || g.phase !== 'jeu' || !g.timer) return;
  const left = g.timer.end ? g.timer.end - Date.now() : g.timer.left;
  const s = Math.max(0, Math.round(left / 1000));
  el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  $('#timer').classList.toggle('over', s === 0);
  const pb = $('#t-pause'); if (pb) pb.textContent = g.timer.end ? 'Pause' : 'Reprendre';
  if (s === 0 && g.timer.end && !g.overAt[g.acte]) { g.overAt[g.acte] = 1; save(g); chime(); toast('Temps écoulé pour cet acte'); }
}
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
setInterval(() => { tick(); telTick(); }, 1000);

/* ---------- superposition « passe le téléphone » ---------- */
let ovDone = null;
function handoff(p, sub, bodyFn, onDone, doneLabel) {
  const box = $('#ov-box');
  box.innerHTML = `<div class="pass"><p class="mute">Passe le téléphone à</p><h2>${esc(p.joueur)}</h2><p class="mute">${esc(sub)}</p>
    <div class="bot"><button class="btn" type="button" data-a="ov-go">Je suis ${esc(p.joueur)}</button><button class="btn ghost" type="button" data-a="ov-close">Annuler</button></div></div>`;
  ovDone = { p, bodyFn, onDone, doneLabel: doneLabel || 'J\'ai lu : cacher' };
  $('#ov').hidden = false; document.body.style.overflow = 'hidden';
  box.querySelector('[data-a=ov-go]').focus();
}
function ovGo() {
  if (!ovDone) return;
  $('#ov-box').innerHTML = ovDone.bodyFn() + `<div class="bot"><button class="btn" type="button" data-a="ov-done">${esc(ovDone.doneLabel)}</button></div>`;
  $('#ov').scrollTop = 0;
}
function ovClose(ok) {
  const o = ovDone; ovDone = null;
  if (ok && o?.onDone && o.onDone() === false) { ovDone = o; return; }
  stopSpeak();
  $('#ov').hidden = true; document.body.style.overflow = ''; $('#ov-box').innerHTML = '';
  render();
}

/* ---------- vote ---------- */
function suspects(sc) {
  return sc.persos.map(p => ({ k: 'p:' + p.id, nom: p.nom, sub: `${p.role} · joué par ${p.joueur}` }))
    .concat(sc.pnj.map((p, i) => ({ k: 'n:' + i, nom: p.nom, sub: `${p.role} · non joué` })));
}
function truthKey(sc) {
  const p = sc.persos.find(x => x.coupable) || sc.persos.find(x => same(x.nom, sc.solution.coupable));
  if (p) return 'p:' + p.id;
  const i = sc.pnj.findIndex(x => same(x.nom, sc.solution.coupable));
  return i >= 0 ? 'n:' + i : null;
}
function rVote() {
  const g = G(); if (!g) return show('accueil');
  const sc = g.sc, done = sc.persos.filter(p => g.votes[p.id]).length, next = sc.persos.find(p => !g.votes[p.id]);
  const m = g.multi;
  $('#vote').innerHTML = `
    <p class="mute">${esc(sc.titre)}</p>
    <h2>L'accusation</h2>
    <p>${m ? 'Chacun vote en secret sur son téléphone : qui est coupable, comment, et pourquoi. Ceux qui n\'y arrivent pas votent ici.' : 'Chacun vote en secret : qui est coupable, comment, et pourquoi.'} ${done} vote${done > 1 ? 's' : ''} sur ${sc.persos.length}.</p>
    ${next && !m ? `<button class="btn" type="button" data-a="vote" data-id="${next.id}" style="margin:8px 0 24px">Passer le téléphone à ${esc(next.joueur)}</button>` : next ? '' : '<p class="note">Tous les votes sont là. Baissez la lumière.</p>'}
    <div class="privs">${sc.persos.map(p => { const v = g.votes[p.id]; return `<div class="priv ${v ? 'done' : ''}"><span><b>${esc(p.joueur)}</b>${v ? (v.tel ? ' · a voté sur son téléphone' : ' · a voté') : ''}</span><button class="btn ghost sm" type="button" data-a="vote" data-id="${p.id}">${v ? 'Changer' : m ? 'Voter ici' : 'Voter'}</button></div>`; }).join('')}</div>
    <div class="foot">
      <button class="btn ghost" type="button" data-a="back-jeu">Revenir au dernier acte</button>
      <button class="btn red" type="button" data-a="reveal" ${next ? 'data-warn="1"' : ''}>Révéler la vérité</button>
    </div>`;
}
function voteForm(p, sc, cur) {
  cur = cur || {};
  const acc = { moyens: arr(sc.accusation?.moyens), mobiles: arr(sc.accusation?.mobiles) };
  const radios = (name, items, sel) => `<div class="opts">${items.map(x => `<label><input type="radio" name="${name}" value="${esc(x.v)}" ${String(sel) === String(x.v) ? 'checked' : ''}><span><b>${esc(x.l)}</b>${x.s ? `<br><span class="mute small">${esc(x.s)}</span>` : ''}</span></label>`).join('')}</div>`;
  return `<div class="card" style="background:var(--bg)">
    <h2>${esc(p.joueur)}, à toi de juger</h2>
    <h3>Qui est coupable ?</h3>${radios('v-s', suspects(sc).map(s => ({ v: s.k, l: s.nom, s: s.sub })), cur.s)}
    ${acc.moyens.length ? `<h3 style="margin-top:20px">Comment ?</h3>${radios('v-m', acc.moyens.map((m, i) => ({ v: i, l: m })), cur.m)}` : ''}
    ${acc.mobiles.length ? `<h3 style="margin-top:20px">Pourquoi ?</h3>${radios('v-o', acc.mobiles.map((m, i) => ({ v: i, l: m })), cur.o)}` : ''}
    <div class="field" style="margin-top:20px"><label for="v-why">Ton raisonnement en une phrase (lu à la fin, facultatif)</label><input type="text" id="v-why" value="${esc(cur.why || '')}" autocomplete="off"></div>
    <p class="err" id="v-err" role="alert"></p>
  </div>`;
}
function readVoteIn(box) {
  const val = n => box.querySelector(`input[name=${n}]:checked`)?.value;
  const s = val('v-s');
  if (!s) { box.querySelector('#v-err').textContent = 'Choisis au moins un suspect.'; return null; }
  const m = val('v-m'), o = val('v-o');
  return { s, m: m == null ? null : +m, o: o == null ? null : +o, why: box.querySelector('#v-why').value.trim().slice(0, 200), at: Date.now() };
}
function readVote(p) {
  const g = G(), v = readVoteIn($('#ov-box'));
  if (!v) return false;
  g.votes[p.id] = v;
  save(g);
  return true;
}

/* ---------- révélation ---------- */
function scores(g) {
  const sc = g.sc, tk = truthKey(sc), acc = sc.accusation;
  const culprit = sc.persos.find(p => 'p:' + p.id === tk);
  const voters = sc.persos.filter(p => g.votes[p.id] && p !== culprit);
  const found = voters.filter(p => g.votes[p.id].s === tk).length;
  const escaped = culprit && found * 2 < voters.length;
  return sc.persos.map(p => {
    const v = g.votes[p.id] || {};
    let pts = 0; const why = [];
    if (p === culprit) { if (escaped) { pts += 5; why.push('a échappé à la justice'); } else why.push('démasqué'); }
    else {
      if (v.s === tk) { pts += 3; why.push('bon coupable'); }
      if (v.m != null && v.m === acc.moyen_vrai) { pts += 1; why.push('bon moyen'); }
      if (v.o != null && v.o === acc.mobile_vrai) { pts += 2; why.push('bon mobile'); }
    }
    return { p, pts, why: why.join(', ') || 'aucun point' };
  }).sort((a, b) => b.pts - a.pts);
}
/* ce que la révélation montre, étape par étape : rien de plus que l'étape atteinte (c'est aussi ce que reçoivent les téléphones) */
function finData(g) {
  const sc = g.sc, step = g.step || 0, acc = sc.accusation;
  const d = {
    step, sus: suspects(sc).map(s => ({ k: s.k, nom: s.nom })),
    votes: sc.persos.filter(p => g.votes[p.id]).map(p => ({ joueur: p.joueur, s: g.votes[p.id].s, why: g.votes[p.id].why || '' }))
  };
  if (step >= 1) {
    const tk = truthKey(sc), c = sc.persos.find(p => 'p:' + p.id === tk);
    Object.assign(d, {
      tk, coupable: c ? c.nom : sc.solution.coupable, joueur: c ? c.joueur : '', recit: sc.solution.recit,
      comment: acc.moyens[acc.moyen_vrai] || '', pourquoi: acc.mobiles[acc.mobile_vrai] || ''
    });
  }
  if (step >= 2) Object.assign(d, { preuves: sc.solution.preuves, innocents: sc.solution.innocents });
  if (step >= 3) Object.assign(d, { scores: scores(g).map(s => ({ joueur: s.p.joueur, pts: s.pts, why: s.why })), epilogue: sc.epilogue });
  return d;
}
function finHtml(d, host) {
  const step = d.step || 0, sus = arr(d.sus), votes = arr(d.votes);
  const counts = {}; votes.forEach(v => { counts[v.s] = (counts[v.s] || 0) + 1; });
  const max = Math.max(1, ...Object.values(counts));
  const tallied = sus.filter(s => counts[s.k]).sort((a, b) => counts[b.k] - counts[a.k]);
  const nameOf = k => sus.find(s => s.k === k)?.nom || '?';
  const sb = k => host ? `<div class="row">${sayBtn(k)}</div>` : '';
  let h = `<h3 style="margin-top:20px">Les votes</h3>
    ${tallied.length ? `<div class="tally">${tallied.map(s => `<div class="r ${step >= 1 && s.k === d.tk ? 'hit' : ''}"><span>${esc(s.nom)}</span><div class="b"><i style="width:${counts[s.k] / max * 100}%"></i></div><b>${counts[s.k]}</b></div>`).join('')}</div>` : '<p class="mute">Personne n\'a voté.</p>'}
    ${votes.length ? `<div class="note" style="margin-top:14px">${votes.map(v => `<p style="margin:.3em 0"><b>${esc(v.joueur)}</b> accuse ${esc(nameOf(v.s))}${v.why ? ` : « ${esc(v.why)} »` : ''}</p>`).join('')}</div>` : ''}`;
  if (step >= 1) h += `
    <div class="reveal"><p class="mute">Le coupable était…</p>
      <p class="big">${esc(d.coupable)}</p>
      <p>${d.joueur ? `joué par <b>${esc(d.joueur)}</b>` : 'un personnage que personne ne jouait'}</p></div>
    <div class="narr">${esc(d.recit)}${sb('recit')}</div>
    ${d.comment || d.pourquoi ? `<p style="margin-top:14px">${d.comment ? `<b>Comment :</b> ${esc(d.comment)}. ` : ''}${d.pourquoi ? `<b>Pourquoi :</b> ${esc(d.pourquoi)}.` : ''}</p>` : ''}`;
  if (step >= 2) h += `
    <h3 style="margin-top:30px">Les preuves</h3>${list(arr(d.preuves).map(txt))}
    ${arr(d.innocents).length ? `<h3 style="margin-top:26px">Les secrets des innocents</h3><div class="cast">${arr(d.innocents).map(x => `<div class="card"><h3>${esc(x.personnage)}</h3><p>${esc(x.secret_revele)}</p><p class="mute small">${esc(x.pourquoi_innocent)}</p></div>`).join('')}</div>` : ''}`;
  if (step >= 3) h += `
    <h3 style="margin-top:30px">Les scores</h3>
    <p class="mute small">Bon coupable 3 points, bon mobile 2, bon moyen 1. Le coupable gagne 5 points si la majorité ne l'a pas démasqué.</p>
    <div class="score">${arr(d.scores).map((s, i, all) => `<div class="r${all.some(o => o.pts > s.pts) ? '' : ' top'}"><b>${1 + all.filter(o => o.pts > s.pts).length}</b><span>${esc(s.joueur)} <span class="small" style="opacity:.8">· ${esc(s.why)}</span></span><b>${+s.pts || 0} pt${s.pts > 1 ? 's' : ''}</b></div>`).join('')}</div>
    ${d.epilogue ? `<div class="narr" style="margin-top:24px">${esc(d.epilogue)}${sb('epi')}</div>` : ''}`;
  return h;
}
function rFin() {
  const g = G(); if (!g) return show('accueil');
  const step = g.step || 0;
  let h = `<p class="mute">${esc(g.sc.titre)}</p><h2>La vérité</h2>` + finHtml(finData(g), true);
  const nexts = ['Révéler le coupable', 'Les preuves', 'Les scores'];
  h += `<div class="foot">
    <button class="btn ghost" type="button" data-a="home">Accueil</button>
    ${step < 3 ? `<button class="btn" type="button" data-a="step">${nexts[step]}</button>` : R ? '' : '<button class="btn" type="button" data-a="again">Nouvelle enquête avec ce groupe</button>'}
  </div>`;
  $('#fin').innerHTML = h;
}

/* ---------- plusieurs téléphones ----------
   Le téléphone de l'organisateur reste la seule source de vérité. Il publie l'état de la partie
   dans parties/<id> (ce que tout le monde peut voir) et parties/<id>/j/<joueur> (la fiche et les
   indices privés d'un joueur). Les téléphones des joueurs lisent ces documents en direct et
   répondent (fiche lue, vote) par joueurs/<leur id> quand ils peuvent écrire, et par leur
   présence dans la salle sinon. Rien d'autre n'est jamais requis : sans réponse, l'organisateur
   fait voter sur son téléphone, comme avant. */
const CODE_L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const mkCode = () => Array.from({ length: 4 }, () => CODE_L[Math.floor(Math.random() * CODE_L.length)]).join('');
const pubPath = id => `parties/${id}`;
const privPath = (id, pid) => `parties/${id}/j/${pid}`;
function deliverAct(g) { if (g.multi) for (const c of g.sc.actes[g.acte]?.prives || []) g.delivered[c.id] = 1; }

function publicDoc(g) {
  const sc = g.sc, ph = g.phase, joue = ph === 'jeu' || ph === 'vote' || ph === 'fin', vote = ph === 'vote' || ph === 'fin';
  const upto = ph === 'jeu' ? g.acte : joue ? sc.actes.length - 1 : -1;
  const recus = {};
  if (vote) for (const p of sc.persos) if (g.votes[p.id]) recus[p.id] = g.votes[p.id].at || 1;
  return {
    v: 1, ouverte: true, code: g.code || '', titre: sc.titre, accroche: sc.accroche,
    cadre: sc.cadre, victime: sc.victime, crime: { decouverte: sc.crime?.decouverte || '', faits_publics: sc.crime?.faits_publics || '' },
    persos: sc.persos.map(p => ({ id: p.id, joueur: p.joueur, nom: p.nom, ageP: p.ageP || '', role: p.role, pub: p.pub })),
    pnj: sc.pnj, phase: ph, acte: g.acte, nActes: sc.actes.length,
    timer: ph === 'jeu' ? g.timer : null,
    introduction: joue ? sc.introduction : '',
    actes: sc.actes.slice(0, upto + 1).map(a => ({ titre: a.titre, narration: a.narration, consigne: a.consigne, equipes: a.equipes ? a.equipes.map(e => e.join(', ')) : null, duree_min: a.duree_min, publics: a.publics })),
    coups: joue ? sc.coups.slice(0, g.hints) : [],
    accusation: vote ? { moyens: sc.accusation.moyens, mobiles: sc.accusation.mobiles } : null,
    connectes: Object.keys(g.remote || {}),
    recus, fin: ph === 'fin' ? finData(g) : null
  };
}
function privateDoc(g, p) {
  const open = g.phase !== 'prepa', v = g.sc.verite || {};
  return {
    pid: p.id, joueur: p.joueur, nom: p.nom, role: p.role, ageP: p.ageP || '',
    invitation: p.invitation || p.pub, costume: p.costume || '', accessoire: p.accessoire || '',
    vict: g.sc.victime?.nom || '',
    fiche: open ? p.fiche : null,
    coupable: open && !!p.coupable,
    verite: open && p.coupable ? { deroulement: v.deroulement || '', mobile: v.mobile || '' } : null,
    indices: g.sc.actes.flatMap((a, ai) => a.prives.filter(c => c.pour === p.id && g.delivered[c.id]).map(c => ({ ...c, acte: ai })))
  };
}

const pubMem = {};            // chemin -> dernier contenu écrit, pour n'écrire que ce qui change
const pubQueue = new Set();
let pubT = null, pubBusy = false;
const lierG = g => { if (R) { g.cle = g.cle || mkCle(); R.lier(g.id, g.cle); } };
function schedulePub(g) { lierG(g); pubQueue.add(g.id); clearTimeout(pubT); pubT = setTimeout(flushPub, 350); }
async function flushPub() {
  if (!cap.db || pubBusy) return;
  pubBusy = true;
  let cur = null;
  try {
    for (const id of [...pubQueue]) {
      cur = id; pubQueue.delete(id);
      const g = S.games[id];
      if (g?.multi) {
        const docs = [[pubPath(id), publicDoc(g)], ...g.sc.persos.map(p => [privPath(id, p.id), privateDoc(g, p)])];
        for (const [path, body] of docs) {
          const j = JSON.stringify(body);
          if (pubMem[path] === j) continue;
          await cap.db.doc(path).set({ ...JSON.parse(j), updatedAt: Date.now() });
          pubMem[path] = j;
        }
      }
      cur = null;
    }
  } catch (e) {
    console.warn('partage', e);
    const g = cur && S.games[cur];
    if (g && ['invalid_argument', 'not_granted', 'revoked', 'quota_exceeded'].includes(e?.code)) {
      g.multi = false; save(g); pubBusy = false; unpublish(g);
      toast(e.code === 'quota_exceeded' ? 'Plus de place pour partager la partie.' : 'Impossible de partager la partie depuis ce compte.');
      if (G() === g && $('#ov').hidden) render();
    } else if (g) pubQueue.add(g.id);
  }
  pubBusy = false;
  if (pubQueue.size) { clearTimeout(pubT); pubT = setTimeout(flushPub, 1500); }
}
async function unpublish(g) {
  pubQueue.delete(g.id);
  if (!cap.db) return;
  lierG(g);
  while (pubBusy) await sleep(150);
  for (const path of [pubPath(g.id), ...g.sc.persos.map(p => privPath(g.id, p.id))]) {
    delete pubMem[path];
    try { await cap.db.doc(path).delete(); } catch (e) { console.warn('partage', e); }
  }
}

/* l'organisateur écoute les réponses des téléphones */
const H = { gid: null, unsubs: [], fresh: new Set() };
function hostSync() {
  const g = G();
  const want = cap.db && g && g.multi && ['prepa', 'jeu', 'vote', 'fin'].includes(S.view) ? g.id : null;
  if (want === H.gid) return;
  H.unsubs.forEach(u => { try { u(); } catch { } });
  H.unsubs = []; H.gid = want;
  if (!want) return;
  lierG(g);
  /* première ouverture de cette partie ici : on republie, ce qui la remet en tête des parties ouvertes */
  if (!H.fresh.has(want)) { H.fresh.add(want); delete pubMem[pubPath(want)]; schedulePub(g); }
  try {
    H.unsubs.push(cap.db.collection('joueurs').where('g', '==', want).onSnapshot(
      s => { for (const d of s.docs) onSignal(d.data()); },
      e => console.warn('joueurs', e)));
  } catch (e) { console.warn('joueurs', e); }
}
function onSignal(m) {
  if (!m || typeof m !== 'object') return;
  const g = S.games[m.g]; if (!g || !g.multi) return;
  const p = g.sc.persos.find(x => x.id === m.p); if (!p) return;
  g.remote = g.remote || {};
  const r = g.remote[p.id] || (g.remote[p.id] = {});
  let ch = false;
  if (!r.on) { r.on = 1; ch = true; }
  if (m.lu && !r.lu) { r.lu = 1; ch = true; if (g.phase === 'distrib') g.seen[p.id] = 1; }
  const v = m.v;
  if (v && g.phase === 'vote' && typeof v.s === 'string' && suspects(g.sc).some(s => s.k === v.s)) {
    const at = +v.at || 0, cur = g.votes[p.id];
    if (!cur || at > (cur.at || 0)) {
      const idx = (x, n) => Number.isInteger(x) && x >= 0 && x < n ? x : null;
      g.votes[p.id] = { s: v.s, m: idx(v.m, g.sc.accusation.moyens.length), o: idx(v.o, g.sc.accusation.mobiles.length), why: txt(v.why).slice(0, 200), at, tel: 1 };
      ch = true;
    }
  }
  if (!ch) return;
  save(g);
  if (G() === g && ['prepa', 'jeu', 'vote'].includes(S.view) && $('#ov').hidden) render();
}
function startRoom() {
  try {
    cap.room.onPeers(ch => { for (const p of ch.peers) { const m = p.presence?.mdw; if (m) onSignal(m); } }, e => { console.warn('salle', e); T.roomOff = true; });
  } catch (e) { console.warn('salle', e); }
  if (S.tel?.pid) telSignal();
}

/* parties ouvertes, pour l'accueil des joueurs */
const J = { list: [] };
function watchParties() {
  try {
    cap.db.collection('parties').where('ouverte', '==', true).onSnapshot(s => {
      J.list = s.docs.map(d => { const x = d.data() || {}; return { id: d.id, titre: txt(x.titre), code: txt(x.code), n: arr(x.persos).length, phase: txt(x.phase), updatedAt: +x.updatedAt || 0 }; });
      if (S.view === 'accueil') rJoin();
    }, e => console.warn('parties', e));
  } catch (e) { console.warn('parties', e); }
}

/* côté joueur */
const T = { k: '', unsubs: [], gid: null, pub: null, priv: null, state: 'idle', loadT: null, tab: 'acte', ficheOpen: false, key: '', lastPhase: null, lastActe: -1, notified: '', voteEdit: false, voteFail: false, voteT: null, canWrite: null, roomOff: false, chain: Promise.resolve() };
function telSync() {
  const t = S.view === 'tel' && cap.db && S.tel ? S.tel : null;
  const k = t ? `${t.gid}/${t.pid || ''}` : '';
  if (k === T.k) return;
  T.unsubs.forEach(u => { try { u(); } catch { } });
  T.unsubs = []; T.k = k; T.key = ''; T.priv = null; T.brouillon = null; clearTimeout(T.loadT);
  if (!t) { T.state = 'idle'; return; }
  if (R) { R.lier(t.gid, t.cle); if (t.pid) telSignal(); }
  if (T.gid !== t.gid || !T.pub) { T.gid = t.gid; T.pub = null; T.state = 'load'; T.lastPhase = null; T.lastActe = -1; T.notified = ''; }
  if (T.state === 'load') T.loadT = setTimeout(() => { if (T.state === 'load') { T.state = 'slow'; telRefresh(true); } }, 10000);
  try {
    T.unsubs.push(cap.db.doc(pubPath(t.gid)).onSnapshot(s => {
      if (!s.exists && s.metadata?.fromCache) return;
      clearTimeout(T.loadT);
      T.pub = s.exists ? s.data() : null; T.state = s.exists ? 'ok' : 'gone';
      telChanged();
    }, e => { console.warn('partie', e); clearTimeout(T.loadT); T.state = 'gone'; telRefresh(true); }));
    if (t.pid) T.unsubs.push(cap.db.doc(privPath(t.gid, t.pid)).onSnapshot(s => {
      if (!s.exists && s.metadata?.fromCache) return;
      T.priv = s.exists ? s.data() : null; telChanged();
    }, e => console.warn('fiche', e)));
  } catch (e) { console.warn('partie', e); T.state = 'gone'; }
}
function telChanged() { telEvents(); telRefresh(); }
function telRefresh(force) {
  if (S.view !== 'tel') return;
  const k = telKey();
  if (force || k !== T.key) {
    const ecrit = document.activeElement?.id === 'v-why';
    T.key = k; rTel();
    if (ecrit) $('#v-why')?.focus({ preventScroll: true });
    $('#top-info').textContent = T.pub?.titre || ''; }
  else telTick();
}
function telKey() {
  const p = T.pub || {}, v = T.priv || {};
  return JSON.stringify([S.tel?.pid || '', T.state, p.phase, p.acte, arr(p.actes).length, arr(p.coups).length, arr(p.persos).length,
    T.tab, T.ficheOpen, arr(v.indices).length, !!v.fiche, v.invitation || '', p.fin || null, S.tel?.pid ? '' : arr(p.connectes).join(), telVoteState(), T.voteEdit]);
}
function buzz() { try { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.([140, 80, 140]); } catch { } }
function telEvents() {
  const p = T.pub; if (!p || !S.tel?.pid) return;
  if (T.lastPhase && p.phase !== T.lastPhase) {
    T.tab = p.phase === 'vote' ? 'vote' : 'acte'; T.ficheOpen = false; T.voteEdit = false; buzz();
    const m = { distrib: 'Ta fiche secrète est arrivée', jeu: 'La partie commence', vote: 'C\'est l\'heure de l\'accusation', fin: 'La vérité va être révélée' }[p.phase];
    if (m) toast(m);
  } else if (p.phase === 'jeu' && T.lastActe >= 0 && p.acte !== T.lastActe) {
    T.tab = 'acte'; T.ficheOpen = false; buzz(); chime();
    toast(`Acte ${p.acte + 1} : ${sansNumero(p.actes?.[p.acte]?.titre)}`);
  }
  T.lastPhase = p.phase; T.lastActe = p.acte;
  const vus = new Set(S.tel.vus || []);
  const nv = arr(T.priv?.indices).filter(c => !vus.has(c.id)).map(c => c.id).join();
  if (nv && nv !== T.notified) { T.notified = nv; buzz(); chime(); toast('Nouvel indice privé : regarde « Mes indices »'); }
}
function telVoteState() {
  const mine = S.tel?.vote, got = +(T.pub?.recus?.[S.tel?.pid] || 0);
  if (got && (!mine || got >= mine.at)) return 'ok';
  if (mine) return T.voteFail ? 'fail' : 'sent';
  return 'none';
}
const telCanReply = () => (!!cap.room && !T.roomOff) || (cap.canWrite !== false && T.canWrite !== false);
function telSignal() {
  const t = S.tel; if (!t?.pid) return;
  const pay = { g: t.gid, p: t.pid, lu: t.lu ? 1 : 0, v: t.vote || null, at: Date.now() };
  cap.room?.presence({ mdw: pay }).catch(e => { console.warn('salle', e); if (['not_granted', 'revoked'].includes(e?.code)) T.roomOff = true; });
  if (!cap.db || !cap.uid || cap.canWrite === false || T.canWrite === false) return;
  T.chain = T.chain.then(async () => {
    try { await cap.db.doc('joueurs/' + cap.uid).set(pay); T.canWrite = true; }
    catch (e) { console.warn('réponse', e); if (['invalid_argument', 'not_granted', 'revoked'].includes(e?.code)) T.canWrite = false; }
  });
}
function telTick() {
  if (S.view !== 'tel') return;
  const el = $('#tel-tt'), tm = T.pub?.timer; if (!el || !tm) return;
  const left = tm.end ? tm.end - Date.now() : (+tm.left || 0);
  el.textContent = mmss(left);
  $('#tel-timer')?.classList.toggle('over', left <= 0);
  const tp = $('#tel-tp'); if (tp) tp.textContent = tm.end ? '' : 'en pause';
}
function ficheBlock(v, p) {
  if (!v?.fiche) return '<p class="mute">Ta fiche arrive…</p>';
  if (!T.ficheOpen) return `<button class="btn reveal-btn" type="button" data-a="tel-fiche">Personne ne regarde ? Afficher ma fiche</button>`;
  return ficheHtml(v, { vict: v.vict || p.victime?.nom, verite: v.verite, mine: v.indices }) +
    `<div class="row" style="justify-content:center;margin-top:14px"><button class="btn" type="button" data-a="tel-hide">Cacher ma fiche</button></div>`;
}
function rTelPick(el, p) {
  const conn = new Set(arr(p.connectes));
  el.innerHTML = `<p class="mute" style="margin:0">${R ? 'On t\'attend pour une enquête' : `Partie <span class="code">${esc(p.code)}</span>`}</p>
    <h1 style="font-size:clamp(32px,8vw,48px)">${esc(p.titre)}</h1>
    <p style="font-size:19px">${esc(p.accroche)}</p>
    <h2 style="margin-top:28px">Qui es-tu ?</h2>
    <p class="mute">Touche ton prénom. Ce téléphone affichera ta fiche secrète et tes indices : ne le montre à personne.</p>
    <div class="privs">${arr(p.persos).map(x => `<div class="priv"><span><b>${esc(x.joueur)}</b>${conn.has(x.id) ? ' · <span class="mute">déjà connecté</span>' : ''}</span><button class="btn sm" type="button" data-a="tel-pick" data-id="${esc(x.id)}">C'est moi</button></div>`).join('')}</div>
    <div class="foot"><button class="btn ghost" type="button" data-a="tel-leave" data-now="1">Retour à l'accueil</button></div>`;
}
function rTel() {
  const el = $('#tel'); if (!el) return;
  const t = S.tel;
  if (!t) { show('accueil'); return; }
  const out = `<div class="foot"><button class="btn ghost" type="button" data-a="tel-leave" data-now="1">Retour à l'accueil</button></div>`;
  if (!cap.db) {
    el.innerHTML = cap.dbDone ? `<h2>Connexion impossible</h2><p>Pour suivre une partie, ouvrez cette page dans Claude, connecté à votre compte.</p>${out}` : '<p class="mute" style="padding:40px 0">Connexion à la partie…</p>';
    return;
  }
  if (T.state === 'load' || T.state === 'idle') { el.innerHTML = '<p class="mute" style="padding:40px 0">Connexion à la partie…</p>'; return; }
  if (T.state === 'slow' && R) { el.innerHTML = `<h2>La partie n'est pas encore ouverte</h2><p>Gardez cette page ouverte : elle s'affichera toute seule dès que l'organisateur aura ouvert le jeu sur son téléphone. Si ça dure, demandez-lui de le faire.</p>${out}`; return; }
  if (T.state === 'slow') { el.innerHTML = `<h2>La partie ne répond pas</h2><p>Vérifiez la connexion du téléphone : la page continue d'essayer toute seule.</p>${out}`; return; }
  const p = T.pub;
  if (!p) { el.innerHTML = `<h2>Partie introuvable</h2><p>L'organisateur l'a arrêtée, ou elle est terminée.</p>${out}`; return; }
  const me = arr(p.persos).find(x => x.id === t.pid);
  if (!me) return rTelPick(el, p);
  const v = T.priv, nom = v?.nom || me.nom, ph = p.phase;
  const actes = arr(p.actes), mine = arr(v?.indices), vus = new Set(t.vus || []);
  const nNew = mine.filter(c => !vus.has(c.id)).length;
  const nPub = actes.reduce((s, a) => s + arr(a.publics).length, 0);
  const foot = `<div class="foot"><button class="btn ghost sm" type="button" data-a="tel-change">Changer de joueur</button><button class="btn ghost sm" type="button" data-a="tel-leave">Quitter la partie</button></div>`;
  let h = `<p class="mute" style="margin:0 0 6px">${R ? '' : `Partie <span class="code">${esc(p.code)}</span> · `}${esc(me.joueur)}, alias ${esc(nom)}</p>`;

  if (ph === 'prepa') {
    h += `<h2>Bonsoir ${esc(me.joueur)}</h2>
      <p style="font-size:19px">Ce soir, tu joues <b>${esc(nom)}</b>${me.role ? `, ${esc(me.role)}` : ''}.</p>
      ${v ? `<div class="docs" style="grid-template-columns:minmax(0,1fr)"><article class="doc lettre"><div class="kind">Ton invitation</div><h4>${esc(nom)}</h4><div class="body" style="font-size:21px">${esc(v.invitation)}</div></article></div>
      ${v.costume || v.accessoire ? `<div class="note" style="margin-top:16px">${v.costume ? `<p style="margin:0 0 .4em"><b>Ta tenue :</b> ${esc(v.costume)}</p>` : ''}${v.accessoire ? `<p style="margin:0"><b>Ton accessoire :</b> ${esc(v.accessoire)}</p>` : ''}</div>` : ''}` : '<p class="mute">Chargement de ton invitation…</p>'}
      <p class="note" style="margin-top:16px">La partie n'a pas encore commencé. Ta fiche secrète arrivera ici quand l'organisateur lancera la distribution : garde la page ouverte.</p>`;
  } else if (ph === 'distrib') {
    h += `<h2>Ta fiche secrète</h2><p>Lis-la seul, sans la montrer à personne. Tu pourras la relire pendant toute la partie.</p>
      ${ficheBlock(v, p)}
      <p class="note" style="margin-top:16px">Quand tout le monde aura lu, l'organisateur lancera le prologue.</p>`;
  } else if (ph === 'fin') {
    const d = p.fin || {};
    h += `<h2>La vérité</h2>${finHtml(d, false)}${(d.step || 0) < 3 ? '<p class="mute" style="margin-top:20px">L\'organisateur dévoile la suite…</p>' : ''}`;
  } else {
    const tabs = (ph === 'vote' ? [['vote', 'Accusation']] : [['acte', `Acte ${(p.acte || 0) + 1}`]]).concat([
      ['indices', `Mes indices (${mine.length})${nNew && T.tab !== 'indices' ? '<i class="pip" aria-label="nouveau"></i>' : ''}`],
      ['dossier', `Dossier (${nPub})`], ['fiche', 'Ma fiche'], ['cast', 'Personnages']]);
    if (!tabs.some(([k]) => k === T.tab)) T.tab = tabs[0][0];
    let body = '';
    if (T.tab === 'acte') {
      const i = p.acte || 0, a = actes[i] || {};
      body = `${i === 0 && p.introduction ? `<h3>Prologue</h3><div class="narr">${esc(p.introduction)}</div><div style="height:22px"></div>` : ''}
        <div class="narr">${esc(a.narration)}</div>
        ${a.consigne ? `<p style="margin-top:16px"><b>Ce que vous faites maintenant :</b> ${esc(a.consigne)}</p>` : ''}
        ${equipesHtml(a, me.joueur)}
        ${arr(a.publics).length ? `<h3 style="margin-top:28px">Nouveaux indices</h3><div class="docs">${arr(a.publics).map(c => docHtml(c, { isNew: 1 })).join('')}</div>` : ''}
        ${nNew ? `<p class="note" style="margin-top:18px">Tu as reçu un indice privé : onglet « Mes indices ».</p>` : ''}
        ${arr(p.coups).length ? `<h3 style="margin-top:28px">Coups de pouce</h3><div class="note">${list(arr(p.coups).map(txt))}</div>` : ''}`;
    } else if (T.tab === 'vote') {
      const st = telVoteState();
      if (st !== 'ok' && !telCanReply()) body = `<div class="note"><p><b>Ton téléphone ne peut pas envoyer de vote</b> : la page t'a été partagée en lecture seule.</p><p style="margin:0">Vote sur le téléphone de l'organisateur, il te le passera. En attendant, relis ta fiche et le dossier.</p></div>`;
      else if (st === 'none' || T.voteEdit) body = voteForm(me, p, T.brouillon || t.vote) + `<div class="row" style="margin-top:14px"><button class="btn" type="button" data-a="tel-vote">Envoyer mon vote</button></div><p class="mute small" style="margin-top:8px">Ton vote reste secret jusqu'à la révélation.</p>`;
      else if (st === 'sent') body = `<div class="note"><p style="margin:0"><b>Vote envoyé.</b> En attente de l'organisateur…</p></div>`;
      else if (st === 'fail' && R) body = `<div class="note"><p><b>L'organisateur n'a pas encore reçu ton vote.</b> Son téléphone est peut-être en veille : garde cette page ouverte, le vote partira tout seul. Sinon, dis-lui ton choix en privé, il peut le saisir pour toi.</p><button class="btn ghost sm" type="button" data-a="tel-vote-retry">Renvoyer maintenant</button></div>`;
      else if (st === 'fail') body = `<div class="note"><p><b>Ton vote n'arrive pas jusqu'à l'organisateur.</b> Vote sur son téléphone : il te le passera.</p><button class="btn ghost sm" type="button" data-a="tel-vote-retry">Réessayer d'envoyer</button></div>`;
      else body = `<div class="note"><p style="margin:0"><b>Ton vote est enregistré.</b> Attends la révélation…</p></div><div class="row" style="margin-top:14px"><button class="btn ghost sm" type="button" data-a="tel-revote">Changer mon vote</button></div>`;
    } else if (T.tab === 'indices') {
      body = mine.length ? `<p class="mute">Toi seul les as. Tu en parles… ou pas.</p><div class="docs">${mine.slice().reverse().map(c => docHtml(c, { priv: 1, isNew: !vus.has(c.id) })).join('')}</div>`
        : '<p class="mute">Aucun indice privé pour l\'instant : ils arrivent ici, au fil des actes.</p>';
      if (nNew) { t.vus = [...new Set([...vus, ...mine.map(c => c.id)])]; lsSave(); }
    } else if (T.tab === 'dossier') {
      body = actes.map((x, k) => arr(x.publics).length ? `<h3 style="margin-top:20px">Acte ${k + 1} · ${esc(sansNumero(x.titre))}</h3><div class="docs">${arr(x.publics).map(c => docHtml(c)).join('')}</div>` : '').reverse().join('') +
        `<h3 style="margin-top:28px">Les faits</h3><div class="note">${esc(p.crime?.decouverte)} ${esc(p.crime?.faits_publics)}</div>`;
    } else if (T.tab === 'fiche') body = ficheBlock(v, p);
    else body = castHtml({ victime: p.victime || {}, persos: arr(p.persos), pnj: arr(p.pnj) });
    const i = p.acte || 0, n = p.nActes || actes.length;
    h += ph === 'jeu' ? `<div class="acthead">
        <div><p class="mute" style="margin:0">Acte ${i + 1} sur ${n}</p><h2>${esc(sansNumero(actes[i]?.titre))}</h2>
          <div class="dots" aria-hidden="true">${Array.from({ length: n }, (_, k) => `<i class="${k <= i ? 'on' : ''}"></i>`).join('')}</div></div>
        <div class="timer" id="tel-timer"><div class="t" id="tel-tt" aria-live="off">--:--</div><div class="small mute" id="tel-tp"></div></div>
      </div>` : `<h2>L'accusation</h2><p>Qui est coupable, comment, et pourquoi ? Relis tes indices avant de voter.</p>`;
    h += `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${T.tab === k}" data-a="tel-tab" data-t="${k}">${l}</button>`).join('')}</div>${body}`;
  }
  el.innerHTML = h + foot;
  telTick();
}

/* ---------- actions ---------- */
const A = {
  home: () => show('accueil'),
  new: () => { if (!S.draft) S.draft = defaultDraft(); show('config'); },
  resume: () => openGame(S.curId),
  open: b => openGame(b.dataset.id),
  del: b => {
    if (!armed(b, 'Confirmer la suppression')) return;
    const gone = S.games[b.dataset.id];
    if (gone?.multi) unpublish(gone);
    delete S.games[b.dataset.id]; dbDirty.add(b.dataset.id);
    if (S.curId === b.dataset.id) S.curId = null;
    save(); render();
  },
  'add-pl': () => { const d = S.draft; if (d.joueurs.length >= 12) return; d.joueurs.push({ prenom: '', age: '', genre: '', trait: '' }); d.exemple = false; lsSave(); rConfig(); $(`#pl-n-${d.joueurs.length - 1}`)?.focus(); },
  'rm-pl': b => { const d = S.draft; if (d.joueurs.length <= 3) return; d.joueurs.splice(+b.dataset.i, 1); d.exemple = false; lsSave(); rConfig(); },
  demo: () => {
    const cfg = readCfg(4, 6);
    if (!cfg) { if (S.draft.joueurs.length > 6 || S.draft.joueurs.length < 4) $('#cfg-err').textContent = 'L\'enquête de démonstration se joue de 4 à 6 joueurs.'; return; }
    newGame({ ...cfg, ton: 'famille', duree: 'courte', mode: 'joueur' }, buildDemo(cfg));
    show('prepa');
  },
  'gen-cancel': () => { S.gen?.ctl.abort(); genStop(); show('config'); },
  'gen-retry': () => { if (S.gen) startGen(S.gen.cfg); },
  copy: async b => {
    const g = G(), p = g.sc.persos.find(x => x.id === b.dataset.id);
    try { await navigator.clipboard.writeText((p.invitation || p.pub) + (R && g.multi ? `\n\nTon lien pour jouer (à ouvrir sur ton téléphone) : ${lienDe(g, p.id)}` : '')); toast(`Invitation de ${p.joueur} copiée`); }
    catch { toast('Copie impossible ici : sélectionnez le texte à la main.'); }
  },
  'to-distrib': () => { const g = G(); g.phase = 'distrib'; save(g); show('jeu'); },
  'back-prepa': () => { const g = G(); g.phase = 'prepa'; save(g); show('prepa'); },
  fiche: b => {
    const g = G(), p = g.sc.persos.find(x => x.id === b.dataset.id);
    handoff(p, 'pour lire sa fiche secrète', () => ficheHtml(p, ficheCtx(g, p)), () => { if (g.phase === 'distrib') { g.seen[p.id] = 1; save(g); } });
  },
  'start-game': b => {
    if (b.dataset.warn && !armed(b, 'Certains n\'ont pas lu leur fiche : lancer quand même ?')) return;
    const g = G(); g.phase = 'jeu'; g.acte = 0; startTimer(g); deliverAct(g); S.tab = 'acte'; save(g); show('jeu');
  },
  tab: b => { S.tab = b.dataset.t; stopSpeak(); rJeu(); },
  priv: b => {
    const g = G(), c = g.sc.actes.flatMap(a => a.prives).find(x => x.id === b.dataset.id);
    const p = g.sc.persos.find(x => x.id === c.pour);
    handoff(p, 'pour un indice que lui seul doit lire', () => `<div class="docs" style="grid-template-columns:minmax(0,1fr)">${docHtml(c, { priv: 1 })}</div><p class="mute" style="text-align:center">Tu en parles… ou pas. Tu le retrouveras dans ta fiche.</p>`, () => { g.delivered[c.id] = 1; save(g); });
  },
  hint: b => { if (!armed(b, 'Sûrs ? Révéler un coup de pouce')) return; const g = G(); g.hints++; save(g); rJeu(); },
  next: b => {
    const g = G(), a = g.sc.actes[g.acte];
    if (a.prives.some(c => !g.delivered[c.id]) && !armed(b, 'Des indices privés n\'ont pas été lus : continuer ?')) return;
    if (g.acte < g.sc.actes.length - 1) { g.acte++; startTimer(g); deliverAct(g); S.tab = 'acte'; save(g); show('jeu'); chime(); }
    else { g.phase = 'vote'; save(g); show('vote'); }
  },
  prev: b => { if (!armed(b, 'Revenir à l\'acte précédent ?')) return; const g = G(); g.acte = Math.max(0, g.acte - 1); startTimer(g); save(g); show('jeu'); },
  't-pause': () => { const g = G(); if (!g.timer) return; if (g.timer.end) { g.timer.left = g.timer.end - Date.now(); g.timer.end = null; } else { g.timer.end = Date.now() + Math.max(0, g.timer.left); g.timer.left = null; } save(g); tick(); },
  't-add': () => { const g = G(); if (!g.timer) return; if (g.timer.end) g.timer.end = Math.max(Date.now(), g.timer.end) + 300000; else g.timer.left = Math.max(0, g.timer.left) + 300000; g.overAt[g.acte] = 0; save(g); tick(); },
  say: b => {
    const g = G(), sc = g.sc;
    const t = { intro: sc.introduction, narr: sc.actes[g.acte]?.narration, recit: sc.solution.recit, epi: sc.epilogue }[b.dataset.k];
    say(t, b);
  },
  vote: b => {
    const g = G(), p = g.sc.persos.find(x => x.id === b.dataset.id);
    handoff(p, 'pour voter en secret', () => voteForm(p, g.sc, g.votes[p.id]), () => readVote(p), 'Valider mon vote');
  },
  'back-jeu': () => { const g = G(); g.phase = 'jeu'; save(g); show('jeu'); },
  reveal: b => {
    if (b.dataset.warn && !armed(b, 'Tout le monde n\'a pas voté : révéler quand même ?')) return;
    const g = G(); g.phase = 'fin'; g.step = 0; save(g); show('fin');
  },
  step: () => { const g = G(); g.step = Math.min(3, (g.step || 0) + 1); save(g); rFin(); if (g.step === 1) chime(); },
  again: () => { const g = G(); S.draft = { ...JSON.parse(JSON.stringify(g.cfg)), ton: 'auto', exemple: false }; if (!M.DECORS.some(d => d.id === S.draft.decor)) S.draft.decor = 'manoir'; show('config'); },
  'ov-go': () => ovGo(),
  'ov-done': () => ovClose(true),
  'ov-close': () => ovClose(false),

  /* site du jeu : récupérer une enquête écrite dans Claude, envoyer le lien */
  emporter: b => {
    const g = S.games[b.dataset.id]; if (!g) return;
    $('#ov-box').innerHTML = `<p class="mute" style="margin:0">${esc(g.sc.titre)}</p>${exportCard(g)}
      ${g.phase === 'prepa' ? '' : '<p class="mute small" style="margin:0">Sur le site, la partie reprend du début. Celle d\'ici ne change pas.</p>'}
      <div class="bot"><button class="btn ghost" type="button" data-a="ov-close">Fermer</button></div>`;
    $('#ov').hidden = false; $('#ov').scrollTop = 0; document.body.style.overflow = 'hidden';
  },
  exporter: async b => {
    const t = exporter(S.games[b.dataset.id]), box = b.closest('.mc').querySelector('.exp'), ta = box.querySelector('textarea');
    try { await navigator.clipboard.writeText(t); toast('Enquête copiée : ouvrez maintenant le site du jeu'); }
    catch { box.hidden = false; ta.value = t; ta.focus(); ta.select(); }
  },
  coller: async () => {
    $('#coller').hidden = false; $('#coller-err').textContent = '';
    let t = null;
    try { t = await navigator.clipboard.readText(); } catch { }
    if (t && ENQ.test(t)) return importer(t);
    $('#coller-err').textContent = t == null ? 'Collez l\'enquête dans le cadre ci-dessus.' : 'Aucune enquête dans ce que vous avez copié. Dans Claude, touchez d\'abord « Copier l\'enquête ».';
    $('#coller-t').focus();
  },
  'coller-ok': () => importer($('#coller-t').value),
  'lien-part': async () => {
    const g = G(), url = lienDe(g);
    if (!navigator.share) return A['lien-copie']();
    try { await navigator.share({ title: g.sc.titre, text: `« ${g.sc.titre} » : ouvre ce lien sur ton téléphone et touche ton prénom.`, url }); }
    catch (e) { if (e?.name !== 'AbortError') A['lien-copie'](); }
  },
  'lien-copie': async () => {
    try { await navigator.clipboard.writeText(lienDe(G())); toast('Lien copié : collez-le dans votre groupe'); }
    catch { $('#lien')?.select(); toast('Copiez le lien affiché à la main.'); }
  },

  /* plusieurs téléphones : côté organisateur */
  'multi-on': () => {
    const g = G(); if (!g || !cap.db) return;
    g.multi = true; g.code = g.code || mkCode(); g.remote = g.remote || {};
    if (g.phase === 'jeu') deliverAct(g);
    save(g); render();
    toast(R ? 'Partie ouverte aux téléphones' : `Partie ${g.code} ouverte aux téléphones`);
  },
  'multi-off': b => {
    if (!armed(b, 'Confirmer : les téléphones des joueurs seront déconnectés')) return;
    const g = G(); g.multi = false; unpublish(g); save(g); render();
  },

  /* plusieurs téléphones : côté joueur */
  join: b => { S.tel = { gid: b.dataset.id, pid: null, vus: [], at: Date.now() }; T.tab = 'acte'; lsSave(); show('tel'); },
  'tel-resume': () => { if (S.tel) show('tel'); },
  'tel-pick': b => {
    S.tel.pid = b.dataset.id; S.tel.lu = 0; S.tel.vote = null; S.tel.at = Date.now();
    T.tab = 'acte'; T.ficheOpen = false; lsSave(); render(); telSignal(); window.scrollTo(0, 0);
  },
  'tel-tab': b => { T.tab = b.dataset.t; T.ficheOpen = false; telRefresh(true); window.scrollTo(0, 0); },
  'tel-fiche': () => {
    T.ficheOpen = true;
    if (!S.tel.lu && T.priv?.fiche) { S.tel.lu = 1; lsSave(); telSignal(); }
    telRefresh(true);
  },
  'tel-hide': () => { T.ficheOpen = false; telRefresh(true); window.scrollTo(0, 0); },
  'tel-vote': () => {
    const v = readVoteIn($('#tel')); if (!v) return;
    S.tel.vote = v; T.brouillon = null; T.voteEdit = false; T.voteFail = false; lsSave(); telSignal();
    clearTimeout(T.voteT);
    T.voteT = setTimeout(() => { if (telVoteState() === 'sent') { T.voteFail = true; telRefresh(); } }, 12000);
    telRefresh(true); window.scrollTo(0, 0);
  },
  'tel-revote': () => { T.voteEdit = true; T.voteFail = false; telRefresh(true); },
  'tel-vote-retry': () => {
    if (!S.tel?.vote) return;
    S.tel.vote.at = Date.now(); T.voteFail = false; lsSave(); telSignal();
    clearTimeout(T.voteT);
    T.voteT = setTimeout(() => { if (telVoteState() === 'sent') { T.voteFail = true; telRefresh(); } }, 12000);
    telRefresh(true);
  },
  'tel-change': b => {
    if (!armed(b, 'Confirmer : changer de joueur')) return;
    S.tel.pid = null; S.tel.lu = 0; S.tel.vote = null; S.tel.vus = []; lsSave();
    cap.room?.presence({ mdw: null }).catch(() => { });
    render();
  },
  'tel-leave': b => {
    if (b.dataset.now !== '1' && !armed(b, 'Confirmer : quitter la partie')) return;
    S.tel = null; lsSave();
    if (R) history.replaceState(null, '', location.pathname);
    cap.room?.presence({ mdw: null }).catch(() => { });
    show('accueil');
  }
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const f = A[b.dataset.a];
  if (f) { e.preventDefault(); f(b, e); }
});
/* un vote en cours de saisie survit aux mises à jour de l'écran et aux allers-retours entre onglets */
$('#tel').addEventListener('input', e => {
  if (!/^v-/.test(e.target.name || e.target.id)) return;
  const val = n => $(`#tel input[name=${n}]:checked`)?.value ?? null;
  T.brouillon = { s: val('v-s'), m: val('v-m'), o: val('v-o'), why: $('#tel #v-why').value };
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ov').hidden) ovClose(false); });
$('#home-btn').addEventListener('click', () => show('accueil'));
$('#new-btn').addEventListener('click', () => A.new());
$('#resume-btn').addEventListener('click', () => A.resume());
$('#demo-btn').addEventListener('click', () => A.demo());
$('#gen-cancel').addEventListener('click', () => A['gen-cancel']());
$('#gen-retry').addEventListener('click', () => A['gen-retry']());
$('#gen-demo').addEventListener('click', () => { show('config'); A.demo(); });
$('#add-pl').addEventListener('click', () => A['add-pl']());
$('#cfg-form').addEventListener('input', onCfgInput);
$('#cfg-form').addEventListener('change', onCfgInput);
$('#cfg-form').addEventListener('submit', e => { e.preventDefault(); const cfg = readCfg(); if (cfg) startGen(cfg); });

/* ---------- passage de Claude au site ----------
   L'identifiant et la clé de la partie voyagent avec l'enquête : la recoller plus tard, même sur un autre
   téléphone, rouvre la même partie et les liens déjà envoyés restent bons. */
const ENQ = /MDW1\.([A-Za-z0-9+/=]+)/;
function exporter(g) {
  if (!g.cle) { g.cle = mkCle(); save(g); }
  const u = new TextEncoder().encode(JSON.stringify({ id: g.id, cle: g.cle, createdAt: g.createdAt, cfg: g.cfg, sc: g.sc }));
  let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
  return 'MDW1.' + btoa(s);
}
function importer(t) {
  const err = m => { $('#coller').hidden = false; $('#coller-err').textContent = m; };
  const m = ENQ.exec(String(t || '').replace(/\s+/g, ''));
  if (!m) return err('Ce texte n\'est pas une enquête. Dans Claude, touchez « Copier l\'enquête », puis revenez ici.');
  let o; try { o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1]), c => c.charCodeAt(0)))); } catch { }
  const ok = x => typeof x === 'string' && /^[\w-]{1,40}$/.test(x), sc = o?.sc;
  if (!o || !/^[a-z0-9]{6,40}$/.test(o.id || '') || !/^[0-9a-f]{32}$/.test(o.cle || '') || !sc?.titre || !o.cfg || !Array.isArray(sc.persos) || !Array.isArray(sc.actes) || !sc.persos.length || !sc.actes.length
    || !sc.persos.every(p => ok(p?.id)) || !sc.actes.every(a => Array.isArray(a?.prives) && Array.isArray(a?.publics) && a.prives.every(c => ok(c?.id))))
    return err('L\'enquête est arrivée incomplète. Recopiez-la depuis Claude et réessayez.');
  $('#coller').hidden = true; $('#coller-t').value = '';
  if (location.hash) history.replaceState(null, '', location.pathname);
  const deja = S.games[o.id];
  if (deja) { toast('Cette enquête est déjà ici : on la rouvre'); return openGame(o.id); }
  newGame(o.cfg, sc, { id: o.id, cle: o.cle, createdAt: +o.createdAt || Date.now() });
  show('prepa');
  toast('Enquête prête : envoyez le lien à vos invités');
}
const LIEN = /^#j=([a-z0-9]{6,40})\.([0-9a-f]{32})(?:\.([\w-]{1,40}))?$/;
function lireLien() {
  const m = R && LIEN.exec(location.hash); if (!m) return false;
  const [, gid, cle, pid] = m;
  /* l'organisateur ouvre son propre lien : ce téléphone mène déjà la partie */
  if (S.games[gid]) { openGame(gid); toast('Ce téléphone mène déjà la partie'); return true; }
  if (S.tel?.gid !== gid || S.tel.cle !== cle) S.tel = { gid, cle, pid: null, vus: [], at: Date.now() };
  if (pid && S.tel.pid !== pid) Object.assign(S.tel, { pid, lu: 0, vote: null, vus: [] });
  S.tel.at = Date.now(); T.tab = 'acte'; T.ficheOpen = false; lsSave(); show('tel');
  return true;
}
if (R) {
  window.addEventListener('hashchange', () => { if (!lireLien() && location.hash === '#coller') show('accueil'); });
  let t = null;
  R.statut(v => { clearTimeout(t); if (v !== false) $('#net').hidden = true; else t = setTimeout(() => { $('#net').hidden = false; }, 6000); });
}

/* ---------- démarrage ---------- */
function start(data) {
  const src = data && data.games ? data : lsLoad();
  S.games = src.games || {};
  S.curId = src.curId && S.games[src.curId] ? src.curId : null;
  S.draft = src.draft || null;
  S.tel = src.tel && src.tel.gid ? src.tel : null;
  S.tab = data?.tab || 'acte';
  if (lireLien()) return;
  const v = data?.view;
  if (v === 'tel' && S.tel) show('tel');
  else if (v && v !== 'gen' && v !== 'tel' && (v === 'accueil' || v === 'config' || G())) show(v);
  /* un joueur qui recharge sa page en pleine partie y revient directement */
  else if (!v && S.tel?.pid && Date.now() - (S.tel.at || 0) < 12 * 3600000) show('tel');
  else show('accueil');
}
window.claude?.hot?.snapshot?.(() => ({ games: S.games, curId: S.curId, draft: S.draft, tel: S.tel, view: S.view, tab: S.tab }));
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
})();
