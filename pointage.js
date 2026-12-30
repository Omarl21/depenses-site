// Pointage d'un jour sur un chantier : personnel, gasoil, matériaux. Le même écran sert au chef (téléphone) et au bureau.
// Un document par personne qui pointe, par chantier et par mois : pointages/{par}_{chantier}_{mois} = { par, ch, mois, le, j: { '05': { p, g, m } } }
//   p[clé]= { n: nom, v: 1 | 0.5 | 0, h: heures sup }        clé = identifiant de l'ouvrier, ou « x-nom » s'il n'est pas dans la liste du bureau
//   g[id] = { s: 'e' reçu | 's' distribué, q: litres, eng: engin, cpt: compteur, fo: fournisseur, n: note }
//   m[id] = { s: 'e' reçu | 's' utilisé, mat, q, u: unité, fo: fournisseur, bl: n° de bon, im: immatriculation du camion, n: note }
// Des quantités seulement : rien ici n'est une dépense.
window.PTG = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sansA = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const qt = v => (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/\u202f/g, ' ');
  const nb = v => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
  const immat = v => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 30);
  const nid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const auj = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const plus = (d, k) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
  const jourLong = d => { const s = new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };
  const TYPES = [['p', 'Personnel'], ['g', 'Gasoil'], ['m', 'Matériaux']], UNITES = ['m³', 't', 'kg', 'sac', 'U', 'ml', 'm²', 'L', 'voyage'];
  const SENS = { g: [['s', 'Distribué'], ['e', 'Reçu']], m: [['e', 'Reçu'], ['s', 'Utilisé']] };
  const effacer = () => window.firebase.firestore.FieldValue.delete();
  const idDoc = (par, ch, d) => `${par}_${ch}_${d.slice(0, 7)}`;
  // les mois deviennent des jours : [{ par, ch, d, p, g, m }]
  const aplatir = docs => docs.flatMap(f => Object.entries(f.j || {}).map(([j, x]) => ({ par: f.par, ch: String(f.ch), d: f.mois + '-' + j, p: x.p || {}, g: x.g || {}, m: x.m || {} })));
  // présences : { clé: { nom, v, h, docs: [{ f, k }] } }. Deux personnes qui pointent le même ouvrier, le même jour, sur le même chantier : compté une fois.
  // Un nom noté hors liste rejoint l'ouvrier du même nom dès que le bureau l'a ajouté à la liste.
  function presences(docs, O = []) { const parNom = new Map(O.map(w => [sansA(w.nom), w])), parId = new Map(O.map(w => [w.id, w])), o = {}, max = {};
    for (const f of docs) for (const [k, x] of Object.entries(f.p || {})) { const w = parId.get(k) || (k.startsWith('x-') ? parNom.get(sansA(x.n)) : null), c = w?.id || k, y = o[c] ||= { nom: w?.nom || x.n, v: 0, h: 0, docs: [], hors: !w }; y.docs.push({ f, k });
      const z = max[f.ch + '|' + f.d + '|' + c] ||= { v: 0, h: 0 }, v = Math.max(z.v, Number(x.v) || 0), h = Math.max(z.h, Number(x.h) || 0); y.v += v - z.v; y.h += h - z.h; z.v = v; z.h = h; }
    return o; }
  const entrees = (docs, t) => docs.flatMap(f => Object.entries(f[t] || {}).map(([id, x]) => ({ ...x, id, f, d: f.d, ch: f.ch }))).sort((a, b) => b.d.localeCompare(a.d) || b.id.localeCompare(a.id));
  const uniques = (L, cle) => { const M = new Map(); for (const x of L) { const v = String(x[cle] || '').trim(); if (v && !M.has(sansA(v))) M.set(sansA(v), v); } return [...M.values()].sort((a, b) => a.localeCompare(b)); };
  const titreE = (t, x) => t === 'g' ? x.s === 'e' ? 'Gasoil reçu' : x.eng || 'Engin ?' : x.mat || 'Matériau ?';
  const detailE = (t, x) => (t === 'g' ? [x.s === 'e' ? x.fo : 'Distribué', x.cpt ? 'compteur ' + x.cpt : '', x.n] : [x.s === 'e' ? '' : 'Utilisé', x.im, x.fo, x.bl ? 'BL ' + x.bl : '', x.n]).filter(Boolean).join(' · ');

  // o = { par, docs(), ouvriers(), chantiers(), ecrire(document, changement), redessiner(), min, bureau }
  function jour(o) {
    const types = o.types || TYPES.map(t => t[0]), TY = TYPES.filter(([k]) => types.includes(k)), st = { ch: '', d: auj(), t: TY[0]?.[0] || 'p' }, ajoutes = {};
    const nomCh = c => o.chantiers().find(x => x.id === String(c))?.nom || 'Chantier supprimé';
    const duJour = () => o.docs().filter(f => f.d === st.d), ici = () => duJour().filter(f => String(f.ch) === st.ch);
    const moi = () => ({ par: o.par, ch: st.ch, d: st.d }), opt = new Map(); // ce qui vient d'être touché, montré avant la réponse du serveur
    const cleO = k => st.d + '|' + st.ch + '|' + k, presIci = () => { const P = presences(ici(), o.ouvriers()), deb = cleO(''); for (const [c, x] of opt) if (c.startsWith(deb)) { const k = c.slice(deb.length); if (x.v === null) delete P[k]; else P[k] = { nom: x.nom, h: 0, docs: [], ...P[k], v: x.v, ...(x.h == null ? {} : { h: x.h }) }; } return P; };
    const ecrire = (f, chg) => o.ecrire(idDoc(f.par, f.ch, f.d), { par: f.par, ch: String(f.ch), mois: f.d.slice(0, 7), le: new Date().toISOString(), j: { [f.d.slice(8, 10)]: chg } });
    function equipe() { // affectés à ce chantier, déjà pointés ici, ou ajoutés à l'instant
      const L = new Map(), O = o.ouvriers(), vus = presences(o.docs().filter(f => f.ch === st.ch && f.d >= plus(st.d, -45) && f.d <= plus(st.d, 45)), O);
      for (const w of O) if (String(w.ch ?? '') === st.ch || vus[w.id]) L.set(w.id, { nom: w.nom, poste: w.poste });
      for (const [k, x] of [...Object.entries(vus), ...Object.entries(ajoutes[st.ch] || {})]) if (!L.has(k)) L.set(k, { nom: O.find(w => w.id === k)?.nom || x.nom, poste: O.find(w => w.id === k)?.poste || '' });
      return [...L].map(([k, x]) => ({ k, ...x })).sort((a, b) => a.nom.localeCompare(b.nom)); }
    const verrou = () => st.d > auj() || (o.min && st.d < o.min());
    const vuP = () => { const E = equipe(), P = presIci(), T = presences(duJour(), o.ouvriers()), n = E.filter(w => P[w.k]?.v > 0).length, j = E.reduce((s, w) => s + (P[w.k]?.v || 0), 0), non = E.filter(w => !P[w.k]).length;
      return `<div class="cx-tot"><span>Présents <b>${n}</b></span><span>Jours <b>${qt(j)}</b></span>${non ? `<span>À pointer <b>${non}</b></span>` : ''}</div>
      ${E.length ? `<div class="cx-liste ptg-l">${E.map(w => { const x = P[w.k], tot = T[w.k]?.v || 0, ail = (T[w.k]?.docs || []).filter(y => y.f.ch !== st.ch && y.f.p[y.k].v > 0).map(y => nomCh(y.f.ch));
        return `<div class="ptg-o"><div class="ptg-n"><b>${esc(w.nom)}</b><div class="ptg-i">${x?.v > 0 ? `<label class="ptg-h">Heures sup <select data-ph="${esc(w.k)}">${[...new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, x.h])].sort((a, b) => a - b).map(h => `<option value="${h}" ${h === x.h ? 'selected' : ''}>${qt(h)}</option>`).join('')}</select></label>` : `<small>${esc(w.poste)}</small>`}</div>${x && ![0, .5, 1].includes(x.v) ? `<small>${qt(x.v)} jour</small>` : ''}${tot > 1 ? `<small class="acc">${esc('Pointé ' + qt(tot) + ' jours' + (ail.length ? ', aussi sur ' + ail.join(', ') : ''))}</small>` : ''}</div>
          <div class="ptg-s" role="group" aria-label="${esc(w.nom)}">${[[1, '1', 'Journée'], [.5, '½', 'Demi-journée'], [0, 'Abs', 'Absent']].map(([v, l, a]) => `<button type="button" data-pv="${v}" data-k="${esc(w.k)}" aria-label="${a}" aria-pressed="${!!x && x.v === v}" class="${x && x.v === v ? 'on' + (v ? '' : ' abs') : ''}">${l}</button>`).join('')}</div></div>`; }).join('')}</div>`
        : '<p class="cx-vide">Aucun ouvrier sur ce chantier pour l’instant.<br>Ajoutez le premier : il restera dans la liste les jours suivants.</p>'}
      <div class="ptg-b">${non ? `<button type="button" class="btn p" data-ptous>Tous présents${non < E.length ? ` (${non} restant${non > 1 ? 's' : ''})` : ''}</button>` : ''}<button type="button" class="btn" data-pajout>Ajouter un ouvrier</button></div>`; };
    const vuE = t => { const L = entrees(ici(), t), so = s => L.filter(x => x.s === s).reduce((a, x) => a + (Number(x.q) || 0), 0);
      return `<div class="cx-tot">${t === 'g' ? `<span>Reçu <b>${qt(so('e'))} L</b></span><span>Distribué <b>${qt(so('s'))} L</b></span>` : `<span>Reçus <b>${L.filter(x => x.s === 'e').length}</b></span><span>Utilisations <b>${L.filter(x => x.s === 's').length}</b></span>`}</div>
      ${L.length ? `<div class="cx-liste">${L.map(x => `<button type="button" class="cx-c" data-pe="${esc(x.id)}"><span class="cx-c-t"><b>${esc(titreE(t, x))}</b><small>${esc(detailE(t, x))}</small></span><span class="cx-c-m ${x.s === 'e' ? 'pos' : ''}">${x.s === 'e' ? '+' : '−'}${qt(x.q)} ${esc(t === 'g' ? 'L' : x.u || '')}</span></button>`).join('')}</div>` : `<p class="cx-vide">Rien de noté ce jour-là.</p>`}
      <div class="ptg-b"><button type="button" class="btn p" data-pnew>${t === 'g' ? '+ Noter du gasoil' : '+ Noter un matériau'}</button></div>`; };
    function html() { const C = o.chantiers(), act = C.filter(c => !c.fini || c.id === st.ch); if (!C.some(c => c.id === st.ch) && !o.bureau) st.ch = (act.find(c => c.id === o.dernier?.()) || act[0])?.id || '';
      if (!st.ch) return `<p class="cx-vide">Aucun chantier pour l’instant : ${o.types ? 'le bureau doit d’abord vous en donner un' : 'le bureau doit d’abord en créer un'}.</p>`; const lk = verrou();
      return `<div class="ptg">${o.bureau ? '' : `<label class="ptg-ch">Chantier<select data-pch>${act.map(c => `<option value="${esc(c.id)}" ${c.id === st.ch ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></label>`}
        <div class="ptg-d"><button type="button" class="btn s" data-pd="-1" aria-label="Jour précédent" ${o.min && st.d <= o.min() ? 'disabled' : ''}>‹</button><label><b>${st.d === auj() ? 'Aujourd’hui' : esc(jourLong(st.d))}</b><input type="date" data-pdate value="${st.d}" max="${auj()}" ${o.min ? `min="${o.min()}"` : ''} aria-label="Jour du pointage"></label><button type="button" class="btn s" data-pd="1" aria-label="Jour suivant" ${st.d >= auj() ? 'disabled' : ''}>›</button></div>
        ${TY.length < 2 ? '' : `<div class="cx-seg ptg-t">${TY.map(([k, l]) => { const n = k === 'p' ? Object.keys(presIci()).length : entrees(ici(), k).length; return `<button type="button" data-pt="${k}" class="${st.t === k ? 'on' : ''}">${l}${n ? ` <i>${n}</i>` : ''}</button>`; }).join('')}</div>`}
        <fieldset ${lk ? 'disabled' : ''}>${st.t === 'p' ? vuP() : vuE(st.t)}</fieldset></div>`; }

    // ---------- petites fenêtres : une entrée de gasoil ou de matériau, un ouvrier à ajouter ----------
    let dlg = null; const fenetre = () => { if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'ptg-f'; document.body.appendChild(dlg); dlg.addEventListener('close', () => o.redessiner()); } return dlg; };
    const tete = t => `<div class="cx-f-h"><h2>${t}</h2><button type="button" class="cx-f-x" data-fermer aria-label="Fermer">✕</button></div>`, liste = (id, L) => `<datalist id="${id}">${L.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
    function ouvrir(h) { const f = fenetre(); f.innerHTML = `<form class="cx-form" novalidate>${h}</form>`; f.querySelector('[data-fermer]').onclick = () => f.close(); if (!f.open) f.showModal(); return f; }
    function entree(id) { const t = st.t, src = id ? entrees(ici(), t).find(x => x.id === id) : null; if (id && !src) return; const tout = entrees(o.docs(), t), x = src ? { ...src } : { s: SENS[t][0][0] }, cible = src ? src.f : moi();
      const lire = () => { const v = k => dlg.querySelector('#ptg-' + k)?.value.trim(); for (const k of ['eng', 'cpt', 'mat', 'u', 'fo', 'bl', 'im', 'n']) if (v(k) !== undefined) x[k] = v(k).slice(0, 120); x.brut = v('q'); };
      const draw = () => { const e = x.s === 'e', q = x.brut ?? (x.q ? String(x.q).replace('.', ',') : '');
        const f = ouvrir(`${tete(t === 'g' ? 'Gasoil' : 'Matériau')}<div class="cx-seg ptg-2">${SENS[t].map(([k, l]) => `<button type="button" data-ps="${k}" class="${x.s === k ? 'on' : ''}">${l}</button>`).join('')}</div>
          ${t === 'm' ? `<label>Matériau<input id="ptg-mat" list="ptg-lm" maxlength="60" value="${esc(x.mat || '')}" placeholder="GNF, ciment, bitume…" autocomplete="off"></label>${liste('ptg-lm', uniques(tout, 'mat'))}` : e ? '' : `<label>Engin ou véhicule<input id="ptg-eng" list="ptg-le" maxlength="60" value="${esc(x.eng || '')}" placeholder="Niveleuse, camion 12345…" autocomplete="off"></label>${liste('ptg-le', uniques(tout, 'eng'))}`}
          <div class="${t === 'm' ? 'ptg-q' : ''}"><label class="cx-big"><span>Quantité</span><span class="cx-big-in"><input id="ptg-q" inputmode="decimal" placeholder="0" value="${esc(q)}" autocomplete="off">${t === 'g' ? '<em>litres</em>' : ''}</span></label>
          ${t === 'm' ? `<label>Unité<select id="ptg-u">${[...new Set([...UNITES, x.u].filter(Boolean))].map(u => `<option ${u === x.u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>` : ''}</div>
          ${e ? `<label>Fournisseur<input id="ptg-fo" list="ptg-lf" maxlength="60" value="${esc(x.fo || '')}" placeholder="Facultatif" autocomplete="off"></label>${liste('ptg-lf', uniques(tout, 'fo'))}` : ''}
          ${t === 'm' && e ? `<label>N° du bon de livraison<input id="ptg-bl" maxlength="40" value="${esc(x.bl || '')}" placeholder="Facultatif" autocomplete="off"></label>` : ''}
          ${t === 'm' && (e || x.im) ? `<label>Immatriculation du camion<input id="ptg-im" list="ptg-li" maxlength="30" value="${esc(x.im || '')}" placeholder="Facultatif, ex. 12345-A-6" autocomplete="off" autocapitalize="characters"></label>${liste('ptg-li', uniques(tout, 'im'))}` : ''}
          ${t === 'g' && !e ? `<label>Compteur (heures ou km)<input id="ptg-cpt" inputmode="decimal" maxlength="20" value="${esc(x.cpt || '')}" placeholder="Facultatif" autocomplete="off"></label>` : ''}
          <label>Remarque<input id="ptg-n" maxlength="120" value="${esc(x.n || '')}" placeholder="Facultatif" autocomplete="off"></label>
          <p class="ac-err" id="ptg-err" role="alert"></p><div class="cx-f-b">${src ? '<button type="button" class="btn cx-f-del" data-suppr>Supprimer</button>' : ''}<button class="btn p">Enregistrer</button></div>`);
        const lireF = lire;
        f.querySelectorAll('[data-ps]').forEach(b => { b.onclick = () => { lireF(); x.s = b.dataset.ps; draw(); }; });
        const mat = f.querySelector('#ptg-mat'); if (mat) mat.onchange = () => { const av = tout.find(y => y.u && sansA(y.mat) === sansA(mat.value)); if (av && !src) f.querySelector('#ptg-u').value = av.u; };
        const sup = f.querySelector('[data-suppr]'); if (sup) sup.onclick = async () => { if (!window.confirm('Supprimer cette ligne ?')) return; if (await ecrire(cible, { [t]: { [id]: effacer() } }) !== false) f.close(); };
        f.querySelector('form').onsubmit = async ev => { ev.preventDefault(); lireF(); const err = m => { f.querySelector('#ptg-err').textContent = m; }, q = nb(x.brut);
          if (t === 'm' && !x.mat) return err('Quel matériau ?'); if (t === 'g' && !e && !x.eng) return err('Pour quel engin ?'); if (!(q > 0)) return err('Entrez la quantité.');
          const v = t === 'g' ? { s: x.s, q, eng: e ? '' : x.eng, cpt: e ? '' : x.cpt || '', fo: e ? x.fo || '' : '', n: x.n || '' } : { s: x.s, mat: x.mat, q, u: x.u || UNITES[0], fo: e ? x.fo || '' : '', bl: e ? x.bl || '' : '', im: immat(x.im), n: x.n || '' };
          const b = f.querySelector('.cx-f-b .p'); b.disabled = true; const ok = await ecrire(cible, { [t]: { [id || (x.nv ||= nid())]: v } }); b.disabled = false; if (ok !== false) f.close(); }; };
      draw(); }
    function ajouterOuvrier() { const E = new Set(equipe().map(w => w.k)), O = o.ouvriers().filter(w => !E.has(w.id));
      const f = ouvrir(`${tete('Ajouter un ouvrier')}<label>Nom<input id="ptg-nom" list="ptg-lo" maxlength="60" autocomplete="off" placeholder="${O.length ? 'Choisir dans la liste, ou écrire un nom' : 'Nom et prénom'}"></label>${liste('ptg-lo', O.map(w => w.nom))}<p class="ac-err" id="ptg-err" role="alert"></p><div class="cx-f-b"><button class="btn p">Ajouter comme présent</button></div>`);
      f.querySelector('#ptg-nom').focus(); f.querySelector('form').onsubmit = async ev => { ev.preventDefault(); const nom = f.querySelector('#ptg-nom').value.replace(/\s+/g, ' ').trim(); if (sansA(nom).length < 2 && nom.length < 2) { f.querySelector('#ptg-err').textContent = 'Entrez le nom.'; return; }
        const w = o.ouvriers().find(w => sansA(w.nom) === sansA(nom)), k = w?.id || 'x-' + (sansA(nom).replace(/ /g, '-') || encodeURIComponent(nom)).slice(0, 80); (ajoutes[st.ch] ||= {})[k] = { nom: w?.nom || nom };
        if (presIci()[k] || await marquer([[k, w?.nom || nom]], 1) !== false) f.close(); }; }
    async function marquer(L, v, h) { const P = presences(ici(), o.ouvriers()), par = new Map(), jeton = {}, C = L.map(([k]) => cleO(k)); // chaque ouvrier reste dans le document où il est déjà
      for (const [k, nom] of L) opt.set(cleO(k), { nom, v, h: v > 0 ? h : 0, jeton });
      const poser = (f, k, x) => { const c = idDoc(f.par, f.ch, f.d), g = par.get(c) || { f, p: {} }; par.set(c, g); g.p[k] = x; };
      for (const [k, nom] of L) { const D = (P[k]?.docs || []).filter(y => o.bureau || y.f.par === o.par);
        if (v === null) { for (const y of D) poser(y.f, y.k, effacer()); continue; }
        const x = { n: nom, v, h: v > 0 ? h ?? (P[k]?.h || 0) : 0 }; if (!D.length) poser(moi(), k, x); else for (const y of D) poser(y.f, y.k, x); }
      let ok = true; for (const { f, p } of par.values()) if (await ecrire(f, { p }) === false) ok = false;
      const oter = () => { for (const c of C) if (opt.get(c)?.jeton === jeton) opt.delete(c); }; if (ok) setTimeout(() => { oter(); o.redessiner(); }, 700); else oter();
      return ok; }

    function clic(e) { const b = e.target.closest('button'); if (!b || b.disabled) return false; const d = b.dataset;
      if (d.pd) { aller(plus(st.d, Number(d.pd))); return true; } if (d.pt) { st.t = d.pt; o.redessiner(true); return true; }
      if (d.pv !== undefined) { const w = equipe().find(w => w.k === d.k), x = presIci()[d.k], v = Number(d.pv); if (!w) return true; const n = x && x.v === v ? null : v;
        b.parentNode.querySelectorAll('button').forEach(y => y.classList.remove('on', 'abs')); if (n !== null) b.classList.add('on'); // tout de suite à l'écran
        Promise.resolve(marquer([[w.k, w.nom]], n)).then(() => o.redessiner()); return true; }
      if (d.ptous !== undefined) { const P = presIci(); b.disabled = true; Promise.resolve(marquer(equipe().filter(w => !P[w.k]).map(w => [w.k, w.nom]), 1)).then(() => o.redessiner()); return true; }
      if (d.pajout !== undefined) { ajouterOuvrier(); return true; } if (d.pnew !== undefined) { entree(null); return true; } if (d.pe) { entree(d.pe); return true; } return false; }
    function change(e) { const s = e.target, d = s.dataset; if (d.pch !== undefined) { st.ch = s.value; o.choisi?.(st.ch); s.blur(); o.redessiner(true); return true; }
      if (d.pdate !== undefined) { if (s.value) { s.blur(); aller(s.value); } return true; }
      if (d.ph !== undefined) { const w = equipe().find(w => w.k === d.ph), x = presIci()[d.ph]; s.blur(); if (w && x) Promise.resolve(marquer([[w.k, w.nom]], x.v, Number(s.value))).then(() => o.redessiner()); return true; } return false; }
    function aller(d) { if (d > auj()) d = auj(); if (o.min && d < o.min()) d = o.min(); st.d = d; o.surJour?.(d); o.redessiner(true); }
    return { st, html, clic, change, entree }; }

  // ce que l'administrateur a permis (membres : pt, ptch) ; rien d'écrit = tout, comme avant
  const droits = m => Array.isArray(m.pt) ? TYPES.map(t => t[0]).filter(k => m.pt.includes(k)) : TYPES.map(t => t[0]);
  // ---------- page du chef : un onglet à côté de sa caisse ; ou toute la page pour quelqu'un qui pointe sans tenir de caisse (racine absente) ----------
  function chef(fs, MOI, racine, info) {
    const T = droits(MOI); if (racine && !T.length) return null;
    const P = MOI.personne, D = {}, S = {}; let ok = false, refus = '', attente = 0, page = ''; const el = document.createElement('div'); el.id = 'px'; el.dataset.s = 'pointage'; if (!racine) document.body.dataset.s = 'pointage'; el.hidden = true; document.body.appendChild(el);
    const min = () => { const [y, m] = auj().split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); }; // ce mois-ci et le mois dernier
    const suivre = m => { if (S[m]) return; S[m] = fs.collection('pointages').where('par', '==', P).where('mois', '==', m).onSnapshot({ includeMetadataChanges: true }, s => { ok = true; D[m] = s.docs.map(d => ({ ...d.data(), id: d.id, att: d.metadata.hasPendingWrites })); attente = Object.values(D).flat().filter(f => f.att).length; dessiner(); }, () => { delete S[m]; refus = 'Le pointage n’a pas pu être lu. Vérifiez la connexion puis rechargez la page.'; dessiner(); }); };
    const J = jour({ par: P, min, types: T, docs: () => aplatir(Object.values(D).flat()), ouvriers: () => info()?.ouvriers || [], chantiers: () => (info()?.chantiers || []).filter(c => !Array.isArray(MOI.ptch) || MOI.ptch.includes(String(c.id))), dernier: () => { try { return localStorage.getItem('erratel-ptch:' + P); } catch { return ''; } }, choisi: c => { try { localStorage.setItem('erratel-ptch:' + P, c); } catch { /* stockage bloqué */ } },
      ecrire: (id, o) => { refus = ''; fs.collection('pointages').doc(id).set(Array.isArray(MOI.pt) ? { ...o, dj: Object.keys(o.j)[0] } : o, { merge: true }).catch(e => { refus = e?.code === 'permission-denied' ? 'Le bureau n’a pas pu recevoir ce pointage : appelez-le.' : 'Pointage pas enregistré : réessayez.'; dessiner(true); }); return true; }, redessiner: f => dessiner(f) });
    let appui = 0, aFaire = 0; el.addEventListener('pointerdown', () => { appui = Date.now(); }, true); for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { appui = 0; }, true);
    function dessiner(force) { if (el.hidden) return; if (!force && appui && Date.now() - appui < 3000) { clearTimeout(aFaire); aFaire = setTimeout(dessiner, 250); return; } if (!force && el.contains(document.activeElement) && document.activeElement.matches('select,input')) return;
      const h = `<header class="cx-h"><div class="ac-logo"><i></i>ERRATEL</div><button class="btn s" data-compte>${esc((MOI.nom || 'Compte').split(' ')[0])}</button></header>${racine ? onglets('pointage', MOI) : ''}<main class="cx-main"><h1>Pointage${T.length === 1 ? ' · ' + TYPES.find(t => t[0] === T[0])[1] : ''}</h1>${refus ? `<p class="ac-note cx-att">${esc(refus)}</p>` : ''}${!T.length ? '<p class="cx-vide">L’administrateur ne vous a pas encore donné de pointage.</p>' : !ok ? '<p class="ac-mu">Chargement…</p>' : info() ? J.html() : '<p class="ac-mu">En attente des chantiers : ils arrivent dès que le bureau ouvre l’application.</p>'}
        <p class="cx-etat ${attente && !navigator.onLine ? 'att' : ''}" role="status">${attente ? navigator.onLine ? 'Enregistrement…' : 'Hors connexion : gardé sur cet appareil, envoi dès le retour du réseau' : ok ? 'Tout est enregistré' : ''}</p></main>`;
      if (h !== page || force) el.innerHTML = page = h; }
    el.addEventListener('click', e => { if (e.target.closest('[data-compte]')) window.__ouvrirCompte?.(); else if (!vers(e)) J.clic(e); });
    el.addEventListener('change', e => J.change(e)); el.addEventListener('focusout', () => setTimeout(() => dessiner(), 0));
    for (const ev of ['online', 'offline']) addEventListener(ev, () => dessiner());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { mois(); dessiner(); } });
    const mois = () => { suivre(auj().slice(0, 7)); suivre(min().slice(0, 7)); };
    const vers = e => { const b = e.target.closest('[data-vue]'); if (!b) return false; const pt = b.dataset.vue === 'pointage'; el.hidden = !pt; racine.hidden = pt; document.body.dataset.s = pt ? 'pointage' : 'especes'; history.replaceState(null, '', pt ? '#pointage' : '#'); if (pt) { mois(); dessiner(true); } window.scrollTo(0, 0); return true; };
    if (!racine) { el.hidden = false; mois(); } else racine.addEventListener('click', vers); if (racine && location.hash.startsWith('#pointage')) { el.hidden = false; racine.hidden = true; document.body.dataset.s = 'pointage'; mois(); }
    const av = window.__attente; window.__attente = () => (av?.() || 0) + attente;
    addEventListener('beforeunload', e => { if (attente && window.__sansCache) e.preventDefault(); }); // sinon les écritures en attente sont gardées par l'appareil
    dessiner(true); return { maj: () => dessiner() }; }
  const onglets = (v, moi) => !droits(moi).length ? '' : `<nav class="cx-ong">${[['caisse', 'Caisse'], ['pointage', 'Pointage']].map(([k, l]) => `<button type="button" data-vue="${k}" class="${k === v ? 'on' : ''}">${l}</button>`).join('')}</nav>`;
  return { jour, chef, onglets, aplatir, presences, entrees, qt, sansA, titreE, detailE, idDoc, plus, jourLong, immat };
})();
// quelqu'un qui pointe sans tenir de caisse (rôle « pointage »)
window.ouvrirPointage = (fs, MOI) => { document.querySelector('.app').style.display = 'none'; let INFO = null; const PT = window.PTG.chef(fs, MOI, null, () => INFO);
  fs.collection('caisses').doc(MOI.personne).onSnapshot(s => { INFO = s.exists ? s.data() : null; PT.maj(); }, () => {}); };
