/* Relais entre les téléphones, pour la version du jeu hors de Claude (aucun compte requis).

   Le téléphone de l'organisateur reste la seule source de vérité. Les téléphones échangent de
   petits messages par deux relais MQTT publics en parallèle : le premier est rapide, le second
   garde le dernier message pour ceux qui arrivent plus tard. Si l'un tombe, l'autre suffit.

   Tout est chiffré (AES-GCM). La clé n'existe que dans le lien d'invitation, après le « # », que
   les navigateurs n'envoient à aucun serveur. Le nom du canal est dérivé de la clé : un relais ne
   voit passer que du bruit sur un canal au nom quelconque.

   Chaque document porte un numéro croissant : on ne garde que le plus récent, donc un message reçu
   deux fois, ou dans le désordre, est sans effet. Un appareil qui se (re)connecte dit ce qu'il
   cherche et ce qu'il a déjà ; ceux qui ont plus récent le lui renvoient.

   app.js s'en sert à travers `db`, qui imite la petite partie de la base de Claude qu'il utilise. */
(() => {
'use strict';
const RELAIS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const GARDE = 10 * 86400;          // durée de conservation par le relais, en secondes
const enc = new TextEncoder(), dec = new TextDecoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array(s.match(/../g).map(x => parseInt(x, 16)));
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const alea = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const moi = alea(6);               // cette page, le temps qu'elle est ouverte

const statuts = new Set();
let enLigne = null;
function majStatut() {
  const actives = [...salles.values()].filter(s => s.ouverte);
  const v = actives.length ? actives.some(s => s.connecte()) : null;
  if (v !== enLigne) { enLigne = v; statuts.forEach(f => f(v)); }
}

class Salle {
  constructor(cle) {
    this.cle = cle; this.ouverte = false; this.clients = []; this.abos = [];
    this.miens = new Map();        // chemin -> { n, d } : ce que cet appareil publie
    this.vus = new Map();          // chemin -> { n, d } : ce qu'il a reçu
    this.appels = new Set(); this.nAppel = 0; this.dernierAppel = 0;
    this.repos = null; this.minuterie = null;
    this.pret = (async () => {
      const brut = unhex(cle);
      this.k = await crypto.subtle.importKey('raw', brut, 'AES-GCM', false, ['encrypt', 'decrypt']);
      this.canal = 'mdw1/' + hex(await crypto.subtle.digest('SHA-256', enc.encode('canal:' + cle))).slice(0, 32) + '/';
    })();
  }
  connecte() { return this.clients.some(c => c.connected); }

  /* ----- connexion ----- */
  ouvrir() {
    clearTimeout(this.repos); this.repos = null;
    if (this.ouverte) return;
    this.ouverte = true;
    this.pret.then(() => { if (this.ouverte && !this.clients.length) this.brancher(); });
    this.minuterie = setInterval(() => {
      const manque = this.abos.some(a => !a.prefixe && !this.vus.has(a.chemin));
      if (Date.now() - this.dernierAppel > (manque ? 5000 : 20000)) this.appeler();
    }, 2500);
    majStatut();
  }
  brancher() {
    this.clients = RELAIS.map(url => {
      const c = window.mqtt.connect(url, { protocolVersion: 5, clean: true, clientId: 'mdw_' + alea(8), keepalive: 30, connectTimeout: 20000, reconnectPeriod: 2500, resubscribe: false });
      c.du = new Set(); c.occupe = false;
      c.on('connect', () => {
        majStatut();
        const sujets = this.abos.map(a => this.sujet(a));
        c.subscribe([...new Set([...sujets, this.canal + 'h'])], { qos: 1 }, () => this.appeler(c));
        for (const chemin of this.miens.keys()) this.envoyer(chemin, c);
      });
      c.on('close', majStatut);
      c.on('error', e => console.warn('relais', url, e?.message || e));
      c.on('message', (t, m) => { this.recevoir(t, m); });
      return c;
    });
  }
  fermer() {
    clearInterval(this.minuterie); clearTimeout(this.repos);
    this.ouverte = false;
    this.clients.forEach(c => { try { c.end(true); } catch { } });
    this.clients = []; majStatut();
  }
  /* au retour de veille, la connexion est souvent morte sans que le téléphone le sache */
  rebrancher() {
    if (!this.ouverte) return;
    this.clients.forEach(c => { try { c.end(true); } catch { } });
    this.clients = []; this.pret.then(() => { if (this.ouverte && !this.clients.length) this.brancher(); });
  }
  veiller() {
    clearTimeout(this.repos);
    this.repos = this.abos.length ? null : setTimeout(() => this.fermer(), 60000);
  }

  /* ----- messages ----- */
  sujet(a) { return this.canal + a.chemin + (a.prefixe ? '+' : ''); }
  async chiffrer(chemin, o) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(chemin) }, this.k, enc.encode(JSON.stringify(o))));
    const out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12);
    return b64(out);
  }
  /* Une file par relais : un message à la fois, l'état de la partie d'abord, et toujours la dernière
     version de chaque document. Un relais public refuse les rafales (EMQX : une dizaine de messages) :
     un envoi refusé reste dans la file et repart un peu plus tard. */
  envoyer(chemin, seul) {
    for (const c of seul ? [seul] : this.clients) { c.du.add(chemin); this.vider(c); }
  }
  async vider(c) {
    if (c.occupe || !c.connected) return;   // à la connexion, tout est remis dans la file
    c.occupe = true;
    try {
      await this.pret;
      while (c.connected && c.du.size) {
        const chemin = c.du.has('p') ? 'p' : c.du.values().next().value, m = this.miens.get(chemin);
        c.du.delete(chemin);
        if (!m) continue;
        const corps = await this.chiffrer(chemin, m);
        const recu = await new Promise(r => {
          const t = setTimeout(r, 8000, false);
          c.publish(this.canal + chemin, corps, { qos: 1, retain: true, properties: { messageExpiryInterval: GARDE } }, e => { clearTimeout(t); r(!e); });
        });
        if (!recu) { c.du.add(chemin); await new Promise(r => setTimeout(r, 1200)); }
      }
    } catch (e) { console.warn('relais', e); }
    c.occupe = false;
  }
  async appeler(seul) {
    this.dernierAppel = Date.now();
    try {
      await this.pret;
      if (!this.abos.length) return;
      const ai = {}; for (const [k, v] of this.vus) ai[k] = v.n;
      const corps = await this.chiffrer('h', { de: moi, s: ++this.nAppel, veut: this.abos.map(a => [a.chemin, a.prefixe ? 1 : 0]), ai });
      for (const c of (seul ? [seul] : this.clients)) if (c.connected) c.publish(this.canal + 'h', corps, { qos: 0 });
    } catch (e) { console.warn('relais', e); }
  }
  async recevoir(sujet, m) {
    if (!m?.length || !sujet.startsWith(this.canal)) return;
    const chemin = sujet.slice(this.canal.length);
    let o;
    try {
      const b = unb64(dec.decode(m));
      o = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(chemin) }, this.k, b.slice(12))));
    } catch { return; }              // pas pour nous
    if (chemin === 'h') {
      const id = o.de + ':' + o.s;
      if (o.de === moi || this.appels.has(id)) return;
      this.appels.add(id); if (this.appels.size > 400) this.appels = new Set([...this.appels].slice(-100));
      for (const [k, v] of this.miens)
        if (v.n > (o.ai?.[k] || 0) && (o.veut || []).some(([c, p]) => p ? k.startsWith(c) : k === c)) this.envoyer(k);
      return;
    }
    if (!(o.n > (this.vus.get(chemin)?.n || 0))) return;
    this.vus.set(chemin, { n: o.n, d: o.d });
    for (const a of [...this.abos]) if (a.prefixe ? chemin.startsWith(a.chemin) : chemin === a.chemin) a.fn();
  }

  /* ----- pour app.js ----- */
  poser(chemin, d) {
    this.ouvrir();
    this.miens.set(chemin, { n: Math.max(Date.now(), (this.miens.get(chemin)?.n || 0) + 1), d });
    this.envoyer(chemin); this.veiller();
  }
  suivre(chemin, prefixe, fn) {
    this.ouvrir();
    const a = { chemin, prefixe, fn }; this.abos.push(a);
    if (prefixe ? [...this.vus.keys()].some(k => k.startsWith(chemin)) : this.vus.has(chemin)) queueMicrotask(() => { if (this.abos.includes(a)) fn(); });
    this.pret.then(() => {
      for (const c of this.clients) if (c.connected) c.subscribe(this.sujet(a), { qos: 1 }, () => this.appeler(c));
    });
    this.veiller();
    return () => { this.abos = this.abos.filter(x => x !== a); this.veiller(); };
  }
}

