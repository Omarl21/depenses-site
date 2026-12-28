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
  const ecrireBon = (lid, m, img) => { BONS.set(lid, img); fs.collection('bons').doc(bonId(lid)).set({ p: P, mois: m, ligne: lid, img, le: new Date().toISOString() })
    .catch(e => etat(e?.code === 'permission-denied' ? 'Photo du bon refusée : le mois est peut-être déjà validé' : 'Photo du bon pas encore envoyée : réessayez avec du réseau')); };
  const retirerBon = lid => { BONS.delete(lid); fs.collection('bons').doc(bonId(lid)).delete().catch(() => {}); };
  const lireBon = async lid => { if (BONS.has(lid)) return BONS.get(lid); try { const s = await fs.collection('bons').doc(bonId(lid)).get(), i = s.exists ? s.data().img : null; if (imgOk(i)) BONS.set(lid, i); return imgOk(i) ? i : null; } catch { return null; } };

  let INFO = null, DOCS = [], mois = auj().slice(0, 7);
  const LOC = {}, SALE = {}, SUPPR = {}; // lignes locales par mois, lignes modifiées et supprimées pas encore enregistrées
  let etatEnr = '', minuteur = null, enCours = false;
  const MOB = matchMedia('(max-width: 820px)'); // téléphone : une liste simple, chaque ligne s'ouvre dans un petit formulaire
  const jourLong = d => { const s = new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };

  document.querySelector('.app').style.display = 'none';
  const racine = document.createElement('div'); racine.id = 'cx'; document.body.appendChild(racine);

  const saisie = m => DOCS.find(f => f.id === docId(m));
  const lignesMois = m => LOC[m] || (saisie(m)?.lignes || []).map(l => ({ ...l }));
  const verrou = m => !!saisie(m)?.valide;
  const toutes = () => { // toutes ses lignes : saisies (avec les modifications locales) et fichiers du bureau
    const L = [];
    for (const f of DOCS) { if (f.saisie && LOC[f.mois]) continue; for (const l of f.lignes || []) L.push(l); }
    for (const m of Object.keys(LOC)) L.push(...LOC[m]);
    return L.filter(l => !l.ign && l.m > 0);
  };

  // ---------- enregistrement : les lignes modifiées sont fusionnées avec la version du serveur ----------
  function planifier() { etat('Enregistrement…'); clearTimeout(minuteur); minuteur = setTimeout(sauver, 700); }
  function etat(t) { etatEnr = t; const e = document.getElementById('cx-etat'); if (e) e.textContent = t; }
  const propre = l => { const o = { id: l.id, d: l.d, t: l.t, m: l.m, lib: (l.lib || '').slice(0, 160), cat: l.cat || null, aff: l.aff || null, ch: l.ch ?? null, vers: l.vers || null, de: l.de || null, bon: l.bon ? true : null };
    if (l.cle) o.cle = l.cle; if (l.ign) o.ign = true; return o; };
  const complete = l => l.d && l.m > 0 && l.t;
  async function sauver() {
    if (enCours) { minuteur = setTimeout(sauver, 400); return; }
    const m = Object.keys(SALE).find(k => SALE[k].size || SUPPR[k]?.size); if (!m) { etat(navigator.onLine ? 'Tout est enregistré' : 'Hors connexion : enregistré sur ce téléphone'); return; }
    enCours = true;
    const sale = new Set(SALE[m]), suppr = new Set(SUPPR[m] || []), local = LOC[m] || [];
    SALE[m] = new Set(); SUPPR[m] = new Set();
    const aEcrire = local.filter(l => sale.has(l.id) && complete(l)).map(propre);
    for (const l of local) if (sale.has(l.id) && !complete(l)) SALE[m].add(l.id); // ligne pas encore complète : on attend
    const ref = fs.collection('imports').doc(docId(m)), le = new Date().toISOString();
    const fusion = srv => { const L = srv.filter(l => !suppr.has(l.id)); for (const l of aEcrire) { const i = L.findIndex(x => x.id === l.id); if (i >= 0) L[i] = { ...L[i], ...l }; else L.push(l); } return L; };
    try {
      if (navigator.onLine) await fs.runTransaction(async tx => { const s = await tx.get(ref);
        if (!s.exists) tx.set(ref, { compte: COMPTE, fichier: null, le, lignes: fusion([]), saisie: true, mois: m, valide: false });
        else { if (s.data().valide) throw Object.assign(new Error('valide'), { code: 'valide' }); tx.update(ref, { lignes: fusion(s.data().lignes || []), le }); } });
      else { const s = saisie(m); ref.set({ compte: COMPTE, fichier: null, saisie: true, mois: m, valide: false, le, lignes: fusion(s?.lignes || []) }, { merge: true }).catch(() => {}); }
      etat(navigator.onLine ? 'Tout est enregistré' : 'Hors connexion : enregistré sur ce téléphone, envoyé dès le retour du réseau');
    } catch (e) {
      if (e?.code === 'valide') { etat('Ce mois a été validé par le bureau : il ne peut plus être modifié.'); delete LOC[m]; dessiner(); }
      else { for (const id of sale) SALE[m].add(id); for (const id of suppr) SUPPR[m].add(id); etat('Pas enregistré : nouvel essai…'); minuteur = setTimeout(sauver, 4000); }
    }
    enCours = false;
    if (!SALE[m].size && !SUPPR[m].size && aEcrire.length === sale.size) delete LOC[m]; // revenir à la version du serveur
    if (Object.values(SALE).some(s => s.size) || Object.values(SUPPR).some(s => s.size)) minuteur = setTimeout(sauver, 400);
  }
  function modifie(m, id) { (SALE[m] ||= new Set()).add(id); planifier(); }

  // ---------- affichage ----------
  const optCat = v => `<option value="">Catégorie…</option>${(v && !CATS.includes(v) ? [...CATS, v] : CATS).map(c => `<option ${c === v ? 'selected' : ''}>${esc(c)}</option>`).join('')}`;
  const optImp = l => `<option value="">Chantier…</option><option value="fixe" ${l.aff === 'fixe' ? 'selected' : ''}>Frais fixes</option>${(INFO?.chantiers || []).map(c => `<option value="${esc(c.id)}" ${l.aff === 'chantier' && String(l.ch) === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}`;
  const optPers = (v, vide) => `<option value="">${vide}</option>${(INFO?.personnes || []).map(p => `<option value="${esc(p.id)}" ${p.id === v ? 'selected' : ''}>${esc(p.nom)}</option>`).join('')}`;
  const nomPers = id => (INFO?.personnes || []).find(p => p.id === id)?.nom || '';

  function ligneHtml(l, ro) {
    const manque = l.t === 'depense' && (!l.cat || !l.aff) ? ' manque' : '';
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

  function dessiner(force) {
    if (!force && racine.contains(document.activeElement) && document.activeElement.matches('.cx-in')) return; // ne pas déranger la frappe
    const T = toutes(), somme = (L, t) => L.filter(l => l.t === t).reduce((s, l) => s + l.m, 0);
    const enMain = (INFO?.depart || 0) + somme(T, 'entree') - somme(T, 'transfert') - somme(T, 'depense') - (INFO?.paies || 0);
    const L = lignesMois(mois).sort((a, b) => (a.d || '').localeCompare(b.d || '')), lk = verrou(mois);
    const bureau = DOCS.filter(f => !f.saisie).flatMap(f => (f.lignes || []).filter(l => !l.ign && (l.d || '').startsWith(mois)));
    const notes = new Set(T.map(l => l.cle).filter(Boolean));
    const recus = (INFO?.recus || []).filter(r => !notes.has(r.cle));
    const Lm = [...L, ...bureau].filter(l => !l.ign && l.m > 0);
    racine.innerHTML = `<header class="cx-h"><div class="ac-logo"><i></i>ERRATEL</div><button class="btn s" id="cx-moi">${esc((MOI.nom || 'Compte').split(' ')[0])}</button></header>
    <main class="cx-main">
      <h1>${esc(INFO?.nom || MOI.nom || 'Ma caisse')}</h1>
      <div class="cx-fig"><span>En main</span><strong class="${enMain < 0 ? 'neg' : ''}">${dh(enMain)} DH</strong><small>Reçu ${dh(somme(T, 'entree') + (INFO?.depart || 0))} · dépensé ${dh(somme(T, 'depense') + (INFO?.paies || 0))} · remis ${dh(somme(T, 'transfert'))}</small></div>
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
        <p class="cx-etat" id="cx-etat" role="status">${esc(etatEnr)}</p>
        ${bureau.length ? `<h3>Ajouté par le bureau</h3><p class="ac-mu">Lignes de vos fichiers envoyés ou saisies par le bureau. Elles comptent dans votre solde.</p><div class="cx-grille">${bureau.map(l => ligneHtml(l, true)).join('')}</div>` : ''}
      </section>
      <p class="ac-mu cx-pied">${INFO ? `Chantiers et remises mis à jour par le bureau le ${new Date(INFO.maj).toLocaleDateString('fr-FR')}.` : 'En attente des informations du bureau (chantiers, remises) : elles arrivent dès qu’un éditeur ouvre l’application.'}</p>
    </main>`;
  }

  // ---------- téléphone : liste compacte et formulaire d'une ligne ----------
  const detail = l => l.t === 'depense' ? [l.cat, l.aff === 'fixe' ? 'Frais fixes' : (INFO?.chantiers || []).find(c => c.id === String(l.ch))?.nom].filter(Boolean).join(' · ')
    : l.t === 'transfert' ? 'Remis à ' + (nomPers(l.vers) || '?') : 'Reçu' + (l.de ? ' de ' + nomPers(l.de) : '');
  function listeMobile(L, lk) {
    if (!L.length) return `<p class="cx-vide">${lk ? 'Aucune ligne ce mois-ci.' : 'Aucune dépense ce mois-ci.<br>Appuyez sur « Nouvelle ligne » pour commencer.'}</p>`;
    const J = {}; for (const l of [...L].sort((a, b) => (b.d || '').localeCompare(a.d || ''))) (J[l.d] ||= []).push(l);
    return Object.entries(J).map(([d, X]) => `<div class="cx-jour">${esc(jourLong(d))}</div><div class="cx-liste">${X.map(l => {
      const manque = l.t === 'depense' && (!l.cat || !l.aff);
      return `<button class="cx-c" ${lk ? 'disabled' : `data-open="${esc(l.id)}"`}><span class="cx-c-t"><b>${esc(l.lib || (l.t === 'depense' ? 'Dépense' : l.t === 'transfert' ? 'Remise' : 'Argent reçu'))}</b><small class="${manque ? 'acc' : ''}">${manque ? 'À compléter : catégorie et chantier' : (l.bon ? '📎 ' : '') + esc(detail(l) === l.lib ? (l.t === 'entree' ? 'Argent reçu' : 'Remise') : detail(l))}</small></span><span class="cx-c-m ${l.t === 'entree' ? 'pos' : ''}">${l.t === 'entree' ? '+' : '−'}${dh(l.m)}</span></button>`; }).join('')}</div>`).join('');
  }
  const feuille = document.createElement('dialog'); feuille.id = 'cx-f'; document.body.appendChild(feuille);
  feuille.addEventListener('click', ev => { if (ev.target === feuille) feuille.close(); });
  function ouvrirLigne(id) {
    const L = (LOC[mois] ||= lignesMois(mois)), src = id ? L.find(x => x.id === id) : null; if (id && !src) return;
    const prec = [...L].sort((a, b) => (b.d || '').localeCompare(a.d || '')).find(x => x.t === 'depense');
    let photo = null, aRetirer = false, prep = false; // nouvelle photo du bon pas encore enregistrée, ou bon à retirer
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
            : photo || (st.bon && !aRetirer) ? `<div class="cx-bon-v"><img id="cf-img" alt="Photo du bon" ${photo ? `src="${photo}"` : ''}><div><button type="button" class="btn s" data-bonc>Changer</button><button type="button" class="btn s cx-f-del" data-bonx>Retirer</button></div></div>`
            : `<div class="cx-bon-b"><label class="btn">📷 Prendre une photo<input type="file" accept="image/*" capture="environment" data-bonf hidden></label><label class="btn">🖼️ Choisir une photo<input type="file" accept="image/*" data-bonf hidden></label></div>`}
          <input type="file" accept="image/*" data-bonf data-bonch hidden></div>` : ''}
        <p class="ac-err" id="cf-err" role="alert"></p>
        <div class="cx-f-b">${src ? '<button type="button" class="btn cx-f-del" data-suppr>Supprimer</button>' : ''}<button class="btn p">Enregistrer</button></div>
      </form>`;
      feuille.querySelectorAll('[data-st]').forEach(b => b.onclick = () => { lireForm(); st.t = b.dataset.st; draw(); });
      feuille.querySelector('[data-fermer]').onclick = () => feuille.close();
      feuille.querySelectorAll('[data-bonf]').forEach(inp => inp.onchange = async () => { const f = inp.files?.[0]; if (!f) return; lireForm(); prep = true; draw();
        try { photo = await compresser(f); aRetirer = false; } catch { photo = null; } prep = false; if (!feuille.open) return; draw();
        if (!photo) feuille.querySelector('#cf-err').textContent = 'Cette photo n’a pas pu être lue. Essayez une autre photo.'; });
      feuille.querySelector('[data-bonc]')?.addEventListener('click', () => feuille.querySelector('[data-bonch]').click());
      feuille.querySelector('[data-bonx]')?.addEventListener('click', () => { lireForm(); if (photo) photo = null; else aRetirer = true; draw(); });
      const im = feuille.querySelector('#cf-img'); if (im && !photo) lireBon(st.id).then(i => { if (i) im.src = i; else im.alt = 'Photo pas encore disponible'; });
      feuille.querySelector('[data-suppr]')?.addEventListener('click', () => { if (!window.confirm('Supprimer cette ligne ?')) return;
        if (src?.bon) retirerBon(st.id); const i = L.findIndex(x => x.id === st.id); if (i >= 0) L.splice(i, 1); SALE[mois]?.delete(st.id); (SUPPR[mois] ||= new Set()).add(st.id); planifier(); feuille.close(); dessiner(true); });
      feuille.querySelector('form').onsubmit = ev => { ev.preventDefault(); lireForm(); const err = feuille.querySelector('#cf-err');
        if (!(st.m > 0)) { err.textContent = 'Entrez le montant.'; feuille.querySelector('#cf-m').focus(); return; }
        if (st.t === 'depense' && (!st.cat || !st.aff)) { err.textContent = 'Choisissez la catégorie et le chantier (ou Frais fixes).'; return; }
        if (st.t === 'transfert' && !st.vers) { err.textContent = 'À qui avez-vous remis cet argent ?'; return; }
        if (prep) { err.textContent = 'Attendez la fin de la préparation de la photo.'; return; }
        if (st.t !== 'depense') { st.cat = null; st.aff = null; st.ch = null; if (st.bon) aRetirer = true; photo = null; } if (st.t !== 'transfert') st.vers = null; if (st.t !== 'entree') st.de = null;
        if (photo) { st.bon = true; ecrireBon(st.id, mois, photo); } else if (aRetirer && st.bon) { st.bon = null; retirerBon(st.id); }
        if (src) Object.assign(src, st); else L.push({ ...st });
        modifie(mois, st.id); feuille.close(); dessiner(true); };
    };
    draw(); feuille.showModal(); if (!src) setTimeout(() => feuille.querySelector('#cf-m')?.focus(), 60);
  }
  MOB.addEventListener('change', () => dessiner(true));

  // ---------- actions ----------
  function nouvelle(apres) {
    if (MOB.matches) { ouvrirLigne(null); return; }
    const L = (LOC[mois] ||= lignesMois(mois)), prec = apres || L[L.length - 1];
    const d = mois === auj().slice(0, 7) ? auj() : (prec?.d || mois + '-01');
    const l = { id: nid(), d, t: 'depense', m: 0, lib: '', cat: null, aff: prec?.aff || null, ch: prec?.ch ?? null };
    L.push(l); dessiner(true);
    const el = racine.querySelector(`[data-id="${l.id}"] .cx-lib`); el?.focus(); el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  racine.addEventListener('click', ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.id === 'cx-moi') window.__ouvrirCompte?.();
    else if (b.id === 'cx-add') nouvelle();
    else if (b.dataset.open) ouvrirLigne(b.dataset.open);
    else if (b.dataset.mois) { mois = decal(mois, Number(b.dataset.mois)); dessiner(); }
    else if (b.dataset.del !== undefined) { const id = b.closest('.cx-l').dataset.id, L = (LOC[mois] ||= lignesMois(mois)), i = L.findIndex(x => x.id === id);
      if (i < 0) return; const l = L[i]; if ((l.m || l.lib) && !window.confirm('Supprimer cette ligne ?')) return;
      L.splice(i, 1); SALE[mois]?.delete(id); (SUPPR[mois] ||= new Set()).add(id); planifier(); dessiner(); }
    else if (b.dataset.conf) { const r = (INFO?.recus || []).find(x => x.cle === b.dataset.conf); if (!r) return; const m = r.d.slice(0, 7);
      const l = { id: nid(), d: r.d, t: 'entree', m: r.m, lib: 'Reçu de ' + r.deNom, de: r.de || null, cle: r.cle };
      (LOC[m] ||= lignesMois(m)).push(l); modifie(m, l.id); dessiner(); }
  });
  const lire = el => { const row = el.closest('.cx-l'), L = (LOC[mois] ||= lignesMois(mois)); return { row, l: L.find(x => x.id === row?.dataset.id) }; };
  racine.addEventListener('input', ev => { const el = ev.target; if (!el.matches('.cx-in')) return; const { l } = lire(el); if (!l) return;
    const f = el.dataset.f;
    if (f === 'lib') l.lib = el.value; else if (f === 'm') { const v = nb(el.value); l.m = v > 0 ? v : 0; el.classList.toggle('bad', !!el.value && !(v > 0)); } else return;
    modifie(mois, l.id); });
  racine.addEventListener('change', ev => { const el = ev.target; if (!el.matches('.cx-in')) return; const { row, l } = lire(el); if (!l) return;
    const f = el.dataset.f;
    if (f === 'd') l.d = el.value; else if (f === 'cat') l.cat = el.value || null; else if (f === 'vers') l.vers = el.value || null; else if (f === 'de') l.de = el.value || null;
    else if (f === 'imp') { l.aff = el.value === 'fixe' ? 'fixe' : el.value ? 'chantier' : null; l.ch = l.aff === 'chantier' ? idCh(el.value) : null; }
    else if (f === 't') { l.t = el.value; if (l.t !== 'depense') { l.cat = null; l.aff = null; l.ch = null; } if (l.t !== 'transfert') l.vers = null; if (l.t !== 'entree') l.de = null;
      modifie(mois, l.id); const id = l.id; el.blur(); dessiner(); racine.querySelector(`[data-id="${id}"] .cx-t`)?.focus(); return; }
    row.classList.toggle('manque', l.t === 'depense' && (!l.cat || !l.aff));
    modifie(mois, l.id); });
  racine.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('.cx-in:not(select)')) { ev.preventDefault(); const { l } = lire(ev.target); nouvelle(l); } });
  racine.addEventListener('focusout', () => setTimeout(() => { if (!racine.contains(document.activeElement) || !document.activeElement.matches('.cx-in')) dessiner(); }, 0));
  addEventListener('online', () => { etat('Connexion revenue : envoi…'); planifier(); });
  addEventListener('offline', () => etat('Hors connexion : vos saisies restent sur ce téléphone'));
  addEventListener('beforeunload', ev => { if (Object.values(SALE).some(s => s.size) && navigator.onLine) { sauver(); ev.preventDefault(); } });

  // ---------- données ----------
  fs.collection('caisses').doc(P).onSnapshot(s => { INFO = s.exists ? s.data() : null; dessiner(); }, () => {});
  fs.collection('imports').where('compte', '==', COMPTE).onSnapshot(s => {
    DOCS = s.docs.map(d => ({ ...d.data(), id: d.id }));
    for (const m of Object.keys(LOC)) if (!SALE[m]?.size && !SUPPR[m]?.size && !enCours) delete LOC[m];
    dessiner();
  }, () => { racine.innerHTML = '<main class="cx-main"><p class="ac-note">Votre feuille n’a pas pu être lue. Vérifiez la connexion puis rechargez la page.</p></main>'; });
  dessiner();
};
