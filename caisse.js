// Page de saisie d'une personne qui tient une caisse en espèces (rôle « caisse ») :
// sa feuille du mois, comme dans Excel, enregistrée au fil de la frappe, et l'argent qu'on lui a remis.
window.ouvrirCaisse = function (fs, MOI) {
  const P = MOI.personne, COMPTE = 'p:' + P;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const auj = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const dh = v => (Math.round(v * 100) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).replace(/\u202f/g, ' ');
  const nb = v => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
  const moisLong = m => { const s = new Date(m + '-15T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1); };
  const decal = (m, k) => { const [y, mo] = m.split('-').map(Number), d = new Date(y, mo - 1 + k, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  const fd = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) : '';
  const idCh = v => v === '' || v == null ? null : /^\d+$/.test(String(v)) ? Number(v) : String(v);
  // Catégories proposées aux chefs de chantier : pas celles qui ne les concernent pas (elles restent dans le reste de l'application)
  const HORS_CAISSE = ['Écart de caisse', 'Impôts & taxes', 'CNSS', 'Intérêts & frais financiers', 'Leasing / crédit-bail', 'Frais bancaires'];
  const CATS = (window.DATA?.categories || (typeof DATA !== 'undefined' ? DATA.categories : [])).filter(c => !HORS_CAISSE.includes(c));
  const docId = m => 'saisie-' + P + '-' + m;
  // photos des bons : une par ligne, dans « bons », réduite en JPEG (pas besoin de Firebase Storage)
  const BONS = new Map(), bonId = lid => P + '-' + lid;
  const imgOk = s => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
  async function compresser(fichier) {
    const url = URL.createObjectURL(fichier);
    try {
      const img = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = url; });
      let max = 1600, q = 0.72;
      for (let k = 0; k < 7; k++) {
        const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        const out = c.toDataURL('image/jpeg', q); if (out.length < 700000) return out;
        max = Math.round(max * 0.8); q = Math.max(0.5, q - 0.05);
      }
      throw new Error('lourde');
    } finally { URL.revokeObjectURL(url); }
  }
  // photo pas encore envoyée : gardée sur l'appareil (IndexedDB, trop lourde pour localStorage)
  const boite = (mode, f) => new Promise((ok, ko) => { const o = indexedDB.open('erratel-bons', 1); o.onupgradeneeded = () => o.result.createObjectStore('b'); o.onerror = () => ko(o.error);
    o.onsuccess = () => { const b = o.result, t = b.transaction('b', mode), q = f(t.objectStore('b')); t.oncomplete = () => { b.close(); ok(q.result); }; t.onerror = t.onabort = () => { b.close(); ko(t.error); }; }; });
  const lireBon = async lid => { if (BONS.has(lid)) return BONS.get(lid);
    try { let i = PH[lid] && !PH[lid].x ? await boite('readonly', b => b.get(bonId(lid))).catch(() => null) : null;
      if (!imgOk(i)) { const s = await fs.collection('bons').doc(bonId(lid)).get(); i = s.exists ? s.data().img : null; }
      if (!imgOk(i)) return null; BONS.set(lid, i); return i; } catch { return null; } };

  let INFO = null, DOCS = [], mois = auj().slice(0, 7);
  const MOB = matchMedia('(max-width: 820px)'); // téléphone : une liste simple, chaque ligne s'ouvre dans un petit formulaire
  const jourLong = d => { const s = new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };

  document.querySelector('.app').style.display = 'none';
  const racine = document.createElement('div'); racine.id = 'cx'; racine.dataset.s = 'especes'; document.body.dataset.s = 'especes'; document.body.appendChild(racine);

  const saisie = m => DOCS.find(f => f.id === docId(m));
  const verrou = m => !!saisie(m)?.valide;
  const brut = (m, id) => (saisie(m)?.lignes || []).find(l => l.id === id);

  // ---------- modifications pas encore confirmées par le serveur ----------
  // Chaque ajout, modification ou suppression est rangé sur l'appareil tout de suite, une clé par ligne : fermer la page,
  // perdre le réseau ou ouvrir la page dans deux onglets ne fait rien perdre. Une modification n'est oubliée que lorsque
  // le serveur l'a enregistrée et que sa nouvelle version a été relue.
  // ATT[mois][id] = { l: ligne, b: version du serveur au départ, n: numéro de la modification, x: supprimée, ok: enregistrée, mem: pas rangée,
  //                   e: derniers envois, pour reconnaître celui qui est arrivé alors que la réponse s'est perdue }
  // PH[id] = photo du bon à envoyer (ou à effacer si x), une fois la ligne enregistrée
  const PREF = 'erratel-att:' + P + ':', ATT = {}, PH = {};
  const ranger = (k, v) => { try { if (v === null) localStorage.removeItem(PREF + k); else localStorage.setItem(PREF + k, JSON.stringify(v)); return true; } catch { return false; } };
  function charger() { // l'appareil fait foi : un autre onglet a pu modifier ou envoyer des lignes
    const A = {}, F = {};
    try { for (const k of Object.keys(localStorage).sort()) { /* ordre de saisie : l'identifiant commence par l'heure */ if (!k.startsWith(PREF)) continue; let v = null; try { v = JSON.parse(localStorage.getItem(k)); } catch { continue; } if (!v) continue;
      const [t, a, b] = k.slice(PREF.length).split(':'); if (t === 'l' && b) (A[a] ||= {})[b] = v; else if (t === 'p' && a) F[a] = v; } } catch { /* stockage bloqué : tout reste en mémoire */ }
    for (const [m, X] of Object.entries(ATT)) { for (const [id, a] of Object.entries(X)) if (a.mem && (a.n || !A[m]?.[id])) (A[m] ||= {})[id] = a; delete ATT[m]; }
    for (const [id, p] of Object.entries(PH)) { if (p.mem) F[id] = p; delete PH[id]; }
    Object.assign(ATT, A); Object.assign(PH, F);
  }
  function garder(m, id) { const a = ATT[m]?.[id]; if (!a) { ranger(`l:${m}:${id}`, null); return; } const { mem, ...v } = a; if (ranger(`l:${m}:${id}`, v)) delete a.mem; else a.mem = 1; }
  function garderPh(id) { const p = PH[id]; if (!p) { ranger('p:' + id, null); return; } const { mem, ...v } = p; if (ranger('p:' + id, v)) delete p.mem; else p.mem = 1; }

  const propre = l => { const o = { id: l.id, d: l.d, t: l.t, m: l.m, lib: (l.lib || '').slice(0, 160), cat: l.cat || null, aff: l.aff || null, ch: l.ch ?? null, vers: l.vers || null, de: l.de || null, bon: l.bon ? true : null };
    if (l.cle && l.t !== 'depense') o.cle = l.cle; if (l.ign) o.ign = true; return o; };
  const complete = l => !!(l.d && l.m > 0 && l.t);
  const change = a => a.n > 0 && !a.ok;                        // pas encore enregistrée
  const partante = a => change(a) && (a.x || complete(a.l));   // et prête à partir (une ligne sans montant attend)
  // sur la version du serveur, seulement ce que la personne a changé : les corrections du bureau restent
  function fusionner(srv, v, b) {
    if (!b) return { ...srv, ...v };
    const o = { ...srv }, dif = k => (v[k] ?? null) !== (b[k] ?? null);
    for (const k of ['d', 'm', 'lib', 'bon', 'cat', 'vers', 'de']) if (dif(k)) o[k] = v[k] ?? null;
    if (dif('aff') || dif('ch')) { o.aff = v.aff; o.ch = v.ch; }
    if (dif('t')) for (const k of ['t', 'cat', 'aff', 'ch', 'vers', 'de']) o[k] = v[k];
    if (o.t === 'depense' || dif('t')) delete o.cle;
    return o; }

  const lignesMois = m => { const A = ATT[m] || {}, L = [], vus = new Set();
    for (const l of saisie(m)?.lignes || []) { const a = A[l.id]; vus.add(l.id); if (!a) L.push({ ...l }); else if (!a.x) L.push(a.ok ? { ...a.l } : { ...fusionner(l, a.l, a.b), att: change(a) }); }
    for (const [id, a] of Object.entries(A)) if (!a.x && !vus.has(id)) L.push({ ...a.l, att: change(a) });
    return L; };
  const lignesToutes = () => { const M = new Set([...DOCS.filter(f => f.saisie).map(f => f.mois), ...Object.keys(ATT)]); // ses saisies (avec ce qui attend) et les fichiers du bureau
    return [...DOCS.filter(f => !f.saisie).flatMap(f => f.lignes || []), ...[...M].flatMap(lignesMois)]; };
  const toutes = () => lignesToutes().filter(l => !l.ign && l.m > 0);

  let seq = 0; const numero = () => (seq = Math.max(seq + 1, Date.now())); // unique : une modification déjà envoyée n'est jamais confondue avec la suivante
  const connue = (m, id) => { const a = ATT[m]?.[id]; return a?.ok && !a.x ? a.l : brut(m, id); }; // dernière version enregistrée qu'on connaisse
  // copie modifiable d'une ligne, avec la version du serveur que la personne a sous les yeux
  function copie(m, id) { const A = (ATT[m] ||= {}); if (A[id]) return A[id].x ? null : A[id]; const s = brut(m, id); return s ? A[id] = { l: propre(s), b: propre(s), n: 0, mem: 1 } : null; }
  function toucher(m, id) { const a = ATT[m][id]; a.n = numero(); delete a.ok; vu = true; garder(m, id); }
  function poser(m, l, b) { const a = (ATT[m] ||= {})[l.id]; ATT[m][l.id] = { l: propre(l), b: b || (a && !a.x ? a.b : null) || null, ...(a?.e ? { e: a.e } : {}) }; toucher(m, l.id); }
  function oublierPhoto(id) { delete PH[id]; garderPh(id); BONS.delete(id); boite('readwrite', b => b.delete(bonId(id))).catch(() => {}); }
  function oter(m, l) { const a = (ATT[m] ||= {})[l.id]; if (a && !a.x && !a.ok && !a.b && !a.e && !brut(m, l.id)) { delete ATT[m][l.id]; garder(m, l.id); if (PH[l.id]) oublierPhoto(l.id); return; } // jamais partie : rien à envoyer
    ATT[m][l.id] = { x: 1, l: propre(l) }; toucher(m, l.id); if (l.bon) photo(l.id, m, null); }
  function photo(lid, m, img) { // nouvelle photo du bon, ou photo à effacer
    refusPh = ''; if (img) BONS.set(lid, img); else BONS.delete(lid); PH[lid] = { m, n: numero(), ...(img ? {} : { x: 1, ap: Date.now() + 6e5 }) }; // effacée du serveur dix minutes plus tard : on peut annuler
    if (!img) { garderPh(lid); return; }
    PH[lid].mem = 1; boite('readwrite', b => b.put(img, bonId(lid))).then(() => { if (PH[lid] && !PH[lid].x) garderPh(lid); }, () => {}); }

  // ---------- annuler et rétablir ----------
  const H = window.PTG.histo(), voir = (m, id) => lignesMois(m).find(l => l.id === id), photoGardee = id => boite('readonly', b => b.get(bonId(id))).catch(() => null);
  // la photo d'avant revient : encore sur le serveur, encore sur l'appareil, ou reprise de la mémoire
  async function rendrePhoto(m, id, img) { const i = PH[id] ? await photoGardee(id) : null;
    if (PH[id]?.x && PH[id].ap > Date.now() && !imgOk(i)) { oublierPhoto(id); if (img) BONS.set(id, img); return true; }
    const j = img || i; if (!imgOk(j)) return false; photo(id, m, j); return true; }
  // op : ligne avant (av) et après (ap), null = pas de ligne ; ph = { av, ap }, photo avant et après ({ img } ou null) ; rep = réponse à une remise
  function retenir(mot, m, id, av, ap, ph, rep) { const op = { mot, m, id, av: av && propre(av), ap: ap && propre(ap), faire: async s => {
      const [de, a] = s < 0 ? [op.ap, op.av] : [op.av, op.ap], cur = voir(m, id); let sans = false;
      if (verrou(m)) return `${moisLong(m)} est validé par le bureau : il ne peut plus être modifié.`; if (a && de && !cur) return 'Cette ligne n’existe plus : rien n’a été changé.';
      if (ph) { const x = s < 0 ? ph.av : ph.ap; if (x) sans = !await rendrePhoto(m, id, x.img); else if (a && cur?.bon) photo(id, m, null); }
      if (!a) { if (cur) oter(m, cur); } else { const v = de && cur ? { ...cur } : { ...a }; if (de && cur) for (const k of new Set([...Object.keys(a), ...Object.keys(de)])) if ((a[k] ?? null) !== (de[k] ?? null)) v[k] = a[k] ?? null;
        if (sans && !cur?.bon) v.bon = null; const x = ATT[m]?.[id]?.x, b = x ? null : connue(m, id); if (de || a) poser(m, v, b ? propre(b) : null); }
      if (rep) { const r = s < 0 ? rep.av : rep.ap, C = fs.collection('reponses').doc(P + '|' + rep.cle); plusTard.add(rep.q); if (r) { (REP ||= {})[rep.cle] = r; C.set(r).catch(() => {}); } else { delete REP?.[rep.cle]; C.delete().catch(() => {}); } }
      mois = m; dessiner(true); planifier(60); return sans ? 'C’est fait, mais la photo du bon est à reprendre.' : true; } }; return H.ajouter(op); }
  const hist = s => { window.PTG.finirSaisie(); for (const f of [...aVider.values()]) f(); return H.aller(s); }, motL = l => `${nomLigne(l)}${l.m > 0 ? ` · ${dh(l.m)} DH` : ''}`;
  async function supprimerLigne(m, l, vide) { const img = l.bon ? BONS.get(l.id) || (PH[l.id] && !PH[l.id].x ? await photoGardee(l.id) : null) : null;
    const op = retenir('suppression de ' + motL(l), m, l.id, l, null, l.bon ? { av: { img }, ap: null } : null); oter(m, l); dessiner(!vide); planifier(60); if (H.dernier() === op) window.PTG.dire(vide ? 'Ligne vide supprimée' : 'Ligne supprimée', () => hist(-1)); }
  // une ligne dont le libellé et le montant ont été effacés disparaît dès qu'on la quitte. Une ligne neuve où l'on n'a encore rien écrit reste.
  const aVider = new Map(), ecrit = l => !!l && !!((l.lib || '').trim() || l.m > 0), rienDe = l => !ecrit(l) && !l.bon;
  const ligneEcran = id => [...racine.querySelectorAll('.cx-l[data-id]')].find(e => e.dataset.id === id), effacee = op => op.f && (op.f === 'imp' ? !op.ap.aff : op.f !== 'd' && op.f !== 't' && !op.ap[op.f]);
  function viderPlusTard(m, id) { aVider.get(id)?.(true); const h = setTimeout(() => viderLigne(m, id), 350); aVider.set(id, arret => { clearTimeout(h); aVider.delete(id); if (arret !== true) viderLigne(m, id); }); } // un court délai laisse passer le bouton qu'on touche
  function viderLigne(m, id, force) { aVider.get(id)?.(true); const l = voir(m, id), R = m === mois ? ligneEcran(id) : null; if (!l || !rienDe(l) || verrou(m) || (!force && R?.contains(document.activeElement)) || R?.querySelector('.cx-m')?.value.trim()) return;
    if (feuille.open) { feuille.addEventListener('close', () => viderPlusTard(m, id), { once: true }); return; }
    const s = connue(m, id); let x, av, n = 0; while ((x = H.dernier()) && x.id === id && x.m === m && effacee(x)) { av = x.av; n++; H.retirer(x); } // les cases effacées une à une et la suppression : une seule action à annuler
    if (!n && !ecrit(s)) return; if (!ecrit(av) && ecrit(s)) av = propre(s);
    R?.remove(); page = ''; if (ecrit(av)) supprimerLigne(m, av, true); else { oter(m, l); dessiner(); planifier(60); } }
  const sur = l => window.confirm(`Supprimer « ${motL(l)} » ?\nVous pourrez annuler juste après.`);
  // réponse à une remise : la ligne ajoutée ou corrigée et la réponse reviennent ensemble
  function repondreSuivi(q, fn) { const m = (q.ligne ? q.ligne.d : q.d).slice(0, 7), avant = new Map(lignesMois(m).map(l => [l.id, propre(l)])), r0 = REP?.[q.cle] || null; if (fn() === false) return false;
    const l = lignesMois(m).find(l => JSON.stringify(propre(l)) !== JSON.stringify(avant.get(l.id))), id = l?.id || q.ligne?.id || '-'; retenir(`réponse à ${q.nom} · ${dh(q.m)} DH`, m, id, avant.get(id) || null, l || avant.get(id) || null, null, { cle: q.cle, q: cleQ(q), av: r0, ap: REP?.[q.cle] || null }); return true; }

  // ---------- envoi : fusion ligne par ligne avec la version du serveur ----------
  let minuteur = null, enCours = false, essais = 0, lent = false, dernier = 0, recu = 0, refus = '', vu = false, etatEnr = '', etatAtt = false;
  let photoEnCours = false, essaisPh = 0, refusPh = '', minuteurPh = null;
  const erreur = code => Object.assign(new Error(code), { code });
  const delai = (p, ms) => { let t; return Promise.race([p, new Promise((_, ko) => { t = setTimeout(() => ko(erreur('lent')), ms); })]).finally(() => clearTimeout(t)); };
  const hors = () => navigator.onLine === false && Date.now() - recu > 90000; // un appareil peut se dire à tort hors ligne : un envoi réussi le dément
  const moisAvec = f => Object.keys(ATT).filter(m => Object.values(ATT[m]).some(f));
  const aEnvoyer = () => moisAvec(partante).filter(m => !verrou(m));
  function majDoc(m, data) { const d = { ...data, id: docId(m) }, i = DOCS.findIndex(f => f.id === d.id); if (i >= 0) DOCS[i] = d; else DOCS.push(d); }
  function confirmer(m, id, { n, l }, L) { // le serveur a enregistré la version l (modification n) de cette ligne
    const a = ATT[m]?.[id], s = L.find(x => x.id === id); if (!a) return;
    if (a.n === n) { a.ok = 1; delete a.e; if (s && !a.x) { a.l = propre(s); a.b = propre(s); } }
    else if (s && !a.x) { a.l = propre(fusionner(s, a.l, l)); a.b = propre(s); delete a.e; } // modifiée depuis cet envoi : la suite part de ce qui vient d'être enregistré
    garder(m, id); }
  async function envoyer(m) {
    const ref = fs.collection('imports').doc(docId(m)); let envoi, L, srv, ecrit;
    await fs.runTransaction(async tx => {
      const s = await tx.get(ref); srv = s.exists ? s.data() : null; envoi = {}; ecrit = false; const avant = srv?.lignes || [], A = () => Object.entries(ATT[m] || {});
      if (srv) for (const [id, a] of A()) { const e = a.e?.find(e => e.le === srv.le); if (e) confirmer(m, id, e, avant); } // un envoi précédent était bien arrivé
      if (srv?.valide) { majDoc(m, srv); throw erreur('valide'); }
      L = [...avant]; const le = new Date().toISOString();
      for (const [id, a] of A()) { if (!partante(a)) continue; const v = propre(a.l), i = L.findIndex(l => l.id === id); envoi[id] = { le, n: a.n, l: v };
        if (a.x) { if (i >= 0) L.splice(i, 1); }
        else if (i >= 0) L[i] = fusionner(L[i], v, a.b);
        else if (!(v.cle && L.some(l => l.cle === v.cle))) L.push(v); } // remise déjà confirmée sur un autre appareil : pas deux fois
      if (L.length > 400 && L.length > avant.length) throw erreur('plein');
      if (JSON.stringify(L) === JSON.stringify(avant)) return;
      for (const [id, e] of Object.entries(envoi)) { const a = ATT[m][id]; if (!a.x) { a.e = [...(a.e || []), e].slice(-4); garder(m, id); } }
      if (srv) tx.update(ref, { lignes: L, le }); else tx.set(ref, { compte: COMPTE, fichier: null, le, lignes: L, saisie: true, mois: m, valide: false });
      ecrit = true;
    });
    if (ecrit) majDoc(m, { ...(srv || { compte: COMPTE, fichier: null, saisie: true, mois: m, valide: false }), lignes: L });
    for (const [id, e] of Object.entries(envoi)) confirmer(m, id, e, L);
  }
  async function relire(m) { // la version enregistrée est maintenant sur l'appareil : on peut oublier la copie
    const s = await fs.collection('imports').doc(docId(m)).get({ source: 'server' }); if (s.exists) majDoc(m, s.data());
    for (const [id, a] of Object.entries(ATT[m] || {})) if (a.ok) { delete ATT[m][id]; garder(m, id); }
  }
  function planifier(ms = 900) { clearTimeout(minuteur); minuteur = setTimeout(sauver, ms); dire(); }
  async function sauver() {
    clearTimeout(minuteur); minuteur = null; if (enCours) return; // la passe en cours reprend ce qui a changé entre-temps
    charger();
    if (!aEnvoyer().length && !moisAvec(a => a.ok).length) { essais = 0; refus = ''; dire(); envoyerPhotos(); return; }
    // sans réseau on attend ; un essai par minute quand même, au cas où l'appareil se tromperait
    if (hors() && Date.now() - dernier < 60000) { dire(); minuteur = setTimeout(sauver, 20000); return; }
    enCours = true; dernier = Date.now(); dire(); let err = null; const t = setTimeout(() => { lent = true; dire(); dessiner(); }, 6000);
    for (const m of aEnvoyer()) try { await delai(envoyer(m), 25000); recu = Date.now(); } catch (e) { if (e?.code !== 'valide') err = e || erreur('?'); }
    let relu = true; for (const m of moisAvec(a => a.ok)) try { await delai(relire(m), 15000); } catch { relu = false; }
    clearTimeout(t); enCours = false; lent = false; essais = err ? essais + 1 : 0;
    refus = err?.code === 'plein' ? 'Ce mois a atteint 400 lignes : appelez le bureau. Vos dernières lignes restent sur cet appareil.'
      : err?.code === 'permission-denied' ? 'Le bureau n’a pas pu les recevoir : appelez-le. Vos lignes restent sur cet appareil.' : '';
    dire(); dessiner(); envoyerPhotos();
    if (err) planifier(refus ? 60000 : [3000, 6000, 12000, 25000][essais - 1] || 60000); else if (aEnvoyer().length) planifier(300); else if (!relu) planifier(20000);
  }
  async function envoyerPhotos() { // après les lignes, une par une : une photo lente ne retient jamais une ligne
    clearTimeout(minuteurPh); if (photoEnCours || hors()) return;
    const du = p => !(p.x && p.ap > Date.now()), plusLoin = () => { const T = Object.values(PH).filter(p => p.x && !du(p)).map(p => p.ap); if (T.length) minuteurPh = setTimeout(envoyerPhotos, Math.min(...T) - Date.now() + 500); };
    const F = Object.entries(PH).filter(([lid, p]) => !p.r && !verrou(p.m) && du(p) && !(ATT[p.m]?.[lid] && change(ATT[p.m][lid]))); if (!F.length) { plusLoin(); dire(); return; }
    photoEnCours = true; dire(); let err = false;
    for (const [lid, p] of F) { const ref = fs.collection('bons').doc(bonId(lid)); let fini = true;
      try { const img = p.x ? null : BONS.get(lid) || await boite('readonly', b => b.get(bonId(lid))).catch(() => null);
        if (p.x) await delai(fs.runTransaction(async tx => { tx.delete(ref); }), 30000);
        else if (imgOk(img)) await delai(fs.runTransaction(async tx => { tx.set(ref, { p: P, mois: p.m, ligne: lid, img, le: new Date().toISOString() }); }), 240000); }
      catch (e) { if (e?.code !== 'permission-denied') { err = true; fini = false; } // réseau : on réessaiera
        else if (!p.x) { fini = false; if (PH[lid]) PH[lid].r = 1; refusPh = 'Une photo de bon n’a pas pu être envoyée : ouvrez la ligne et reprenez la photo.'; } } // photo déjà absente : rien à effacer
      if (fini && PH[lid]?.n === p.n) { delete PH[lid]; garderPh(lid); boite('readwrite', b => b.delete(bonId(lid))).catch(() => {}); } }
    photoEnCours = false; essaisPh = err ? essaisPh + 1 : 0; dire();
    if (err) minuteurPh = setTimeout(envoyerPhotos, Math.min(120000, 5000 * 2 ** essaisPh)); else if (Object.values(PH).some(p => !p.r && !verrou(p.m) && du(p))) minuteurPh = setTimeout(envoyerPhotos, 1500); else plusLoin();
  }
  // ce qui n'est pas encore au bureau, dit clairement
  function dire() {
    const E = Object.entries(ATT).flatMap(([m, A]) => verrou(m) ? [] : Object.values(A)), n = E.filter(partante).length, inc = E.filter(a => change(a) && !partante(a) && !(rienDe(a.l) && !a.l.cat)).length, ici = MOB.matches ? 'ce téléphone' : 'cet ordinateur', bq = bloquees().length;
    const sans = hors(), gard = n > 1 ? `${n} modifications gardées sur ${ici}` : `1 modification gardée sur ${ici}`, ph = Object.values(PH).filter(p => !p.r && !p.x && !verrou(p.m)).length;
    etatEnr = n && sans ? `Hors connexion : ${gard}, envoi dès le retour du réseau` : n && refus ? refus : n && (essais || lent) ? `Réseau faible : ${gard}, nouvel essai…` : n ? 'Enregistrement…'
      : inc ? `${inc > 1 ? inc + ' lignes' : 'Une ligne'} à compléter : il manque le montant ou la date` : sans ? `Hors connexion : vos saisies restent sur ${ici}` : refusPh || (ph ? `Lignes enregistrées · ${ph > 1 ? ph + ' photos' : 'photo'} en cours d’envoi…` : bq ? 'Une partie n’a pas été envoyée : voir en haut de la page' : vu ? 'Tout est enregistré' : '');
    etatAtt = !!(n && (sans || essais || lent)) || !!inc || !!refusPh || !!bq;
    const e = document.getElementById('cx-etat'); if (e) { e.textContent = etatEnr; e.classList.toggle('att', etatAtt); }
  }
  // mois validé par le bureau avant l'envoi : rien n'est effacé, on le montre
  const bloquees = () => [...new Set([...Object.keys(ATT), ...Object.values(PH).filter(p => !p.x).map(p => p.m)])].filter(verrou).sort().map(m => { const A = ATT[m] || {}, X = Object.values(A).filter(change);
    for (const [id, p] of Object.entries(PH)) if (p.m === m && !p.x && !(A[id] && change(A[id]))) { const l = lignesMois(m).find(x => x.id === id); if (l) X.push({ ph: 1, l }); } // ligne partie, photo restée
    return [m, X]; }).filter(x => x[1].length);
  const nomLigne = l => l.lib || (l.t === 'depense' ? l.cat || 'Dépense' : l.t === 'transfert' ? 'Remise' : 'Argent reçu');
  const noteBloquees = () => bloquees().map(([m, X]) => { const s = X.length > 1; return `<div class="ac-note cx-att"><b>${esc(moisLong(m))} : ${s ? X.length + ' modifications pas envoyées' : 'une modification pas envoyée'}</b>
      <ul>${X.slice(0, 8).map(a => `<li>${a.ph ? 'Photo du bon : ' : a.x ? 'Suppression : ' : ''}${esc(nomLigne(a.l))} · ${dh(a.l.m || 0)} DH</li>`).join('')}${X.length > 8 ? `<li>et ${X.length - 8} autres</li>` : ''}</ul>
      Le bureau a validé ce mois avant de ${s ? 'les' : 'la'} recevoir : ${s ? 'elles ne sont pas comptées' : 'elle n’est pas comptée'} chez lui. Appelez le bureau pour rouvrir le mois, ${s ? 'elles partiront toutes seules' : 'elle partira toute seule'}.
      <button class="btn s" data-oublier="${esc(m)}">Effacer de ${MOB.matches ? 'ce téléphone' : 'cet ordinateur'}</button></div>`; }).join('');
  window.__attente = () => Object.values(ATT).flatMap(A => Object.values(A)).filter(change).length + Object.values(PH).filter(p => !p.x).length;
  const enMemoire = () => Object.values(ATT).some(A => Object.values(A).some(a => a.mem && change(a))) || Object.values(PH).some(p => p.mem && !p.x && !p.r);
  window.__occupe = () => enCours || photoEnCours || enMemoire();

  // ---------- remises entre deux personnes : l'une note, l'autre confirme ----------
  // avis/{clé de la ligne} : « j'ai remis à… » ou « j'ai reçu de… », écrit par celui qui a noté, d'après ses lignes enregistrées.
  // reponses/{moi|clé} : la réponse de l'autre. m = montant auquel il a répondu (si ce montant change, on redemande), v = ce qu'il a noté.
  const DEPUIS = 1798552117370, neLe = id => { const v = parseInt(String(id || '').slice(0, 8), 36); return String(id || '').length >= 12 && v > 0 ? v : 0; }; // lignes notées avant : seulement la liste du bureau
  const ilYA = n => { const d = new Date(auj() + 'T12:00:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
  let AVIS = null, MES = null, REP = null, REPA = {}, docsLus = false, docsSrv = false, mesSrv = false, avisRefuse = false;
  const plusTard = new Set(), cleQ = q => q.cle + '=' + q.m;
  function repondre(q, rep, v) { const o = { p: P, a: q.de || null, cle: q.cle, rep, m: q.m, v: v ?? null, le: new Date().toISOString() }; (REP ||= {})[q.cle] = o;
    fs.collection('reponses').doc(P + '|' + q.cle).set(o).catch(() => {}); }
  // ce qu'on me demande de confirmer, sans ce que j'ai déjà noté ou refusé
  function questions() {
    const Q = new Map(), T = lignesToutes(), notes = new Map(T.filter(l => l.cle).map(l => [l.cle, l])), maj = INFO?.maj ? +new Date(INFO.maj) : 0, j60 = ilYA(60), j10 = ilYA(10), pris = new Set(), X = [];
    // une ligne saisie en ligne et supprimée entre-temps par son auteur : son avis n'existe plus, la copie du bureau est en retard
    const retiree = r => { const [doc, id] = r.cle.split(':'); return AVIS && doc.startsWith('saisie-') && neLe(id) >= DEPUIS && r.d >= j60 && !AVIS[r.cle]; };
    for (const [L, sens] of [[INFO?.recus, 'remis'], [INFO?.donnes, 'recu']]) for (const r of L || []) if (!retiree(r)) Q.set(r.cle, { ...r, nom: r.deNom, sens, bureau: 1, vif: r.d >= j10 && r.d >= '2026-12-29' });
    for (const [cle, a] of Object.entries(AVIS || {})) if (a.p !== P) Q.set(cle, { cle, d: a.d, m: a.m, de: a.p, nom: nomPers(a.p) || Q.get(cle)?.nom || 'Quelqu’un', lib: a.lib, sens: a.sens, avis: 1, vif: 1, bureau: Q.has(cle) });
    for (const q of [...Q.values()].sort((a, b) => a.d.localeCompare(b.d))) { const r = REP?.[q.cle], repondu = r && r.m === q.m, l = notes.get(q.cle) || notes.get(q.ex);
      if (l) { if (!q.avis || l.ign || l.m === q.m || repondu || !l.id || verrou(l.d.slice(0, 7)) || !brut(l.d.slice(0, 7), l.id)) { if (q.avis && l.m === q.m && !repondu) q.auto = 1, X.push(q); continue; } q.ligne = l; X.push(q); continue; }
      if (repondu && r.rep === 'non') continue;
      // déjà notée de mon côté, sans attendre la question : même personne, même montant, à dix jours près
      const t = q.sens === 'remis' ? 'entree' : 'transfert', c = T.filter(l => l.t === t && !l.cle && !l.ign && l.id && l.m === q.m && !pris.has(l.id) && (q.sens === 'remis' ? !l.de || l.de === q.de : l.vers === q.de)
        && Math.abs(new Date(l.d) - new Date(q.d)) <= 864e6 && (!q.bureau || neLe(l.id) > maj)).sort((a, b) => (b.de === q.de) - (a.de === q.de) || Math.abs(new Date(a.d) - new Date(q.d)) - Math.abs(new Date(b.d) - new Date(q.d)))[0];
      if (c) { pris.add(c.id); if (q.avis && !repondu) { q.auto = 1; X.push(q); } continue; }
      q.verrou = verrou(q.d.slice(0, 7)); X.push(q); }
    return X; }
  // oui : la ligne s'ajoute à ma feuille, reliée à la sienne
  function accepter(q, montant = q.m) {
    const m = q.d.slice(0, 7);
    if (q.ligne) { const k = q.ligne.d.slice(0, 7), b = connue(k, q.ligne.id); if (montant !== q.ligne.m) poser(k, { ...q.ligne, m: montant }, b ? propre(b) : null); }
    else { if (verrou(m)) { window.alert(`${moisLong(m)} est déjà validé par le bureau. Appelez le bureau pour rouvrir ce mois, puis confirmez cette remise.`); return false; }
      poser(m, { id: nid(), d: q.d, m: montant, cle: q.cle, ...(q.sens === 'remis' ? { t: 'entree', de: q.de || null, lib: 'Reçu de ' + q.nom } : { t: 'transfert', vers: q.de, lib: 'Remis à ' + q.nom }) }); }
    repondre(q, 'oui', montant); planifier(60); return true; }
  // mes avis suivent mes lignes enregistrées : créés, corrigés ou retirés avec elles
  function synchro() {
    if (!docsSrv || !mesSrv || avisRefuse) return; const V = {}, j60 = ilYA(60);
    for (const f of DOCS) if (f.saisie) for (const l of f.lignes || []) { const a = l.t === 'transfert' ? l.vers : l.t === 'entree' ? l.de : null;
      if (a && a !== P && !l.cle && !l.ign && l.m > 0 && l.d >= j60 && neLe(l.id) >= DEPUIS) V[f.id + ':' + l.id] = { p: P, a, sens: l.t === 'transfert' ? 'remis' : 'recu', m: l.m, d: l.d, lib: (l.lib || '').slice(0, 160) }; }
    const C = fs.collection('avis'), ko = e => { if (e?.code === 'permission-denied') avisRefuse = true; };
    for (const [k, v] of Object.entries(V)) if (!MES[k] || Object.keys(v).some(c => MES[k][c] !== v[c])) { MES[k] = { ...v, le: new Date().toISOString() }; C.doc(k).set(MES[k]).catch(ko); }
    for (const k of Object.keys(MES)) if (!V[k]) { delete MES[k]; C.doc(k).delete().catch(ko); }
    const vieux = new Date(Date.now() - 90 * 864e5).toISOString(); for (const [k, r] of Object.entries(REP || {})) if (r.rep === 'oui' && r.le < vieux) { delete REP[k]; fs.collection('reponses').doc(P + '|' + k).delete().catch(ko); }
  }
  // où en est une de mes lignes : confirmée, refusée, autre montant, en attente
  function suivi(m, l) {
    const a = l.t === 'transfert' ? l.vers : l.t === 'entree' ? l.de : null; if (!a || l.att || !(l.m > 0)) return null; const n = nomPers(a) || '?', cle = docId(m) + ':' + l.id, r = REPA[cle]; if (l.cle) return { e: 'ok', n };
    const vu = (INFO?.vus || []).includes(cle) && !(MES?.[cle]?.le > INFO.maj); if (r && r.p === a && r.m === l.m && !(vu && INFO.maj > r.le)) return r.rep === 'non' ? { e: 'non', n } : r.v != null && r.v !== l.m ? { e: 'dif', n, v: r.v } : { e: 'ok', n };
    return vu ? { e: 'ok', n } : MES?.[cle] ? { e: 'att', n } : null; }
  const motSuivi = s => s ? { ok: '✓ confirmé', non: '✗ ' + s.n + ' dit non', dif: `✗ ${s.n} a noté ${dh(s.v || 0)} DH`, att: 'à confirmer par ' + s.n }[s.e] : '';
  const noteRefus = () => { const j60 = ilYA(60); return DOCS.filter(f => f.saisie).flatMap(f => lignesMois(f.mois).filter(l => l.d >= j60).map(l => ({ m: f.mois, l, s: suivi(f.mois, l) }))).filter(x => x.s && (x.s.e === 'non' || x.s.e === 'dif')).slice(0, 5).map(({ m, l, s }) =>
    `<div class="ac-note cx-att"><b>${esc(s.n)} ${s.e === 'dif' ? `a noté ${dh(s.v)} DH au lieu de ${dh(l.m)} DH` : `dit ne pas avoir ${l.t === 'transfert' ? 'reçu' : 'remis'} ${dh(l.m)} DH`}</b><br>Votre ligne du ${fd(l.d)}. Appelez-vous, puis ${verrou(m) ? 'demandez au bureau de la corriger' : 'corrigez ou supprimez la ligne si c’est une erreur'}.${verrou(m) ? '' : ` <button class="btn s" data-voir="${esc(m)}|${esc(l.id)}">Voir la ligne</button>`}</div>`).join(''); };
  // la question, dans une fenêtre : une à la fois, jamais pendant une saisie
  const boiteQ = document.createElement('dialog'); boiteQ.id = 'cx-q'; document.body.appendChild(boiteQ); let QQ = null, etape = 0, qPrevu = false;
  const demanderQ = (q, e = 0, reste = 0) => { QQ = q; etape = e; dessinerQ(reste); if (!boiteQ.open) boiteQ.showModal(); };
  function dessinerQ(reste) { const q = QQ, r = q.sens === 'remis', sous = [`le ${fd(q.d)}/${q.d.slice(0, 4)}`, q.lib && !/^(reçu de|remis à) /i.test(q.lib) ? q.lib : ''].filter(Boolean).join(' · ');
    boiteQ.innerHTML = `<div class="cx-qb"><p class="cx-q1">${q.ligne ? `<b>${esc(q.nom)}</b> a corrigé le montant` : r ? q.de ? `<b>${esc(q.nom)}</b> dit vous avoir remis` : `Le bureau a noté de l’argent pour vous<br><small>${esc(q.nom)}</small>` : `<b>${esc(q.nom)}</b> dit avoir reçu de vous`}</p>
      <p class="cx-q2">${dh(q.m)} DH</p><p class="cx-q3">${q.ligne ? `au lieu de ${dh(q.ligne.m)} DH · ` : ''}${esc(sous)}</p>
      ${etape ? `<form class="cx-qn" novalidate><button type="button" class="btn" data-q="rien">Je n’ai rien ${r ? 'reçu' : 'remis'}</button><label>${r ? 'J’ai reçu' : 'J’ai remis'} un autre montant<span class="cx-big-in"><input id="cq-m" inputmode="decimal" placeholder="0" autocomplete="off"><em>DH</em></span></label><p class="ac-err" id="cq-err" role="alert"></p><button class="btn p">Enregistrer ce montant</button><button type="button" class="cx-ql" data-q="retour">Retour</button></form>`
        : `<div class="cx-qa"><button class="btn p" data-q="oui">${q.ligne ? `Oui, c’est ${dh(q.m)} DH` : `Oui, je l’ai ${r ? 'reçu' : 'remis'}`}</button><button class="btn" data-q="non">${q.ligne ? `Non, c’est bien ${dh(q.ligne.m)} DH` : 'Non'}</button></div>
      <button class="cx-ql" data-q="tard">Plus tard</button>${reste > 1 ? `<p class="cx-q4">Encore ${reste - 1} après celle-ci</p>` : ''}`}</div>`; boiteQ.dataset.n = reste;
    const f = boiteQ.querySelector('form'); if (f) f.onsubmit = ev => { ev.preventDefault(); const v = nb(f.querySelector('#cq-m').value); if (!(v > 0)) { f.querySelector('#cq-err').textContent = 'Entrez le montant.'; return; } finQ(() => accepter(QQ, v)); }; }
  const finQ = fn => { if (repondreSuivi(QQ, fn) === false) return; QQ = null; boiteQ.close(); dessiner(true); };
  boiteQ.addEventListener('click', ev => { const k = ev.target.closest('[data-q]')?.dataset.q, q = QQ; if (!k || !q) return;
    if (k === 'oui') finQ(() => accepter(q)); else if (k === 'non' && q.ligne) finQ(() => repondre(q, 'oui', q.ligne.m)); else if (k === 'rien') finQ(() => repondre(q, 'non'));
    else if (k === 'non' || k === 'retour') { etape = k === 'non' ? 1 : 0; dessinerQ(Number(boiteQ.dataset.n)); } else boiteQ.close(); });
  boiteQ.addEventListener('close', () => { if (QQ) plusTard.add(cleQ(QQ)); QQ = null; proposer(); }); // fermée sans réponse : la question reste dans la liste
  function proposer() { if (qPrevu) return; qPrevu = true; setTimeout(() => { qPrevu = false; if (!AVIS || !REP || !docsLus) return; const Q = questions();
      for (const q of Q) if (q.auto) repondre(q, 'oui', q.m);
      const R = Q.filter(q => !q.auto), n = R.length, titre = document.title.replace(/^\(\d+\) /, ''); document.title = n ? `(${n}) ${titre}` : titre; try { (n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch(() => {}); } catch { /* pas de pastille */ }
      if (boiteQ.open && QQ) { const x = R.find(q => q.cle === QQ.cle); if (!x) { QQ = null; boiteQ.close(); } else if (x.m !== QQ.m || !!x.ligne !== !!QQ.ligne) demanderQ(x, 0, Number(boiteQ.dataset.n)); return; } // corrigée ou retirée par l'autre pendant qu'elle est affichée
      if (document.querySelector('dialog[open]') || (racine.contains(document.activeElement) && document.activeElement.matches('.cx-in'))) return;
      const L = R.filter(q => q.vif && !q.verrou && !plusTard.has(cleQ(q))); if (L.length) demanderQ(L[0], 0, L.length); }, 0); }

  // ---------- affichage ----------
  const optCat = v => `<option value="">Catégorie…</option>${(v && !CATS.includes(v) ? [...CATS, v] : CATS).map(c => `<option ${c === v ? 'selected' : ''}>${esc(c)}</option>`).join('')}`;
  const optImp = l => `<option value="">Chantier…</option><option value="fixe" ${l.aff === 'fixe' ? 'selected' : ''}>Frais fixes</option>${(INFO?.chantiers || []).filter(c => !c.fini || (l.aff === 'chantier' && String(l.ch) === c.id)).map(c => `<option value="${esc(c.id)}" ${l.aff === 'chantier' && String(l.ch) === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}`;
  const optPers = (v, vide) => `<option value="">${vide}</option>${(INFO?.personnes || []).filter(p => !p.parti || p.id === v).map(p => `<option value="${esc(p.id)}" ${p.id === v ? 'selected' : ''}>${esc(p.nom)}</option>`).join('')}`;
  const nomPers = id => (INFO?.personnes || []).find(p => p.id === id)?.nom || '';

  const incomplet = l => !(l.m > 0) || (l.t === 'depense' && (!l.cat || !l.aff));
  function ligneHtml(l, ro) {
    const manque = incomplet(l) ? ' manque' : '';
    if (ro) return `<div class="cx-l ro"><span class="cx-d">${fd(l.d)}</span><span class="cx-lib">${esc(l.lib || '—')}<small>${l.t === 'depense' ? esc([l.cat, l.aff === 'fixe' ? 'Frais fixes' : (INFO?.chantiers || []).find(c => c.id === String(l.ch))?.nom].filter(Boolean).join(' · ')) : l.t === 'transfert' ? 'Remis à ' + esc(nomPers(l.vers) || '?') : 'Reçu' + (l.de ? ' de ' + esc(nomPers(l.de)) : '')}</small></span><span class="cx-m ${l.t === 'entree' ? 'pos' : ''}">${l.t === 'entree' ? '+' : '−'}${dh(l.m)}</span></div>`;
    return `<div class="cx-l${manque}" data-id="${esc(l.id)}">
      <input class="cx-in cx-d" type="date" data-f="d" value="${esc(l.d)}" min="${mois}-01" max="${mois}-31" aria-label="Date">
      <select class="cx-in cx-t" data-f="t" aria-label="Type"><option value="depense" ${l.t === 'depense' ? 'selected' : ''}>Dépense</option><option value="transfert" ${l.t === 'transfert' ? 'selected' : ''}>Remis à</option><option value="entree" ${l.t === 'entree' ? 'selected' : ''}>Reçu de</option></select>
      <input class="cx-in cx-lib" data-f="lib" value="${esc(l.lib || '')}" placeholder="Libellé : gasoil, ciment, repas…" maxlength="160" aria-label="Libellé">
      ${l.t === 'depense' ? `<select class="cx-in cx-cat" data-f="cat" aria-label="Catégorie">${optCat(l.cat)}</select><select class="cx-in cx-ch" data-f="imp" aria-label="Chantier">${optImp(l)}</select>`
        : l.t === 'transfert' ? `<select class="cx-in cx-p" data-f="vers" aria-label="Remis à">${optPers(l.vers, 'À qui ?')}</select>`
        : `<select class="cx-in cx-p" data-f="de" aria-label="Reçu de">${optPers(l.de, 'Banque, gérant, client…')}</select>`}
      <input class="cx-in cx-m" data-f="m" inputmode="decimal" value="${l.m ? String(l.m).replace('.', ',') : ''}" placeholder="0,00" aria-label="Montant en DH">
      <span class="cx-acts">${l.t === 'depense' ? `<button class="cx-x cx-bonb${l.bon ? ' on' : ''}" data-open="${esc(l.id)}" title="${l.bon ? 'Bon joint : voir ou changer la photo' : 'Joindre la photo du bon'}" aria-label="Photo du bon">${l.bon ? '📎' : '📷'}</button>` : (s => s ? `<span class="cx-st ${s.e}" title="${esc(motSuivi(s))}" aria-label="${esc(motSuivi(s))}">${{ ok: '✓', att: '⏳' }[s.e] || '✗'}</span>` : '<span></span>')(suivi(mois, l))}<button class="cx-x" data-del title="Supprimer la ligne" aria-label="Supprimer la ligne">✕</button></span></div>`;
  }

  let page = '';
  function dessiner(force) { proposer();
    if (!force && racine.contains(document.activeElement) && document.activeElement.matches('.cx-in')) return; // ne pas déranger la frappe
    const T = toutes(), somme = (L, t) => L.filter(l => l.t === t).reduce((s, l) => s + l.m, 0);
    const enMain = (INFO?.depart || 0) + somme(T, 'entree') - somme(T, 'transfert') - somme(T, 'depense') - (INFO?.paies || 0);
    const L = lignesMois(mois).sort((a, b) => (a.d || '').localeCompare(b.d || '')), lk = verrou(mois);
    const bureau = DOCS.filter(f => !f.saisie).flatMap(f => (f.lignes || []).filter(l => !l.ign && (l.d || '').startsWith(mois)));
    const recus = questions().filter(q => !q.auto).reverse();
    const Lm = [...L, ...bureau].filter(l => !l.ign && l.m > 0);
    const html = `<header class="cx-h"><div class="ac-logo"><i></i>ERRATEL</div><span class="cx-hd">${H.html()}<button class="btn s" id="cx-moi">${esc((MOI.nom || 'Compte').split(' ')[0])}</button></span></header>${window.PTG.onglets('caisse', MOI)}
    <main class="cx-main">
      <h1>${esc(INFO?.nom || MOI.nom || 'Ma caisse')}</h1>
      <div class="cx-fig${enMain < 0 ? ' moins' : ''}"><span>En main</span><strong class="${enMain < 0 ? 'neg' : ''}">${dh(enMain)} DH</strong><small>Reçu ${dh(somme(T, 'entree') + (INFO?.depart || 0))} · dépensé ${dh(somme(T, 'depense') + (INFO?.paies || 0))} · remis ${dh(somme(T, 'transfert'))}</small></div>
      ${noteBloquees()}${noteRefus()}
      ${recus.length ? `<section class="cx-sec"><h2>À confirmer</h2><p class="ac-mu cx-aide">« Oui » ajoute la ligne à votre feuille.</p>
        ${recus.map(r => `<div class="cx-r"><div><b>${dh(r.m)} DH</b><small>${fd(r.d)}/${r.d.slice(0, 4)} · ${r.ligne ? `corrigé par ${esc(r.nom)}` : r.sens === 'remis' ? r.de ? 'remis par ' + esc(r.nom) : esc(r.nom) : 'reçu de vous par ' + esc(r.nom)}</small></div><span class="cx-r-b"><button class="btn s" data-nonq="${esc(r.cle)}">Non</button><button class="btn s p" data-conf="${esc(r.cle)}">Oui</button></span></div>`).join('')}</section>` : ''}
      <section class="cx-sec">
        <div class="cx-mois"><button class="btn s" data-mois="-1" aria-label="Mois précédent">‹</button><h2>${esc(moisLong(mois))}</h2><button class="btn s" data-mois="1" aria-label="Mois suivant" ${mois >= auj().slice(0, 7) ? 'disabled' : ''}>›</button></div>
        <div class="cx-tot"><span>Dépensé <b>${dh(somme(Lm, 'depense'))}</b></span><span>Remis <b>${dh(somme(Lm, 'transfert'))}</b></span><span>Reçu <b>${dh(somme(Lm, 'entree'))}</b></span></div>
        ${lk ? '<p class="ac-note">Ce mois a été vérifié et validé par le bureau : il ne peut plus être modifié. Pour une correction, appelez le bureau.</p>' : ''}
        ${MOB.matches ? listeMobile(L, lk) : `<div class="cx-grille ${lk ? '' : 'ed'}">
          ${lk ? '' : '<div class="cx-l cx-th"><span>Date</span><span>Type</span><span>Libellé</span><span>Catégorie · personne</span><span>Chantier</span><span>Montant DH</span><span></span></div>'}
          ${L.map(l => ligneHtml(l, lk)).join('') || (lk ? '<p class="ac-mu">Aucune ligne.</p>' : '')}
        </div>`}
        ${lk ? '' : MOB.matches ? '<button class="cx-fab" id="cx-add" aria-label="Nouvelle ligne"><span>+</span> Nouvelle ligne</button>' : '<button class="btn p cx-add" id="cx-add">+ Nouvelle ligne</button>'}
        <p class="cx-etat" id="cx-etat" role="status"></p>
        ${bureau.length ? `<h3>Ajouté par le bureau</h3><p class="ac-mu">Lignes de vos fichiers envoyés ou saisies par le bureau. Elles comptent dans votre solde.</p><div class="cx-grille">${bureau.map(l => ligneHtml(l, true)).join('')}</div>` : ''}
      </section>
      <p class="ac-mu cx-pied">${INFO ? `Chantiers et remises mis à jour par le bureau le ${new Date(INFO.maj).toLocaleDateString('fr-FR')}.` : 'En attente des informations du bureau (chantiers, remises) : elles arrivent dès qu’un éditeur ouvre l’application.'}</p>
    </main>`;
    if (!force && html === page) return; racine.innerHTML = page = html; dire();
  }

  // ---------- téléphone : liste compacte et formulaire d'une ligne ----------
  const detail = l => l.t === 'depense' ? [l.cat, l.aff === 'fixe' ? 'Frais fixes' : (INFO?.chantiers || []).find(c => c.id === String(l.ch))?.nom].filter(Boolean).join(' · ')
    : l.t === 'transfert' ? 'Remis à ' + (nomPers(l.vers) || '?') : 'Reçu' + (l.de ? ' de ' + nomPers(l.de) : '');
  function listeMobile(L, lk) {
    if (!L.length) return `<p class="cx-vide">${lk ? 'Aucune ligne ce mois-ci.' : 'Aucune dépense ce mois-ci.<br>Appuyez sur « Nouvelle ligne » pour commencer.'}</p>`;
    const J = {}; for (const l of [...L].sort((a, b) => (b.d || '').localeCompare(a.d || ''))) (J[l.d] ||= []).push(l);
    return Object.entries(J).map(([d, X]) => `<div class="cx-jour">${esc(jourLong(d))}</div><div class="cx-liste">${X.map(l => {
      const manque = incomplet(l), attend = l.att && l.m > 0 && (lk || essais || lent || hors()) ? `<em>${lk ? 'Pas envoyée' : 'Pas encore envoyée'}</em> · ` : '';
      return `<button class="cx-c" ${lk || !l.id ? 'disabled' : `data-open="${esc(l.id)}"`}><span class="cx-c-t"><b>${esc(l.lib || (l.t === 'depense' ? 'Dépense' : l.t === 'transfert' ? 'Remise' : 'Argent reçu'))}</b><small class="${manque ? 'acc' : ''}">${attend}${manque ? (l.m > 0 ? 'À compléter : catégorie et chantier' : 'À compléter : montant manquant') : (l.bon ? '📎 ' : '') + esc(detail(l) === l.lib ? (l.t === 'entree' ? 'Argent reçu' : 'Remise') : detail(l)) + (s => s ? ` · <span class="cx-st ${s.e}">${esc(motSuivi(s))}</span>` : '')(suivi(mois, l))}</small></span><span class="cx-c-m ${l.t === 'entree' ? 'pos' : ''}">${l.t === 'entree' ? '+' : '−'}${dh(l.m)}</span></button>`; }).join('')}</div>`).join('');
  }
  const feuille = document.createElement('dialog'); feuille.id = 'cx-f'; document.body.appendChild(feuille);
  feuille.addEventListener('click', ev => { if (ev.target === feuille) feuille.close(); });
  feuille.addEventListener('close', () => proposer());
  function ouvrirLigne(id) {
    const L = lignesMois(mois), src = id ? L.find(x => x.id === id) : null, base = src && connue(mois, id) ? propre(connue(mois, id)) : null; if (id && !src) return;
    const prec = [...L].sort((a, b) => (b.d || '').localeCompare(a.d || '')).find(x => x.t === 'depense');
    let img = null, aRetirer = false, prep = false; // nouvelle photo du bon pas encore enregistrée, ou bon à retirer
    const st = src ? { ...src } : { id: nid(), d: mois === auj().slice(0, 7) ? auj() : mois + '-01', t: 'depense', m: 0, lib: '', cat: null, aff: prec?.aff || null, ch: prec?.ch ?? null };
    const lireForm = () => { const v = id => feuille.querySelector('#' + id);
      st.m = nb(v('cf-m').value) > 0 ? nb(v('cf-m').value) : 0; st.lib = v('cf-l').value.trim(); st.d = v('cf-d').value || st.d;
      if (v('cf-c')) st.cat = v('cf-c').value || null;
      if (v('cf-i')) { const x = v('cf-i').value; st.aff = x === 'fixe' ? 'fixe' : x ? 'chantier' : null; st.ch = st.aff === 'chantier' ? idCh(x) : null; }
      if (v('cf-p')) st[st.t === 'transfert' ? 'vers' : 'de'] = v('cf-p').value || null; };
    const draw = () => {
      feuille.innerHTML = `<form class="cx-form" novalidate>
        <div class="cx-f-h"><h2>${src ? 'Modifier la ligne' : 'Nouvelle ligne'}</h2><button type="button" class="cx-f-x" data-fermer aria-label="Fermer">✕</button></div>
        <div class="cx-seg">${[['depense', 'Dépense'], ['transfert', 'Remis à'], ['entree', 'Reçu de']].map(([k, n]) => `<button type="button" data-st="${k}" class="${st.t === k ? 'on' : ''}">${n}</button>`).join('')}</div>
        <label class="cx-big"><span>Montant</span><span class="cx-big-in"><input id="cf-m" inputmode="decimal" placeholder="0" value="${st.m ? String(st.m).replace('.', ',') : ''}" autocomplete="off"><em>DH</em></span></label>
        <label>Libellé<input id="cf-l" maxlength="160" value="${esc(st.lib || '')}" placeholder="${st.t === 'depense' ? 'Gasoil, ciment, repas…' : 'Facultatif'}"></label>
        ${st.t === 'depense' ? `<label>Catégorie<select id="cf-c">${optCat(st.cat)}</select></label><label>Chantier<select id="cf-i">${optImp(st)}</select></label>`
          : `<label>${st.t === 'transfert' ? 'Remis à' : 'Reçu de'}<select id="cf-p">${optPers(st.t === 'transfert' ? st.vers : st.de, st.t === 'transfert' ? 'Choisir la personne…' : 'Banque, gérant, client…')}</select></label>`}
        <label>Date<input id="cf-d" type="date" value="${esc(st.d)}" min="${mois}-01" max="${mois}-31"></label>
        ${st.t === 'depense' ? `<div class="cx-bon"><span class="cx-bon-l">Photo du bon <em>facultatif</em></span>
          ${prep ? '<p class="ac-mu">Préparation de la photo…</p>'
            : img || (st.bon && !aRetirer) ? `<div class="cx-bon-v"><img id="cf-img" alt="Photo du bon" ${img ? `src="${img}"` : ''}><div><button type="button" class="btn s" data-bonc>Changer</button><button type="button" class="btn s cx-f-del" data-bonx>Retirer</button></div></div>`
            : `<div class="cx-bon-b"><label class="btn">📷 Prendre une photo<input type="file" accept="image/*" capture="environment" data-bonf hidden></label><label class="btn">🖼️ Choisir une photo<input type="file" accept="image/*" data-bonf hidden></label></div>`}
          <input type="file" accept="image/*" data-bonf data-bonch hidden></div>` : ''}
        <p class="ac-err" id="cf-err" role="alert"></p>
        <div class="cx-f-b">${src ? '<button type="button" class="btn cx-f-del" data-suppr>Supprimer</button>' : ''}<button class="btn p">Enregistrer</button></div>
      </form>`;
      feuille.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { lireForm(); st.t = b.dataset.st; draw(); });
      feuille.querySelector('[data-fermer]').onclick = () => feuille.close();
      feuille.querySelectorAll('[data-bonf]').forEach(inp => inp.onchange = async () => { const f = inp.files?.[0]; if (!f) return; lireForm(); prep = true; draw();
        try { img = await compresser(f); aRetirer = false; } catch { img = null; } prep = false; if (!feuille.open) return; draw();
        if (!img) feuille.querySelector('#cf-err').textContent = 'Cette photo n’a pas pu être lue. Essayez une autre photo.'; });
      feuille.querySelector('[data-bonc]')?.addEventListener('click', () => feuille.querySelector('[data-bonch]').click());
      feuille.querySelector('[data-bonx]')?.addEventListener('click', () => { lireForm(); if (img) img = null; else aRetirer = true; draw(); });
      const im = feuille.querySelector('#cf-img'); if (im && !img) lireBon(st.id).then(i => { if (i) im.src = i; else im.alt = 'Photo pas encore disponible'; });
      feuille.querySelector('[data-suppr]')?.addEventListener('click', () => { if (!sur(src)) return; feuille.close(); supprimerLigne(mois, src); });
      feuille.querySelector('form').onsubmit = ev => { ev.preventDefault(); lireForm(); const err = feuille.querySelector('#cf-err');
        if (src && !st.lib && !feuille.querySelector('#cf-m').value.trim() && !img && !prep && (!st.bon || aRetirer)) { feuille.close(); supprimerLigne(mois, src, true); dessiner(true); return; } // tout a été effacé
        if (!(st.m > 0)) { err.textContent = 'Entrez le montant.'; feuille.querySelector('#cf-m').focus(); return; }
        if (st.t === 'depense' && (!st.cat || !st.aff)) { err.textContent = 'Choisissez la catégorie et le chantier (ou Frais fixes).'; return; }
        if (st.t === 'transfert' && !st.vers) { err.textContent = 'À qui avez-vous remis cet argent ?'; return; }
        if (prep) { err.textContent = 'Attendez la fin de la préparation de la photo.'; return; }
        if (st.t !== 'depense') { st.cat = null; st.aff = null; st.ch = null; if (st.bon) aRetirer = true; img = null; } if (st.t !== 'transfert') st.vers = null; if (st.t !== 'entree') st.de = null;
        const avPh = src?.bon ? { img: BONS.get(st.id) || null } : null; let ph = null;
        if (img) { st.bon = true; ph = { av: avPh, ap: { img } }; photo(st.id, mois, img); } else if (aRetirer && st.bon) { st.bon = null; ph = { av: avPh, ap: null }; photo(st.id, mois, null); }
        if (ph || !src || JSON.stringify(propre(src)) !== JSON.stringify(propre(st))) retenir((src ? 'modification de ' : 'ajout de ') + motL(st), mois, st.id, src, st, ph);
        poser(mois, st, base); feuille.close(); dessiner(true); planifier(60); };
    };
    draw(); feuille.showModal(); if (!src) setTimeout(() => { if (!document.activeElement?.matches('#cx-f input,#cx-f select')) feuille.querySelector('#cf-m')?.focus(); }, 60); // pas si la personne a déjà commencé ailleurs
  }
  MOB.addEventListener('change', () => dessiner(true));

  // ---------- actions ----------
  function nouvelle(apres) {
    if (MOB.matches) { ouvrirLigne(null); return; }
    const L = lignesMois(mois), prec = apres || L[L.length - 1];
    const d = mois === auj().slice(0, 7) ? auj() : (prec?.d || mois + '-01');
    const l = { id: nid(), d, t: 'depense', m: 0, lib: '', cat: null, aff: prec?.aff || null, ch: prec?.ch ?? null };
    (ATT[mois] ||= {})[l.id] = { l, b: null, n: 0, mem: 1 }; dessiner(true); // rangée dès la première frappe
    const el = racine.querySelector(`[data-id="${l.id}"] .cx-lib`); el?.focus(); el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  racine.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.hi) hist(Number(b.dataset.hi));
    else if (b.id === 'cx-moi') window.__ouvrirCompte?.();
    else if (b.id === 'cx-add') nouvelle();
    else if (b.dataset.open) ouvrirLigne(b.dataset.open);
    else if (b.dataset.mois) { mois = decal(mois, Number(b.dataset.mois)); dessiner(); }
    else if (b.dataset.del !== undefined) { const id = b.closest('.cx-l').dataset.id, l = lignesMois(mois).find(x => x.id === id);
      if (!l) return; if (l.m || l.lib) { if (sur(l)) supprimerLigne(mois, l); return; }
      viderLigne(mois, id, true); const y = voir(mois, id); if (y) { oter(mois, y); dessiner(); planifier(60); } }
    else if (b.dataset.oublier) { const m = b.dataset.oublier; if (!window.confirm(`Effacer ce qui n’a pas été envoyé pour ${moisLong(m).toLowerCase()} ? Le bureau ne le recevra jamais.`)) return;
      for (const [id, a] of Object.entries(ATT[m] || {})) if (change(a)) { delete ATT[m][id]; garder(m, id); }
      for (const [id, p] of Object.entries(PH)) if (p.m === m) oublierPhoto(id);
      dire(); dessiner(true); }
    else if (b.dataset.conf || b.dataset.nonq) { const q = questions().find(x => x.cle === (b.dataset.conf || b.dataset.nonq)); if (!q) return;
      if (b.dataset.nonq) { if (q.ligne) repondreSuivi(q, () => repondre(q, 'oui', q.ligne.m)); else { demanderQ(q, 1); return; } } else repondreSuivi(q, () => accepter(q)); dessiner(true); }
    else if (b.dataset.voir) { const [m, id] = b.dataset.voir.split('|'); mois = m; dessiner(true); ouvrirLigne(id); }
  });
  // av : la ligne avant ce changement (null si elle vient d'être ouverte et n'existe pas encore)
  const lire = el => { const row = el.closest('.cx-l'), a = row?.dataset.id ? copie(mois, row.dataset.id) : null; return { row, l: a?.l || null, av: a && (a.n || a.b || brut(mois, a.l.id)) ? propre(a.l) : null }; };
  const CHAMPS = { d: 'date', t: 'type', lib: 'libellé', cat: 'catégorie', imp: 'chantier', vers: 'personne', de: 'personne', m: 'montant' }; let casse = 0; // une case en cours de frappe = une seule action
  racine.addEventListener('focusin', ev => { if (ev.target.matches('.cx-in')) casse++; });
  const modifie = (l, av, f) => { const x = H.dernier(), clef = `${casse}|${l.id}|${f}`; if (x?.clef === clef) x.ap = propre(l); else if (JSON.stringify(propre(l)) !== JSON.stringify(av)) { const op = retenir('', mois, l.id, av, l); op.clef = clef; op.f = f; Object.defineProperty(op, 'mot', { get: () => op.av ? `${CHAMPS[f]} de ${nomLigne(op.ap)}` : 'ajout de ' + motL(op.ap) }); }
    toucher(mois, l.id); planifier(); };
  racine.addEventListener('input', ev => { const el = ev.target; if (!el.matches('.cx-in')) return; const { l, av } = lire(el); if (!l) return;
    const f = el.dataset.f;
    if (f === 'lib') l.lib = el.value; else if (f === 'm') { const v = nb(el.value); l.m = v > 0 ? v : 0; el.classList.toggle('bad', !!el.value && !(v > 0)); } else return;
    modifie(l, av, f); });
  racine.addEventListener('change', ev => { const el = ev.target; if (!el.matches('.cx-in')) return; const { row, l, av } = lire(el); if (!l) return;
    const f = el.dataset.f;
    if (f === 'd') l.d = el.value; else if (f === 'cat') l.cat = el.value || null; else if (f === 'vers') l.vers = el.value || null; else if (f === 'de') l.de = el.value || null;
    else if (f === 'imp') { l.aff = el.value === 'fixe' ? 'fixe' : el.value ? 'chantier' : null; l.ch = l.aff === 'chantier' ? idCh(el.value) : null; }
    else if (f === 't') { l.t = el.value; if (l.t !== 'depense') { l.cat = null; l.aff = null; l.ch = null; } if (l.t !== 'transfert') l.vers = null; if (l.t !== 'entree') l.de = null;
      modifie(l, av, f); const id = l.id; el.blur(); document.activeElement?.blur?.(); dessiner(); racine.querySelector(`[data-id="${id}"] .cx-t`)?.focus(); return; }
    row.classList.toggle('manque', incomplet(l) && !rienDe(l));
    modifie(l, av, f); });
  window.PTG.raccourcis(() => !racine.hidden, hist);
  racine.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('.cx-in:not(select)')) { ev.preventDefault(); const { l } = lire(ev.target); nouvelle(l); } });
  racine.addEventListener('focusout', ev => { const R = ev.target.closest?.('.cx-l[data-id]'); if (R && !R.contains(ev.relatedTarget) && !R.querySelector('.cx-m')?.value.trim()) viderPlusTard(mois, R.dataset.id); });
  racine.addEventListener('focusout', () => setTimeout(() => { if (!racine.contains(document.activeElement) || !document.activeElement.matches('.cx-in')) dessiner(); }, 0));
  const reste = () => aEnvoyer().length || moisAvec(a => a.ok).length || Object.keys(PH).length;
  addEventListener('online', () => { essais = 0; essaisPh = 0; planifier(300); dessiner(); });
  addEventListener('offline', () => { recu = 0; dire(); dessiner(); });
  addEventListener('storage', ev => { if (ev.key === null || ev.key.startsWith(PREF)) { charger(); dire(); dessiner(); } }); // autre onglet
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (minuteur && aEnvoyer().length) sauver(); } else { charger(); dessiner(); if (reste()) planifier(200); } });
  // rien à craindre en fermant la page : ce qui attend est rangé sur l'appareil. On prévient seulement si le stockage est bloqué.
  addEventListener('beforeunload', ev => { if (enMemoire()) { sauver(); ev.preventDefault(); } });

  // ---------- données ----------
  const PT = window.PTG.chef(fs, MOI, racine, () => INFO);
  fs.collection('caisses').doc(P).onSnapshot(s => { INFO = s.exists ? s.data() : null; dessiner(); PT?.maj(); }, () => {});
  const ecoute = (col, champ, f) => fs.collection(col).where(champ, '==', P).onSnapshot(s => { f(Object.fromEntries(s.docs.map(d => [col === 'avis' ? d.id : d.data().cle, d.data()])), !s.metadata.fromCache); dessiner(); }, () => { f(null, false); });
  ecoute('avis', 'a', o => { AVIS = o || {}; }); ecoute('avis', 'p', (o, srv) => { MES = o || {}; if (srv) mesSrv = true; synchro(); });
  ecoute('reponses', 'p', o => { REP = o || {}; }); ecoute('reponses', 'a', o => { REPA = o || {}; });
  fs.collection('imports').where('compte', '==', COMPTE).onSnapshot(s => { docsLus = true; if (!s.metadata.fromCache) docsSrv = true; setTimeout(synchro, 0);
    DOCS = s.docs.map(d => ({ ...d.data(), id: d.id }));
    dessiner(); dire(); if (!enCours && reste() && !(minuteur && essais === 0)) planifier(400); // mois rouvert, retour du réseau, lignes gardées d'une fois précédente
  }, () => { page = ''; racine.innerHTML = '<main class="cx-main"><p class="ac-note">Votre feuille n’a pas pu être lue. Vérifiez la connexion puis rechargez la page.</p></main>'; });
  if (!/Firefox/.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {}); // téléphone plein : demander de ne pas effacer les photos en attente (Firefox poserait une question)
  charger(); for (const [m, A] of Object.entries(ATT)) for (const [id, a] of Object.entries(A)) if (!a.x && rienDe(a.l) && (ecrit(a.b) || !a.l.cat)) { delete A[id]; garder(m, id); } // page fermée au milieu d'un effacement : la ligne enregistrée reste
  vu = !!moisAvec(change).length; dessiner(); if (reste()) planifier(400);
};
