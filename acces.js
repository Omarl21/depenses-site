// Connexion et enregistrement (Firebase) pour la version hébergée sur depenses.erratel.com.
// L'app attend window.claude.use('db' | 'user' | 'sample') : on lui donne Firestore une fois la personne connectée.
(function () {
  const ROLES = { admin: 'Administrateur', editeur: 'Éditeur', direction: 'Direction (lecture seule)', caisse: 'Caisse', pointage: 'Pointage seulement', attente: 'En attente' };
  const COLS = ['personnes', 'imports', 'ouvriers', 'paies', 'chantiers', 'comptes', 'releves', 'ops', 'financements', 'cautions', 'previsions', 'regles', 'decomptes', 'reponses', 'pointages', 'pointeurs', 'resume'];
  const PHOTO = ['bons', 'pieces'], RESTO = [...COLS, ...PHOTO]; let ARESTAURER = null; // les photos viennent de la sauvegarde quotidienne
  // On se connecte par e-mail : l'assistant de fenêtres de Google ne sert pas, et les téléphones l'attendraient à chaque ouverture.
  window.gapi = { load: (_, o) => o.ontimeout() };
  firebase.initializeApp(window.FIREBASE_CONFIG);
  const auth = firebase.auth(), fs = firebase.firestore();
  fs.settings({ ignoreUndefinedProperties: true, merge: true });
  window.HEBERGE = true; window.__moi = () => MOI;
  if (window.EMULATEUR) { auth.useEmulator('http://127.0.0.1:9099', { disableWarnings: true }); fs.useEmulator('127.0.0.1', 8080); }
  // les personnes qui saisissent leur caisse sur le chantier : leur feuille reste sur le téléphone, lisible sans réseau
  const estCaisse = () => { try { return localStorage.getItem('erratel-caisse') === '1'; } catch { return false; } };
  const HORS_LIGNE = estCaisse(); if (HORS_LIGNE) fs.enablePersistence({ synchronizeTabs: true }).catch(() => { window.__sansCache = true; });
  // À l'ouverture, Google vérifie le compte ; avec un réseau qui ne laisse rien passer, cela bloquerait la page jusqu'à une minute.
  // Au bout de 5 s on n'attend plus : la personne reste connectée et sa feuille gardée sur le téléphone s'ouvre.
  let ouverture = HORS_LIGNE; const envoiReseau = window.fetch.bind(window);
  if (HORS_LIGNE) window.fetch = (u, o) => { if (!ouverture || !/(identitytoolkit|securetoken)\.googleapis\.com/.test(String(u?.url || u))) return envoiReseau(u, o);
    const c = new AbortController(), t = setTimeout(() => c.abort(), 5000); return envoiReseau(u, { ...o, signal: c.signal }).finally(() => clearTimeout(t)); };

  // Identifiant court (« brahim ») à la place d'un e-mail. Firebase veut un e-mail : on en fabrique un, jamais montré, avec un numéro de version.
  // Un nouveau mot de passe donné par l'administrateur crée la version suivante ; l'ancienne ne marche plus.
  const DOM = '@identifiant.depenses.erratel.com', mailDe = (log, n) => `${log}+${n}${DOM}`, estLog = e => String(e || '').endsWith(DOM), nomLog = e => String(e || '').split('+')[0];
  const normLog = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '.');
  const LOG_OK = /^[a-z0-9][a-z0-9._-]{2,29}$/, montrer = m => m.log || (estLog(m.email) ? nomLog(m.email) : m.email);
  async function mailPour(v) { if (v.includes('@')) return v; const log = normLog(v); if (!LOG_OK.test(log)) throw { code: 'auth/invalid-credential' }; const s = await fs.collection('identifiants').doc(log).get(); return mailDe(log, s.exists && s.data().n || 1); }

  let resoudre, MOI = null, UID = null;
  const pret = new Promise(r => { resoudre = r; });
  const peutModifier = () => MOI && (MOI.role === 'admin' || MOI.role === 'editeur');
  // Bureau : un enregistrement réussit ou échoue tout de suite. Sans cela, Firestore le garde en mémoire en attendant internet,
  // sans rien dire, et il est perdu si la page est fermée avant. « modifier » repart toujours de la version actuelle du document.
  const ecrit = f => fs.runTransaction(async tx => { f(tx); });
  const docBureau = r => ({ id: r.id, get: () => r.get(), onSnapshot: (...a) => r.onSnapshot(...a), set: v => ecrit(tx => tx.set(r, v)), update: v => ecrit(tx => tx.update(r, v)), delete: () => ecrit(tx => tx.delete(r)), fusion: v => ecrit(tx => tx.set(r, v, { merge: true })),
    modifier: f => fs.runTransaction(async tx => { tx.update(r, f(await tx.get(r))); }) });
  const BUREAU = { collection: c => ({ doc: i => docBureau(fs.collection(c).doc(i)), get: () => fs.collection(c).get(), onSnapshot: (...a) => fs.collection(c).onSnapshot(...a) }) };
  window.claude = { use: async nom => { await pret; if (nom === 'db') return BUREAU; if (nom === 'user') return { canEdit: async () => peutModifier() }; if (nom === 'sample') return peutModifier() ? SAMPLE : null; return null; } };

  // ---------- lecture des photos et scans par Claude (clé API de l'entreprise, enregistrée par l'administrateur) ----------
  let CLE = null, clientClaude = null, cleClient = '';
  // « pas de clé » n'est jamais retenu : elle peut être ajoutée entre-temps depuis un autre appareil
  const lireCle = async () => { if (CLE) return CLE; const s = await fs.collection('config').doc('claude').get(); if (s.exists && s.data().cle) return CLE = s.data().cle; if (s.metadata?.fromCache) throw new Error('hors'); return CLE = ''; };
  async function poserCle(v) { // vérifie puis enregistre ; rend le message d'erreur, ou '' si c'est fait
    if (!/^sk-ant-[\w-]{20,}$/.test(v)) return 'Ce n’est pas une clé Claude : elle commence par sk-ant-.';
    try { await new window.AnthropicSDK({ apiKey: v, dangerouslyAllowBrowser: true }).models.retrieve('claude-opus-5-5'); } catch (e) { return e?.status === 401 ? 'Clé refusée par Claude : copiez-la en entier, ou créez-en une nouvelle.' : 'Vérification impossible : ' + String(e?.message || '').slice(0, 100); }
    try { await fs.collection('config').doc('claude').set({ cle: v, le: new Date().toISOString() }); } catch { return 'Enregistrement refusé.'; }
    CLE = v; return ''; }
  function demanderCle(pourquoi) { return new Promise(ok => { // l'administrateur colle la clé ici, et la lecture continue
    const d = document.createElement('dialog'); d.className = 'ac-cle'; d.innerHTML = `<form method="dialog"><h2>Activer la lecture par Claude</h2><p class="ac-mu">${pourquoi}</p>
      <ol class="ac-mu"><li>Ouvrez <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">la console Claude</a> et créez un compte. Il est séparé d’un abonnement claude.ai.</li><li>Dans « Billing », ajoutez un crédit : chaque lecture est payée dessus.</li><li>Dans « API Keys », créez une clé, puis collez-la ici.</li></ol>
      <input class="in" type="password" autocomplete="off" placeholder="sk-ant-…" aria-label="Clé Claude"><p class="ac-err" role="alert"></p><div class="ac-act"><button type="button" class="btn" data-non>Annuler</button><button class="btn p">Enregistrer et lire le fichier</button></div></form>`;
    document.body.append(d); let cle = ''; const b = d.querySelector('.btn.p'), out = d.querySelector('.ac-err');
    d.querySelector('[data-non]').onclick = () => d.close(); d.onclose = () => { d.remove(); ok(cle); };
    d.querySelector('form').onsubmit = async ev => { ev.preventDefault(); const v = d.querySelector('input').value.trim(); b.disabled = true; out.textContent = ''; const err = await poserCle(v); b.disabled = false; if (err) out.textContent = err; else { cle = v; d.close(); } };
    d.showModal(); }); }
  const enBase64 = b => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => ko(new Error('Image illisible')); r.readAsDataURL(b); });
  async function preparerImage(b) { // JPEG de 2000 px au plus : sous les limites de taille de l'API
    let bmp; try { bmp = await createImageBitmap(b); } catch { throw new Error('Image illisible : enregistrez-la en JPG ou PNG.'); }
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.88));
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await enBase64(blob) } };
  }
  function jsonDe(t) { const i = t.indexOf('{'), j = t.lastIndexOf('}'); if (i < 0 || j <= i) throw new Error('Claude n’a pas rendu de résultat lisible : réessayez.'); try { return JSON.parse(t.slice(i, j + 1)); } catch { throw new Error('Claude n’a pas rendu de résultat lisible : réessayez.'); } }
  const SAMPLE = {
    limits: async () => ({ images: { maxCount: 8, mediaTypes: ['image/jpeg', 'image/png', 'image/webp'] } }),
    json: async (consigne, opts = {}) => {
      let cle; try { cle = await lireCle(); } catch { throw new Error('Pas de connexion internet : Claude ne peut pas lire ce fichier maintenant.'); }
      if (!cle && MOI?.role === 'admin') { cle = await demanderCle('Pour lire les photos, les scans et les fichiers que l’application ne reconnaît pas, il faut la clé API Claude de l’entreprise. Aucune n’est enregistrée.'); if (!cle) throw new Error('Lecture par Claude pas encore activée : il manque la clé Claude. Vous pouvez aussi l’ajouter dans votre menu Compte.'); }
      if (!cle) throw new Error('Lecture par Claude pas encore activée : demandez à l’administrateur d’ajouter la clé Claude dans son menu Compte.');
      if (!clientClaude || cleClient !== cle) { clientClaude = new window.AnthropicSDK({ apiKey: cle, dangerouslyAllowBrowser: true, maxRetries: 2 }); cleClient = cle; }
      const images = await Promise.all((opts.images || []).slice(0, 8).map(preparerImage));
      let msg;
      try {
        msg = await clientClaude.beta.messages.stream({
          model: 'claude-opus-5-5', max_tokens: 32000,
          thinking: { type: 'adaptive' }, output_config: { effort: 'high' },
          betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
          messages: [{ role: 'user', content: [...images, { type: 'text', text: consigne + '\nRecopie les chiffres exactement comme ils sont écrits ; si un chiffre est illisible, mets null plutôt que de deviner.' }] }]
        }).finalMessage();
      } catch (e) {
        const st = e?.status, m = String(e?.message || '');
        if (st === 401) CLE = null; if (st === 401 || st === 403) throw new Error('Clé Claude refusée : vérifiez-la dans le menu Compte.');
        if (st === 429) throw new Error('Trop de lectures en même temps : réessayez dans une minute.');
        if (/credit balance|billing/i.test(m)) throw new Error('Crédit épuisé sur le compte Claude (console Anthropic) : rechargez-le.');
        if (st === 413) throw new Error('Fichier trop lourd pour Claude : moins de pages ou de photos à la fois.');
        if (st >= 500 || st === 529) throw new Error('Claude est surchargé : réessayez dans quelques minutes.');
        throw new Error('Lecture par Claude impossible : ' + (m.slice(0, 120) || 'pas de connexion internet'));
      }
      if (msg.stop_reason === 'refusal') throw new Error('Claude a refusé de lire ce document.');
      if (msg.stop_reason === 'max_tokens') throw new Error('Document trop long pour une seule lecture : importez-le en plusieurs fois.');
      return jsonDe(msg.content.filter(b => b.type === 'text').map(b => b.text).join('\n'));
    }
  };

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; };
  const ERR = {
    'auth/invalid-email': 'Adresse e-mail invalide.', 'auth/missing-password': 'Entrez votre mot de passe.',
    'auth/invalid-credential': 'Identifiant ou mot de passe incorrect.', 'auth/wrong-password': 'Identifiant ou mot de passe incorrect.', 'auth/user-not-found': 'Identifiant ou mot de passe incorrect.',
    'auth/email-already-in-use': 'Un compte existe déjà avec cet e-mail : connectez-vous.', 'auth/weak-password': 'Mot de passe trop court : 6 caractères au moins.',
    'auth/too-many-requests': 'Trop d’essais : réessayez dans quelques minutes.', 'auth/network-request-failed': 'Pas de connexion internet.',
    'auth/user-disabled': 'Ce compte a été désactivé.', 'unavailable': 'Pas de connexion internet : réessayez dès que le réseau revient.'
  };
  const msgErr = e => ERR[e?.code] || 'Une erreur est survenue. Réessayez.';

  // ---------- écran de connexion ----------
  const ecran = el(`<div id="acces"><div class="ac-box">
    <div class="ac-logo"><i></i>ERRATEL</div>
    <div id="ac-corps"><p class="ac-mu">Chargement…</p></div>
  </div></div>`);
  document.body.appendChild(ecran);
  const corps = () => document.getElementById('ac-corps');
  function voirEcran(html) { ecran.hidden = false; document.body.classList.add('ac-ouvert'); corps().innerHTML = html; }
  function cacherEcran() { ecran.hidden = true; document.body.classList.remove('ac-ouvert'); }

  function formConnexion(mode = 'in', note = '') {
    const ins = mode === 'up', oubli = mode === 'reset';
    voirEcran(`<h1>${ins ? 'Créer un compte' : oubli ? 'Mot de passe oublié' : 'Suivi des dépenses'}</h1>
      <p class="ac-mu">${ins ? 'Après la création, l’administrateur doit vous donner l’accès.' : oubli ? 'Vous recevrez un e-mail pour choisir un nouveau mot de passe. Si vous vous connectez avec un identifiant sans e-mail, demandez-en un nouveau à l’administrateur.' : 'Connectez-vous pour continuer.'}</p>
      <form id="ac-f" novalidate>
        ${ins ? '<label>Nom<input id="ac-n" autocomplete="name" required></label>' : ''}
        <label>${ins || oubli ? 'E-mail' : 'Identifiant ou e-mail'}<input id="ac-e" ${ins || oubli ? 'type="email" autocomplete="email"' : 'type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"'} required></label>
        ${oubli ? '' : `<label>Mot de passe<input id="ac-p" type="password" autocomplete="${ins ? 'new-password' : 'current-password'}" required minlength="6"></label>`}
        <p class="ac-err" id="ac-err" role="alert">${esc(note)}</p>
        <button class="ac-btn" type="submit">${ins ? 'Créer le compte' : oubli ? 'Envoyer l’e-mail' : 'Se connecter'}</button>
      </form>
      <div class="ac-liens">${ins || oubli ? '<a href="#" data-ac="in">J’ai déjà un compte</a>' : '<a href="#" data-ac="up">Créer un compte</a><a href="#" data-ac="reset">Mot de passe oublié ?</a>'}</div>`);
    const f = document.getElementById('ac-f'), err = document.getElementById('ac-err');
    f.onsubmit = async ev => {
      ev.preventDefault(); err.textContent = ''; err.classList.remove('ok');
      const e = document.getElementById('ac-e').value.trim(), p = document.getElementById('ac-p')?.value || '', btn = f.querySelector('button');
      if (ins && !document.getElementById('ac-n').value.trim()) { err.textContent = 'Entrez votre nom.'; return; }
      btn.disabled = true;
      try {
        if (oubli) { await auth.sendPasswordResetEmail(e); err.classList.add('ok'); err.textContent = 'E-mail envoyé, s’il existe un compte à cette adresse. Pensez à regarder dans les indésirables.'; }
        else if (ins) { const nom = document.getElementById('ac-n').value.trim(); NOM_INSCRIPTION = nom; const c = await auth.createUserWithEmailAndPassword(e, p); await c.user.updateProfile({ displayName: nom }); }
        else await auth.signInWithEmailAndPassword(await mailPour(e), p);
      } catch (x) { err.textContent = msgErr(x); }
      btn.disabled = false;
    };
    ecran.querySelectorAll('[data-ac]').forEach(a => a.onclick = ev => { ev.preventDefault(); formConnexion(a.dataset.ac); });
    (document.getElementById(ins ? 'ac-n' : 'ac-e'))?.focus();
  }
  let NOM_INSCRIPTION = '', NOTE = '';

  function ecranAttente(m) {
    voirEcran(`<h1>Accès en attente</h1>
      <p class="ac-mu">Votre compte <b>${esc(m.email)}</b> est créé. Demandez à l’administrateur de vous donner l’accès : cette page s’ouvrira toute seule dès que c’est fait.</p>
      <div class="ac-liens"><a href="#" id="ac-out">Se déconnecter</a></div>`);
    document.getElementById('ac-out').onclick = ev => { ev.preventDefault(); auth.signOut().then(() => location.reload()); };
  }

  async function membre(u) {
    const ref = fs.collection('membres').doc(u.uid);
    // sa feuille est sur ce téléphone : on l'ouvre tout de suite, l'accès est vérifié juste après (onSnapshot, plus bas)
    if (HORS_LIGNE) { const c = await ref.get({ source: 'cache' }).catch(() => null); if (c?.exists && ['caisse', 'pointage'].includes(c.data().role) && c.data().personne) return c.data(); }
    let s = await ref.get();
    if (s.exists) return s.data();
    if (estLog(u.email)) { NOTE = 'Votre accès a changé : demandez votre nouveau mot de passe à l’administrateur.'; return null; } // compte donné par l'admin, retiré ou remplacé
    const base = { email: u.email || '', nom: (NOM_INSCRIPTION || u.displayName || (u.email || '').split('@')[0]).slice(0, 60), cree: new Date().toISOString() };
    try { // le tout premier compte devient administrateur
      const b = fs.batch(); b.set(ref, { ...base, role: 'admin' }); b.set(fs.collection('config').doc('init'), { admin: u.uid, le: base.cree }); await b.commit();
    } catch { await ref.set({ ...base, role: 'attente' }); }
    s = await ref.get(); return s.data();
  }

  auth.onAuthStateChanged(async u => { ouverture = false;
    if (!u) { if (UID && !NOTE) location.reload(); else { UID = null; formConnexion('in', NOTE); NOTE = ''; } return; }
    UID = u.uid;
    voirEcran('<p class="ac-mu">Connexion…</p>');
    let m;
    try { m = await membre(u); } catch (e) { voirEcran(`<h1>Connexion impossible</h1><p class="ac-mu">${esc(msgErr(e))}</p><div class="ac-liens"><a href="#" onclick="location.reload();return false">Réessayer</a></div>`); return; }
    if (!m) { try { localStorage.removeItem('erratel-caisse'); } catch { /* stockage bloqué */ } await auth.signOut(); return; }
    // un changement de rôle (accès donné ou retiré) recharge la page
    fs.collection('membres').doc(u.uid).onSnapshot(s => { if (s.metadata.hasPendingWrites) return; const r = s.exists ? s.data().role : 'supprime'; if (MOI && (r !== MOI.role || (s.exists && ['personne', 'pt', 'ptch'].some(k => JSON.stringify(s.data()[k] ?? null) !== JSON.stringify(MOI[k] ?? null))))) location.reload(); if (!MOI && r !== 'attente') location.reload(); }, () => {});
    if (!ROLES[m.role] || m.role === 'attente') { ecranAttente(m); return; }
    MOI = m; window.__ouvrirCompte = ouvrirCompte;
    if (m.role === 'caisse' || m.role === 'pointage') {
      if (!m.personne) { voirEcran('<h1>Compte pas encore relié</h1><p class="ac-mu">L’administrateur doit relier votre compte à votre caisse. Cette page s’ouvrira toute seule.</p><div class="ac-liens"><a href="#" id="ac-out">Se déconnecter</a></div>'); document.getElementById('ac-out').onclick = ev => { ev.preventDefault(); auth.signOut().then(() => location.reload()); }; return; }
      // première connexion sur cet appareil : on recharge une fois pour que la feuille soit gardée pour les moments sans réseau
      if (!HORS_LIGNE) { try { localStorage.setItem('erratel-caisse', '1'); } catch { /* stockage bloqué */ } if (estCaisse()) { location.reload(); return; } }
      cacherEcran(); if (m.role === 'pointage') window.ouvrirPointage(fs, m); else window.ouvrirCaisse(fs, m); return;
    }
    try { localStorage.removeItem('erratel-caisse'); } catch { /* stockage bloqué */ }
    cacherEcran(); poserBouton(); if (m.role === 'admin') suivreMembres(); resoudre(m);
  });

  // ---------- ouverture sans réseau et nouvelles versions (sw.js) ----------
  if ('serviceWorker' in navigator) {
    let deja = !!navigator.serviceWorker.controller, geste = 0, prevu = false, verif = Date.now();
    for (const t of ['pointerdown', 'keydown']) addEventListener(t, () => { geste = Date.now(); }, { capture: true, passive: true });
    // une nouvelle version est prête : on recharge quand personne n'est en train de saisir ou d'enregistrer
    const libre = () => { const repos = Date.now() - geste; if (document.querySelector('dialog[open]:not(#cx-q):not(#dlgq)') || window.__occupe?.(repos > 72e5)) return false;
      return repos > 6e5 || (repos > 15000 && !document.activeElement?.matches?.('input,select,textarea')); };
    const passer = () => { if (libre()) location.reload(); else setTimeout(passer, 3000); };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!deja) { deja = true; return; } if (!prevu) { prevu = true; passer(); } }); // la toute première fois, la page est déjà à jour
    navigator.serviceWorker.register('sw.js').then(r => { const v = () => { if (Date.now() - verif > 6e5) { verif = Date.now(); r.update().catch(() => {}); } };
      setInterval(v, 18e5); document.addEventListener('visibilitychange', () => { if (!document.hidden) v(); }); }).catch(() => {});
  }

  // ---------- bouton « compte » dans la barre de navigation ----------
  const ICO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>';
  let enAttente = 0;
  function poserBouton() {
    const nav = document.getElementById('nav'); if (!nav) return;
    const poser = () => { let b = nav.querySelector('.moi'); if (!b) { b = el(`<a class="moi" role="button" tabindex="0" data-moi>${ICO}<span></span><span class="moi-c">Compte</span></a>`); nav.appendChild(b); }
      const t = (MOI.nom || 'Compte').split(' ')[0]; const lab = b.querySelector('span:not(.moi-c)'); if (lab.textContent !== t) lab.textContent = t;
      let bd = b.querySelector('b'); if (enAttente && !bd) { bd = document.createElement('b'); b.appendChild(bd); } if (bd) { if (enAttente) { if (bd.textContent !== String(enAttente)) bd.textContent = enAttente; } else bd.remove(); } };
    poser(); new MutationObserver(() => { if (!nav.querySelector('.moi')) poser(); }).observe(nav, { childList: true });
    nav.addEventListener('click', ev => { if (ev.target.closest('[data-moi]')) { ev.preventDefault(); ev.stopPropagation(); ouvrirCompte(); } }, true);
    nav.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.closest('[data-moi]')) ouvrirCompte(); });
    window.__poserMoi = poser;
  }

  let MEMBRES = [], PERS = [], CHANT = [];
  function suivreMembres() {
    fs.collection('personnes').onSnapshot(s => { PERS = s.docs.map(d => ({ id: d.id, nom: d.data().nom || '', parti: !!d.data().parti })).sort((a, b) => a.nom.localeCompare(b.nom)); if (dlg.open) dessinerCompte(); }, () => {});
    fs.collection('chantiers').onSnapshot(s => { CHANT = s.docs.map(d => ({ id: d.id, nom: d.data().nom || '', clos: !!d.data().clos })).sort((a, b) => a.nom.localeCompare(b.nom)); if (dlg.open) dessinerCompte(); }, () => {});
    fs.collection('membres').onSnapshot(s => {
      MEMBRES = s.docs.map(d => ({ ...d.data(), id: d.id })).sort((a, b) => (a.role === 'attente' ? 0 : 1) - (b.role === 'attente' ? 0 : 1) || (a.nom || '').localeCompare(b.nom || ''));
      enAttente = MEMBRES.filter(m => m.role === 'attente').length; window.__poserMoi?.();
      if (dlg.open) dessinerCompte(); if (MDPS) lireMdps();
    }, () => {});
  }

  // ---------- utilisateurs : l'administrateur crée les comptes, choisit le rôle et ce que chacun pointe ----------
  const PTT = [['p', 'Personnel'], ['g', 'Gasoil'], ['m', 'Matériaux']];
  const ROLES_AIDE = { caisse: 'Tient de l’argent liquide : saisit sa propre feuille depuis son téléphone, et pointe si vous le cochez.', pointage: 'Pointe seulement, depuis son téléphone. Ne voit aucun montant.', direction: 'Voit seulement le tableau des totaux.', editeur: 'Bureau : voit et modifie tout, sauf les utilisateurs.', admin: 'Tout, y compris les utilisateurs.' };
  const resumeDroits = m => { if (m.role === 'attente') return 'Attend que vous lui donniez un accès'; if (m.role !== 'caisse' && m.role !== 'pointage') return ''; const pt = PTT.filter(([k]) => !Array.isArray(m.pt) || m.pt.includes(k)).map(t => t[1].toLowerCase()), nc = Array.isArray(m.ptch) ? m.ptch.length : 0;
    return [m.role === 'caisse' ? `feuille de ${PERS.find(p => p.id === m.personne)?.nom || '?'}` : '', pt.length ? 'pointe ' + (pt.length === 3 ? 'tout' : pt.join(' et ')) : 'ne pointe pas', pt.length ? Array.isArray(m.ptch) ? nc === 1 ? CHANT.find(c => c.id === m.ptch[0])?.nom || '1 chantier' : nc + ' chantiers' : 'tous les chantiers' : ''].filter(Boolean).join(' · '); };
  const alea = n => { const a = new Uint32Array(n); crypto.getRandomValues(a); return [...a]; };
  const motDePasse = () => { const C = 'bcdfgjkmnprstvz', V = 'aeiou', r = alea(12); return [0, 1, 2].map(i => C[r[i * 2] % 15] + V[r[i * 2 + 1] % 5]).join('') + '-' + r.slice(6, 11).map(x => x % 10).join(''); };
  // le compte est créé dans une deuxième connexion : l'administrateur reste connecté
  async function creerCompte(email, mdp) { const app = firebase.initializeApp(window.FIREBASE_CONFIG, 'nouveau-' + Date.now()), a = app.auth(); if (window.EMULATEUR) a.useEmulator('http://127.0.0.1:9099', { disableWarnings: true });
    try { await a.setPersistence('none'); const c = await a.createUserWithEmailAndPassword(email, mdp); return { uid: c.user.uid, annuler: () => c.user.delete().catch(() => {}), fin: () => a.signOut().then(() => app.delete()).catch(() => {}) }; } catch (e) { app.delete().catch(() => {}); throw e; } }
  async function creerIdentifiant(log, mdp) { const s = await fs.collection('identifiants').doc(log).get({ source: 'server' }); let n = s.exists ? (s.data().n || 0) + 1 : 1; // une version jamais utilisée
    for (let i = 0; ; i++, n++) try { return { n, email: mailDe(log, n), ...await creerCompte(mailDe(log, n), mdp) }; } catch (e) { if (e?.code !== 'auth/email-already-in-use' || i > 20) throw e; } }
  // les mots de passe : une copie que seul l'administrateur peut lire (règles Firestore), demandée au serveur quand il touche « Voir les mots de passe »
  const mdpDe = uid => fs.collection('membres').doc(uid).collection('prive').doc('mdp'), noteMdp = mdp => ({ mdp, le: new Date().toISOString() });
  let MDPS = null, tourMdp = 0;
  async function lireMdps() { const n = ++tourMdp, R = await Promise.all(MEMBRES.filter(m => m.id !== UID).map(m => mdpDe(m.id).get({ source: 'server' }).then(s => [m.id, s.exists ? s.data().mdp : ''], () => [m.id, null]))); if (n !== tourMdp || !MDPS) return; MDPS = Object.fromEntries(R); if (dlg.open) dessinerCompte(); }
  const ligneMdp = m => { if (!MDPS || m.id === UID || m.role === 'attente') return ''; const x = MDPS[m.id];
    return `<div class="ac-vu">${x ? `<span>Mot de passe</span><b>${esc(x)}</b><button class="btn s" data-cmdp="${esc(m.id)}">Copier</button>${m.log ? '' : '<small>Donné à la création du compte : la personne a pu le changer par e-mail.</small>'}` : x === undefined ? '<small>Lecture…</small>' : x === null ? '<small>Lecture impossible. Vérifiez la connexion.</small>' : `<small>${m.log ? 'Mot de passe pas encore enregistré. Touchez « Modifier », puis « Donner un nouveau mot de passe ».' : 'Mot de passe choisi par la personne avec son e-mail : pas visible.'}</small>`}</div>`; };
  const aDonner = (log, mdp) => `depenses.erratel.com\nIdentifiant : ${log}\nMot de passe : ${mdp}`;
  const fen = el('<dialog id="dlg-util"></dialog>'); document.body.appendChild(fen);
  const donner = (nom, log, mdp, titre) => { // les identifiants à transmettre
    const t = aDonner(log, mdp);
    fen.innerHTML = `<div class="ac-dlg"><div class="ac-h"><h2>${esc(titre)}</h2></div><p class="ac-mu">Transmettez ceci à ${esc(nom)}. Vous pourrez revoir le mot de passe avec « Voir les mots de passe ».</p><div class="ac-id"><span>Adresse</span><b>depenses.erratel.com</b><span>Identifiant</span><b>${esc(log)}</b><span>Mot de passe</span><b>${esc(mdp)}</b></div><p class="ac-err" role="status"></p>
      <div class="ac-act ac-bas">${navigator.share ? '<button class="btn" data-part>Partager</button>' : ''}<button class="btn" data-copie>Copier</button><button class="btn p" data-fin>Terminé</button></div></div>`;
    const ok = m => { const p = fen.querySelector('.ac-err'); p.classList.add('ok'); p.textContent = m; };
    fen.querySelector('[data-fin]').onclick = () => fen.close(); fen.querySelector('[data-copie]').onclick = async () => { try { await navigator.clipboard.writeText(t); ok('Copié.'); } catch { ok('Copie impossible : notez-le.'); } }; const p = fen.querySelector('[data-part]'); if (p) p.onclick = () => navigator.share({ text: t }).catch(() => {}); };
  function formUtil(id) { const m = id ? MEMBRES.find(x => x.id === id) : null; if (id && !m) return; const neuf = !m, att = m?.role === 'attente';
    const st = { role: neuf || att ? 'caisse' : m.role, pt: new Set(m && !att ? PTT.map(t => t[0]).filter(k => !Array.isArray(m.pt) || m.pt.includes(k)) : ['p', 'g', 'm']), tous: !Array.isArray(m?.ptch), ch: new Set(m?.ptch || []) }, prises = new Set(MEMBRES.filter(x => x.id !== id && x.role === 'caisse').map(x => x.personne));
    fen.innerHTML = `<form class="ac-dlg ac-util" novalidate><div class="ac-h"><div><h2>${neuf ? 'Nouvel utilisateur' : esc(m.nom || 'Utilisateur')}</h2>${neuf ? '' : `<div class="ac-mu">${esc(montrer(m))}</div>`}</div><button type="button" class="btn" data-x aria-label="Fermer">✕</button></div>
      <label>Nom<input class="in" id="ut-n" maxlength="60" autocomplete="off" value="${esc(m?.nom || '')}"></label>
      ${neuf ? `<label>Identifiant<input class="in" id="ut-l" maxlength="80" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="ex. brahim"><small>Ce qu’il tape pour se connecter. Une adresse e-mail marche aussi.</small></label>
      <label>Mot de passe<span class="ac-mdp"><input class="in" id="ut-p" maxlength="60" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" value="${motDePasse()}"><button type="button" class="btn" data-autre>Un autre</button></span></label>` : ''}
      <label>Rôle<select class="in" id="ut-r">${['caisse', 'pointage', 'editeur', 'direction', 'admin'].map(k => `<option value="${k}" ${k === st.role ? 'selected' : ''}>${ROLES[k]}</option>`).join('')}</select><small id="ut-ra"></small></label>
      <label id="ut-cl">Sa caisse<select class="in" id="ut-c"><option value="">Choisir la personne…</option><option value="+">Nouvelle caisse à son nom</option>${PERS.filter(p => !p.parti || p.id === m?.personne).map(p => `<option value="${esc(p.id)}" ${p.id === m?.personne ? 'selected' : ''}>${esc(p.nom)}${prises.has(p.id) ? ' (a déjà un compte)' : ''}</option>`).join('')}</select></label>
      <fieldset id="ut-pt"><legend>Pointage</legend>${PTT.map(([k, l]) => `<label class="chk"><input type="checkbox" data-upt="${k}" ${st.pt.has(k) ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        <div id="ut-chz"><label>Sur quels chantiers<select class="in" id="ut-ct"><option value="tous">Tous, même les prochains</option><option value="choix" ${st.tous ? '' : 'selected'}>Seulement ceux que je coche</option></select></label><div id="ut-chl">${CHANT.filter(c => !c.clos || st.ch.has(c.id)).map(c => `<label class="chk"><input type="checkbox" data-uch="${esc(c.id)}" ${st.ch.has(c.id) ? 'checked' : ''}><span>${esc(c.nom)}</span></label>`).join('') || '<p class="ac-mu">Aucun chantier pour l’instant.</p>'}</div></div></fieldset>
      <p class="ac-err" id="ut-e" role="alert"></p>
      ${neuf ? '' : `<div class="ac-act"><button type="button" class="btn" data-mdpn>${m.log ? 'Donner un nouveau mot de passe' : 'Envoyer un e-mail pour changer de mot de passe'}</button><button type="button" class="btn" data-retire="${esc(m.id)}">Retirer l’accès</button></div>`}
      <div class="ac-act ac-bas"><button type="button" class="btn" data-x>Annuler</button><button class="btn p">${neuf ? 'Créer le compte' : att ? 'Donner l’accès' : 'Enregistrer'}</button></div></form>`;
    const q = s => fen.querySelector(s), err = t => { const e = q('#ut-e'); if (e) { e.classList.remove('ok'); e.textContent = t; } }, f = q('form');
    const voir = () => { const r = q('#ut-r').value, saisit = r === 'caisse' || r === 'pointage', pt = fen.querySelectorAll('[data-upt]:checked').length; q('#ut-ra').textContent = ROLES_AIDE[r]; q('#ut-cl').hidden = r !== 'caisse'; q('#ut-pt').hidden = !saisit; q('#ut-chz').hidden = !pt; q('#ut-chl').hidden = q('#ut-ct').value === 'tous'; };
    f.onchange = voir; voir(); fen.querySelectorAll('[data-x]').forEach(b => { b.onclick = () => fen.close(); });
    if (neuf) { let touche = false; q('#ut-l').oninput = () => { touche = true; }; q('#ut-n').oninput = () => { if (!touche) q('#ut-l').value = normLog(q('#ut-n').value.trim().split(/\s+/)[0]).replace(/[^a-z0-9._-]/g, ''); }; q('[data-autre]').onclick = () => { q('#ut-p').value = motDePasse(); }; }
    else { q('[data-retire]').onclick = async () => { if (!window.confirm(`Retirer l’accès de ${m.nom || montrer(m)} ? Ce qu’il a déjà saisi est gardé.`)) return; try { await fs.runTransaction(async tx => { tx.delete(mdpDe(m.id)); tx.delete(fs.collection('membres').doc(m.id)); }); fen.close(); } catch (e) { err(msgErr(e)); } };
      q('[data-mdpn]').onclick = async ev => { const b = ev.target; if (!m.log) { b.disabled = true; try { await auth.sendPasswordResetEmail(m.email); const e = q('#ut-e'); e.classList.add('ok'); e.textContent = 'E-mail envoyé à ' + m.email + '.'; } catch (x) { err(msgErr(x)); b.disabled = false; } return; }
        if (!window.confirm(`Donner un nouveau mot de passe à ${m.nom} ? L’ancien ne marchera plus, et son téléphone sera déconnecté.`)) return; b.disabled = true; err(''); const mdp = motDePasse(); let c = null;
        try { c = await creerIdentifiant(m.log, mdp); await fs.runTransaction(async tx => { const s = await tx.get(fs.collection('membres').doc(m.id)); if (!s.exists) throw new Error('retiré'); tx.set(fs.collection('membres').doc(c.uid), { ...s.data(), email: c.email }); tx.set(mdpDe(c.uid), noteMdp(mdp)); tx.delete(mdpDe(m.id)); tx.delete(fs.collection('membres').doc(m.id)); tx.set(fs.collection('identifiants').doc(m.log), { n: c.n }); }); c.fin(); donner(m.nom, m.log, mdp, 'Nouveau mot de passe'); } catch (x) { if (c) { await c.annuler(); c.fin(); } err(msgErr(x)); b.disabled = false; } }; }
    f.onsubmit = async ev => { ev.preventDefault(); err(''); const nom = q('#ut-n').value.replace(/\s+/g, ' ').trim(), role = q('#ut-r').value, saisit = role === 'caisse' || role === 'pointage'; if (!nom) return err('Entrez son nom.');
      const brut = neuf ? q('#ut-l').value.trim() : '', mail = brut.includes('@'), log = mail ? '' : normLog(brut), mdp = neuf ? q('#ut-p').value.trim() : '';
      if (neuf) { if (mail ? !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(brut) || estLog(brut.toLowerCase()) : !LOG_OK.test(log)) return err(mail ? 'Adresse e-mail invalide.' : 'Identifiant : 3 lettres ou chiffres au moins, sans espace.'); if (mdp.length < 8) return err('Mot de passe : 8 caractères au moins.'); if (log && MEMBRES.some(x => x.log === log)) return err(`« ${log} » est déjà pris : choisissez un autre identifiant.`); }
      const pt = [...fen.querySelectorAll('[data-upt]:checked')].map(b => b.dataset.upt), choix = q('#ut-ct').value === 'choix', ptch = [...fen.querySelectorAll('[data-uch]:checked')].map(b => b.dataset.uch), cs = q('#ut-c').value;
      if (role === 'caisse' && !cs) return err('Choisissez sa caisse, ou « Nouvelle caisse à son nom ».'); if (role === 'pointage' && !pt.length) return err('Cochez au moins un pointage.'); if (saisit && pt.length && choix && !ptch.length) return err('Cochez au moins un chantier.');
      const frais = () => Date.now().toString(36) + alea(1)[0].toString(36), nouvelle = role === 'caisse' && cs === '+' ? frais() : '', personne = role === 'caisse' ? nouvelle || cs : role === 'pointage' ? m?.personne || 'pt-' + frais() : m?.personne || '';
      const b = f.querySelector('.ac-bas .p'); b.disabled = true; let c = null;
      try { if (neuf) c = mail ? { email: brut.toLowerCase(), ...await creerCompte(brut, mdp) } : await creerIdentifiant(log, mdp);
        await fs.runTransaction(async tx => { const D = { nom, role, ...(personne ? { personne } : {}), ...(saisit ? { pt, ...(pt.length && choix ? { ptch } : {}) } : {}) }, ote = firebase.firestore.FieldValue.delete();
          if (neuf) { tx.set(fs.collection('membres').doc(c.uid), { ...D, email: c.email, cree: new Date().toISOString(), ...(log ? { log } : {}) }); tx.set(mdpDe(c.uid), noteMdp(mdp)); if (log) tx.set(fs.collection('identifiants').doc(log), { n: c.n }); }
          else tx.update(fs.collection('membres').doc(m.id), { ...D, ...('pt' in D ? {} : { pt: ote }), ...('ptch' in D ? {} : { ptch: ote }) });
          if (nouvelle) tx.set(fs.collection('personnes').doc(nouvelle), { nom, role: '', depart: 0, cree: new Date().toISOString() });
          if (role === 'pointage' && !PERS.some(p => p.id === personne)) tx.set(fs.collection('pointeurs').doc(personne), { nom }); });
        c?.fin(); if (neuf) donner(nom, log || c.email, mdp, 'Compte créé'); else fen.close();
      } catch (x) { if (c) { await c.annuler(); c.fin(); } b.disabled = false; err(x?.code === 'auth/email-already-in-use' ? 'Cette adresse a déjà un compte. Demandez-lui de se connecter une fois : il apparaîtra ici, en attente.' : x?.code === 'permission-denied' ? 'Refusé par la base de données : rechargez la page et réessayez.' : msgErr(x)); } };
    if (!fen.open) fen.showModal(); if (neuf) q('#ut-n').focus(); }

  function monMotDePasse() { // compte à identifiant : pas d'e-mail, on le change ici
    fen.innerHTML = `<form class="ac-dlg ac-util" novalidate><div class="ac-h"><h2>Changer mon mot de passe</h2></div><label>Mot de passe actuel<input class="in" id="mp-a" type="password" autocomplete="current-password"></label><label>Nouveau mot de passe<input class="in" id="mp-n" type="password" autocomplete="new-password"><small>8 caractères au moins. L’administrateur pourra le voir pour vous le rappeler : ne prenez pas celui d’un autre compte.</small></label><p class="ac-err" role="alert"></p><div class="ac-act ac-bas"><button type="button" class="btn" data-x>Annuler</button><button class="btn p">Changer</button></div></form>`;
    const e = fen.querySelector('.ac-err'), b = fen.querySelector('.btn.p'); fen.querySelector('[data-x]').onclick = () => fen.close();
    fen.querySelector('form').onsubmit = async ev => { ev.preventDefault(); e.classList.remove('ok'); const a = fen.querySelector('#mp-a').value, n = fen.querySelector('#mp-n').value; if (n.length < 8) { e.textContent = 'Nouveau mot de passe : 8 caractères au moins.'; return; } b.disabled = true; e.textContent = '';
      try { const u = auth.currentUser; await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, a)); await u.updatePassword(n); mdpDe(u.uid).set(noteMdp(n)).catch(() => {}); e.classList.add('ok'); e.textContent = 'Mot de passe changé.'; setTimeout(() => fen.close(), 1200); } catch (x) { e.textContent = /credential|wrong-password/.test(x?.code) ? 'Mot de passe actuel incorrect.' : msgErr(x); b.disabled = false; } };
    if (!fen.open) fen.showModal(); }

  const dlg = el('<dialog id="dlg-moi"></dialog>');
  document.body.appendChild(dlg);
  dlg.addEventListener('click', ev => { if (ev.target === dlg) dlg.close(); }); dlg.addEventListener('close', () => { MDPS = null; }); // cachés à la prochaine ouverture
  async function ouvrirCompte() { if (MOI.role === 'admin') await lireCle().catch(() => {}); dessinerCompte(); if (!dlg.open) dlg.showModal(); }
  function dessinerCompte() {
    const admin = MOI.role === 'admin';
    const lignes = MEMBRES.map(m => `<tr data-m="${esc(m.id)}"><td><b>${esc(m.nom || '—')}</b><div class="ac-mu">${esc(montrer(m))}</div>${ligneMdp(m)}</td>
      <td>${ROLES[m.role] || ''}${m.id === UID ? ' <span class="ac-mu">(vous)</span>' : `<div class="ac-mu${m.role === 'attente' ? ' acc' : ''}">${esc(resumeDroits(m))}</div>`}</td>
      <td>${m.id === UID ? '' : `<button class="btn${m.role === 'attente' ? ' p' : ''}" data-util="${esc(m.id)}">${m.role === 'attente' ? 'Donner l’accès' : 'Modifier'}</button>`}</td></tr>`).join('');
    dlg.innerHTML = `<div class="ac-dlg">
      <div class="ac-h"><div><h2>${esc(MOI.nom || 'Mon compte')}</h2><div class="ac-mu">${esc(montrer(MOI))} · ${ROLES[MOI.role]}</div></div><button class="btn" data-ferme aria-label="Fermer">✕</button></div>
      ${admin || MOI.role === 'editeur' ? `<h3>Ma caisse</h3><p class="ac-mu">Quand quelqu’un note vous avoir remis de l’argent, ou en avoir reçu de vous, une fenêtre vous demande de confirmer.</p>
        <div class="ac-act"><select class="in" data-macaisse aria-label="Ma caisse"><option value="">Je ne tiens pas d’argent liquide</option>${(window.__personnes?.() || []).map(p => `<option value="${esc(p.id)}"${p.id === window.__moiCaisse?.() ? ' selected' : ''}>${esc(p.nom)}</option>`).join('')}</select></div><p class="ac-err" id="ac-mc"></p>` : ''}
      ${admin ? `<h3>Utilisateurs</h3>
        <p class="ac-mu">Créez un compte pour chaque personne : son identifiant, son mot de passe, son rôle et ce qu’elle a le droit de pointer.</p>
        <div class="ac-act" style="margin-bottom:12px"><button class="btn p" data-util="">Nouvel utilisateur</button>${MEMBRES.length > 1 ? `<button class="btn" data-vmdp aria-pressed="${!!MDPS}">${MDPS ? 'Cacher les mots de passe' : 'Voir les mots de passe'}</button>` : ''}</div>
        <div class="ac-tab"><table><tbody>${lignes}</tbody></table></div>
        <h3>Lecture des photos et scans</h3>
        <p class="ac-mu">Les photos, scans et PDF scannés sont lus par Claude avec la clé API de l’entreprise (platform.claude.com › API Keys). Chaque lecture est facturée sur ce compte : fixez une limite de dépenses mensuelle dans la console. Les éditeurs peuvent techniquement voir cette clé : si quelqu’un quitte l’entreprise, remplacez-la.</p>
        <div class="ac-act"><input class="in" id="ac-cle" type="password" autocomplete="off" placeholder="${CLE ? 'Clé enregistrée : sk-ant-…' + esc(CLE.slice(-4)) : 'Coller la clé (sk-ant-…)'}" style="flex:1;min-width:220px"><button class="btn" data-cle>Enregistrer</button>${CLE ? '<button class="btn" data-sanscle>Retirer</button>' : ''}</div>
        <p class="ac-err" id="ac-ck"></p>
        <h3>Sauvegarde</h3>
        <p class="ac-mu">Téléchargez de temps en temps une copie de toutes les données, sauf les photos et PDF joints. « Restaurer » accepte aussi les fichiers de la sauvegarde quotidienne, photos comprises.</p>
        <div class="ac-act"><button class="btn" data-export>Télécharger une sauvegarde</button><label class="btn">Restaurer une sauvegarde<input type="file" accept=".json,application/json" multiple data-import hidden></label></div>
        <p class="ac-err" id="ac-sv"></p>` : ''}
      <div class="ac-act ac-bas"><button class="btn" data-mdp>Changer mon mot de passe</button><button class="btn p" data-out>Se déconnecter</button></div>
    </div>`;
  }
  const sv = t => { const p = document.getElementById('ac-sv'); if (p) { p.classList.add('ok'); p.textContent = t; } };
  const svErr = t => { const p = document.getElementById('ac-sv'); if (p) { p.classList.remove('ok'); p.textContent = t; } };
  const demander = async q => (typeof confirmer === 'function' ? confirmer(q) : window.confirm(q));
  dlg.addEventListener('change', async ev => {
    const s = ev.target;
    if (s.dataset.macaisse !== undefined) { try { await fs.collection('membres').doc(UID).update({ personne: s.value }); } catch { document.getElementById('ac-mc').textContent = 'Changement refusé. Réessayez.'; } } // la page se recharge toute seule
    else if (s.dataset.import !== undefined && s.files?.length) {
      const F = [...s.files], T = {}; s.value = '';
      for (const f of F) { let cols = null; try { cols = JSON.parse(await f.text())?.collections; } catch { /* pas du JSON */ } if (!cols || typeof cols !== 'object') { svErr(`« ${f.name} » n’est pas une sauvegarde valide.`); return; }
        for (const [c, l] of Object.entries(cols)) if (RESTO.includes(c) && Array.isArray(l)) (T[c] ||= []).push(...l.filter(d => d && typeof d.id === 'string' && d.id && !d.id.includes('/'))); }
      const n = Object.values(T).reduce((k, l) => k + l.length, 0); if (!n) { svErr('Rien à restaurer dans ce fichier.'); return; }
      sv('Comparaison avec les données actuelles…'); const M = {};
      try { for (const [c, l] of Object.entries(T)) { const E = PHOTO.includes(c) ? new Set((await Promise.all(l.map(async d => (await fs.collection(c).doc(d.id).get()).exists && d.id))).filter(Boolean)) : new Set((await fs.collection(c).get()).docs.map(d => d.id)); M[c] = l.filter(d => !E.has(d.id)); } }
      catch { svErr('Lecture des données actuelles impossible. Vérifiez la connexion et réessayez.'); return; }
      const m = Object.values(M).reduce((k, l) => k + l.length, 0), nom = F.length > 1 ? `${F.length} fichiers` : F[0].name, z = document.getElementById('ac-sv'); if (!z) return;
      ARESTAURER = { T, M, n, m, nom }; z.classList.add('ok'); z.innerHTML = `« ${esc(nom)} » contient ${n} enregistrement${n > 1 ? 's' : ''} ; ${m ? `${m} ${m > 1 ? 'n’existent plus' : 'n’existe plus'} dans l’application` : 'tous existent encore dans l’application'}.<span class="ac-act">${m ? `<button class="btn p" data-resto="M">Remettre ce qui manque (${m})</button>` : ''}<button class="btn" data-resto="T">Revenir à cette sauvegarde</button></span>`;
    }
  });
  dlg.addEventListener('click', async ev => {
    const t = ev.target.closest('button,[data-ferme]'); if (!t) return;
    if (t.dataset.ferme !== undefined) dlg.close();
    else if (t.dataset.vmdp !== undefined) { MDPS = MDPS ? null : {}; dessinerCompte(); if (MDPS) lireMdps(); }
    else if (t.dataset.cmdp) { const m = MEMBRES.find(x => x.id === t.dataset.cmdp); try { await navigator.clipboard.writeText(aDonner(m.log || m.email, MDPS[m.id])); t.textContent = 'Copié'; } catch { t.textContent = 'Copie impossible'; } }
    else if (t.dataset.cle !== undefined) { const v = document.getElementById('ac-cle').value.trim(), out = document.getElementById('ac-ck'); out.classList.remove('ok');
t.disabled = true; out.textContent = 'Vérification…'; const err = await poserCle(v); if (err) { t.disabled = false; out.textContent = err; return; }
      dessinerCompte(); const o = document.getElementById('ac-ck'); o.classList.add('ok'); o.textContent = 'Clé enregistrée : la lecture des photos est activée pour vous et les éditeurs.'; }
    else if (t.dataset.sanscle !== undefined) { try { await fs.collection('config').doc('claude').delete(); CLE = ''; dessinerCompte(); } catch { /* refusé */ } }
    else if (t.dataset.out !== undefined) { const n = window.__attente?.() || 0, s = n > 1;
      if (n && !window.confirm(`${n} modification${s ? 's ne sont' : ' n’est'} pas encore arrivée${s ? 's' : ''} au bureau. ${s ? 'Elles restent' : 'Elle reste'} sur cet appareil et ${s ? 'partiront' : 'partira'} quand vous vous reconnecterez ici. Se déconnecter quand même ?`)) return;
      await auth.signOut(); location.reload(); }
    else if (t.dataset.mdp !== undefined && estLog(MOI.email)) monMotDePasse();
    else if (t.dataset.mdp !== undefined) { try { await auth.sendPasswordResetEmail(MOI.email); t.textContent = 'E-mail envoyé à ' + MOI.email; t.disabled = true; } catch (e) { t.textContent = msgErr(e); } }
    else if (t.dataset.util !== undefined) formUtil(t.dataset.util);
    else if (t.dataset.resto && ARESTAURER) { const R = ARESTAURER, tout = t.dataset.resto === 'T', X = tout ? R.T : R.M, k = tout ? R.n : R.m; dlg.close();
      if (tout && !await demander(`Revenir à « ${R.nom} » ? ${k} enregistrement${k > 1 ? 's reprennent leur' : ' reprend son'} ancienne valeur : ce qui a été changé depuis dans ces éléments est perdu. Ce qui a été ajouté depuis est gardé.`)) { ouvrirCompte(); return; }
      await ouvrirCompte(); sv('Restauration…'); let faits = 0;
      try { let b = fs.batch(), nb = 0, poids = 0; const envoyer = async () => { if (nb) { await b.commit(); faits += nb; b = fs.batch(); nb = poids = 0; sv(`Restauration… ${faits} sur ${k}`); } };
        for (const [c, l] of Object.entries(X)) for (const { id, ...v } of l) { const p = JSON.stringify(v).length; if (nb >= 300 || poids + p > 5e6) await envoyer(); b.set(fs.collection(c).doc(id), v); nb++; poids += p; }
        await envoyer(); ARESTAURER = null; sv(`${faits} enregistrement${faits > 1 ? 's' : ''} restauré${faits > 1 ? 's' : ''}.`); } catch (e) { svErr(`Restauration interrompue après ${faits} sur ${k} : ${e?.message || 'erreur'}. Vous pouvez recommencer.`); } }
    else if (t.dataset.export !== undefined) {
      t.disabled = true; sv('Préparation…');
      try { const out = { app: 'erratel-depenses', le: new Date().toISOString(), collections: {} };
        for (const c of COLS) { const s = await fs.collection(c).get(); out.collections[c] = s.docs.map(d => ({ id: d.id, ...d.data() })); }
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
        a.download = `erratel-sauvegarde-${out.le.slice(0, 10)}.json`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        sv('Sauvegarde téléchargée.'); } catch { svErr('Téléchargement impossible.'); }
      t.disabled = false; }
  });
})();
