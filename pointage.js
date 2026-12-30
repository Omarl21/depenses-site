// Pointage d'un jour sur un chantier : personnel, gasoil, matériaux. Le même écran sert au chef (téléphone) et au bureau.
// Un document par personne qui pointe, par chantier et par mois : pointages/{par}_{chantier}_{mois} = { par, ch, mois, le, j: { '05': { p, g, m } } }
//   p[clé]= { n: nom, v: part de la journée de 9 h (0 à 1), h: heures au-delà de 9 }   heures du jour = v × 9 + h ; clé = identifiant de la personne, ou « x-nom » si elle n'est pas dans la liste du bureau (alors aussi po: poste, cin, ty: 's' salarié | 'o' ouvrier)
//   g[id] = { s: 'e' reçu | 's' distribué, q: litres, eng: engin, cpt: compteur, fo: fournisseur, n: note }
//   m[id] = { s: 'e' (toujours : les matériaux sont tous livrés), mat, q, u: unité, fo: fournisseur, bl: n° de bon, im: immatriculation du camion, n: note }
// Des quantités seulement : rien ici n'est une dépense.
window.PTG = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sansA = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const qt = v => (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 }).replace(/\u202f/g, ' ');
  const nb = v => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
  // chiffres seulement, avec une virgule au plus ; colle : collé d'un coup, la dernière virgule est la bonne (1.250,5)
  const chiffres = (v, colle) => { let s = String(v ?? '').replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).replace(/[^\d.,]/g, ''); const i = colle ? Math.max(s.lastIndexOf(','), s.lastIndexOf('.')) : s.includes(',') ? s.indexOf(',') : s.indexOf('.'); return i < 0 ? s : s.slice(0, i).replace(/[.,]/g, '') + s[i] + s.slice(i + 1).replace(/[.,]/g, ''); };
  const compteur = v => { const m = String(v ?? '').replace(/\s/g, '').match(/^(\d+(?:[.,]\d+)?)(?:h|hrs?|heures?|km)?$/i); return m ? m[1] : null; }; // « 12 450 h » devient 12450 ; null si ce n'est pas un nombre
  const immat = v => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 30);
  let der = 0; const nid = () => { der = Math.max(Date.now(), der + 1); return der.toString(36) + Math.random().toString(36).slice(2, 8); }; // toujours croissant : les lignes gardent l'ordre de saisie
  const auj = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const plus = (d, k) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };
  const jourLong = d => { const s = new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };
  const TYPES = [['p', 'Personnel'], ['g', 'Gasoil'], ['m', 'Matériaux']], UNITES = ['m³', 't', 'kg', 'sac', 'U', 'ml', 'm²', 'L', 'voyage'];
  // tableaux du jour : [champ, titre, longueur, clavier, liste de suggestions] ; o = ce qu'il faut pour enregistrer la ligne
  const TAB = { gs: { t: 'g', s: 's', C: [['eng', 'Engin ou véhicule', 60, '', 1], ['q', 'Litres', 12, 'decimal'], ['cpt', 'Compteur', 20, 'decimal'], ['n', 'Remarque', 120]], o: { eng: 'l’engin', q: 'les litres' } },
    ge: { t: 'g', s: 'e', C: [['fo', 'Fournisseur', 60, '', 1], ['q', 'Litres', 12, 'decimal'], ['n', 'Remarque', 120]], o: { fo: 'le fournisseur', q: 'les litres' } },
    m: { t: 'm', s: 'e', C: [['mat', 'Matériau', 60, '', 1], ['q', 'Quantité', 12, 'decimal'], ['u', 'Unité'], ['im', 'Immatriculation', 30, '', 1], ['bl', 'N° bon', 40], ['fo', 'Fournisseur', 60, '', 1], ['n', 'Remarque', 120]], o: { mat: 'le matériau', q: 'la quantité' } } };
  const quand = d => { const n = Math.round((new Date(auj() + 'T12:00:00Z') - new Date(d + 'T12:00:00Z')) / 864e5), a = d.slice(0, 4) === auj().slice(0, 4) ? '' : ' · ' + d.slice(0, 4); return (n === 0 ? 'Aujourd’hui' : n === 1 ? 'Hier' : n > 1 ? `Il y a ${n} jours` : 'Date à venir') + a; };
  // une journée normale fait 9 heures
  const HJ = 9, r2 = v => Math.round(v * 100) / 100, heures = x => r2((Number(x?.v) || 0) * HJ + (Number(x?.h) || 0)), enVH = t => ({ v: Math.round(Math.min(1, t / HJ) * 1e6) / 1e6, h: r2(Math.max(0, t - HJ)) });
  const cin = v => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12), GROUPES = [['s', 'Salariés', 'salarié'], ['o', 'Ouvriers', 'ouvrier']];
  const nJours = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).getUTCDate(), nomMois = m => { const s = new Date(m + '-15T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1); };
  const jrs = t => qt(Math.round(t / HJ * 10) / 10);
  const effacer = () => window.firebase.firestore.FieldValue.delete();
  const idDoc = (par, ch, d) => `${par}_${ch}_${d.slice(0, 7)}`;
  // les mois deviennent des jours : [{ par, ch, d, p, g, m }]
  const aplatir = docs => docs.flatMap(f => Object.entries(f.j || {}).map(([j, x]) => ({ par: f.par, ch: String(f.ch), d: f.mois + '-' + j, p: x.p || {}, g: Object.fromEntries(Object.entries(x.g || {}).map(([k, y]) => [k, { ...y, s: y.s === 'e' ? 'e' : 's' }])), m: Object.fromEntries(Object.entries(x.m || {}).map(([k, y]) => [k, { ...y, s: 'e' }])) })));
  // présences : { clé: { nom, v, h, docs: [{ f, k }] } }. Deux personnes qui pointent le même ouvrier, le même jour, sur le même chantier : compté une fois.
  // Un nom noté hors liste rejoint l'ouvrier du même nom dès que le bureau l'a ajouté à la liste.
  function presences(docs, O = []) { const parNom = new Map(O.map(w => [sansA(w.nom), w])), parId = new Map(O.map(w => [w.id, w])), o = {}, max = {};
    for (const f of docs) for (const [k, x] of Object.entries(f.p || {})) { const w = parId.get(k) || (k.startsWith('x-') ? parNom.get(sansA(x.n)) : null), c = w?.id || k, y = o[c] ||= { nom: w?.nom || x.n, v: 0, h: 0, docs: [], hors: !w }; y.docs.push({ f, k }); if (!w) for (const q of ['po', 'cin', 'ty']) if (x[q]) y[q] = x[q];
      const z = max[f.ch + '|' + f.d + '|' + c] ||= { v: 0, h: 0 }, v = Math.max(z.v, Number(x.v) || 0), h = Math.max(z.h, Number(x.h) || 0); y.v += v - z.v; y.h += h - z.h; z.v = v; z.h = h; }
    return o; }
  const entrees = (docs, t) => docs.flatMap(f => Object.entries(f[t] || {}).map(([id, x]) => ({ ...x, id, f, d: f.d, ch: f.ch }))).sort((a, b) => b.d.localeCompare(a.d) || b.id.localeCompare(a.id));
  const uniques = (L, cle) => { const M = new Map(); for (const x of L) { const v = String(x[cle] || '').trim(); if (v && !M.has(sansA(v))) M.set(sansA(v), v); } return [...M.values()].sort((a, b) => a.localeCompare(b)); };
  const titreE = (t, x) => t === 'g' ? x.s === 'e' ? 'Gasoil reçu' : x.eng || 'Engin ?' : x.mat || 'Matériau ?';
  const detailE = (t, x) => (t === 'g' ? [x.s === 'e' ? x.fo : 'Distribué', x.cpt ? 'compteur ' + x.cpt : '', x.n] : [x.im, x.fo, x.bl ? 'BL ' + x.bl : '', x.n]).filter(Boolean).join(' · ');

  // o = { par, docs(), ouvriers(), chantiers(), ecrire(document, changement), redessiner(), signaler(), min, bureau }
  function jour(o) {
    const types = o.types || TYPES.map(t => t[0]), TY = TYPES.filter(([k]) => types.includes(k)), st = { ch: '', d: auj(), t: TY[0]?.[0] || 'p', m: auj().slice(0, 7), sc: {}, av: {} };
    const nomCh = c => o.chantiers().find(x => x.id === String(c))?.nom || 'Chantier supprimé';
    const duJour = () => o.docs().filter(f => f.d === st.d), ici = () => duJour().filter(f => String(f.ch) === st.ch);
    const moi = () => ({ par: o.par, ch: st.ch, d: st.d }), opt = new Map(); // ce qui vient d'être touché, montré avant la réponse du serveur
    const cleO = (k, d = st.d) => d + '|' + st.ch + '|' + k;
    const ecrire = (f, chg) => o.ecrire(idDoc(f.par, f.ch, f.d), { par: f.par, ch: String(f.ch), mois: f.d.slice(0, 7), le: new Date().toISOString(), j: { [f.d.slice(8, 10)]: chg } });
    const verrou = () => st.d > auj() || (o.min && st.d < o.min());
    // ---------- personnel : deux tableaux du mois, une case par jour, en heures ----------
    const CLA = 'erratel-ptaj:' + o.par; let ajoutes = {}; try { ajoutes = JSON.parse(localStorage.getItem(CLA) || '{}') || {}; } catch { /* stockage bloqué */ } // lignes ajoutées ici, avant leur première heure
    const garderAj = () => { try { localStorage.setItem(CLA, JSON.stringify(ajoutes)); } catch { /* stockage bloqué */ } };
    const jourOk = d => d <= auj() && (!o.min || d >= o.min()), pers1 = s => String(s || '').trim();
    function lireMois() { // R[jour][clé] = { nom, t: heures, docs } ; A[jour][clé] = heures sur les autres chantiers
      const O = o.ouvriers(), ici = {}, ail = {}, R = {}, A = {}; for (const f of o.docs()) if (f.d.startsWith(st.m) && Object.keys(f.p).length) ((String(f.ch) === st.ch ? ici : ail)[f.d] ||= []).push(f);
      for (const d in ici) for (const [k, x] of Object.entries(presences(ici[d], O))) (R[d] ||= {})[k] = { nom: x.nom, t: heures(x), docs: x.docs };
      for (const [c, x] of opt) { const [d, ch, ...z] = c.split('|'), k = z.join('|'); if (ch !== st.ch || !d.startsWith(st.m)) continue; R[d] ||= {}; if (x.t === null) delete R[d][k]; else R[d][k] = { docs: [], ...R[d][k], nom: x.nom, t: x.t }; }
      for (const d in ail) if (R[d]) { A[d] = {}; for (const [k, x] of Object.entries(presences(ail[d], O))) A[d][k] = { t: heures(x), ch: [...new Set(x.docs.map(y => nomCh(y.f.ch)))] }; }
      // qui : affecté à ce chantier, pointé ici ce mois-ci, ajouté à l'instant, ou noté hors liste le mois d'avant
      const L = new Map(), av = plus(st.m + '-01', -1).slice(0, 7), vus = presences(o.docs().filter(f => String(f.ch) === st.ch && f.d.startsWith(st.m)), O), avant = presences(o.docs().filter(f => String(f.ch) === st.ch && f.d.startsWith(av)), O), parNom = new Map(O.map(w => [sansA(w.nom), w]));
      const deListe = w => L.set(w.id, { k: w.id, nom: w.nom, po: pers1(w.poste), cin: w.cin || '', ty: w.ty === 's' ? 's' : 'o' });
      for (const w of O) if (String(w.ch ?? '') === st.ch || vus[w.id]) deListe(w);
      for (const V of [avant, vus]) for (const [k, x] of Object.entries(V)) if (x.hors) L.set(k, { k, nom: x.nom, po: x.po || '', cin: x.cin || '', ty: x.ty === 's' ? 's' : 'o', hors: 1 });
      for (const [k, x] of Object.entries(ajoutes[st.ch] || {})) { const w = O.find(w => w.id === k) || parNom.get(sansA(x.nom)); if (w) { if (!L.has(w.id)) { deListe(w); L.get(w.id).aj = k; } } else if (k.startsWith('x-')) L.set(k, { ...L.get(k), k, nom: x.nom, po: x.po || L.get(k)?.po || '', cin: x.cin || L.get(k)?.cin || '', ty: x.ty === 's' ? 's' : 'o', hors: 1, aj: k }); }
      return { R, A, L: [...L.values()].sort((a, b) => a.nom.localeCompare(b.nom)) }; }
    const casse = t => t === '' || t == null ? '' : t === 0 ? 'ab' : t === HJ ? '' : 'ec'; // seules les journées différentes de 9 h ressortent
    const videsDe = (X, ty, D) => X.L.filter(w => w.ty === ty).flatMap(w => D.filter(d => !X.R[d]?.[w.k]).map(d => ({ k: w.k, nom: w.nom, d, t: HJ })));
    const joursOk = dim => Array.from({ length: nJours(st.m) }, (_, i) => st.m + '-' + String(i + 1).padStart(2, '0')).filter(d => jourOk(d) && !(dim && new Date(d + 'T12:00:00').getDay() === 0));
    // journées qui dépassent 9 h en comptant un autre chantier : 'jour|clé' -> texte
    function doubles(X, ty) { const M = new Map(); for (const w of X.L) if (w.ty === ty) for (const d in X.R) { const x = X.R[d][w.k], y = X.A[d]?.[w.k]; if (x?.t > 0 && y?.t > 0 && x.t + y.t > HJ) M.set(d + '|' + w.k, `${w.nom} le ${Number(d.slice(8))} (${qt(y.t)} h sur ${y.ch.join(', ')})`); } return M; }
    const ditDoubles = M => M.size ? `Plus de 9 h en comptant un autre chantier : ${[...M.values()].slice(0, 5).join(' ; ')}${M.size > 5 ? '…' : ''}` : '';
    function alerter() { const X = lireMois(); for (const s of document.querySelectorAll('.ptg .mx-s')) { const M = doubles(X, s.dataset.mx); s.querySelectorAll('td.j input').forEach(e => e.parentNode.classList.toggle('dbl', M.has(e.dataset.h + '|' + e.closest('tr').dataset.k))); s.parentNode.querySelector('.mx-n').textContent = ditDoubles(M); } } // même pendant la saisie
    function matrice([ty, titre, un], X) { const G = X.L.filter(w => w.ty === ty), J = Array.from({ length: nJours(st.m) }, (_, i) => st.m + '-' + String(i + 1).padStart(2, '0')), a = auj(), dim = d => new Date(d + 'T12:00:00').getDay() === 0, cl = d => (dim(d) ? ' dim' : '') + (d === a ? ' auj' : ''), tot = G.map(w => r2(J.reduce((s, d) => s + (X.R[d]?.[w.k]?.t || 0), 0)));
      const n1 = jourOk(a) && a.startsWith(st.m) ? videsDe(X, ty, [a]).length : 0, nM = videsDe(X, ty, joursOk(true)).length, Z = doubles(X, ty);
      const cellule = (w, d, i) => { const x = X.R[d]?.[w.k], v = x ? qt(x.t) : '', c = 'j' + cl(d) + (x ? ' ' + casse(x.t) : '') + (Z.has(d + '|' + w.k) ? ' dbl' : '');
        return jourOk(d) ? `<td class="${c}"><input data-h="${d}" id="mx-${esc(w.k)}-${i}" value="${v}" inputmode="decimal" maxlength="5" autocomplete="off" enterkeyhint="next" aria-label="${esc(w.nom)}, le ${i + 1}"></td>` : `<td class="${c} no">${v}</td>`; };
      const corps = G.map((w, n) => `<tr data-k="${esc(w.k)}"><th scope="row">${o.fiche ? `<button type="button" data-mf="${esc(w.k)}" title="${esc(w.nom)}">${esc(w.nom)}</button>` : `<b title="${esc(w.nom)}">${esc(w.nom)}</b>`}<small class="pc"><b class="tt">${qt(tot[n])} h</b></small>${o.fiche && w.hors ? '<small class="acc">Pas dans la liste</small>' : ''}${w.aj && !tot[n] && !J.some(d => X.R[d]?.[w.k]) ? `<button type="button" class="mx-r" data-mr="${esc(w.aj)}">Retirer</button>` : ''}</th><td class="po" title="${esc(w.po)}">${esc(w.po)}</td><td class="ci">${esc(w.cin)}</td>${J.map((d, i) => cellule(w, d, i)).join('')}<td class="to"><b>${qt(tot[n])}</b><small>${jrs(tot[n])} j</small></td></tr>`).join('');
      const S = o.ouvriers().filter(w => !X.L.some(y => y.k === w.id)), ouvert = st.aj === ty;
      return `<section class="mx-g"><div class="mx-t"><h3>${titre} <i>${G.length}</i></h3>${G.length ? `<div>${n1 ? `<button type="button" class="btn p" data-m9="${ty}">9 h aujourd’hui (${n1})</button>` : ''}${nM && nM !== n1 ? `<button type="button" class="btn" data-mm="${ty}">Remplir le mois</button>` : ''}</div>` : ''}</div>
        ${G.length ? `<div class="mx-s" data-mx="${ty}"><table class="mx" style="--n:${J.length}"><thead><tr><th class="no0">Nom complet</th><th class="po">Poste</th><th class="ci">CIN</th>${J.map(d => `<th class="j${cl(d)}">${jourOk(d) ? `<button type="button" data-mj="${d}" data-ty="${ty}" title="Mettre 9 h aux cases vides de ce jour" aria-label="Remplir le ${Number(d.slice(8))} à 9 heures">` : '<span>'}<small>${'DLMMJVS'[new Date(d + 'T12:00:00').getDay()]}</small>${Number(d.slice(8))}${jourOk(d) ? '</button>' : '</span>'}</th>`).join('')}<th class="to">Total h</th></tr></thead><tbody>${corps}</tbody>
          <tfoot><tr><th scope="row">Présents</th><td class="po"></td><td class="ci"></td>${J.map(d => `<td class="j${cl(d)}">${G.filter(w => X.R[d]?.[w.k]?.t > 0).length || ''}</td>`).join('')}<td class="to"><b>${qt(tot.reduce((s, x) => s + x, 0))}</b><small>${jrs(tot.reduce((s, x) => s + x, 0))} j</small></td></tr></tfoot></table></div>` : `<p class="mx-v">Aucun ${un} sur ce chantier pour l’instant.</p>`}
        <p class="mx-n acc">${esc(ditDoubles(Z))}</p>
        <div class="pr"><button type="button" class="pr-b" data-ma="${ty}" aria-expanded="${ouvert}"><span>Ajouter un ${un}</span><em aria-hidden="true">${ouvert ? '−' : '+'}</em></button>${!ouvert ? '' : `<div class="pr-c"><div class="mx-f">
          <label>Nom complet<input id="mx-nom" data-av="nom" list="mx-ln" maxlength="60" autocomplete="off" enterkeyhint="next" value="${esc(st.av.nom || '')}"></label><label>Poste<input id="mx-po" data-av="po" list="mx-lp" maxlength="60" autocomplete="off" enterkeyhint="next" value="${esc(st.av.po || '')}"></label><label>CIN<input id="mx-cin" data-av="cin" maxlength="14" autocomplete="off" autocapitalize="characters" enterkeyhint="done" value="${esc(st.av.cin || '')}"></label>
          <button type="button" class="btn p" data-maok="${ty}">Ajouter</button></div><p class="ac-err" id="mx-err" role="alert">${esc(st.err || '')}</p>${liste('mx-ln', S.map(w => w.nom))}${liste('mx-lp', uniques(o.ouvriers().map(w => ({ po: w.poste })), 'po'))}</div>`}</div></section>`; }
    function vuMois() { const X = lireMois(), m = auj().slice(0, 7), mp = plus(m + '-01', -1).slice(0, 7);
      return `<div class="ptg-d ptg-mo${st.m === m ? '' : ' av'}"><button type="button" class="btn s" data-pm="-1" aria-label="Mois précédent" ${o.min && st.m <= o.min().slice(0, 7) ? 'disabled' : ''}>‹</button><div class="m"><small>${st.m === m ? 'Ce mois-ci' : st.m === mp ? 'Le mois dernier' : 'Mois passé'}</small><b>${esc(nomMois(st.m))}</b></div><button type="button" class="btn s" data-pm="1" aria-label="Mois suivant" ${st.m >= m ? 'disabled' : ''}>›</button></div>
        ${GROUPES.map(g => matrice(g, X)).join('')}<p class="mx-n">9 = journée normale. Tapez 7, 10 ou 4,5 si la personne a fait moins ou plus, 0 si elle est absente. Une case vide n’est pas comptée. Touchez un jour en haut du tableau pour mettre 9 h aux cases vides de ce jour.</p>`; }
    // après chaque affichage : garder le défilement, sinon montrer aujourd'hui
    function apres() { const R = document.querySelector(o.bureau ? '#main' : '#px'), tel = matchMedia('(max-width:820px)').matches; if (!R) return; // chacun sa page : l'app du bureau tourne aussi sous celle du chef
      for (const s of R.querySelectorAll('.ptg .mx-s')) { const ty = s.dataset.mx, a = s.querySelector('th.auj'), nom = s.querySelector('th').offsetWidth;
        if (tel) s.style.setProperty('--j', (s.clientWidth - nom) / Math.max(5, Math.floor((s.clientWidth - nom) / 50)) + 'px'); // un nombre entier de jours : jamais une colonne coupée
        s.scrollLeft = st.sc[ty] ?? (a ? Math.max(0, a.offsetLeft + a.offsetWidth * (tel ? 1 : 1.5) - s.clientWidth) : 0); s.onscroll = () => { st.sc[ty] = s.scrollLeft; }; }
      const t = R.querySelector('.ptg .pj'); if (t) { t.scrollLeft = st.sc[st.t] || 0; t.onscroll = () => { st.sc[st.t] = t.scrollLeft; }; } }
    const lireCase = s => { const v = s.value.trim(); return v === '' ? null : nb(v); };
    function recompter(T) { let tout = 0; const n = {}; for (const tr of T.tBodies[0].rows) { let s = 0; tr.querySelectorAll('td.j').forEach((c, i) => { const e = c.querySelector('input'), v = (e ? lireCase(e) : nb(c.textContent)) || 0; s += v; if (v > 0) n[i] = (n[i] || 0) + 1; }); s = r2(s); tout += s; tr.querySelector('.tt').textContent = qt(s) + ' h'; const c = tr.querySelector('.to'); c.innerHTML = `<b>${qt(s)}</b><small>${jrs(s)} j</small>`; }
      const f = T.tFoot.rows[0]; f.querySelectorAll('td.j').forEach((c, i) => { c.textContent = n[i] || ''; }); f.querySelector('.to').innerHTML = `<b>${qt(tout)}</b><small>${jrs(tout)} j</small>`; }
    // L = [{ k, nom, d, t }], t en heures, null = effacer. Chaque journée reste dans le document où elle est déjà.
    async function poserH(L) { if (!L.length) return true; const X = lireMois(), jeton = {}, C = [], Doc = new Map(), W = new Map(X.L.map(w => [w.k, w]));
      for (const { k, nom, d, t } of L) { const w = W.get(k), D = (X.R[d]?.[k]?.docs || []).filter(y => o.bureau || y.f.par === o.par), x = t === null ? null : { n: nom, ...enVH(t), ...(k.startsWith('x-') && w ? { ...(w.po ? { po: w.po } : {}), ...(w.cin ? { cin: w.cin } : {}), ty: w.ty } : {}) };
        const c = cleO(k, d); C.push(c); opt.set(c, { nom, t, jeton }); if (t === null && !D.length) continue;
        for (const y of D.length ? D : [{ f: { par: o.par, ch: st.ch, d }, k }]) { const id = idDoc(y.f.par, y.f.ch, d), g = Doc.get(id) || { par: y.f.par, ch: String(y.f.ch), mois: d.slice(0, 7), le: new Date().toISOString(), j: {} }; Doc.set(id, g); ((g.j[d.slice(8, 10)] ||= { p: {} }).p)[y.k] = x || effacer(); } }
      let ok = true; for (const [id, g] of Doc) if (await o.ecrire(id, g) === false) ok = false;
      const oter = () => { for (const c of C) if (opt.get(c)?.jeton === jeton) opt.delete(c); }; if (ok) setTimeout(() => { oter(); o.redessiner(); }, 700); else oter();
      return ok; }
    async function ajouter(ty) { const nom = pers1(st.av.nom).replace(/\s+/g, ' '), po = pers1(st.av.po).replace(/\s+/g, ' ').slice(0, 60), ci = cin(st.av.cin), err = m => { st.err = m; const e = document.querySelector('.ptg #mx-err'); if (e) e.textContent = m; }; if (nom.length < 2) { document.querySelector('.ptg #mx-nom')?.focus(); return err('Écrivez le nom complet.'); }
      const X = lireMois(), w = o.ouvriers().find(w => sansA(w.nom) === sansA(nom)), la = X.L.find(y => w ? y.k === w.id : sansA(y.nom) === sansA(nom)), nomTy = z => z === 's' ? 'Salariés' : 'Ouvriers'; if (la && !(la.hors && !o.creer)) return err(`${la.nom} est déjà dans le tableau « ${nomTy(la.ty)} ».`);
      let dit = ''; const ch = st.ch, noter = (k, x) => { (ajoutes[ch] ||= {})[k] = x; garderAj(); };
      if (w) { noter(w.id, { nom: w.nom }); if ((w.ty === 's' ? 's' : 'o') !== ty) dit = `${w.nom} est dans la liste comme ${w.ty === 's' ? 'salarié' : 'ouvrier'} : sa ligne est dans « ${nomTy(w.ty)} ».`; }
      else if (o.creer) { if (await o.creer({ nom, poste: po, cin: ci, ty, ch }) === false) return err('Pas enregistré : réessayez.'); }
      else noter(la?.k || 'x-' + (sansA(nom).replace(/ /g, '-') || encodeURIComponent(nom)).slice(0, 80), { nom, po, cin: ci, ty });
      st.av = {}; st.err = ''; o.redessiner(true); document.querySelector('.ptg #mx-nom')?.focus(); if (dit) err(dit); }
    function clicMois(d) {
      if (d.pm) { const [y, m] = st.m.split('-').map(Number), n = new Date(Date.UTC(y, m - 1 + Number(d.pm), 1)).toISOString().slice(0, 7); if (n > auj().slice(0, 7) || o.min && n < o.min().slice(0, 7)) return true; st.m = n; st.sc = {}; o.surMois?.(n); o.redessiner(true); return true; }
      if (d.m9 || d.mm || d.mj) { const X = lireMois(), L = d.m9 ? videsDe(X, d.m9, [auj()]) : d.mm ? videsDe(X, d.mm, joursOk(true)) : videsDe(X, d.ty, [d.mj]), D = L.map(x => x.d).sort(); if (!L.length) return true; const n = new Set(L.map(x => x.k)).size, qui = n > 1 ? n + ' personnes' : L[0].nom;
        if (d.mm && !window.confirm(`Mettre 9 h dans les ${L.length} cases vides, pour ${qui}, du ${Number(D[0].slice(8))} au ${Number(D.at(-1).slice(8))} ${nomMois(st.m).toLowerCase()}, sans les dimanches ?`)) return true; if (d.mj && !window.confirm(`Mettre 9 h à ${qui} le ${jourLong(d.mj).toLowerCase()} ?`)) return true;
        const fait = poserH(L); o.redessiner(true); fait.then(ok => { if (!ok) o.redessiner(true); }); return true; }
      if (d.ma) { st.err = ''; st.aj = st.aj === d.ma ? null : d.ma; o.redessiner(true); if (st.aj) document.querySelector('.ptg #mx-nom')?.focus(); return true; } if (d.maok) { ajouter(d.maok); return true; }
      if (d.mr) { delete ajoutes[st.ch]?.[d.mr]; garderAj(); o.redessiner(true); return true; }
      if (d.mf) { const w = lireMois().L.find(w => w.k === d.mf); if (w) o.fiche?.({ ...w, ch: st.ch }); return true; } return false; }
    function entre(e) { if (e.target.dataset?.h) e.target.select(); }
    const liste = (id, L) => `<datalist id="${id}">${L.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;

    // ---------- gasoil et matériaux : on remplit le tableau du jour, chaque ligne complète s'enregistre toute seule ----------
    // br : lignes touchées et pas encore confirmées, gardées sur l'appareil (page fermée, ligne incomplète) : { id, tab, f: { par, ch, d }, v, neuf, ok }
    const CLB = 'erratel-ptbr:' + o.par, br = new Map(), vides = {}, KV = tab => TAB[tab].C.map(c => c[0]);
    try { const lim = o.min ? o.min() : plus(auj(), -60); for (const b of JSON.parse(localStorage.getItem(CLB) || '[]')) if (TAB[b.tab] && b.f?.d >= lim && b.v) br.set(b.id, { ...b, envoi: 0 }); } catch { /* stockage bloqué */ }
    const garder = () => { try { const L = [...br.values()].filter(b => !b.ok); if (L.length) localStorage.setItem(CLB, JSON.stringify(L)); else localStorage.removeItem(CLB); } catch { /* stockage bloqué */ } };
    const enV = (tab, x) => Object.fromEntries(KV(tab).map(k => [k, k === 'q' ? x?.q ? String(x.q).replace('.', ',') : '' : k === 'u' ? x?.u || UNITES[0] : String(x?.[k] ?? '')]));
    const estVide = b => KV(b.tab).every(k => k === 'u' || !String(b.v[k] || '').trim());
    const manque = b => Object.keys(TAB[b.tab].o).filter(k => k === 'q' ? !(nb(b.v.q) > 0) : !String(b.v[k] || '').trim() && !b.sans?.includes(k)); // sans : déjà absent d'une ligne importée
    const propre = b => { const v = {}; for (const [k, , max] of TAB[b.tab].C) v[k] = String(b.v[k] || '').replace(/\s+/g, ' ').trim().slice(0, max || 20); v.q = nb(b.v.q); if (v.im !== undefined) v.im = immat(v.im); return TAB[b.tab].t === 'g' ? { s: TAB[b.tab].s, ...(b.neuf ? { eng: '', cpt: '', fo: '' } : {}), ...v } : { s: 'e', ...v, u: v.u || UNITES[0] }; };
    const ligneDe = id => { for (const t of ['g', 'm']) for (const f of duJour()) if (f[t][id]) return { ...f[t][id], id, f }; return null; };
    const nettoyer = () => { let n = 0; for (const [id, b] of br) if (!b.envoi) { const x = o.docs().find(f => f.d === b.f.d && f[TAB[b.tab].t][id])?.[TAB[b.tab].t][id], y = propre(b); if (x && Object.keys(y).every(k => String(x[k] ?? '') === String(y[k])) || b.ok && Date.now() - b.ok > 6000) { br.delete(id); n++; } } if (n) garder(); };
    const enCours = tab => [...br.values()].filter(b => b.tab === tab && b.f.d === st.d && String(b.f.ch) === st.ch);
    function rang(tab, id, v, b) { const K = TAB[tab].C, q = b && !b.ok ? manque(b) : [], plein = K.some(([k]) => k !== 'u' && v[k]);
      return `<div class="pj-r${plein ? ' plein' : ''}" data-r="${esc(id)}" data-tab="${tab}">${K.map(([k, l, max, cl, li]) => k === 'u' ? `<select data-c="u" id="pj-${esc(id)}-u" class="c-u" aria-label="Unité">${[...new Set([...UNITES, v.u].filter(Boolean))].map(u => `<option ${u === v.u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select>`
        : `<input data-c="${k}" id="pj-${esc(id)}-${k}" class="c-${k}${q.includes(k) ? ' mq' : ''}" maxlength="${max}" value="${esc(v[k])}" placeholder="${l}" aria-label="${l}" autocomplete="off" enterkeyhint="next"${cl ? ` inputmode="${cl}"` : ''}${li ? ` list="ptg-l-${k}"` : ''}${k === 'im' ? ' autocapitalize="characters"' : ''}>`).join('')}<button type="button" class="c-x" data-rx aria-label="Supprimer la ligne">✕</button></div>`; }
    function vide(tab) { const c = cleO(tab), L = (vides[c] ||= []); L.push(nid()); return L.at(-1); }
    function tableau(tab) { const T = TAB[tab], S = entrees(ici(), T.t).filter(x => x.s === T.s).reverse(), dej = new Set(S.map(x => x.id)), B = enCours(tab), N = B.filter(b => !dej.has(b.id)), c = cleO(tab);
      vides[c] = (vides[c] || []).filter(id => !br.has(id) && !dej.has(id)); while (vides[c].length < Math.max(1, 3 - S.length - N.length)) vide(tab);
      return `<div class="pj pj-${tab}"><div class="pj-h">${T.C.map(([k, l]) => `<span class="c-${k}">${l === 'Quantité' ? 'Qté' : l}</span>`).join('')}</div>${S.map(x => { const b = br.get(x.id); return rang(tab, x.id, b ? b.v : enV(tab, x), b); }).join('')}${N.map(b => rang(tab, b.id, b.v, b)).join('')}${vides[c].map(id => rang(tab, id, enV(tab, null))).join('')}</div>`; }
    // ce qui n'est pas encore enregistré, ici ou un autre jour
    const restes = () => [...br.values()].filter(b => !b.ok && !b.envoi && !estVide(b) && types.includes(TAB[b.tab].t));
    function message() { const R = restes(), L = R.filter(b => b.f.d === st.d && String(b.f.ch) === st.ch && TAB[b.tab].t === st.t), ge = L.filter(b => b.tab === 'ge' && !b.essai), inc = L.filter(b => !ge.includes(b) && manque(b).length), pret = L.length - inc.length - ge.length, A = R.filter(b => !L.includes(b) && (!o.min || b.f.d >= o.min()) && o.chantiers().some(c => c.id === String(b.f.ch))), M = [...new Set(inc.flatMap(b => manque(b).map(k => TAB[b.tab].o[k])))];
      return `${ge.length ? `<p class="ac-note">Gasoil reçu pas encore enregistré${st.re ? ' : touchez « ' + (ligneDe(ge[0].id) ? 'Enregistrer' : 'Ajouter') + ' ».' : '. <button type="button" class="btn s" data-pr>Ouvrir</button>'}</p>` : ''}${inc.length ? `<p class="ac-note">${inc.length > 1 ? inc.length + ' lignes ne sont pas encore enregistrées' : 'Une ligne n’est pas encore enregistrée'} : il manque ${esc(M.join(' et '))}.</p>` : ''}${pret ? `<p class="ac-note">${pret > 1 ? pret + ' lignes n’ont pas pu être enregistrées' : 'Une ligne n’a pas pu être enregistrée'}. <button type="button" class="btn s" data-pre>Réessayer</button></p>` : ''}${A.slice(0, 3).map(b => `<button type="button" class="pj-a" data-pb="${esc(b.id)}">Ligne à finir : ${esc(jourLong(b.f.d))} · ${b.tab === 'm' ? 'Matériaux' : 'Gasoil'}${o.chantiers().length > 1 ? ' · ' + esc(nomCh(b.f.ch)) : ''}</button>`).join('')}`; }
    const signaler = () => { const m = document.querySelector('.ptg .pj-msg'); if (m) m.innerHTML = message(); const T = document.querySelector('.ptg .cx-tot'); if (T && st.t !== 'p') T.innerHTML = total(st.t); o.signaler?.(); };
    // total du jour, avec les lignes enregistrées à l'instant
    function total(t) { const M = new Map(entrees(ici(), t).map(x => [x.id, x])); for (const b of br.values()) if (b.ok && TAB[b.tab].t === t && b.f.d === st.d && String(b.f.ch) === st.ch) M.set(b.id, propre(b));
      const L = [...M.values()], so = s => L.filter(x => x.s === s).reduce((a, x) => a + (Number(x.q) || 0), 0); return t === 'g' ? `<span>Distribué <b>${qt(so('s'))} L</b></span>` : `<span>Livraisons <b>${L.length}</b></span>`; }
    const vuE = t => { const tout = entrees(o.docs(), t);
      return `${tableau(t === 'g' ? 'gs' : 'm')}<div class="cx-tot">${total(t)}</div><p class="pj-n"><span class="tel">Glissez le tableau vers la gauche pour ${t === 'g' ? 'la remarque' : 'le n° de bon, le fournisseur et la remarque'}. </span>Chaque ligne complète s’enregistre toute seule.</p>${t === 'g' ? recu() : ''}${(t === 'g' ? ['eng', 'fo'] : ['mat', 'im', 'fo']).map(k => liste('ptg-l-' + k, uniques(tout, k))).join('')}`; };
    // gasoil reçu : un bouton ; ce qui a été noté et la saisie n'apparaissent qu'une fois ouvert
    const recus = () => { const M = new Map(entrees(ici(), 'g').filter(x => x.s === 'e').reverse().map(x => [x.id, x])); for (const b of enCours('ge')) if (b.ok) M.set(b.id, { ...propre(b), id: b.id }); return [...M.values()]; };
    const idRecu = () => { if (st.ed && (ligneDe(st.ed) || br.has(st.ed))) return st.ed; st.ed = null; const b = enCours('ge').find(b => !b.ok && !estVide(b)), c = cleO('ge'); if (b) return b.id; vides[c] = (vides[c] || []).filter(id => !br.has(id) && !ligneDe(id)); return vides[c][0] || vide('ge'); };
    function recu() { const L = recus(), id = idRecu(), b = br.get(id), x = ligneDe(id), v = b && !b.ok ? b.v : enV('ge', x), mq = b?.essai && !b.ok ? manque(b) : [];
      return `<div class="pr"><button type="button" class="pr-b" data-pr aria-expanded="${!!st.re}"><span>Gasoil reçu par fournisseur</span>${L.length ? `<i>${L.length}</i>` : ''}<em aria-hidden="true">${st.re ? '−' : '+'}</em></button>${!st.re ? '' : `<div class="pr-c">
        ${L.map(y => `<div class="pr-l${y.id === st.ed ? ' on' : ''}"><button type="button" data-pe="${esc(y.id)}" aria-label="Modifier : ${esc(y.fo || 'sans fournisseur')}, ${qt(y.q)} litres"><span><b>${esc(y.fo || 'Fournisseur non noté')}</b>${y.n ? `<small>${esc(y.n)}</small>` : ''}</span><strong>${qt(y.q)} L</strong></button><button type="button" class="c-x" data-prx="${esc(y.id)}" aria-label="Supprimer">✕</button></div>`).join('')}${L.length > 1 ? `<p class="pr-t">Total reçu <b>${qt(L.reduce((a, y) => a + (Number(y.q) || 0), 0))} L</b></p>` : ''}
        <div class="pr-f" data-r="${esc(id)}" data-tab="ge">${TAB.ge.C.map(([k, l, max, cl, li]) => `<label class="f-${k}">${l}<input data-c="${k}" id="pr-${k}" class="${mq.includes(k) ? 'mq' : ''}" maxlength="${max}" value="${esc(v[k])}" ${k === 'n' ? 'placeholder="Facultatif" ' : ''}autocomplete="off" enterkeyhint="${k === 'n' ? 'done' : 'next'}"${cl ? ` inputmode="${cl}"` : ''}${li ? ` list="ptg-l-${k}"` : ''}></label>`).join('')}
          <div class="pr-a">${x ? '<button type="button" class="btn s" data-pra>Annuler</button>' : ''}<button type="button" class="btn p" data-prok>${x ? 'Enregistrer' : 'Ajouter'}</button></div></div></div>`}</div>`; }
    async function validerRecu(id) { const f = document.querySelector('.pr-f'); let b = br.get(id); if (!b && f) b = noter(f); if (!b) return; b.essai = 1; const q = manque(b);
      if (q.length) { garder(); for (const k of q) f?.querySelector(`[data-c=${k}]`)?.classList.add('mq'); f?.querySelector(`[data-c=${q[0]}]`)?.focus(); signaler(); return; }
      const fait = tenter(id); if (st.ed === id) st.ed = null; await fait; o.redessiner(true); }
    // la ligne à l'écran devient un brouillon
    function noter(R) { const id = R.dataset.r, tab = R.dataset.tab; let b = br.get(id);
      if (!b) { const x = ligneDe(id); b = { id, tab, f: x ? { par: x.f.par, ch: String(x.f.ch), d: x.f.d } : moi(), neuf: !x, v: {}, sans: x ? Object.keys(TAB[tab].o).filter(k => k !== 'q' && !x[k]) : [] }; br.set(id, b); }
      for (const e of R.querySelectorAll('[data-c]')) b.v[e.dataset.c] = e.value; b.ok = 0; b.rev = (b.rev || 0) + 1; R.classList.toggle('plein', !estVide(b)); return b; }
    function saisie(e) { if (e.target.dataset?.av) { st.av[e.target.dataset.av] = e.target.value; const m = document.querySelector('.ptg #mx-err'); st.err = ''; if (m) m.textContent = ''; return true; } if (e.target.dataset?.h) { const s = e.target, v = /^\s*a/i.test(s.value) ? '0' : chiffres(s.value); if (v !== s.value) s.value = v; const t = lireCase(s), c = s.parentNode; c.classList.remove('ab', 'ec', 'mq'); if (t !== null && casse(t)) c.classList.add(casse(t)); if (t > 24) c.classList.add('mq'); recompter(s.closest('table')); return true; }
      const s = e.target, R = s.closest?.('[data-r]'); if (!R || !s.dataset.c) return false;
      if (s.inputMode === 'decimal' && !e.isComposing) { const colle = !/^(insert(Composition)?Text|delete)/.test(e.inputType || ''), n = chiffres(s.value, colle); if (n !== s.value) { const c = chiffres(s.value.slice(0, s.selectionStart ?? s.value.length), colle).length; s.value = n; try { s.setSelectionRange(Math.min(c, n.length), Math.min(c, n.length)); } catch { /* sans curseur */ } } }
      noter(R); e.target.classList.remove('mq'); garder();
      if (R.matches('.pj-r') && !R.nextElementSibling) R.insertAdjacentHTML('afterend', rang(R.dataset.tab, vide(R.dataset.tab), enV(R.dataset.tab, null))); return true; } // toujours une ligne vide en bas
    async function tenter(id) { const b = br.get(id); if (!b) return; if (b.neuf && estVide(b)) { br.delete(id); garder(); return; } if (manque(b).length) return; const rev = b.rev; b.envoi = 1; garder();
      const ok = await ecrire(b.f, { [TAB[b.tab].t]: { [id]: propre(b) } }); b.envoi = 0; if (b.rev === rev && ok !== false) { b.ok = Date.now(); b.neuf = false; } garder(); signaler(); o.redessiner(); }
    function quitter(e) { const R = e.target.closest?.('[data-r]'); if (!R || R.contains(e.relatedTarget)) return; const b = br.get(R.dataset.r); if (R.matches('.pj-r') && b && !b.ok && !estVide(b)) for (const k of manque(b)) R.querySelector(`[data-c=${k}]`)?.classList.add('mq'); signaler(); }
    function touche(e) { if (e.target.dataset?.h && ['Enter', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); const c = e.target.parentNode, tr = c.parentNode; let x = null; // comme dans Excel : Entrée descend
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { x = c; do x = e.key === 'ArrowLeft' ? x.previousElementSibling : x.nextElementSibling; while (x && !x.querySelector('input')); } else { const l = e.key === 'ArrowUp' ? tr.previousElementSibling : tr.nextElementSibling; x = l?.cells[c.cellIndex]; }
        const i = x?.querySelector('input'); if (i) i.focus(); else if (e.key === 'Enter') e.target.blur(); return; }
      if (e.key !== 'Enter' || e.isComposing) return; if (e.target.dataset?.av) { e.preventDefault(); const n = { nom: 'mx-po', po: 'mx-cin' }[e.target.dataset.av]; if (n) document.getElementById(n)?.focus(); else ajouter(st.aj); return; } if (!e.target.matches('[data-r] input')) return; e.preventDefault();
      if (e.target.matches('#pr-n')) { validerRecu(e.target.closest('.pr-f').dataset.r); return; } if (e.target.closest('.pr-f')) { document.getElementById(e.target.id === 'pr-fo' ? 'pr-q' : 'pr-n')?.focus(); return; }
      const L = [...e.target.closest('.ptg').querySelectorAll('.pj-r input,.pj-r select')].filter(x => x.offsetParent), n = L[L.indexOf(e.target) + 1]; if (n) n.focus(); else e.target.blur(); }
    function html() { nettoyer(); const C = o.chantiers(), act = C.filter(c => !c.fini || c.id === st.ch); if (!C.some(c => c.id === st.ch) && !o.bureau) st.ch = (act.find(c => c.id === o.dernier?.()) || act[0])?.id || '';
      if (!st.ch) return `<p class="cx-vide">Aucun chantier pour l’instant : ${o.types ? 'le bureau doit d’abord vous en donner un' : 'le bureau doit d’abord en créer un'}.</p>`; const lk = verrou();
      return `<div class="ptg" data-t="${st.t}">${o.bureau ? '' : `<label class="ptg-ch">Chantier<select data-pch>${act.map(c => `<option value="${esc(c.id)}" ${c.id === st.ch ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></label>`}
        ${TY.length < 2 || o.bureau ? '' : `<div class="cx-seg ptg-t">${TY.map(([k, l]) => { const n = k === 'p' ? 0 : entrees(ici(), k).length; return `<button type="button" data-pt="${k}" class="${st.t === k ? 'on' : ''}">${l}${n ? ` <i>${n}</i>` : ''}</button>`; }).join('')}</div>`}
        ${st.t === 'p' ? vuMois() : `<div class="ptg-d${st.d === auj() ? '' : ' av'}"><button type="button" class="btn s" data-pd="-1" aria-label="Jour précédent" ${o.min && st.d <= o.min() ? 'disabled' : ''}>‹</button><label><small>${quand(st.d)}</small><b>${esc(jourLong(st.d))}</b><input type="date" data-pdate value="${st.d}" max="${auj()}" ${o.min ? `min="${o.min()}"` : ''} aria-label="Jour du pointage"></label><button type="button" class="btn s" data-pd="1" aria-label="Jour suivant" ${st.d >= auj() ? 'disabled' : ''}>›</button></div>
        <fieldset ${lk ? 'disabled' : ''}>${vuE(st.t)}</fieldset>`}<div class="pj-msg" role="status">${message()}</div></div>`; }

    function clic(e) { const b = e.target.closest('button'); if (!b || b.disabled) return false; const d = b.dataset;
      if (d.pd) { aller(plus(st.d, Number(d.pd))); return true; } if (d.pt) { st.t = d.pt; st.re = false; st.ed = null; o.redessiner(true); return true; }
      if (st.t === 'p' && clicMois(d)) return true;
      if (d.pr !== undefined) { st.re = !st.re; st.ed = null; o.redessiner(true); return true; } if (d.pe) { st.ed = d.pe; o.redessiner(true); document.getElementById('pr-q')?.focus(); return true; }
      if (d.prok !== undefined) { validerRecu(b.closest('.pr-f').dataset.r); return true; } if (d.pra !== undefined) { const id = b.closest('.pr-f').dataset.r; br.delete(id); garder(); st.ed = null; o.redessiner(true); return true; } if (d.prx) { supprimer(d.prx); return true; }
      if (d.rx !== undefined) { supprimer(b.closest('.pj-r').dataset.r); return true; } if (d.pre !== undefined) { for (const x of restes()) if (!manque(x).length) tenter(x.id); return true; }
      if (d.pb) { const x = br.get(d.pb); if (x) { st.t = TAB[x.tab].t; if (!o.bureau) { st.ch = String(x.f.ch); o.choisi?.(st.ch); aller(x.f.d); } else { st.d = x.f.d; o.surJour?.(x.f.d); if (String(x.f.ch) !== st.ch) location.hash = '#pointage/' + x.f.ch; } if (x.tab === 'ge') st.re = true; o.redessiner(true); } return true; } return false; }
    async function supprimer(id) { const x = ligneDe(id), b = br.get(id); if (!x) { br.delete(id); garder(); o.redessiner(true); return; } if (!window.confirm('Supprimer cette ligne ?')) return; const t = Object.keys(x.f.g).includes(id) ? 'g' : 'm'; br.delete(id); garder();
      if (await ecrire(x.f, { [t]: { [id]: effacer() } }) === false && b) { br.set(id, b); garder(); } o.redessiner(true); }
    function change(e) { const s = e.target, d = s.dataset; if (d.av) return true;
      if (d.h) { const k = s.closest('tr').dataset.k, X = lireMois(), w = X.L.find(w => w.k === k), av = X.R[d.h]?.[k]?.t ?? null; let t = lireCase(s); if (t !== null && !(t >= 0 && t <= 24)) { s.value = av === null ? '' : qt(av); saisie({ target: s }); return true; } if (w && t !== av) poserH([{ k, nom: w.nom, d: d.h, t }]).then(ok => { if (!ok) o.redessiner(true); }); alerter(); return true; }
      if (d.c && s.closest('.pr-f')) { noter(s.closest('.pr-f')); garder(); return true; } if (d.c && s.closest('.pj-r')) { const R = s.closest('.pj-r'), b = noter(R);
        if (d.c === 'u') b.u = 1; else if (d.c === 'mat' && b.neuf && !b.u) { const av = entrees(o.docs(), 'm').find(y => y.u && sansA(y.mat) === sansA(s.value)), u = R.querySelector('[data-c=u]'); if (av && [...u.options].some(z => z.value === av.u)) { u.value = av.u; b.v.u = av.u; } } // même matériau : même unité que la dernière fois
        tenter(b.id); return true; } if (d.pch !== undefined) { st.ch = s.value; st.sc = {}; st.aj = null; st.re = false; st.ed = null; o.choisi?.(st.ch); s.blur(); o.redessiner(true); return true; }
      if (d.pdate !== undefined) { if (s.value) { s.blur(); aller(s.value); } return true; }
      return false; }
    function aller(d) { st.sc = {}; st.re = false; st.ed = null; if (d > auj()) d = auj(); if (o.min && d < o.min()) d = o.min(); st.d = d; o.surJour?.(d); o.redessiner(true); }
    return { st, html, clic, change, saisie, quitter, touche, entre, apres, restes }; }

  // ce que l'administrateur a permis (membres : pt, ptch) ; rien d'écrit = tout, comme avant
  const droits = m => Array.isArray(m.pt) ? TYPES.map(t => t[0]).filter(k => m.pt.includes(k)) : TYPES.map(t => t[0]);
  // ---------- page du chef : un onglet à côté de sa caisse ; ou toute la page pour quelqu'un qui pointe sans tenir de caisse (racine absente) ----------
  function chef(fs, MOI, racine, info) {
    const T = droits(MOI); if (racine && !T.length) return null;
    const P = MOI.personne, D = {}, S = {}; let ok = false, refus = '', attente = 0, page = ''; const el = document.createElement('div'); el.id = 'px'; el.dataset.s = 'pointage'; if (!racine) document.body.dataset.s = 'pointage'; el.hidden = true; document.body.appendChild(el);
    const min = () => { const [y, m] = auj().split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); }; // ce mois-ci et le mois dernier
    const suivre = m => { if (S[m]) return; S[m] = fs.collection('pointages').where('par', '==', P).where('mois', '==', m).onSnapshot({ includeMetadataChanges: true }, s => { ok = true; D[m] = s.docs.map(d => ({ ...d.data(), id: d.id, att: d.metadata.hasPendingWrites })); attente = Object.values(D).flat().filter(f => f.att).length; dessiner(); }, () => { delete S[m]; refus = 'Le pointage n’a pas pu être lu. Vérifiez la connexion puis rechargez la page.'; dessiner(); }); };
    const J = jour({ par: P, min, types: T, docs: () => aplatir(Object.values(D).flat()), ouvriers: () => info()?.ouvriers || [], chantiers: () => (info()?.chantiers || []).filter(c => !Array.isArray(MOI.ptch) || MOI.ptch.includes(String(c.id))), dernier: () => { try { return localStorage.getItem('erratel-ptch:' + P); } catch { return ''; } }, choisi: c => { try { localStorage.setItem('erratel-ptch:' + P, c); } catch { /* stockage bloqué */ } },
      ecrire: (id, o) => { refus = ''; for (const j of Array.isArray(MOI.pt) ? Object.keys(o.j) : ['']) fs.collection('pointages').doc(id).set(j ? { ...o, j: { [j]: o.j[j] }, dj: j } : o, { merge: true }).catch(e => { refus = e?.code === 'permission-denied' ? 'Le bureau n’a pas pu recevoir ce pointage : appelez-le.' : 'Pointage pas enregistré : réessayez.'; dessiner(true); }); return true; }, redessiner: f => dessiner(f), signaler: () => majEtat() });
    let appui = 0, aFaire = 0; el.addEventListener('pointerdown', () => { appui = Date.now(); }, true); for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { appui = 0; }, true);
    const etat = () => attente ? navigator.onLine ? 'Enregistrement…' : 'Hors connexion : gardé sur cet appareil, envoi dès le retour du réseau' : ok && !J.restes().length ? 'Tout est enregistré' : '';
    const majEtat = () => { const e = el.querySelector('.cx-etat'); if (e) { e.textContent = etat(); e.classList.toggle('att', !!attente && !navigator.onLine); } }; // même pendant qu'on remplit le tableau
    function dessiner(force) { if (el.hidden) return; majEtat(); if (!force && appui && Date.now() - appui < 3000) { clearTimeout(aFaire); aFaire = setTimeout(dessiner, 250); return; } if (!force && el.contains(document.activeElement) && document.activeElement.matches('select,input')) return;
      const h = `<header class="cx-h"><div class="ac-logo"><i></i>ERRATEL</div><button class="btn s" data-compte>${esc((MOI.nom || 'Compte').split(' ')[0])}</button></header>${racine ? onglets('pointage', MOI) : ''}<main class="cx-main"><h1>Pointage${T.length === 1 ? ' · ' + TYPES.find(t => t[0] === T[0])[1] : ''}</h1>${refus ? `<p class="ac-note cx-att">${esc(refus)}</p>` : ''}${!T.length ? '<p class="cx-vide">L’administrateur ne vous a pas encore donné de pointage.</p>' : !ok ? '<p class="ac-mu">Chargement…</p>' : info() ? J.html() : '<p class="ac-mu">En attente des chantiers : ils arrivent dès que le bureau ouvre l’application.</p>'}
        <p class="cx-etat ${attente && !navigator.onLine ? 'att' : ''}" role="status">${etat()}</p></main>`;
      if (h !== page || force) { el.innerHTML = page = h; J.apres(); } }
    el.addEventListener('click', e => { if (e.target.closest('[data-compte]')) window.__ouvrirCompte?.(); else if (!vers(e)) J.clic(e); });
    el.addEventListener('change', e => J.change(e)); el.addEventListener('focusout', e => { J.quitter(e); setTimeout(() => dessiner(), 0); }); el.addEventListener('input', e => J.saisie(e)); el.addEventListener('keydown', e => J.touche(e)); el.addEventListener('focusin', e => J.entre(e));
    for (const ev of ['online', 'offline']) addEventListener(ev, () => dessiner());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { mois(); dessiner(); } });
    const mois = () => { suivre(auj().slice(0, 7)); suivre(min().slice(0, 7)); };
    const vers = e => { const b = e.target.closest('[data-vue]'); if (!b) return false; const pt = b.dataset.vue === 'pointage'; el.hidden = !pt; racine.hidden = pt; document.body.dataset.s = pt ? 'pointage' : 'especes'; history.replaceState(null, '', pt ? '#pointage' : '#'); if (pt) { mois(); dessiner(true); } window.scrollTo(0, 0); return true; };
    if (!racine) { el.hidden = false; mois(); } else racine.addEventListener('click', vers); if (racine && location.hash.startsWith('#pointage')) { el.hidden = false; racine.hidden = true; document.body.dataset.s = 'pointage'; mois(); }
    const av = window.__attente; window.__attente = () => (av?.() || 0) + attente;
    addEventListener('beforeunload', e => { if (attente && window.__sansCache) e.preventDefault(); }); // sinon les écritures en attente sont gardées par l'appareil
    dessiner(true); return { maj: () => dessiner() }; }
  const onglets = (v, moi) => !droits(moi).length ? '' : `<nav class="cx-ong">${[['caisse', 'Caisse'], ['pointage', 'Pointage']].map(([k, l]) => `<button type="button" data-vue="${k}" class="${k === v ? 'on' : ''}">${l}</button>`).join('')}</nav>`;
  return { HJ, heures, enVH, cin, GROUPES, nb, chiffres, compteur, jour, chef, onglets, aplatir, presences, entrees, qt, sansA, titreE, detailE, idDoc, plus, jourLong, immat };
})();
// quelqu'un qui pointe sans tenir de caisse (rôle « pointage »)
window.ouvrirPointage = (fs, MOI) => { document.querySelector('.app').style.display = 'none'; let INFO = null; const PT = window.PTG.chef(fs, MOI, null, () => INFO);
  fs.collection('caisses').doc(MOI.personne).onSnapshot(s => { INFO = s.exists ? s.data() : null; PT.maj(); }, () => {}); };
