/* Contenu du jeu : tons, décors, prompts de génération et enquête de démonstration. */
window.MDW = (() => {
  const TONS = {
    enfants: {
      label: 'Enfants', dès: 'dès 6 ans',
      court: 'un vol ou une disparition, aucun mort',
      regle: "Public d'enfants dès 6 ans (avec des adultes). AUCUN mort, aucune violence, aucun sang, pas d'alcool, pas de romance ni de secret d'adulte. Le « crime » est un vol, une disparition ou un sabotage. La « victime » est la personne volée, bien vivante. Vocabulaire simple, humour, frissons doux, rebondissements rigolos."
    },
    famille: {
      label: 'Famille', dès: 'dès 10 ans',
      court: 'un crime « à la Cluedo », sans détail macabre',
      regle: "Public familial dès 10 ans. Un meurtre « à la Cluedo » est possible (ou un empoisonnement, une disparition), sans aucun détail macabre ni violence décrite. Pas de liaison, pas de drogue, rien de sexuel. Secrets légers : dettes, mensonges, jalousies, héritage, tricheries."
    },
    ados: {
      label: 'Ados', dès: 'dès 14 ans',
      court: 'un meurtre et des secrets plus sérieux',
      regle: "Public dès 14 ans. Meurtre possible, décrit sobrement. Secrets plus sérieux (chantage, dettes, rivalités, romances discrètes), rien de sexuel ni de cru."
    },
    adultes: {
      label: 'Adultes', dès: 'adultes',
      court: 'meurtre, liaisons, chantage et humour grinçant',
      regle: "Public adulte. Meurtre, et tout le registre des secrets d'adultes : liaisons, chantage, argent, trahisons, humour grinçant et satire sociale. Rien de gratuitement gore."
    }
  };

  const DECORS = [
    { id: 'manoir', label: 'Manoir sous la tempête', texte: "un manoir de famille à la campagne, isolé par une tempête" },
    { id: 'chalet', label: 'Chalet bloqué par la neige', texte: "un chalet de montagne coupé du monde par une avalanche" },
    { id: 'noel', label: 'Réveillon de Noël', texte: "un réveillon de Noël dans une grande maison de famille" },
    { id: 'paquebot', label: 'Croisière en paquebot', texte: "une croisière de luxe en pleine mer, au large, sans escale avant le matin" },
    { id: '1925', label: 'Années folles, 1925', texte: "une fête mondaine dans une villa de la Côte d'Azur en 1925" },
    { id: 'tournage', label: 'Tournage de film', texte: "le dernier soir d'un tournage de film dans un château loué" },
    { id: 'surprise', label: 'Surprise', texte: "un décor original et surprenant de ton choix, adapté au public" }
  ];

  const DUREES = {
    courte: { label: 'Courte', detail: 'environ 1 h · 3 actes', actes: 3, min: 15 },
    classique: { label: 'Classique', detail: 'environ 2 h · 4 actes', actes: 4, min: 20 },
    longue: { label: 'Longue', detail: 'environ 2 h 30 · 5 actes', actes: 5, min: 22 }
  };

  const genreTxt = g => g === 'F' ? 'personnage féminin' : g === 'H' ? 'personnage masculin' : 'personnage au choix';

  function groupe(cfg) {
    return cfg.joueurs.map(j =>
      `- ${j.prenom}, ${j.age} ans, ${genreTxt(j.genre)}.` + (j.trait ? ` Trait ou anecdote : ${j.trait}` : '')
    ).join('\n');
  }

  function decorTxt(cfg) {
    const d = DECORS.find(x => x.id === cfg.decor) || DECORS[0];
    return d.texte + (cfg.details ? `. Détails à glisser dans l'histoire : ${cfg.details}` : '');
  }

  /* ------------------------------------------------------------------
     L'écriture se fait en quatre étapes courtes, chacune vérifiée par la page :
     1. promptIntrigue : l'histoire et la vérité ; 2. promptPlan : qui apprend quoi, et quand ;
     3. promptFiches (par groupes de 4) : fiches et indices privés ; 4. promptDeroule : actes, indices publics, solution.
     La page tire elle-même au sort le coupable et le calendrier des indices privés (cadrage).
  ------------------------------------------------------------------ */
  const melange = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(Math.random() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; } return a; };

  /* deux indices privés par joueur, dans deux actes différents, répartis également entre les actes */
  function cadrage(cfg, deja) {
    const A = DUREES[cfg.duree].actes, js = cfg.joueurs, prives = {};
    melange(js).forEach((j, i) => { prives[j.prenom] = [i % A, (i + Math.floor(A / 2)) % A].map(x => x + 1).sort(); });
    let coupable = null;
    if (cfg.mode !== 'pnj') {
      const plusJeune = Math.min(...js.map(j => j.age));
      const grands = js.filter(j => j.age >= 16), dispo = grands.length > 1 ? grands : js.filter(j => j.age >= 12);
      const choix = dispo.filter(j => j.age > plusJeune);
      coupable = melange(choix.length ? choix : dispo)[0]?.prenom || null;
    }
    return { coupable, prives, deja: (deja || []).slice(0, 6) };
  }

  /* petites équipes de 3 ou 4, différentes à chaque acte : on garde le tirage où l'on retrouve le moins souvent les mêmes */
  function equipes(joueurs, nActes) {
    const n = joueurs.length; if (n < 8) return [];
    const k = Math.ceil(n / 4), vus = {}, cle = (a, b) => [a, b].sort().join('|'), r = [];
    for (let a = 0; a < nActes; a++) {
      let best = null;
      for (let e = 0; e < 300; e++) {
        const g = Array.from({ length: k }, () => []);
        melange(joueurs).forEach((j, i) => g[i % k].push(j));
        let cout = 0;
        for (const eq of g) {
          if (eq.every(j => j.age < 12)) cout += 5;
          eq.forEach((x, i) => eq.slice(i + 1).forEach(y => { cout += (vus[cle(x.prenom, y.prenom)] || 0) ** 2; }));
        }
        if (!best || cout < best.cout) best = { cout, g };
      }
      best.g.forEach(eq => eq.forEach((x, i) => eq.slice(i + 1).forEach(y => { const c = cle(x.prenom, y.prenom); vus[c] = (vus[c] || 0) + 1; })));
      r.push(best.g.map(eq => eq.map(j => j.prenom)));
    }
    return r;
  }

  const AUTEUR = "Tu es un auteur professionnel de murder parties (jeux d'enquête grandeur nature) : intrigues serrées, personnages savoureux, humour.";
  const FORMAT = 'FORMAT : réponds UNIQUEMENT par un objet JSON valide et complet (pas de texte autour, pas de bloc de code), avec cette structure :';

  const SCHEMA_INTRIGUE = `{
  "titre": "titre de l'enquête",
  "accroche": "une phrase d'ambiance",
  "cadre": {"lieu": "", "date": "jour et heure fictifs", "occasion": "", "huis_clos": "pourquoi personne ne peut partir ni faire venir la police avant le matin", "plan_des_lieux": "où se trouve chaque pièce utile, et ce qu'on voit ou entend de l'une à l'autre"},
  "victime": {"nom": "", "portrait": "portrait public en 2 phrases", "style_messages": "comment elle écrit ses messages (tics, ponctuation, signature)"},
  "crime": {"nature": "", "decouverte": "qui découvre quoi, où, à quelle heure", "faits_publics": "ce que tout le monde sait au début de l'enquête"},
  "personnages": [{"joueur": "prénom exact du joueur", "nom": "", "age": 0, "role": "métier ou place dans l'histoire", "lien_victime": "", "secret": "", "soupcon": "pourquoi on peut le soupçonner", "emploi_du_temps": "ses déplacements réels, avec heures", "alibi": "ce qui prouve qu'il est innocent, et qui ou quoi le prouve (vide pour le coupable)", "coupable": false}],
  "personnages_non_joues": [{"nom": "", "role": "", "description": ""}],
  "verite": {"coupable": "nom exact du personnage coupable", "mobile": "", "moyen": "", "deroulement": "le crime minute par minute", "dissimulation": "", "version_officielle": "ce que le coupable prétend"},
  "chronologie": [{"heure": "21h40", "evenement": ""}]
}`;

  function promptIntrigue(cfg, cad) {
    const ton = TONS[cfg.ton], du = DUREES[cfg.duree], n = cfg.joueurs.length;
    const seuls = n >= 9 ? 4 : n >= 6 ? 3 : 2, mobiles = Math.min(n - 1, n >= 9 ? 5 : 3);
    const coupable = cfg.mode === 'pnj'
      ? "Le coupable N'EST PAS un personnage joué : c'est un personnage non joué présent sur les lieux (à lister dans personnages_non_joues avec 1 ou 2 autres figurants). Tous les joueurs sont innocents mais chacun a un secret et détient une pièce du puzzle. Aucun personnage joué n'a coupable à true."
      : `Le coupable a été tiré au sort par l'application : c'est le personnage joué par ${cad.coupable}, et personne d'autre. Il sait qu'il est coupable, a une version officielle à défendre, et cette version a des failles. personnages_non_joues peut contenir 0 à 2 figurants (domestique, voisin…) innocents.`;
    return `${AUTEUR} Tu écris l'INTRIGUE d'une enquête ORIGINALE, sur mesure pour ce groupe, jouée ce soir sans maître du jeu : une application distribue les fiches secrètes et les indices, acte par acte, avec un minuteur. Les indices seront écrits à l'étape suivante, à partir de ton texte.

LE GROUPE (${n} joueurs, un personnage chacun) :
${groupe(cfg)}

PUBLIC ET TON : ${ton.regle}
DÉCOR : ${decorTxt(cfg)}.
DURÉE : ${du.actes} actes de ${du.min} minutes environ, puis accusation et révélation.
COUPABLE : ${coupable}
${cad.deja.length ? `\nDÉJÀ JOUÉ PAR CE GROUPE (invente autre chose : autre objet ou autre crime, autre mobile, autre ruse, autres noms) :\n${cad.deja.map(x => '- ' + x).join('\n')}\n` : ''}
RÈGLES DE CONCEPTION
1. Huis clos crédible : personne ne peut partir ni faire venir les secours avant le matin (pas de réseau, ou presque).
2. La victime est un personnage NON joué, au centre de la soirée (souvent l'hôte). Elle a invité tout le monde : c'est elle qui signera les invitations.
3. Chaque personnage joué a : un lien fort avec la victime, un secret qu'il veut cacher, une raison apparente d'être suspect, un emploi du temps précis.
4. Au moins ${mobiles} innocents ont un mobile aussi crédible que celui du coupable, en rapport direct avec le crime.
5. Alibis. Choisis un créneau court pour le crime. Pendant ce créneau, une partie des innocents est réunie par petits groupes de 2 à 4 qui se couvrent. Mais au moins ${seuls} innocents étaient SEULS et ne peuvent pas le prouver eux-mêmes : une trace ou un témoin inattendu les disculpera plus tard (un relevé, un bruit reconnu, un objet déplacé, une personne qui les a vus sans le dire). Le coupable ne doit donc jamais être « le seul sans alibi ».
6. Le coupable est trahi par des détails concrets et discrets, que d'autres personnages ont remarqués sans les comprendre (une heure qui ne colle pas, une odeur, une trace, un objet, une habitude, une connaissance qu'il ne devrait pas avoir). Prévois au moins 5 détails, vus par des personnages différents. Pas de preuve toute faite : ni photo ou film du coupable, ni initiales, ni nom, ni aveu écrit.
7. Chronologie maîtresse précise à la minute près autour du crime : les déplacements de tous les personnages. Aucune heure ne se contredit, et ce que chacun voit ou entend respecte le plan des lieux.
8. Personnalisation : le nom de chaque personnage est un clin d'œil au prénom du joueur (Nicolas → Nicodème, Lola → Dolorès), et les noms sont tous bien différents. Utilise les traits fournis avec tendresse, jamais de façon blessante. Adapte chaque rôle à l'âge du joueur : un enfant joue un enfant ou un ado, avec un rôle simple et valorisant (souvent un témoin clé) ; un joueur âgé peut jouer un aïeul. Respecte le genre demandé.
9. Le tableau "personnages" contient exactement ${n} entrées, une par joueur, avec le prénom du joueur recopié à l'identique.
10. Sois dense : 35 mots au maximum par champ des personnages, 15 à 25 lignes de chronologie. Choisis vite une idée forte et tiens-t'y.

${FORMAT}
${SCHEMA_INTRIGUE}`;
  }

  const calendrier = (cfg, cad) => Array.from({ length: DUREES[cfg.duree].actes }, (_, a) =>
    `- Acte ${a + 1} : ${cfg.joueurs.filter(j => cad.prives[j.prenom].includes(a + 1)).map(j => j.prenom).join(', ') || 'personne'}`).join('\n');

  function promptPlan(cfg, cad, bible) {
    const du = DUREES[cfg.duree], A = du.actes, n = cfg.joueurs.length;
    return `${AUTEUR} Voici l'intrigue d'une enquête : c'est la source unique de vérité, ne la contredis jamais.
<intrigue>
${JSON.stringify(bible)}
</intrigue>

Écris le PLAN DES INDICES : qui apprend quoi, et à quel acte. Il y a ${n} joueurs et ${A} actes. Un indice PUBLIC est montré à tous ; un indice PRIVÉ n'est montré qu'à un joueur, qui choisit d'en parler ou non.

INDICES PRIVÉS : ce calendrier est imposé, un indice pour chaque joueur cité, ni plus ni moins (${n * 2} en tout) :
${calendrier(cfg, cad)}

INDICES PUBLICS : 2 ou 3 par acte.

RÈGLES
1. Chaque indice privé donne à son joueur quelque chose de neuf et d'utile à dire ce soir : une preuve, un alibi pour quelqu'un d'autre, ou une fausse piste solide. Jamais un simple rappel de sa fiche ou de son propre secret. Il porte de préférence sur UN AUTRE personnage.
2. Ceux du coupable l'aident à se défendre ou à brouiller les pistes (il apprend qui l'a vu, qui a un secret à cacher).
3. Acte 1 : la découverte, et des soupçons partagés. Les indices publics visent au moins 3 personnages différents ; aucun ne vise surtout le coupable, et son mobile n'est pas plus visible que ceux des autres.
4. Milieu de partie : les alibis se confirment un par un, surtout grâce aux indices privés des autres. Au début du dernier acte, même si les joueurs se sont tout dit, au moins 3 personnages doivent encore pouvoir être coupables : le coupable et deux innocents bien suspects, qui ne sont disculpés qu'AU DERNIER ACTE.
   Avant le dernier acte, le coupable n'est donc jamais le personnage le plus visé : il a au plus autant d'indices contre lui que le plus suspect des innocents, et aucun ne montre son mensonge, une trace sur lui ou un objet à lui sur les lieux. Garde ces preuves-là, et tout ce qui fait tomber son alibi, pour le dernier acte.
5. Dernier acte : la preuve décisive est INDIRECTE. C'est un détail concret (une trace, une mesure, une heure, une matière, un objet) qui ne désigne personne à lui seul : on ne comprend de qui il s'agit qu'en le rapprochant d'au moins 2 indices privés détenus par des joueurs différents. Aucun indice public du dernier acte ne donne le nom du coupable, ses initiales, son image ou une description qui suffit à le reconnaître.
6. La chaîne de preuves compte 5 maillons ou plus, tenus par au moins 4 joueurs différents, et ne laisse aucun doute une fois tout réuni. Chaque innocent est disculpé par au moins un indice, public ou privé.
7. Ce plan contient TOUS les détails qui trahissent le coupable (traces, odeurs, objets, mensonge repéré) : ceux de l'intrigue que tu ne places pas ici ne seront connus de personne.
8. Varie les documents : SMS, lettre, note, rapport, relevé, photo décrite, témoignage, objet. Un indice privé peut aussi être un souvenir.
9. Accusation : 4 moyens et 4 mobiles plausibles et courts, dont exactement un vrai de chaque (indique son index de 0 à 3, placé au hasard). Aucun ne se repère à sa longueur ou à ses détails.
10. Reste bref : 40 mots au maximum par description.

${FORMAT}
{
  "plan_indices": [{"acte": 1, "pour": "public ou prénom exact du joueur", "type": "sms|lettre|note|rapport|releve|photo|temoignage|objet", "description": "ce que contient l'indice, avec les heures", "apporte": "ce qu'il permet de déduire", "accable": "nom exact du personnage que cet indice rend plus suspect, ou chaîne vide"}],
  "chaine_de_preuves": [""],
  "disculpations": [{"personnage": "", "acte": 2, "grace_a": "l'indice qui l'innocente ; acte = celui où son innocence devient sûre"}],
  "fausses_pistes": [{"personnage": "", "piste": "", "explication": "ce qui l'innocente"}],
  "accusation": {"moyens": ["", "", "", ""], "moyen_vrai": 0, "mobiles": ["", "", "", ""], "mobile_vrai": 0}
}`;
  }

  function lecture(age) {
    if (age < 8) return "lecture très simple : phrases très courtes, 5 idées au maximum dans toute la fiche (un adulte pourra la lire avec lui)";
    if (age < 13) return "lecture simple et concrète, phrases courtes";
    return "fiche riche et savoureuse";
  }

  const INDICE = `{"type": "sms|lettre|note|rapport|releve|photo|temoignage|objet", "titre": "", "auteur": "", "contenu": "le texte complet du document tel qu'on le lit (sauts de ligne avec \\n)", "messages": [{"de": "", "heure": "", "texte": ""}]}`;

  function promptFiches(cfg, cad, bible, plan, joueurs) {
    const ton = TONS[cfg.ton];
    const v = bible.victime || {};
    return `${AUTEUR} Voici l'intrigue d'une enquête et le plan de ses indices : c'est la source unique de vérité, ne la contredis jamais.
<intrigue>
${JSON.stringify(bible)}
</intrigue>
<plan>
${JSON.stringify(plan)}
</plan>

PUBLIC ET TON : ${ton.regle}

Écris les FICHES PERSONNAGES et les INDICES PRIVÉS de ces joueurs uniquement :
${joueurs.map(j => `- ${j.prenom} (${j.age} ans) : ${lecture(j.age)}. Indices privés aux actes ${cad.prives[j.prenom].join(' et ')}`).join('\n')}

Pour chacun :
- "invitation" : message d'invitation envoyé avant la soirée par ${v.nom || 'la victime'}, dans son style (${v.style_messages || 'à ta guise'}) : nom du personnage, qui il est, tenue demandée, accessoire à apporter, une pique d'humour. 50 à 100 mots. Aucun indice sur le crime, aucun secret, rien qui annonce le drame.
- "costume" : tenue faisable avec ce qu'on a dans ses placards (une phrase).
- "accessoire" : un objet simple à apporter.
- "presentation_publique" : une phrase que tout le monde peut lire sur ce personnage.
- "fiche" : la fiche secrète, à la 2e personne (« tu »), lue AVANT l'acte 1, avec :
  "qui_tu_es", "lien_victime",
  "ta_soiree" : [{"heure": "", "action": ""}] (son vrai emploi du temps, cohérent avec la chronologie ; pour le coupable, la vérité),
  "ce_que_tu_sais" : [3 ou 4 choses que le personnage a vues ou entendues, utiles aux autres],
  "ton_secret", "objectifs" : [3 : trouver la vérité, protéger son secret, et une mission amusante à réussir auprès d'un autre personnage précis],
  "a_cacher" (ce qu'il ne doit pas avouer trop vite),
  "conseils_de_jeu" (comment jouer le rôle, avec une réplique fétiche),
  "version_officielle" et "comment_t_en_sortir" : SEULEMENT pour le coupable (ce qu'il raconte ; les failles à surveiller et qui accuser). Chaînes vides pour les autres.
- "indices_prives" : les indices privés prévus pour lui dans le plan, écrits en entier, avec le numéro de l'acte. Ce sont de vrais documents ou des souvenirs à la 2e personne, 25 à 80 mots, avec des détails précis (heure, lieu, objet). Aucun commentaire qui donne la conclusion.

IMPORTANT : la fiche ne doit contenir NI ANNONCER aucun indice privé ou public du plan. Ce que le joueur apprendra plus tard, il ne le sait pas encore : pas de « tu te souviendras plus tard ».
Ce qui trahit le coupable passe UNIQUEMENT par les indices du plan. Avant l'acte 1, personne ne doit pouvoir deviner : dans la fiche d'un innocent, ne dis sur le coupable que des faits neutres (« il a quitté le salon vers 21h40 »), exactement comme pour deux ou trois autres personnages. Jamais une trace sur lui, une odeur, un objet suspect, un comportement étrange ou un mensonge, ni un fait qui contredit sa version officielle (une pièce trouvée vide, une absence, une heure qui ne colle pas), même si l'intrigue dit que ce personnage l'a remarqué.

${FORMAT}
{"personnages": [{"joueur": "prénom exact", "invitation": "", "costume": "", "accessoire": "", "presentation_publique": "", "fiche": {"qui_tu_es": "", "lien_victime": "", "ta_soiree": [{"heure": "", "action": ""}], "ce_que_tu_sais": [""], "ton_secret": "", "objectifs": [""], "a_cacher": "", "conseils_de_jeu": "", "version_officielle": "", "comment_t_en_sortir": ""}, "indices_prives": [{"acte": 1, ${INDICE.slice(1)}]}]}
"messages" sert seulement au type sms (laisse alors "contenu" court) ; sinon, tableau vide.`;
  }

  function promptDeroule(cfg, cad, bible, plan) {
    const ton = TONS[cfg.ton];
    const du = DUREES[cfg.duree];
    return `${AUTEUR} Voici l'intrigue d'une enquête et le plan de ses indices : c'est la source unique de vérité, ne la contredis jamais.
<intrigue>
${JSON.stringify(bible)}
</intrigue>
<plan>
${JSON.stringify(plan)}
</plan>

PUBLIC ET TON : ${ton.regle}
Joueurs : ${cfg.joueurs.map(j => `${j.prenom} (${j.age} ans)`).join(', ')}.

L'application affiche chaque acte avec un minuteur, lit la narration à voix haute et distribue les indices. Les indices PRIVÉS du plan sont écrits à part : ne les écris pas, et ne révèle pas leur contenu dans les narrations.

Écris le DÉROULÉ :
- "introduction" : texte à lire à voix haute pour lancer la partie (150 à 250 mots) : le lieu, l'ambiance, la découverte du crime, le huis clos, la mission des joueurs. Ne révèle rien de la solution.
- "actes" : exactement ${du.actes} actes, en suivant le plan. Chacun : "titre" (sans le mot « Acte » ni son numéro), "duree_min" (${du.min}), "narration" (60 à 140 mots à lire à voix haute : un événement nouveau, un rebondissement ; elle ne soupçonne pas le coupable plus que les autres), "consigne" (1 ou 2 phrases : la question précise que les joueurs doivent élucider pendant l'acte${cfg.joueurs.length >= 8 ? ", d'abord en petites équipes que l'application compose elle-même, puis tous ensemble ; ne nomme pas les équipes" : ''}) et "indices_publics".
  Un indice = ${INDICE}. "messages" sert seulement au type sms (laisse "contenu" court) ; pour une photo, décris l'image dans "contenu". Les documents sont concrets et vivants : un vrai fil de SMS, un vrai rapport, une vraie lettre, un relevé avec des heures. Aucun commentaire qui donne la conclusion : les joueurs déduisent.
  Au dernier acte, ni la narration ni les indices publics ne donnent le nom du coupable, ses initiales ou une description qui suffit à le reconnaître : la preuve décisive doit être rapprochée des indices privés.
- "coups_de_pouce" : 3 aides graduées (de discrète à très directe), qui disent quels joueurs devraient comparer leurs indices, sans nommer le coupable.
- "solution" : {"recit": "révélation finale à lire à voix haute, 200 à 350 mots, qui reconstitue le crime et cite les preuves", "preuves": ["chaque maillon de la chaîne de preuves, avec l'indice du plan qui le montre (jamais une fiche de personnage), l'acte, et le joueur qui le détenait s'il était privé"], "innocents": [{"personnage": "", "secret_revele": "", "pourquoi_innocent": ""}]} (innocents : tous les personnages joués innocents, et les figurants utiles)
- "epilogue" : 2 ou 3 phrases pour conclure en beauté.

${FORMAT}
{"introduction": "", "actes": [{"titre": "", "duree_min": ${du.min}, "narration": "", "consigne": "", "indices_publics": []}], "coups_de_pouce": ["", "", ""], "solution": {"recit": "", "preuves": [""], "innocents": [{"personnage": "", "secret_revele": "", "pourquoi_innocent": ""}]}, "epilogue": ""}`;
  }

  /* ------------------------------------------------------------------
     Enquête de démonstration : jouable sans génération, de 4 à 6 joueurs.
     Les personnages 1 à 4 sont indispensables ; 5 et 6 sont joués s'il y a assez de joueurs.
  ------------------------------------------------------------------ */
  const DEMO = {
    titre: 'La Larme bleue',
    accroche: "Une avalanche, une panne de courant, et le diamant de tante Odile s'évapore en dix minutes.",
    ton: 'famille',
    cadre: { lieu: 'Le chalet des Aiguilles, au-dessus de Chamonix', date: 'Le 24 décembre, 21h52', occasion: 'Les 80 ans de tante Odile, le soir du réveillon', huis_clos: "Une avalanche a coupé la seule route et le réseau ne passe plus. Les secours ne monteront pas avant demain matin." },
    victime: { nom: 'Tante Odile Vermeer', portrait: "80 ans, collectionneuse de bijoux, langue de vipère et cœur d'or. Elle ne se sépare jamais de la Larme bleue, un diamant gros comme une noisette." },
    crime: { nature: 'Le vol de la Larme bleue', decouverte: "À 21h52, quand la lumière revient après dix minutes de panne, tante Odile pousse un cri : l'écrin de velours posé dans la bibliothèque est vide.", faits_publics: "La panne a duré de 21h40 à 21h50. Personne n'a pu quitter le chalet. Le diamant est donc encore ici." },
    persos: [
      {
        id: 'hector', nom: 'Hector Vermeer', ageP: 38, role: 'Le neveu pâtissier', coupable: false,
        pub: "Pâtissier à Annecy, il a préparé la bûche du réveillon et parle de crème au beurre avec des larmes dans les yeux.",
        invitation: "Mon cher Hector, je fête mes 80 ans au chalet le 24. Tu apportes la bûche, évidemment : c'est la seule chose que tu réussis. Tenue : ton tablier de chef, propre si possible. Accessoire : une poche à douille, on ne sait jamais. Et ne me parle pas d'argent avant le fromage. Ta tante qui t'aime malgré tout, Odile.",
        costume: 'Un tablier, une toque ou un bandana, une chemise blanche.', accessoire: 'Une poche à douille ou une spatule',
        fiche: {
          qui_tu_es: "Tu es Hector, le neveu d'Odile. Tu tiens une petite pâtisserie à Annecy. Ta bûche est ton chef-d'œuvre de la soirée.",
          lien_victime: "Odile est ta tante préférée… et ta dernière chance : ta pâtisserie perd de l'argent.",
          ta_soiree: [
            { heure: '21h00', action: 'Tu termines la bûche en cuisine.' },
            { heure: '21h30', action: "Tu poses la bûche au frais dans le cellier, juste à côté de l'escalier de la cave." },
            { heure: '21h35', action: 'Retour en cuisine avec Gisèle pour la crème anglaise.' },
            { heure: '21h40', action: "Panne ! Tu tiens la lampe de ton téléphone pour Gisèle, sans bouger de la cuisine." },
            { heure: '21h45', action: "Tu entends grincer la porte de la cave, au bout du couloir." },
            { heure: '21h52', action: "La lumière revient. Odile crie dans la bibliothèque." }
          ],
          ce_que_tu_sais: ["Pendant toute la panne, tu étais en cuisine avec Gisèle.", "Vers 21h45, la porte de la cave a grincé : quelqu'un montait ou descendait."],
          ton_secret: "Ta pâtisserie va fermer. Tu comptais demander 20 000 € à Odile ce soir.",
          objectifs: ["Trouver qui a volé le diamant.", "Que personne ne sache que tu es presque ruiné.", "Que tout le monde goûte ta bûche."],
          a_cacher: "Tes problèmes d'argent : avec eux, tu as le mobile parfait.",
          conseils_de_jeu: "Sois fier et un peu susceptible. Réplique fétiche : « On ne touche pas à ma bûche. »"
        }
      },
      {
        id: 'margaux', nom: 'Margaux Vermeer', ageP: 26, role: "La nièce photographe", coupable: false,
        pub: "Elle photographie tout, tout le temps, et sa story du réveillon compte déjà 3 000 vues.",
        invitation: "Margaux, ma chérie, 80 ans au chalet le 24. Viens avec ton appareil photo, puisque tu ne sais rien faire sans. Tenue : quelque chose de pailleté, il faut que ça brille sur tes photos. Et cette fois, demande avant de photographier mes bijoux. Odile.",
        costume: 'Une tenue pailletée ou très colorée.', accessoire: 'Un appareil photo ou un téléphone en perche à selfie',
        fiche: {
          qui_tu_es: "Tu es Margaux, la nièce d'Odile. Photographe, tu vis de tes photos sur les réseaux.",
          lien_victime: "Odile t'adore mais te trouve frivole.",
          ta_soiree: [
            { heure: '21h38', action: "Tu photographies l'écrin ouvert dans la bibliothèque pour ta story : le diamant est bien dedans." },
            { heure: '21h40', action: "Tu sors sur la terrasse filmer la neige. La panne arrive pendant que tu filmes." },
            { heure: '21h40–21h52', action: 'Tu continues à filmer le chalet plongé dans le noir.' },
            { heure: '21h53', action: 'Tu rentres et découvres le drame.' }
          ],
          ce_que_tu_sais: ["Ta photo de 21h38 prouve que le diamant était là juste avant la panne.", "Tu étais dehors pendant toute la panne : ta vidéo le prouve."],
          ton_secret: "L'été dernier, tu as « emprunté » la Larme bleue pour une séance photo sans demander. Odile ne l'a jamais su.",
          objectifs: ['Aider à trouver le voleur grâce à tes images.', "Qu'on ne découvre pas ton emprunt de l'été dernier."],
          a_cacher: "La photo de l'été dernier, où tu portes le diamant.",
          conseils_de_jeu: "Filme tout, commente tout. Réplique fétiche : « Attends, je la reprends, la lumière était nulle. »"
        }
      },
      {
        id: 'basile', nom: 'Basile Fontaine', ageP: 58, role: 'Le régisseur du chalet', coupable: true,
        pub: "Il veille sur le chalet depuis trente ans, connaît chaque bûche et chaque fusible, et ne quitte jamais ses gros gants noirs.",
        invitation: "Basile, vous serez des nôtres le 24 au soir, pour une fois à table et pas en cuisine. Tenue : votre gilet du dimanche. Gardez quand même vos gants, vous allumerez les cheminées. Et des bougies, vous en avez toujours. O. V.",
        costume: 'Un gilet sans manches, une chemise à carreaux.', accessoire: 'De gros gants noirs et une bougie',
        fiche: {
          qui_tu_es: "Tu es Basile, régisseur du chalet depuis trente ans. Tu entretiens les cheminées, la cave… et le disjoncteur, dont tu as la seule clé.",
          lien_victime: "Odile t'emploie. Elle croit tout savoir de toi. Elle se trompe.",
          ta_soiree: [
            { heure: '21h40', action: "Tu descends à la cave et tu abaisses toi-même le levier du disjoncteur. Panne !" },
            { heure: '21h43', action: "Tu remontes avec ta bougie rouge, tu entres dans la bibliothèque et tu prends le diamant dans l'écrin. Quelqu'un est près de la fenêtre, mais ne voit que ta flamme." },
            { heure: '21h46', action: "Tu passes par le cellier et tu enfonces le diamant dans la bûche d'Hector, avec tes gants pleins de suie." },
            { heure: '21h50', action: 'Tu redescends et tu remets le courant.' },
            { heure: '21h52', action: "Tu remontes : « Encore la tempête, ce disjoncteur ! »" }
          ],
          ce_que_tu_sais: ["La Larme bleue appartenait à ta grand-mère, Rose Fontaine. Odile la lui a gagnée au poker en 1965… avec des cartes truquées.", "Tu as retrouvé cet automne une lettre de ta grand-mère qui raconte tout."],
          ton_secret: "C'est toi le voleur. Tu voulais récupérer le bijou de ta famille.",
          objectifs: ["Ne pas être démasqué.", "Faire soupçonner quelqu'un d'autre : Hector (la bûche, c'est la sienne) ou Capucine (elle était seule dans la bibliothèque).", "Récupérer le diamant dans la bûche avant qu'on la coupe… si tu peux."],
          a_cacher: "Ta bougie rouge, tes gants pleins de suie et le nom de ta grand-mère.",
          conseils_de_jeu: "Sois serviable, calme, toujours prêt à aider. Réplique fétiche : « Dans ce chalet, les fusibles ont leur caractère. »",
          version_officielle: "« J'étais à la cave pour remonter du bois quand la lumière a sauté. Avec la tempête, ça arrive. J'ai mis dix minutes à trouver le disjoncteur dans le noir. »",
          comment_t_en_sortir: "Attention : un disjoncteur qui saute seul reste en position du milieu. Le tien était tout en bas. Si on te parle de cire rouge, rappelle que tout le chalet a des bougies (c'est faux, mais ça gagne du temps)."
        }
      },
      {
        id: 'capucine', nom: 'Capucine Laroche', ageP: 41, role: "L'experte en assurance", coupable: false,
        pub: "Envoyée par l'assureur pour estimer la Larme bleue, elle a passé la soirée dans la bibliothèque, une loupe à la main.",
        invitation: "Madame Laroche, mon assureur insiste pour que vous estimiez la Larme bleue. Soit. Venez le 24, restez dîner, il y a de la place. Tenue : tailleur strict, on n'expertise pas en jean. Apportez votre loupe. Et ne touchez à rien d'autre. Odile Vermeer.",
        costume: 'Un tailleur ou une veste stricte, des lunettes.', accessoire: 'Une loupe et un carnet',
        fiche: {
          qui_tu_es: "Tu es Capucine, experte pour la compagnie d'assurances d'Odile. Tu dois estimer la Larme bleue.",
          lien_victime: "Tu ne connais Odile que depuis ce matin. Elle te terrifie un peu.",
          ta_soiree: [
            { heure: '21h20', action: "Dans la bibliothèque, tu fais tomber un vase chinois. Tu caches les morceaux sous le canapé." },
            { heure: '21h30', action: "Tu examines l'écrin et le diamant à la loupe." },
            { heure: '21h40', action: 'Panne ! Tu restes figée près de la fenêtre, dans le noir.' },
            { heure: '21h43', action: "Une petite flamme entre dans la pièce. Quelqu'un te frôle sans un mot, puis repart." },
            { heure: '21h52', action: "La lumière revient : l'écrin est vide et tu es seule dans la pièce. Aïe." }
          ],
          ce_que_tu_sais: ["Pendant la panne, quelqu'un est entré avec une bougie.", "Tu n'avais ni bougie ni lampe : ton téléphone était déchargé."],
          ton_secret: "Le vase chinois cassé, caché sous le canapé.",
          objectifs: ["Prouver ton innocence : tout t'accuse.", "Que personne ne trouve les morceaux du vase."],
          a_cacher: "Le vase. Si on fouille sous le canapé, invente quelque chose.",
          conseils_de_jeu: "Sois professionnelle mais nerveuse. Réplique fétiche : « Je n'ai rien touché. Enfin… presque rien. »"
        }
      },
      {
        id: 'leon', nom: 'Léon Vermeer', ageP: 10, role: 'Le petit-cousin', coupable: false,
        pub: "Dix ans, champion de cache-cache, il connaît toutes les cachettes du chalet.",
        invitation: "Mon petit Léon, viens fêter mes 80 ans au chalet ! Mets ton pull de Noël le plus moche, j'adore. Apporte une lampe de poche pour jouer à cache-cache. Et pas touche à la bûche avant le dessert ! Bisous, tata Odile.",
        costume: 'Un pull de Noël, le plus moche possible.', accessoire: 'Une lampe de poche',
        fiche: {
          qui_tu_es: "Tu es Léon, 10 ans, le petit-cousin. Tu joues à cache-cache.",
          lien_victime: "Tata Odile est ta grand-tante. Elle te donne toujours des chocolats.",
          ta_soiree: [
            { heure: '21h32', action: "Tu manges en cachette des décorations en chocolat de la bûche." },
            { heure: '21h40', action: "Tu te caches sous l'escalier de la cave. Panne !" },
            { heure: '21h43', action: "Tu vois une bougie rouge monter de la cave et aller vers la bibliothèque. Tu vois de gros gants noirs." },
            { heure: '21h46', action: "La bougie va au cellier, puis redescend à la cave." }
          ],
          ce_que_tu_sais: ["Une bougie rouge est montée de la cave pendant la panne.", "La personne portait de gros gants noirs."],
          ton_secret: "Tu as mangé les décorations de la bûche.",
          objectifs: ["Aider à trouver le voleur.", "Que personne ne sache pour le chocolat."],
          a_cacher: "Le chocolat !",
          conseils_de_jeu: "Tu as vu des choses importantes : raconte-les… mais pas tout de suite."
        }
      },
      {
        id: 'gisele', nom: 'Gisèle Bontemps', ageP: 67, role: "La dame de compagnie d'Odile", coupable: false,
        pub: "Elle écrit les mémoires d'Odile et connaît toutes ses histoires, même celles qu'Odile voudrait oublier.",
        invitation: "Gisèle, vous montez avec moi au chalet le 24, comme chaque année. Prenez votre carnet : je vous raconterai encore des souvenirs pour mes mémoires. Tenue : votre robe de velours. Et votre bonne humeur, si vous en trouvez. Odile.",
        costume: 'Une robe ou une veste de velours, un châle.', accessoire: 'Un carnet et un crayon',
        fiche: {
          qui_tu_es: "Tu es Gisèle, dame de compagnie d'Odile depuis vingt ans. Tu écris ses mémoires.",
          lien_victime: "Odile te dit tout. Ou presque.",
          ta_soiree: [
            { heure: '21h35', action: "En cuisine avec Hector pour la crème anglaise." },
            { heure: '21h40', action: "Panne. Hector t'éclaire avec son téléphone : vous ne bougez pas de la cuisine." },
            { heure: '21h52', action: 'La lumière revient.' }
          ],
          ce_que_tu_sais: ["Hector n'a pas quitté la cuisine pendant la panne.", "Pour les mémoires, Odile t'a raconté qu'elle a gagné la Larme bleue au poker en 1965, contre une certaine Rose."],
          ton_secret: "Dans les mémoires, tu as « embelli » plein d'histoires d'Odile pour les rendre plus vendables.",
          objectifs: ['Aider à trouver le voleur.', "Qu'Odile ne lise pas ce que tu as écrit."],
          a_cacher: 'Tes arrangements avec la vérité dans les mémoires.',
          conseils_de_jeu: "Tu notes tout dans ton carnet. Réplique fétiche : « Ça, ça ira dans le chapitre 12. »"
        }
      }
    ],
    pnjDemo: [{ nom: 'Tante Odile Vermeer', role: 'La propriétaire du diamant', description: "Volée, furieuse, et pas si innocente." }],
    introduction: "Le chalet des Aiguilles, le soir du 24 décembre. Dehors, la neige tombe si fort qu'une avalanche a coupé la seule route. Le réseau ne passe plus. À l'intérieur, tante Odile fête ses 80 ans, et elle a sorti pour l'occasion la Larme bleue, un diamant gros comme une noisette, posé dans son écrin de velours au milieu de la bibliothèque.\n\nÀ 21h40, toutes les lumières s'éteignent d'un coup. Pendant dix minutes, le chalet est plongé dans le noir. On entend des pas, une porte qui grince, quelqu'un qui pousse un petit cri.\n\nÀ 21h52, la lumière revient. Et tante Odile hurle : l'écrin est vide.\n\nPersonne n'a pu sortir. Le diamant est encore ici, et le voleur est assis parmi vous. Vous avez jusqu'à demain matin pour le démasquer.",
    actes: [
      {
        titre: "L'écrin vide", duree_min: 15,
        narration: "Tante Odile, rouge de colère, s'est installée dans le grand fauteuil. « Personne ne va se coucher tant que ma Larme bleue n'est pas revenue ! » Elle exige que chacun dise où il était pendant la panne. Gisèle note tout dans son carnet.",
        consigne: "Chacun raconte où il était entre 21h40 et 21h52. Écoutez bien : quelqu'un ment.",
        publics: [
          { type: 'photo', titre: 'Story de Margaux, 21h38', auteur: 'Margaux Vermeer', contenu: "Photo de l'écrin de velours ouvert, dans la bibliothèque. La Larme bleue brille au milieu. Légende : « 80 ans, 80 carats de classe #réveillon ». Publiée à 21h38." },
          { type: 'note', titre: "Le carnet de Gisèle", auteur: 'Gisèle Bontemps', contenu: "21h40 : tout s'éteint. Je suis en cuisine avec Hector, qui m'éclaire avec son téléphone. Nous ne bougeons pas.\n21h45 environ : la porte de la cave grince.\n21h50 : la lumière revient à moitié, puis tout à fait.\n21h52 : Odile crie. L'écrin est vide. Madame Laroche est seule dans la bibliothèque." }
        ],
        prives: [
          { pour: 'margaux', type: 'photo', titre: 'Ta vidéo de la terrasse, 21h46', contenu: "En regardant ta vidéo, tu remarques quelque chose : à 21h46, une petite flamme passe derrière la fenêtre de la bibliothèque, puis disparaît vers le couloir." },
          { pour: 'capucine', type: 'note', titre: 'Un souvenir te revient', contenu: "La personne qui t'a frôlée dans le noir sentait fort le feu de bois. Comme quelqu'un qui vient de s'occuper d'une cheminée." }
        ]
      },
      {
        titre: 'Le disjoncteur', duree_min: 15,
        narration: "Hector, lampe à la main, est descendu voir le disjoncteur avec Odile. Ils remontent, l'air grave. « Ce n'est pas la tempête », dit Odile. Et sur le parquet du couloir, quelqu'un vient de remarquer de petites taches rouges.",
        consigne: "Examinez les nouveaux indices. Qui peut ouvrir le local électrique ? Qui avait une bougie ?",
        publics: [
          { type: 'rapport', titre: 'Constat du disjoncteur', auteur: 'Odile Vermeer et Hector Vermeer', contenu: "Local électrique de la cave, fermé à clé.\nUne seule clé : sur le trousseau du régisseur.\n\nÉtat du disjoncteur : levier en position basse.\nRappel de la notice : « En cas de surtension, le levier se bloque en position médiane. »\n\nConclusion d'Odile : « Quelqu'un l'a baissé à la main. »" },
          { type: 'objet', titre: 'Taches de cire rouge', contenu: "Des gouttes de cire rouge sur le parquet : de l'escalier de la cave jusqu'à la bibliothèque, puis de la bibliothèque jusqu'au cellier. Odile : « Les bougies rouges ? Il n'y a que Basile qui en a, il les garde dans sa poche depuis trente ans. »" }
        ],
        prives: [
          { pour: 'hector', type: 'note', titre: 'Dans le cellier', contenu: "En allant chercher la crème, tu remarques que ta bûche a été déplacée de dix centimètres sur son plateau. Il y a une goutte de cire rouge juste à côté." },
          { pour: 'basile', type: 'note', titre: 'Attention', contenu: "Tu regardes tes gants : ils sont encore noirs de suie, et ta bougie rouge a raccourci. Il faudrait t'en débarrasser… sans que personne ne te voie." }
        ]
      },
      {
        titre: 'La bûche', duree_min: 15,
        narration: "« Assez ! » dit Odile. « On coupe la bûche, j'ai faim. » Hector prend le couteau, l'enfonce… et la lame bute sur quelque chose de dur. Au milieu de la crème au chocolat brille la Larme bleue. Sur le côté de la bûche, on voit très nettement les traces de gros doigts noirs. Odile pâlit : « Rose… Rose Fontaine… »",
        consigne: "Le diamant est retrouvé : il reste à prouver qui l'y a caché, et pourquoi. Préparez votre accusation.",
        publics: [
          { type: 'objet', titre: 'La bûche', contenu: "Le diamant était enfoncé dans la bûche par le côté. Sur la crème : des traces de doigts noirs de suie, larges, comme faites avec de gros gants. Les décorations en chocolat ont été grignotées, mais par de toutes petites dents." },
          { type: 'temoignage', titre: "Les aveux de tante Odile", auteur: 'Odile Vermeer', contenu: "« Bon. En 1965, j'ai gagné la Larme bleue au poker. Contre une jeune femme, Rose Fontaine. J'avais… un peu arrangé les cartes. Je n'en suis pas fière. Fontaine… Basile, ce n'est pas ton nom, Fontaine ? »" }
        ],
        prives: []
      }
    ],
    coups: [
      "Regardez l'heure de la photo de Margaux et les heures de la panne : le vol a eu lieu entre 21h40 et 21h50.",
      "Le disjoncteur a été baissé à la main : qui a la clé du local électrique ?",
      "Bougie rouge, gants pleins de suie, odeur de feu de bois : une seule personne coche toutes les cases."
    ],
    solution: {
      coupable: 'Basile Fontaine',
      recit: "C'est Basile Fontaine, le régisseur, qui a volé la Larme bleue.\n\nÀ 21h40, il descend à la cave, ouvre le local électrique avec la seule clé qui existe, et abaisse lui-même le disjoncteur. Le levier tout en bas le prouve : une vraie panne l'aurait bloqué au milieu.\n\nÀ 21h43, il remonte avec sa bougie rouge. Il entre dans la bibliothèque, frôle Capucine figée près de la fenêtre, et prend le diamant. Capucine sent l'odeur du feu de bois : Basile entretient les cheminées. La vidéo de Margaux montre sa flamme derrière la fenêtre à 21h46, et Léon, caché sous l'escalier, voit les gros gants noirs.\n\nIl file au cellier et enfonce le diamant dans la bûche d'Hector, en laissant des traces de suie. Les gouttes de cire rouge dessinent tout son trajet. À 21h50, il remet le courant et remonte comme si de rien n'était.\n\nPourquoi ? Parce que la Larme bleue appartenait à sa grand-mère, Rose Fontaine, à qui Odile l'avait gagnée en trichant au poker en 1965. Basile ne volait pas : il reprenait.",
      preuves: [
        "La photo de Margaux (21h38) : le diamant est là juste avant la panne.",
        "Le disjoncteur baissé à la main, dans un local dont seul Basile a la clé.",
        "La cire rouge, de la cave à la bibliothèque puis au cellier : seul Basile a des bougies rouges.",
        "L'odeur de feu de bois sentie par Capucine et la flamme sur la vidéo de Margaux.",
        "Les traces de suie sur la bûche : les gants de Basile.",
        "Le mobile : Rose Fontaine, la grand-mère volée en 1965."
      ],
      innocents: [
        { personnage: 'Hector Vermeer', secret_revele: "Sa pâtisserie est presque en faillite.", pourquoi_innocent: "Il n'a pas quitté la cuisine pendant la panne : Gisèle en témoigne." },
        { personnage: 'Margaux Vermeer', secret_revele: "Elle avait emprunté le diamant l'été dernier pour une séance photo.", pourquoi_innocent: "Elle filmait sur la terrasse pendant toute la panne." },
        { personnage: 'Capucine Laroche', secret_revele: "Elle a cassé un vase chinois et caché les morceaux sous le canapé.", pourquoi_innocent: "Elle n'avait ni bougie ni lampe : elle est restée figée dans le noir." },
        { personnage: 'Léon Vermeer', secret_revele: "C'est lui qui a mangé les décorations en chocolat de la bûche.", pourquoi_innocent: "Il était caché sous l'escalier : c'est même le témoin clé." },
        { personnage: 'Gisèle Bontemps', secret_revele: "Elle a « embelli » les mémoires d'Odile.", pourquoi_innocent: "Elle était en cuisine avec Hector." }
      ]
    },
    epilogue: "Tante Odile a longtemps regardé Basile. Puis elle a refermé l'écrin et le lui a tendu : « Pour Rose. » Et la bûche ? Délicieuse, même avec un peu de suie.",
    accusation: {
      moyens: ["Couper le courant au disjoncteur et prendre le diamant à la bougie", "Échanger le diamant contre un faux avant le dîner", "Passer par la fenêtre de la bibliothèque depuis la terrasse", "Cacher l'écrin dans un tiroir pendant l'expertise"],
      moyen_vrai: 0,
      mobiles: ["Payer les dettes de sa pâtisserie", "Récupérer le bijou de sa grand-mère, gagné en trichant", "Faire le buzz sur les réseaux", "Toucher la prime d'assurance"],
      mobile_vrai: 1
    }
  };

  return { TONS, DECORS, DUREES, cadrage, equipes, promptIntrigue, promptPlan, promptFiches, promptDeroule, DEMO };
})();
