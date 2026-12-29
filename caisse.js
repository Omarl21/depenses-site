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
  const racine = document.createElement('div'); racine.id = 'cx'; document.body.appendChild(racine);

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
    try { for (const k of Object.keys(localStorage)) { if (!k.startsWith(PREF)) continue; let v = null; try { v = JSON.parse(localStorage.getItem(k)); } catch { continue; } if (!v) continue;
      const [t, a, b] = k.slice(PREF.length).split(':'); if (t === 'l' && b) (A[a] ||= {})[b] = v; else if (t === 'p' && a) F[a] = v; } } catch { /* stockage bloqué : tout reste en mémoire */ }
    for (const [m, X] of Object.entries(ATT)) { for (const [id, a] of Object.entries(X)) if (a.mem && (a.n || !A[m]?.[id])) (A[m] ||= {})[id] = a; delete ATT[m]; }
    for (const [id, p] of Object.entries(PH)) { if (p.mem) F[id] = p; delete PH[id]; }
    Object.assign(ATT, A); Object.assign(PH, F);
  }
  function garder(m, id) { const a = ATT[m]?.[id]; if (!a) { ranger(`l:${m}:${id}`, null); return; } const { mem, ...v } = a; if (ranger(`l:${m}:${id}`, v)) delete a.mem; else a.mem = 1; }
  function garderPh(id) { const p = PH[id]; if (!p) { ranger('p:' + id, null); return; } const { mem, ...v } = p; if (ranger('p:' + id, v)) delete p.mem; else p.mem = 1; }

  const propre = l => { const o = { id: l.id, d: l.d, t: l.t, m: l.m, lib: (l.lib || '').slice(0, 160), cat: l.cat || null, aff: l.aff || null, ch: l.ch ?? null, vers: l.vers || null, de: l.de || null, bon: l.bon ? true : null };
    if (l.cle && l.t === 'entree') o.cle = l.cle; if (l.ign) o.ign = true; return o; };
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
    if (o.t !== 'entree') delete o.cle;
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
    refusPh = ''; if (img) BONS.set(lid, img); else BONS.delete(lid); PH[lid] = { m, n: numero(), ...(img ? {} : { x: 1 }) };
    if (!img) { garderPh(lid); boite('readwrite', b => b.delete(bonId(lid))).catch(() => {}); return; }
    PH[lid].mem = 1; boite('readwrite', b => b.put(img, bonId(lid))).then(() => { if (PH[lid] && !PH[lid].x) garderPh(lid); }, () => {}); }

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
    const F = Object.entries(PH).filter(([lid, p]) => !p.r && !verrou(p.m) && !(ATT[p.m]?.[lid] && change(ATT[p.m][lid]))); if (!F.length) { dire(); return; }
    photoEnCours = true; dire(); let err = false;
    for (const [lid, p] of F) { const ref = fs.collection('bons').doc(bonId(lid)); let fini = true;
      try { const img = p.x ? null : BONS.get(lid) || await boite('readonly', b => b.get(bonId(lid))).catch(() => null);
        if (p.x) await delai(fs.runTransaction(async tx => { tx.delete(ref); }), 30000);
        else if (imgOk(img)) await delai(fs.runTransaction(async tx => { tx.set(ref, { p: P, mois: p.m, ligne: lid, img, le: new Date().toISOString() }); }), 240000); }
      catch (e) { if (e?.code !== 'permission-denied') { err = true; fini = false; } // réseau : on réessaiera
        else if (!p.x) { fini = false; if (PH[lid]) PH[lid].r = 1; refusPh = 'Une photo de bon n’a pas pu être envoyée : ouvrez la ligne et reprenez la photo.'; } } // photo déjà absente : rien à effacer
      if (fini && PH[lid]?.n === p.n) { delete PH[lid]; garderPh(lid); boite('readwrite', b => b.delete(bonId(lid))).catch(() => {}); } }
    photoEnCours = false; essaisPh = err ? essaisPh + 1 : 0; dire();
    if (err) minuteurPh = setTimeout(envoyerPhotos, Math.min(120000, 5000 * 2 ** essaisPh)); else if (Object.values(PH).some(p => !p.r && !verrou(p.m))) minuteurPh = setTimeout(envoyerPhotos, 1500);
  }
  // ce qui n'est pas encore au bureau, dit clairement
  function dire() {
    const E = Object.entries(ATT).flatMap(([m, A]) => verrou(m) ? [] : Object.values(A)), n = E.filter(partante).length, inc = E.filter(a => change(a) && !partante(a)).length, ici = MOB.matches ? 'ce téléphone' : 'cet ordinateur', bq = bloquees().length;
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
      <span class="cx-acts">${l.t === 'depense' ? `<button class="cx-x cx-bonb${l.bon ? ' on' : ''}" data-open="${esc(l.id)}" title="${l.bon ? 'Bon joint : voir ou changer la photo' : 'Joindre la photo du bon'}" aria-label="Photo du bon">${l.bon ? '📎' : '📷'}</button>` : '<span></span>'}<button class="cx-x" data-del title="Supprimer la ligne" aria-label="Supprimer la ligne">✕</button></span></div>`;
  }

  let page = '';
  function dessiner(force) {
    if (!force && racine.contains(document.activeElement) && document.activeElement.matches('.cx-in')) return; // ne pas déranger la frappe
    const T = toutes(), somme = (L, t) => L.filter(l => l.t === t).reduce((s, l) => s + l.m, 0);
    const enMain = (INFO?.depart || 0) + somme(T, 'entree') - somme(T, 'transfert') - somme(T, 'depense') - (INFO?.paies || 0);
    const L = lignesMois(mois).sort((a, b) => (a.d || '').localeCompare(b.d || '')), lk = verrou(mois);
    const bureau = DOCS.filter(f => !f.saisie).flatMap(f => (f.lignes || []).filter(l => !l.ign && (l.d || '').startsWith(mois)));
    const notes = new Set(lignesToutes().map(l => l.cle).filter(Boolean)); // aussi celles que le bureau a écartées : on ne redemande pas
    const recus = (INFO?.recus || []).filter(r => !notes.has(r.cle) && !notes.has(r.ex)); // ex : clé d'avant l'import du relevé
    const Lm = [...L, ...bureau].filter(l => !l.ign && l.m > 0);
    const html = `<header class="cx-h"><div class="ac-logo"><i></i>ERRATEL</div><button class="btn s" id="cx-moi">${esc((MOI.nom || 'Compte').split(' ')[0])}</button></header>
    <main class="cx-main">
      <h1>${esc(INFO?.nom || MOI.nom || 'Ma caisse')}</h1>
      <div class="cx-fig"><span>En main</span><strong class="${enMain < 0 ? 'neg' : ''}">${dh(enMain)} DH</strong><small>Reçu ${dh(somme(T, 'entree') + (INFO?.depart || 0))} · dépensé ${dh(somme(T, 'depense') + (INFO?.paies || 0))} · remis ${dh(somme(T, 'transfert'))}</small></div>
      ${noteBloquees()}
      ${recus.length ? `<section class="cx-sec"><h2>Argent reçu à confirmer</h2><p class="ac-mu cx-aide">Le bureau a noté ces remises. Confirmez celles que vous avez reçues : elles s’ajoutent à votre feuille.</p>
        ${recus.map(r => `<div class="cx-r"><div><b>${dh(r.m)} DH</b><small>${fd(r.d)}/${r.d.slice(0, 4)} · ${esc(r.deNom)}</small></div><button class="btn s p" data-conf="${esc(r.cle)}">Confirmer</button></div>`).join('')}</section>` : ''}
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
      return `<button class="cx-c" ${lk || !l.id ? 'disabled' : `data-open="${esc(l.id)}"`}><span class="cx-c-t"><b>${esc(l.lib || (l.t === 'depense' ? 'Dépense' : l.t === 'transfert' ? 'Remise' : 'Argent reçu'))}</b><small class="${manque ? 'acc' : ''}">${attend}${manque ? (l.m > 0 ? 'À compléter : catégorie et chantier' : 'À compléter : montant manquant') : (l.bon ? '📎 ' : '') + esc(detail(l) === l.lib ? (l.t === 'entree' ? 'Argent reçu' : 'Remise') : detail(l))}</small></span><span class="cx-c-m ${l.t === 'entree' ? 'pos' : ''}">${l.t === 'entree' ? '+' : '−'}${dh(l.m)}</span></button>`; }).join('')}</div>`).join('');
  }
  const feuille = document.createElement('dialog'); feuille.id = 'cx-f'; document.body.appendChild(feuille);
  feuille.addEventListener('click', ev => { if (ev.target === feuille) feuille.close(); });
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
      feuille.querySelector('[data-suppr]')?.addEventListener('click', () => { if (!window.confirm('Supprimer cette ligne ?')) return;
        oter(mois, src); feuille.close(); dessiner(true); planifier(60); });
      feuille.querySelector('form').onsubmit = ev => { ev.preventDefault(); lireForm(); const err = feuille.querySelector('#cf-err');
        if (!(st.m > 0)) { err.textContent = 'Entrez le montant.'; feuille.querySelector('#cf-m').focus(); return; }
        if (st.t === 'depense' && (!st.cat || !st.aff)) { err.textContent = 'Choisissez la catégorie et le chantier (ou Frais fixes).'; return; }
        if (st.t === 'transfert' && !st.vers) { err.textContent = 'À qui avez-vous remis cet argent ?'; return; }
        if (prep) { err.textContent = 'Attendez la fin de la préparation de la photo.'; return; }
        if (st.t !== 'depense') { st.cat = null; st.aff = null; st.ch = null; if (st.bon) aRetirer = true; img = null; } if (st.t !== 'transfert') st.vers = null; if (st.t !== 'entree') st.de = null;
        if (img) { st.bon = true; photo(st.id, mois, img); } else if (aRetirer && st.bon) { st.bon = null; photo(st.id, mois, null); }
        poser(mois, st, base); feuille.close(); dessiner(true); planifier(60); };
    };
    draw(); feuille.showModal(); if (!src) setTimeout(() => feuille.querySelector('#cf-m')?.focus(), 60);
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
    if (b.id === 'cx-moi') window.__ouvrirCompte?.();
    else if (b.id === 'cx-add') nouvelle();
    else if (b.dataset.open) ouvrirLigne(b.dataset.open);
    else if (b.dataset.mois) { mois = decal(mois, Number(b.dataset.mois)); dessiner(); }
    else if (b.dataset.del !== undefined) { const id = b.closest('.cx-l').dataset.id, l = lignesMois(mois).find(x => x.id === id);
      if (!l) return; if ((l.m || l.lib) && !window.confirm('Supprimer cette ligne ?')) return;
      oter(mois, l); dessiner(); planifier(60); }
    else if (b.dataset.oublier) { const m = b.dataset.oublier; if (!window.confirm(`Effacer ce qui n’a pas été envoyé pour ${moisLong(m).toLowerCase()} ? Le bureau ne le recevra jamais.`)) return;
      for (const [id, a] of Object.entries(ATT[m] || {})) if (change(a)) { delete ATT[m][id]; garder(m, id); }
      for (const [id, p] of Object.entries(PH)) if (p.m === m) oublierPhoto(id);
      dire(); dessiner(true); }
    else if (b.dataset.conf) { const r = (INFO?.recus || []).find(x => x.cle === b.dataset.conf); if (!r) return; const m = r.d.slice(0, 7);
      if (verrou(m)) { window.alert(`${moisLong(m)} est déjà validé par le bureau. Appelez le bureau pour rouvrir ce mois, puis confirmez cette remise.`); return; }
      poser(m, { id: nid(), d: r.d, t: 'entree', m: r.m, lib: 'Reçu de ' + r.deNom, de: r.de || null, cle: r.cle }); dessiner(); planifier(60); }
  });
  const lire = el => { const row = el.closest('.cx-l'); return { row, l: row?.dataset.id ? copie(mois, row.dataset.id)?.l : null }; };
  const modifie = l => { toucher(mois, l.id); planifier(); };
  racine.addEventListener('input', ev => { const el = ev.target; if (!el.matches('.cx-in')) return; const { l } = lire(el); if (!l) return;
    const f = el.dataset.f;
    if (f === 'lib') l.lib = el.value; else if (f === 'm') { const v = nb(el.value); l.m = v > 0 ? v : 0; el.classList.toggle('bad', !!el.value && !(v > 0)); } else return;
    modifie(l); });
  racine.addEventListener('change', ev => { const el = ev.target; if (!el.matches('.cx-in')) return; const { row, l } = lire(el); if (!l) return;
    const f = el.dataset.f;
    if (f === 'd') l.d = el.value; else if (f === 'cat') l.cat = el.value || null; else if (f === 'vers') l.vers = el.value || null; else if (f === 'de') l.de = el.value || null;
    else if (f === 'imp') { l.aff = el.value === 'fixe' ? 'fixe' : el.value ? 'chantier' : null; l.ch = l.aff === 'chantier' ? idCh(el.value) : null; }
    else if (f === 't') { l.t = el.value; if (l.t !== 'depense') { l.cat = null; l.aff = null; l.ch = null; } if (l.t !== 'transfert') l.vers = null; if (l.t !== 'entree') l.de = null;
      modifie(l); const id = l.id; el.blur(); dessiner(); racine.querySelector(`[data-id="${id}"] .cx-t`)?.focus(); return; }
    row.classList.toggle('manque', incomplet(l));
    modifie(l); });
  racine.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('.cx-in:not(select)')) { ev.preventDefault(); const { l } = lire(ev.target); nouvelle(l); } });
  racine.addEventListener('focusout', () => setTimeout(() => { if (!racine.contains(document.activeElement) || !document.activeElement.matches('.cx-in')) dessiner(); }, 0));
  const reste = () => aEnvoyer().length || moisAvec(a => a.ok).length || Object.keys(PH).length;
  addEventListener('online', () => { essais = 0; essaisPh = 0; planifier(300); dessiner(); });
  addEventListener('offline', () => { recu = 0; dire(); dessiner(); });
  addEventListener('storage', ev => { if (ev.key === null || ev.key.startsWith(PREF)) { charger(); dire(); dessiner(); } }); // autre onglet
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (minuteur && aEnvoyer().length) sauver(); } else { charger(); dessiner(); if (reste()) planifier(200); } });
  // rien à craindre en fermant la page : ce qui attend est rangé sur l'appareil. On prévient seulement si le stockage est bloqué.
  addEventListener('beforeunload', ev => { if (enMemoire()) { sauver(); ev.preventDefault(); } });

  // ---------- données ----------
  fs.collection('caisses').doc(P).onSnapshot(s => { INFO = s.exists ? s.data() : null; dessiner(); }, () => {});
  fs.collection('imports').where('compte', '==', COMPTE).onSnapshot(s => {
    DOCS = s.docs.map(d => ({ ...d.data(), id: d.id }));
    dessiner(); dire(); if (!enCours && reste() && !(minuteur && essais === 0)) planifier(400); // mois rouvert, retour du réseau, lignes gardées d'une fois précédente
  }, () => { page = ''; racine.innerHTML = '<main class="cx-main"><p class="ac-note">Votre feuille n’a pas pu être lue. Vérifiez la connexion puis rechargez la page.</p></main>'; });
  if (!/Firefox/.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => {}); // téléphone plein : demander de ne pas effacer les photos en attente (Firefox poserait une question)
  charger(); vu = !!moisAvec(change).length; dessiner(); if (reste()) planifier(400);
};
