// Fabrique la version « site du jeu » (sans compte Claude) à partir des mêmes fichiers que l'artifact.
// Usage : node construire.mjs [dossier de sortie]
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const ici = dirname(fileURLToPath(import.meta.url)), out = process.argv[2] || join(ici, '..', 'site');
mkdirSync(out, { recursive: true });
let h = readFileSync(join(ici, 'index.html'), 'utf8');
const rep = (a, b) => { if (h.split(a).length !== 2) throw new Error('repère introuvable : ' + a); h = h.replace(a, () => b); };
rep('<html lang="fr">', '<html lang="fr" data-mode="site">');
h = h.replace(/<meta name="claude:search"[^>]*>\n/, () => `<meta name="description" content="Une murder party où chacun joue sur son téléphone, sans compte ni installation.">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#1d0a10">
<meta property="og:title" content="Le Meurtre du Week-end">
<meta property="og:description" content="Ouvre ce lien sur ton téléphone et touche ton prénom.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='22' fill='%231d0a10'/%3E%3Ccircle cx='43' cy='43' r='23' fill='none' stroke='%23ffc928' stroke-width='9'/%3E%3Cpath d='M60 60 80 80' stroke='%23ffc928' stroke-width='12' stroke-linecap='round'/%3E%3C/svg%3E">
`);
rep('<script src="app.js"></script>', '<script src="mqtt.min.js"></script>\n<script src="relais.js"></script>\n<script src="app.js"></script>');
writeFileSync(join(out, 'index.html'), h);
for (const f of ['app.js', 'contenu.js', 'relais.js', 'mqtt.min.js', 'mqtt.LICENCE.txt', 'README.md']) copyFileSync(join(ici, f), join(out, f));
console.log('site prêt :', out);