const salles = new Map();          // identifiant de partie -> salle
function lier(gid, cle) {
  const s = salles.get(gid);
  if (s?.cle === cle) return s;
  s?.fermer();
  const n = new Salle(cle); salles.set(gid, n); return n;
}
const salle = gid => { const s = salles.get(gid); if (!s) throw Object.assign(new Error('partie inconnue'), { code: 'upstream_error' }); return s; };

/* parties/<id> -> p ; parties/<id>/j/<joueur> -> j/<joueur> ; joueurs/<appareil> -> r/<appareil> */
const db = {
  doc(path) {
    const [racine, id, , pid] = path.split('/');
    const ou = d => racine === 'joueurs' ? [salle(d.g), 'r/' + id] : [salle(id), pid ? 'j/' + pid : 'p'];
    return {
      async set(d) { const [s, c] = ou(d); s.poser(c, d); },
      async delete() { const [s, c] = ou({}); s.poser(c, null); },
      onSnapshot(fn) {
        const [s, c] = ou({});
        return s.suivre(c, false, () => { const d = s.vus.get(c)?.d ?? null; fn({ exists: d != null, data: () => d, metadata: { fromCache: false } }); });
      }
    };
  },
  collection(nom) {
    return {
      where: (champ, op, gid) => ({
        onSnapshot(fn) {
          if (nom !== 'joueurs') return () => { };
          const s = salle(gid);
          return s.suivre('r/', true, () => fn({ docs: [...s.vus].filter(([k, v]) => k.startsWith('r/') && v.d).map(([k, v]) => ({ id: k.slice(2), data: () => v.d })) }));
        }
      })
    };
  }
};

let cacheDepuis = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cacheDepuis = Date.now(); return; }
  if (cacheDepuis && Date.now() - cacheDepuis > 10000) salles.forEach(s => s.rebrancher());
  else salles.forEach(s => { if (s.ouverte) s.appeler(); });
  cacheDepuis = 0;
});
window.addEventListener('online', () => salles.forEach(s => s.rebrancher()));

/* identifiant de cet appareil, gardé d'une visite à l'autre */
let uid = null;
try { uid = localStorage.getItem('mdw-appareil'); } catch { }
if (!uid) { uid = alea(8); try { localStorage.setItem('mdw-appareil', uid); } catch { } }

window.MDWRelais = { db, uid, lier, statut: f => { statuts.add(f); f(enLigne); } };
})();
