"use strict";
// =====================================================================
//  Carnet Muscu — suivi des séances, de la progression et des calories
//  Toutes les données restent dans le navigateur (localStorage).
// =====================================================================

const CLE = "carnetMuscu.v1";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 1) => (n == null || isNaN(n) ? "–" : Number(n).toLocaleString("fr-FR", { maximumFractionDigits: d }));
const jourCle = (d = new Date()) => d.toLocaleDateString("sv-SE");
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const num = (v) => { const n = parseFloat(String(v).replace(",", ".")); return isNaN(n) ? null : n; };
const dateFr = (iso, opt = { weekday: "short", day: "numeric", month: "short" }) => new Date(iso).toLocaleDateString("fr-FR", opt);
const norm = (s) => String(s).toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9/.,]+/g, " ").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------
//  Stockage
// ---------------------------------------------------------------------
const DEFAUT = () => ({
  version: 1,
  profil: { sexe: "h", age: 23, taille: 181, poids: 76, activite: 1.375, objectif: 250, ajust: 0, jourPesee: 1, repos: 90, montre: false },
  sante: {},
  exosPerso: [],
  alimentsPerso: [],
  programme: null,
  seances: [],
  enCours: null,
  poids: [],
  repas: {},
});
let db;
function charger() {
  try { db = Object.assign(DEFAUT(), JSON.parse(localStorage.getItem(CLE)) || {}); }
  catch { db = DEFAUT(); }
  if (!db.programme) db.programme = programmeDepuisType(PROGRAMME_DEFAUT);
}
function sauver() {
  try { localStorage.setItem(CLE, JSON.stringify(db)); }
  catch (e) { toast("⚠️ Impossible d'enregistrer : " + e.message); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

function programmeDepuisType(nom) {
  return {
    nom,
    jours: PROGRAMMES_TYPES[nom].map((j) => ({
      id: uid(), nom: j.nom,
      exos: j.exos.map(([n, series, rmin, rmax, note]) => ({ nom: n, series, rmin, rmax, ...(note ? { note } : {}) })),
    })),
  };
}

// ---------------------------------------------------------------------
//  Exercices
// ---------------------------------------------------------------------
function tousExos() {
  const m = new Map();
  EXOS_BASE.forEach(([nom, groupe, materiel]) => m.set(nom, { nom, groupe, materiel }));
  db.exosPerso.forEach((e) => m.set(e.nom, { ...e, perso: true }));
  return [...m.values()];
}
function infoExo(nom) { return tousExos().find((e) => e.nom === nom) || { nom, groupe: "Autre", materiel: "" }; }
const estCardio = (nom) => infoExo(nom).groupe === "Cardio";
const estChrono = (nom) => /gainage|planche|suspension|dead hang/i.test(nom);

function historique(nom) {
  // séances contenant l'exercice, de la plus récente à la plus ancienne
  const res = [];
  for (let i = db.seances.length - 1; i >= 0; i--) {
    const s = db.seances[i];
    const e = s.exos.find((x) => x.nom === nom);
    if (e && e.series.length) res.push({ date: s.date, series: e.series, seance: s });
  }
  return res;
}
const e1rm = (kg, reps) => (kg > 0 && reps > 0 ? kg * (1 + Math.min(reps, 15) / 30) : 0);
function meilleur(series) {
  let b = null;
  series.forEach((s) => { const v = e1rm(s.kg, s.reps); if (!b || v > b.v || (v === b.v && s.reps > b.reps)) b = { ...s, v }; });
  return b;
}
function record(nom, avantDate) {
  let best = 0;
  historique(nom).forEach((h) => { if (!avantDate || h.date < avantDate) { const m = meilleur(h.series); if (m && m.v > best) best = m.v; } });
  return best;
}
function increment(nom, kg) {
  const i = infoExo(nom);
  if (i.materiel === "Haltères" || i.materiel === "Kettlebell") return kg < 10 ? 1 : 2;
  if (GROUPES_JAMBES.includes(i.groupe) && kg >= 40 && i.groupe !== "Mollets") return 5;
  if (["Biceps", "Triceps", "Épaules", "Avant-bras"].includes(i.groupe) && kg < 20) return 1.25;
  return 2.5;
}
const arrondi = (kg) => Math.round(kg * 2) / 2;
const seriesTxt = (series) => series.map((s) => (s.kg ? `${fmt(s.kg)}×${s.reps}` : `${s.reps}`)).join(" · ");

/**
 * Charge et répétitions à viser à la prochaine séance (double progression).
 * - toutes les séries à la charge de travail atteignent le haut de la fourchette → on monte la charge
 * - deux séances de suite sous le bas de la fourchette → on allège de 10 %
 * - sinon même charge, +1 rep par série
 */
function suggestion(nom, rmin = 8, rmax = 12, nbSeries = 3) {
  if (estCardio(nom)) {
    const h = historique(nom)[0];
    return h ? { kg: null, reps: [], msg: `Dernière fois : ${seriesTxt(h.series)} (min). Vise +2 à 5 min ou un niveau de plus.` } : null;
  }
  const h = historique(nom);
  if (!h.length) return { kg: null, reps: Array(nbSeries).fill(rmax), msg: `Première fois : choisis une charge qui te permet ${rmin}–${rmax} reps propres, en gardant 1–2 reps en réserve.`, nouveau: true };
  const der = h[0].series;
  const w = Math.max(...der.map((s) => s.kg || 0));
  const travail = der.filter((s) => (s.kg || 0) === w);
  const minReps = Math.min(...travail.map((s) => s.reps));
  const toutesAuMax = travail.every((s) => s.reps >= rmax);
  const unite = estChrono(nom) ? "s" : "reps";

  if (w === 0) {
    if (toutesAuMax) return { kg: 0, reps: Array(nbSeries).fill(rmax + 2), msg: `Toutes tes séries au max (${rmax}) : ajoute 2,5–5 kg de lest, ou vise ${rmax + 2} ${unite}.`, monte: true };
    return { kg: 0, reps: travail.map((s) => Math.min(s.reps + 1, rmax)).concat(Array(Math.max(0, nbSeries - travail.length)).fill(minReps)).slice(0, nbSeries), msg: `Vise +1 ${unite === "s" ? "à 5 s" : "rep"} par série.` };
  }
  if (toutesAuMax) {
    const nk = arrondi(w + increment(nom, w));
    return { kg: nk, reps: Array(nbSeries).fill(rmin), msg: `Bravo, ${travail.length}×${rmax}+ à ${fmt(w)} kg réussi : on monte à <b>${fmt(nk)} kg</b> et on repart à ${rmin} reps.`, monte: true };
  }
  if (h[1] && minReps < rmin) {
    const p = h[1].series; const pw = Math.max(...p.map((s) => s.kg || 0));
    const pmin = Math.min(...p.filter((s) => (s.kg || 0) === pw).map((s) => s.reps));
    if (pw >= w && pmin < rmin) {
      const pas = increment(nom, w); const nk = Math.max(pas, Math.round((w * 0.9) / pas) * pas);
      return { kg: nk, reps: Array(nbSeries).fill(rmax), msg: `Deux séances sous ${rmin} reps : petite décharge à <b>${fmt(nk)} kg</b> (−10 %) pour repartir plus fort.`, baisse: true };
    }
  }
  const cibles = [];
  for (let i = 0; i < nbSeries; i++) { const s = travail[i] || travail[travail.length - 1]; cibles.push(Math.min(s.reps + 1, rmax)); }
  return { kg: w, reps: cibles, msg: `Même charge (<b>${fmt(w)} kg</b>), vise +1 rep par série : ${cibles.join(" / ")}.` };
}
function objectifTxt(sg, nom) {
  if (!sg) return "";
  if (estCardio(nom) || sg.kg == null) return sg.msg;
  const reps = sg.reps.length ? (new Set(sg.reps).size === 1 ? `${sg.reps.length}×${sg.reps[0]}` : sg.reps.join("/")) : "";
  return `🎯 <b>${reps}${sg.kg ? " @ " + fmt(sg.kg) + " kg" : ""}</b><br><span class="small">${sg.msg}</span>`;
}

// ---------------------------------------------------------------------
//  Calories
// ---------------------------------------------------------------------
function poidsActuel() {
  const p = [...db.poids].sort((a, b) => a.date.localeCompare(b.date));
  return p.length ? p[p.length - 1].kg : db.profil.poids;
}
function metabolisme() {
  const p = db.profil, kg = poidsActuel();
  const bmr = 10 * kg + 6.25 * p.taille - 5 * p.age + (p.sexe === "f" ? -161 : 5);
  return Math.round(bmr);
}
function sportDuJour(cle) {
  return db.seances.filter((s) => s.date.slice(0, 10) === cle).reduce((t, s) => t + (s.kcal || 0), 0);
}
function depenseJour(cle) {
  // estimation par formule, ou données Santé de l'iPhone si disponibles
  const estim = metabolisme() * db.profil.activite + sportDuJour(cle);
  const sa = (db.sante || {})[cle];
  if (sa && sa.actif != null) {
    let reel = (sa.repos || metabolisme()) + sa.actif + (db.profil.montre ? 0 : sportDuJour(cle));
    // en cours de journée l'énergie active n'est pas encore complète : on garde le maximum
    if (cle === jourCle()) reel = Math.max(reel, estim);
    return { kcal: Math.round(reel), source: "sante" };
  }
  return { kcal: Math.round(estim), source: "estimation" };
}
function cibleJour(cle) {
  return Math.round(depenseJour(cle).kcal + Number(db.profil.objectif || 0) + Number(db.profil.ajust || 0));
}

// --- Coach prise de masse propre --------------------------------------
// Rythme visé : +0,25 à +0,5 % du poids par mois → ≈ 0,05 à 0,1 kg/semaine (intermédiaire),
// jusqu'à 0,2 kg/semaine pour un débutant. Au-delà, l'excédent part surtout en gras.
function tendancePoids(jours = 36) {
  const lim = jourCle(new Date(Date.now() - jours * 864e5));
  const p = db.poids.filter((x) => x.date >= lim).sort((a, b) => a.date.localeCompare(b.date));
  if (p.length < 3) return null;
  const xs = p.map((x) => new Date(x.date + "T12:00").getTime() / (7 * 864e5)), ys = p.map((x) => x.kg);
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  const pente = xs.reduce((t, x, i) => t + (x - mx) * (ys[i] - my), 0) / xs.reduce((t, x) => t + (x - mx) ** 2, 0);
  const etendue = xs[xs.length - 1] - xs[0];
  return etendue >= 2 ? { kgSem: pente, n: p.length } : null;
}
function conseilCoach() {
  const obj = Number(db.profil.objectif || 0);
  const t = tendancePoids();
  const kg = poidsActuel();
  const lim = jourCle(new Date(Date.now() - 7 * 864e5));
  const jr = Object.entries(db.repas).filter(([c, l]) => c >= lim && c < jourCle() && l.length);
  const moyK = jr.length ? jr.reduce((t, [c, l]) => t + l.reduce((u, x) => u + x.kcal, 0), 0) / jr.length : null;
  const moyC = jr.length ? jr.reduce((t, [c]) => t + cibleJour(c), 0) / jr.length : null;
  const moyP = jr.length ? jr.reduce((t, [c, l]) => t + l.reduce((u, x) => u + (x.prot || 0), 0), 0) / jr.length : null;
  const seances7 = db.seances.filter((s) => Date.now() - s.debut < 7 * 864e5).length;
  const lignes = [];
  let action = null;
  if (obj > 0) {
    const bas = kg * 0.0006, haut = kg * 0.0025; // ≈ 0,05 et 0,19 kg/sem pour 76 kg
    if (!t) lignes.push(`⚖️ Pèse-toi une fois par semaine (le ${JOURS[Number(db.profil.jourPesee ?? 1)]}, le matin à jeun). Au bout de 3 pesées, je te dis si ta prise de masse va au bon rythme.`);
    else if (t.kgSem > haut) { lignes.push(`⚠️ Tu prends <b>${fmt(t.kgSem, 2)} kg/semaine</b> : c'est trop rapide pour une prise propre (vise ${fmt(bas, 2)} à ${fmt(haut, 2)}).`); action = -150; }
    else if (t.kgSem < bas) { lignes.push(`📉 Tu prends <b>${fmt(t.kgSem, 2)} kg/semaine</b> : pas assez pour construire du muscle (vise ${fmt(bas, 2)} à ${fmt(haut, 2)}).`); action = 150; }
    else lignes.push(`✅ Rythme idéal : <b>${t.kgSem >= 0 ? "+" : ""}${fmt(t.kgSem, 2)} kg/semaine</b>. On ne touche à rien.`);
  } else if (t) lignes.push(`Tendance du poids : ${t.kgSem >= 0 ? "+" : ""}${fmt(t.kgSem, 2)} kg/semaine.`);
  if (moyK != null) {
    const ecart = moyK - moyC;
    lignes.push(`🍽️ 7 derniers jours : <b>${fmt(moyK, 0)} kcal/j</b> en moyenne pour un objectif de ${fmt(moyC, 0)} (${ecart >= 0 ? "+" : ""}${fmt(ecart, 0)}).${Math.abs(ecart) > 250 ? (ecart < 0 ? " Mange plus régulièrement : sans surplus, pas de prise de muscle." : " Tu dépasses souvent : attention au gras.") : ""}`);
    if (moyP != null) lignes.push(`🥩 Protéines : ${fmt(moyP, 0)} g/j (vise ${Math.round(kg * 1.6)} à ${Math.round(kg * 2.2)} g).`);
  } else lignes.push("🍽️ Note tes repas chaque jour pour que je compare ce que tu manges à ce que tu dépenses.");
  lignes.push(`🏋️ ${seances7} séance${seances7 > 1 ? "s" : ""} ces 7 derniers jours.${seances7 < 3 ? " Pour prendre du muscle, vise au moins 3 séances par semaine." : ""}`);
  return { lignes, action };
}
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
// début de la « semaine de pesée » en cours (dernier jour de pesée passé, aujourd'hui inclus)
function debutSemainePesee() {
  const j = Number(db.profil.jourPesee ?? 1);
  const d = new Date(); d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() - j + 7) % 7));
  return jourCle(d);
}
function carteGlobalePesee() {
  const deb = debutSemainePesee();
  const faite = db.poids.find((p) => p.date >= deb);
  if (faite) return "";
  const j = JOURS[Number(db.profil.jourPesee ?? 1)];
  const auj = deb === jourCle();
  return `<div class="card" style="border-color:var(--acc)"><h3>⚖️ Pesée de la semaine</h3>
    <div class="muted small mb">${auj ? `C'est ${j} : pèse-toi ce matin, à jeun, après être passé aux toilettes, toujours sur la même balance.` : `Pesée prévue le ${j}, pas encore faite cette semaine. Fais-la dès que possible, le matin à jeun.`}</div>
    <div class="row"><input id="poids-val" inputmode="decimal" placeholder="Poids (kg)"><button class="btn" data-a="ajout-poids">Enregistrer</button></div></div>`;
}
function carteCoach() {
  const c = conseilCoach();
  const aj = Number(db.profil.ajust || 0);
  return `<div class="card"><h3>Coach · ${Number(db.profil.objectif) > 0 ? "prise de masse propre" : "suivi"}</h3>
    ${c.lignes.map((l) => `<div class="small" style="margin:6px 0">${l}</div>`).join("")}
    ${c.action ? `<button class="btn sm mt" data-a="ajuster" data-v="${c.action}">${c.action > 0 ? "Ajouter" : "Retirer"} 150 kcal à mon objectif quotidien</button>` : ""}
    ${aj ? `<div class="muted small mt">Ajustement en cours : ${aj > 0 ? "+" : ""}${aj} kcal/j <button class="lien" data-a="ajuster" data-v="0">remettre à 0</button></div>` : ""}
  </div>`;
}

// --- Import des données Santé (Raccourci iPhone) -----------------------
function lireSante(txt) {
  // accepte « actif=520&repos=1750&pas=9000&poids=76,2 » (URL, presse-papier…)
  let dec = String(txt); try { dec = decodeURIComponent(dec); } catch {}
  const propre = dec.replace(/[\s\u00a0\u202f]/g, "");
  const o = {};
  propre.replace(/[?&;]?(actif|repos|pas|poids|date)=([^&;]+)/gi, (_, k, v) => { o[k.toLowerCase()] = v; });
  const cle = /^\d{4}-\d{2}-\d{2}$/.test(o.date || "") ? o.date : jourCle();
  const e = { actif: num(o.actif), repos: num(o.repos), pas: num(o.pas) };
  const poids = num(o.poids);
  if (e.actif == null && e.repos == null && poids == null) return null;
  db.sante = db.sante || {};
  db.sante[cle] = Object.assign(db.sante[cle] || {}, Object.fromEntries(Object.entries(e).filter(([, v]) => v != null)), { maj: Date.now() });
  if (poids && poids > 25 && poids < 350) { db.poids = db.poids.filter((p) => p.date !== cle); db.poids.push({ date: cle, kg: Math.round(poids * 10) / 10 }); db.profil.poids = poids; }
  sauver();
  return { cle, ...e, poids };
}
function kcalSeance(s) {
  const kg = poidsActuel();
  let cardioMin = 0, cardioKcal = 0;
  s.exos.forEach((e) => { if (estCardio(e.nom)) e.series.forEach((x) => { cardioMin += x.kg || 0; cardioKcal += (MET_CARDIO[e.nom] || 7.5) * kg * ((x.kg || 0) / 60); }); });
  const total = Math.min(180, Math.max(10, (s.fin - s.debut) / 60000));
  const muscuMin = Math.max(0, total - cardioMin);
  return Math.round(5 * kg * (muscuMin / 60) + cardioKcal);
}

// --- Analyse du texte « repas » -----------------------------------------
const STOP = new Set(["de", "du", "des", "la", "le", "les", "l", "d", "un", "une", "au", "aux", "a", "en", "mon", "ma", "mes", "avec", "sans", "et", "pour", "the"]);
const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, demi: 0.5, demie: 0.5, moitie: 0.5 };
const singulier = (t) => t.split(" ").map((w) => (w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w)).join(" ");
let INDEX_ALIM = null;
function indexAliments() {
  const all = [...ALIMENTS_BASE, ...db.alimentsPerso];
  INDEX_ALIM = all.map(([nom, alias, k100, p100, portion, label, g100, l100]) => {
    const m = g100 != null ? { g: g100, l: l100 } : macros100(nom, k100, p100);
    return {
    nom, k100, p100, portion, label, g100: m.g, l100: m.l,
    alias: [nom, ...String(alias).split("|")].map((a) => singulier(norm(a))).filter(Boolean),
  }; });
  // les aliments perso passent en priorité
  INDEX_ALIM.forEach((a, i) => (a.perso = i >= ALIMENTS_BASE.length));
}
function trouveAliment(txt) {
  const t = " " + singulier(txt) + " ";
  let best = null;
  for (const a of INDEX_ALIM) for (const al of a.alias) {
    if (al && t.includes(" " + al + " ")) {
      const sc = al.length + (a.perso ? 100 : 0);
      if (!best || sc > best.sc) best = { a, al, sc };
    }
  }
  if (best) return best;
  // repli : mots en commun
  const mots = t.trim().split(" ").filter((w) => w.length > 2 && !STOP.has(w));
  if (!mots.length) return null;
  for (const a of INDEX_ALIM) for (const al of a.alias) {
    const am = al.split(" ").filter((w) => w.length > 2 && !STOP.has(w));
    if (!am.length) continue;
    const comm = am.filter((w) => mots.some((m) => m === w || (m.length > 4 && w.startsWith(m)) || (w.length > 4 && m.startsWith(w)))).length;
    const sc = comm / am.length;
    if (comm && sc >= 0.5 && (!best || sc > best.sc)) best = { a, al, sc, approx: true };
  }
  return best;
}
// macros d'une quantité donnée (g) d'un aliment de l'index
function macrosItem(a, g) {
  const r = (v) => Math.round((v * g) / 10) / 10;
  return { k100: a.k100, p100: a.p100, g100: a.g100, l100: a.l100, kcal: Math.round((a.k100 * g) / 100), prot: r(a.p100), gl: r(a.g100), li: r(a.l100) };
}
// répartition type d'un plat (20 % protéines, 45 % glucides, 35 % lipides) quand on ne connaît que les kcal
function macrosEstimees(kcal) {
  return { prot: Math.round((kcal * 0.2) / 4), gl: Math.round((kcal * 0.45) / 4), li: Math.round((kcal * 0.35) / 9) };
}
function analyseRepas(texte) {
  if (!INDEX_ALIM) indexAliments();
  const morceaux = texte.split(/[,;\n+]|\bet\b|\bavec\b|\bpuis\b/i).map((s) => s.trim()).filter(Boolean);
  const res = [];
  for (const brut of morceaux) {
    let t = norm(brut);
    // quantité en grammes / ml
    let grammes = null, nb = null, facteur = 1;
    const mg = t.match(/(\d+(?:[.,]\d+)?)\s*(kg|g|gr|grammes?|ml|cl|l)\b/);
    if (mg) {
      const v = parseFloat(mg[1].replace(",", "."));
      grammes = { kg: 1000, g: 1, gr: 1, gramme: 1, grammes: 1, ml: 1, cl: 10, l: 1000 }[mg[2]] * v;
      t = t.replace(mg[0], " ");
    } else {
      const mn = t.match(/(?:^|\s)(\d+(?:[.,]\d+)?|1\/2|1\/4|3\/4)(?:\s*x)?(?=\s|$)/);
      if (mn) { nb = mn[1].includes("/") ? mn[1].split("/")[0] / mn[1].split("/")[1] : parseFloat(mn[1].replace(",", ".")); t = t.replace(mn[0], " "); }
    }
    const hit0 = trouveAliment(t);
    // nombres écrits en toutes lettres et tailles (seulement hors du nom de l'aliment)
    let reste = hit0 ? (" " + singulier(t) + " ").replace(" " + hit0.al + " ", " ") : t;
    reste.split(" ").forEach((w) => {
      if (nb == null && grammes == null && NOMBRES[w] != null) nb = NOMBRES[w];
      if (/^(grand|grande|gros|grosse|xl|maxi|copieu)/.test(w)) facteur = 1.4;
      if (/^(petit|petite|mini)$/.test(w)) facteur = 0.7;
      if (w === "double") facteur = 2;
    });
    if (!hit0) { res.push({ texte: brut, nom: brut, inconnu: true, g: null, kcal: null, prot: null, gl: null, li: null }); continue; }
    const a = hit0.a;
    const g = Math.round(grammes ?? (nb ?? 1) * a.portion * facteur);
    const qte = grammes != null ? `${g} g` : `${nb && nb !== 1 ? fmt(nb) + " × " : ""}${a.label}${facteur !== 1 ? (facteur > 1 ? " (grand)" : " (petit)") : ""} ≈ ${g} g`;
    res.push({ texte: brut, nom: a.nom, g, qte, ...macrosItem(a, g), approx: !!hit0.approx });
    // un deuxième aliment dans le même morceau (« steak frites salade »)
    let reste2 = reste;
    const vus = new Set([a.nom]);
    for (let k = 0; k < 3; k++) {
      const h2 = trouveAliment(reste2);
      if (!h2 || h2.approx || h2.al.length < 3) break;
      const b = h2.a;
      reste2 = (" " + reste2 + " ").replace(" " + h2.al + " ", " ");
      if (vus.has(b.nom)) continue;
      vus.add(b.nom);
      res.push({ texte: h2.al, nom: b.nom, g: b.portion, qte: `${b.label} ≈ ${b.portion} g`, ...macrosItem(b, b.portion) });
    }
  }
  return res;
}
function momentAuto() {
  const h = new Date().getHours();
  return h < 10 ? "Petit-déjeuner" : h < 15 ? "Déjeuner" : h < 18 ? "Collation" : "Dîner";
}
const MOMENTS = ["Petit-déjeuner", "Déjeuner", "Collation", "Dîner"];

// ---------------------------------------------------------------------
//  Interface : navigation
// ---------------------------------------------------------------------
let onglet = "seance";
const etat = { filtreGroupe: null, recherche: "", jourRepas: jourCle(), exoProgres: null };
const TITRES = { seance: "Séance", programme: "Programme", exercices: "Exercices & machines", repas: "Repas & calories", progres: "Progression", reglages: "Réglages" };

function aller(t) {
  onglet = t;
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
  render();
  window.scrollTo(0, 0);
}
function render() {
  $("#titre").textContent = TITRES[onglet];
  const v = $("#vue");
  v.innerHTML = { seance: vueSeance, programme: vueProgramme, exercices: vueExercices, repas: vueRepas, progres: vueProgres, reglages: vueReglages }[onglet]();
  brancherGraphs();
  if (onglet === "exercices") { const i = $("#rech-exo"); if (i && etat.focusRech) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
}
function toast(msg, ms = 2600) {
  const t = $("#toast"); t.innerHTML = msg; t.classList.remove("hidden");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), ms);
}
function ouvrirModal(html) { $("#modal-box").innerHTML = html; $("#modal").classList.remove("hidden"); brancherGraphs(); }
function fermerModal() { $("#modal").classList.add("hidden"); $("#modal-box").innerHTML = ""; modalCb = null; }
let modalCb = null;

// ---------------------------------------------------------------------
//  Vue : Séance
// ---------------------------------------------------------------------
let chronoInt = null;
function prochainJour() {
  const jours = db.programme.jours;
  if (!jours.length) return null;
  const der = [...db.seances].reverse().find((s) => s.jourId);
  if (!der) return jours[0];
  const i = jours.findIndex((j) => j.id === der.jourId);
  return jours[(i + 1) % jours.length] || jours[0];
}
function vueSeance() {
  clearInterval(chronoInt);
  const s = db.enCours;
  if (!s) {
    const pj = prochainJour();
    const derniers = [...db.seances].reverse().slice(0, 12);
    return `
      ${carteGlobalePesee()}
      ${carteCoach()}
      ${pj ? `<div class="card"><div class="muted">Prochaine séance du programme</div>
        <h2 class="mt">${esc(pj.nom)}</h2>
        <div class="muted mb">${pj.exos.map((e) => esc(e.nom)).join(" · ")}</div>
        <button class="btn full" data-a="demarrer" data-id="${pj.id}">▶︎ Démarrer</button></div>` : ""}
      <div class="card"><h3>Autre séance</h3>
        <div class="row wrap">${db.programme.jours.map((j) => `<button class="btn sec sm" data-a="demarrer" data-id="${j.id}">${esc(j.nom)}</button>`).join("")}
        <button class="btn sec sm" data-a="demarrer" data-id="">+ Séance libre</button></div></div>
      <div class="card"><h3>Historique</h3>
        ${derniers.length ? derniers.map((x) => `<div class="repas-item" data-a="voir-seance" data-id="${x.id}">
          <div class="grow"><b>${esc(x.jour || "Séance libre")}</b><div class="muted">${dateFr(x.date)} · ${Math.round((x.fin - x.debut) / 60000)} min · ${x.exos.length} exos${x.records ? ` · <span class="pr">${x.records} record${x.records > 1 ? "s" : ""}</span>` : ""}</div></div>
          <span class="muted">${x.kcal} kcal ›</span></div>`).join("") : `<div class="vide">Aucune séance enregistrée pour l'instant.</div>`}
      </div>`;
  }
  chronoInt = setInterval(() => { const c = $("#chrono"); if (c) c.textContent = duree(Date.now() - s.debut); }, 1000);
  return `
    <div class="card row between"><div><b>${esc(s.jour || "Séance libre")}</b><div class="muted">Commencée à ${new Date(s.debut).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</div></div>
      <div class="chrono" id="chrono">${duree(Date.now() - s.debut)}</div></div>
    ${s.exos.map((e, i) => carteExoSeance(e, i)).join("")}
    <button class="btn sec full mb" data-a="ajout-exo-seance">+ Ajouter un exercice / une machine</button>
    <div class="row"><button class="btn bad grow" data-a="annuler-seance">Abandonner</button>
      <button class="btn ok grow" data-a="terminer">✓ Terminer et enregistrer</button></div>`;
}
const duree = (ms) => { const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`; };
function carteExoSeance(e, i) {
  const h = historique(e.nom)[0];
  const cardio = estCardio(e.nom), chrono = estChrono(e.nom);
  const col1 = cardio ? "min" : "kg", col2 = cardio ? "niveau" : chrono ? "sec" : "reps";
  return `<div class="card exo-card">
    <div class="entete"><div class="grow"><h3>${esc(e.nom)}</h3>
      <div class="muted small">${esc(infoExo(e.nom).groupe)}${cardio ? ` · ${e.rmin} min minimum` : ` · fourchette ${e.rmin}–${e.rmax} ${chrono ? "s" : "reps"}`}</div>${e.note ? `<div class="small" style="color:var(--acc)">${esc(e.note)}</div>` : ""}</div>
      <button class="x" data-a="menu-exo" data-e="${i}" aria-label="Options">⋯</button></div>
    ${h ? `<div class="precedent">Dernière fois (${dateFr(h.date, { day: "numeric", month: "short" })}) : ${seriesTxt(h.series)}</div>` : ""}
    ${e.obj ? `<div class="objectif">${e.obj}</div>` : ""}
    <table class="series"><tr><th></th><th>${col1}</th><th>${col2}</th><th></th></tr>
    ${e.series.map((x, j) => `<tr class="${x.fait ? "fait" : ""}"><td class="num">${j + 1}</td>
      <td><input inputmode="decimal" data-e="${i}" data-s="${j}" data-f="kg" value="${x.kg ?? ""}" placeholder="${cardio ? "min" : "0"}"></td>
      <td><input inputmode="numeric" data-e="${i}" data-s="${j}" data-f="reps" value="${x.reps ?? ""}" placeholder="${x.cible ?? ""}"></td>
      <td class="ok-cell"><button class="check ${x.fait ? "on" : ""}" data-a="fait" data-e="${i}" data-s="${j}">✓</button></td></tr>`).join("")}
    </table>
    <div class="row between mt"><button class="lien" data-a="suppr-serie" data-e="${i}">− série</button><button class="lien" data-a="ajout-serie" data-e="${i}">+ série</button></div>
  </div>`;
}
function exoPourSeance(nom, series = 3, rmin = 8, rmax = 12) {
  if (estCardio(nom)) { series = 1; }
  const sg = suggestion(nom, rmin, rmax, series);
  const h = historique(nom)[0];
  const kgDefaut = sg && sg.kg != null ? sg.kg : h ? h.series[0].kg : "";
  return {
    nom, rmin, rmax, obj: objectifTxt(sg, nom),
    series: Array.from({ length: series }, (_, k) => ({ kg: estCardio(nom) ? "" : kgDefaut === 0 ? "" : kgDefaut, reps: "", cible: sg && sg.reps[k] != null ? sg.reps[k] : "", fait: false })),
  };
}
function demarrer(jourId) {
  const j = db.programme.jours.find((x) => x.id === jourId);
  db.enCours = { id: uid(), debut: Date.now(), jourId: j ? j.id : null, jour: j ? j.nom : "", exos: j ? j.exos.map((e) => ({ ...exoPourSeance(e.nom, e.series, e.rmin, e.rmax), ...(e.note ? { note: e.note } : {}) })) : [] };
  sauver(); render();
  if (!j) choisirExo((nom) => { db.enCours.exos.push(exoPourSeance(nom)); sauver(); render(); });
}
function terminer() {
  const s = db.enCours;
  const exos = s.exos.map((e) => ({
    nom: e.nom, rmin: e.rmin, rmax: e.rmax,
    series: e.series.filter((x) => x.fait || num(x.reps) != null)
      .map((x) => ({ kg: num(x.kg) || 0, reps: num(x.reps) ?? num(x.cible) ?? 0 })).filter((x) => x.reps > 0 || x.kg > 0),
  })).filter((e) => e.series.length);
  if (!exos.length) { if (confirm("Aucune série remplie. Abandonner la séance ?")) { db.enCours = null; sauver(); render(); } return; }
  const fin = Date.now();
  const seance = { id: s.id, date: new Date(s.debut).toISOString(), debut: s.debut, fin, jourId: s.jourId, jour: s.jour, exos };
  let recs = [];
  exos.forEach((e) => { if (estCardio(e.nom)) return; const avant = record(e.nom); const m = meilleur(e.series); if (avant > 0 && m && m.v > avant + 0.01) recs.push(e.nom); });
  seance.records = recs.length;
  seance.kcal = kcalSeance(seance);
  db.seances.push(seance);
  db.enCours = null;
  arreterMinuteur();
  sauver(); render();
  ouvrirModal(`<h2>Séance enregistrée 💪</h2>
    <div class="stats mb"><div class="stat"><div class="v">${Math.round((fin - s.debut) / 60000)}</div><div class="l">minutes</div></div>
    <div class="stat"><div class="v">${exos.reduce((t, e) => t + e.series.length, 0)}</div><div class="l">séries</div></div>
    <div class="stat"><div class="v">${seance.kcal}</div><div class="l">kcal dépensées</div></div></div>
    ${recs.length ? `<p class="pr">🏆 Nouveau record : ${recs.map(esc).join(", ")}</p>` : ""}
    <h3>Objectifs pour la prochaine fois</h3>
    ${exos.map((e) => `<div class="repas-item"><div class="grow"><b>${esc(e.nom)}</b><div class="small muted">${objectifTxt(suggestion(e.nom, e.rmin || 8, e.rmax || 12, e.series.length), e.nom)}</div></div></div>`).join("")}
    <button class="btn full mt" data-a="fermer">OK</button>`);
}
function voirSeance(id) {
  const s = db.seances.find((x) => x.id === id); if (!s) return;
  ouvrirModal(`<div class="row between"><h2>${esc(s.jour || "Séance libre")}</h2><button class="x" data-a="fermer">✕</button></div>
    <div class="muted mb">${dateFr(s.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · ${Math.round((s.fin - s.debut) / 60000)} min · ${s.kcal} kcal</div>
    ${s.exos.map((e) => `<div class="repas-item"><div class="grow"><b>${esc(e.nom)}</b><div class="muted">${seriesTxt(e.series)}</div></div></div>`).join("")}
    <button class="btn bad full mt" data-a="suppr-seance" data-id="${s.id}">Supprimer cette séance</button>`);
}

// --- Minuteur de repos ---
let minFin = 0, minInt = null;
function lancerMinuteur(sec = db.profil.repos || 90) {
  minFin = Date.now() + sec * 1000;
  $("#minuteur").classList.remove("hidden");
  clearInterval(minInt); majMinuteur(); minInt = setInterval(majMinuteur, 250);
}
function majMinuteur() {
  const r = Math.max(0, Math.round((minFin - Date.now()) / 1000));
  $("#minuteur-temps").textContent = `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`;
  if (r <= 0) { arreterMinuteur(); bip(); toast("⏱️ Repos terminé, série suivante !"); }
}
function arreterMinuteur() { clearInterval(minInt); $("#minuteur").classList.add("hidden"); }
function bip() {
  try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch {}
  try { const c = new (window.AudioContext || window.webkitAudioContext)(); const o = c.createOscillator(); o.frequency.value = 880; o.connect(c.destination); o.start(); o.stop(c.currentTime + 0.25); } catch {}
}

// ---------------------------------------------------------------------
//  Sélecteur / bibliothèque d'exercices
// ---------------------------------------------------------------------
function listeExosHtml(filtre, groupe, mode) {
  const q = norm(filtre);
  const mots = q.split(" ").filter(Boolean);
  const res = tousExos().filter((e) => (!groupe || e.groupe === groupe) && mots.every((m) => norm(e.nom + " " + e.groupe + " " + e.materiel).includes(m)));
  const faits = new Set(db.seances.flatMap((s) => s.exos.map((e) => e.nom)));
  res.sort((a, b) => (faits.has(b.nom) - faits.has(a.nom)) || a.nom.localeCompare(b.nom, "fr"));
  if (!res.length) return `<div class="vide">Aucun résultat.<br><button class="btn sec sm mt" data-a="creer-exo" data-nom="${esc(filtre)}">Créer « ${esc(filtre || "nouvel exercice")} »</button></div>`;
  return `<ul class="liste-exo">${res.map((e) => `<li data-a="${mode}" data-nom="${esc(e.nom)}"><div class="grow">${faits.has(e.nom) ? "★ " : ""}${esc(e.nom)}<div class="muted small">${esc(e.groupe)}</div></div><span class="tag">${esc(e.materiel)}</span></li>`).join("")}</ul>`;
}
function chipsGroupes(actif, action) {
  return `<div class="chips mb"><button class="chip ${!actif ? "on" : ""}" data-a="${action}" data-g="">Tous</button>${GROUPES.map((g) => `<button class="chip ${actif === g ? "on" : ""}" data-a="${action}" data-g="${g}">${g}</button>`).join("")}</div>`;
}
let pick = { q: "", g: null };
function choisirExo(cb) {
  pick = { q: "", g: null };
  modalCb = cb;
  ouvrirModal(`<div class="row between mb"><h2>Choisir un exercice</h2><button class="x" data-a="fermer">✕</button></div>
    <input id="pick-q" placeholder="Rechercher (ex : presse, poulie, biceps…)" autocomplete="off">
    <div class="mt">${chipsGroupes(null, "pick-g")}</div><div id="pick-liste">${listeExosHtml("", null, "pick")}</div>`);
  const cbSauv = cb; modalCb = cbSauv;
  $("#pick-q").addEventListener("input", (ev) => { pick.q = ev.target.value; $("#pick-liste").innerHTML = listeExosHtml(pick.q, pick.g, "pick"); });
}
function vueExercices() {
  return `<input id="rech-exo" placeholder="🔎 Rechercher une machine, un muscle…" value="${esc(etat.recherche)}" autocomplete="off">
    <div class="mt">${chipsGroupes(etat.filtreGroupe, "filtre-g")}</div>
    <div class="card" id="liste-biblio">${listeExosHtml(etat.recherche, etat.filtreGroupe, "detail-exo")}</div>
    <button class="btn sec full" data-a="creer-exo" data-nom="">+ Créer un exercice personnalisé</button>
    <p class="muted small mt">${tousExos().length} exercices · ★ = déjà pratiqué</p>`;
}
function detailExo(nom) {
  const h = historique(nom);
  const info = infoExo(nom);
  const pts = [...h].reverse().map((x) => { const m = meilleur(x.series); return { x: new Date(x.date).getTime(), y: estCardio(nom) ? Math.max(...x.series.map((s) => s.kg)) : m ? Math.round(m.v * 10) / 10 : Math.max(...x.series.map((s) => s.reps)), label: seriesTxt(x.series) }; });
  const rec = h.length ? Math.max(...pts.map((p) => p.y)) : null;
  const sansCharge = h.length && !estCardio(nom) && h.every((x) => x.series.every((s) => !s.kg));
  const unite = estCardio(nom) ? "min" : sansCharge ? (estChrono(nom) ? "s" : "reps") : "kg";
  const sg = suggestion(nom, 8, 12, 3);
  ouvrirModal(`<div class="row between"><h2>${esc(nom)}</h2><button class="x" data-a="fermer">✕</button></div>
    <div class="muted mb">${esc(info.groupe)} · ${esc(info.materiel)}${info.perso ? " · perso" : ""}</div>
    ${h.length ? `<div class="stats mb"><div class="stat"><div class="v">${h.length}</div><div class="l">séances</div></div>
      <div class="stat"><div class="v">${fmt(rec)}</div><div class="l">${unite === "kg" ? "record (1RM estimé)" : "record " + unite}</div></div>
      <div class="stat"><div class="v">${fmt(Math.max(...h[0].series.map((s) => s.kg || 0)))}</div><div class="l">charge dernière fois</div></div></div>
      ${pts.length > 1 ? graphLigne(pts, { unite, titre: unite === "kg" ? "1RM estimé" : "Meilleure série" }) : ""}
      <div class="objectif">${objectifTxt(sg, nom)}</div>
      <details><summary>Historique détaillé</summary>${h.map((x) => `<div class="repas-item"><span class="muted" style="width:70px">${dateFr(x.date, { day: "numeric", month: "short" })}</span><span class="grow">${seriesTxt(x.series)}</span></div>`).join("")}</details>`
      : `<div class="vide">Pas encore d'historique pour cet exercice.</div>`}
    <div class="row wrap mt">
      ${db.enCours ? `<button class="btn grow" data-a="exo-vers-seance" data-nom="${esc(nom)}">+ Séance en cours</button>` : `<button class="btn grow" data-a="exo-seance-libre" data-nom="${esc(nom)}">▶︎ Démarrer avec</button>`}
      <button class="btn sec grow" data-a="exo-vers-prog" data-nom="${esc(nom)}">+ Programme</button>
      ${info.perso ? `<button class="btn bad sm" data-a="suppr-exo-perso" data-nom="${esc(nom)}">Supprimer</button>` : ""}
    </div>`);
}
function creerExo(nomInit) {
  ouvrirModal(`<h2>Nouvel exercice</h2>
    <label class="lbl">Nom</label><input id="ne-nom" value="${esc(nomInit)}">
    <label class="lbl">Groupe musculaire</label><select id="ne-g">${GROUPES.map((g) => `<option>${g}</option>`).join("")}</select>
    <label class="lbl">Matériel</label><select id="ne-m">${["Machine", "Poulie", "Barre", "Haltères", "Smith", "Poids du corps", "Kettlebell", "Cardio", "Accessoire"].map((g) => `<option>${g}</option>`).join("")}</select>
    <div class="row mt"><button class="btn sec grow" data-a="fermer">Annuler</button><button class="btn grow" data-a="valider-exo">Créer</button></div>`);
}

// ---------------------------------------------------------------------
//  Vue : Programme
// ---------------------------------------------------------------------
function vueProgramme() {
  const p = db.programme;
  return `<div class="card"><div class="row between"><div><div class="muted">Programme actuel</div><h2 class="mt">${esc(p.nom)}</h2></div>
      <button class="btn sec sm" data-a="renommer-prog">Renommer</button></div>
      <button class="btn sec full mt" data-a="types-prog">Charger un programme type</button></div>
    ${p.jours.map((j, ji) => `<div class="card">
      <div class="row between"><h3 class="grow">${esc(j.nom)}</h3>
        <button class="x" data-a="jour-haut" data-j="${ji}">↑</button><button class="x" data-a="renommer-jour" data-j="${ji}">✎</button><button class="x" data-a="suppr-jour" data-j="${ji}">🗑</button></div>
      ${j.exos.map((e, ei) => `<div class="repas-item"><div class="grow">${esc(e.nom)}<div class="muted small">${estCardio(e.nom) ? `${e.rmin}–${e.rmax} min` : `${e.series} séries · ${e.rmin}–${e.rmax} ${estChrono(e.nom) ? "s" : "reps"}`}${e.note ? ` · ${esc(e.note)}` : ""}</div></div>
        <button class="x" data-a="exo-haut" data-j="${ji}" data-e="${ei}">↑</button><button class="x" data-a="edit-exo-prog" data-j="${ji}" data-e="${ei}">✎</button><button class="x" data-a="suppr-exo-prog" data-j="${ji}" data-e="${ei}">✕</button></div>`).join("") || `<div class="muted">Aucun exercice.</div>`}
      <div class="row mt"><button class="btn sec sm grow" data-a="ajout-exo-prog" data-j="${ji}">+ Exercice</button><button class="btn sm grow" data-a="demarrer" data-id="${j.id}">▶︎ Démarrer</button></div>
    </div>`).join("")}
    <button class="btn sec full" data-a="ajout-jour">+ Ajouter une journée</button>
    <p class="muted small mt">La fourchette de reps sert à calculer tes prochaines charges : quand tu atteins le haut de la fourchette sur toutes tes séries, l'appli te propose d'augmenter la charge.</p>`;
}
function editExoProg(ji, ei) {
  const e = db.programme.jours[ji].exos[ei];
  ouvrirModal(`<h2>${esc(e.nom)}</h2>
    <div class="row"><div class="grow"><label class="lbl">Séries</label><input id="ep-s" inputmode="numeric" value="${e.series}"></div>
    <div class="grow"><label class="lbl">Reps min</label><input id="ep-min" inputmode="numeric" value="${e.rmin}"></div>
    <div class="grow"><label class="lbl">Reps max</label><input id="ep-max" inputmode="numeric" value="${e.rmax}"></div></div>
    <div class="row mt"><button class="btn sec grow" data-a="fermer">Annuler</button><button class="btn grow" data-a="valider-exo-prog" data-j="${ji}" data-e="${ei}">OK</button></div>`);
}

// ---------------------------------------------------------------------
//  Vue : Repas
// ---------------------------------------------------------------------
function vueRepas() {
  const cle = etat.jourRepas;
  const items = db.repas[cle] || [];
  const total = items.reduce((t, x) => t + (x.kcal || 0), 0);
  const prot = items.reduce((t, x) => t + (x.prot || 0), 0);
  const glu = items.reduce((t, x) => t + (x.gl || 0), 0), lip = items.reduce((t, x) => t + (x.li || 0), 0);
  const cible = cibleJour(cle), sport = sportDuJour(cle);
  const cibleP = Math.round(poidsActuel() * 1.8);
  const pct = Math.min(100, (total / cible) * 100);
  const reste = cible - total;
  const estAuj = cle === jourCle();
  const frequents = alimentsFrequents();
  return `<div class="row between mb"><button class="btn sec sm" data-a="jour-repas" data-d="-1">‹</button>
      <b>${estAuj ? "Aujourd'hui" : dateFr(cle + "T12:00", { weekday: "long", day: "numeric", month: "long" })}</b>
      <button class="btn sec sm" data-a="jour-repas" data-d="1" ${estAuj ? "disabled style='opacity:.3'" : ""}>›</button></div>
    <div class="card">
      <div class="row between"><div><div class="v" style="font-size:28px;font-weight:800">${fmt(total, 0)} <span class="muted" style="font-size:14px">/ ${fmt(cible, 0)} kcal</span></div>
      <div class="muted">${reste >= 0 ? `Il te reste <b>${fmt(reste, 0)}</b> kcal` : `<span style="color:var(--warn)">${fmt(-reste, 0)} kcal au-dessus</span>`}</div></div></div>
      <div class="barre"><i class="${total > cible ? "trop" : ""}" style="width:${pct}%"></i></div>
      ${(() => { const cL = Math.round(poidsActuel() * 0.9), cG = Math.max(0, Math.round((cible - cibleP * 4 - cL * 9) / 4));
        return `<div class="stats mt">${[["Protéines", prot, cibleP], ["Glucides", glu, cG], ["Lipides", lip, cL]].map(([n, v, c]) => `<div class="stat"><div class="v">${fmt(v, 0)}<span class="muted" style="font-size:12px"> / ${c} g</span></div><div class="l">${n}</div><div class="barre" style="height:6px"><i class="${v > c * 1.15 ? "trop" : ""}" style="width:${Math.min(100, (v / (c || 1)) * 100)}%"></i></div></div>`).join("")}</div>`; })()}
      <div class="row between small muted mt"><span>Prise de masse : ${Math.round(poidsActuel() * 1.8)} g de prot. (1,8 g/kg) · lipides ≈ 0,9 g/kg · glucides = le reste</span><span>Sport : +${sport} kcal</span></div>
      <div class="small muted mt">${(() => { const dj = depenseJour(cle), sa = (db.sante || {})[cle]; return dj.source === "sante" ? `❤️ Dépense depuis Santé : repos ${fmt(sa.repos ?? metabolisme(), 0)} + active ${fmt(sa.actif, 0)} kcal${sa.pas ? ` · ${fmt(sa.pas, 0)} pas` : ""}` : `Dépense estimée (pas de données Santé ce jour)`; })()} · <button class="lien" data-a="coller-sante">Importer Santé</button></div>
    </div>
    <div class="card"><h3>Qu'as-tu mangé ?</h3>
      <textarea id="repas-txt" placeholder="Ex : 2 œufs, 200g riz, blanc de poulet, une pomme&#10;ou : kebab frites et un coca"></textarea>
      <div class="row mt"><select id="repas-moment" style="width:auto">${MOMENTS.map((m) => `<option ${m === momentAuto() ? "selected" : ""}>${m}</option>`).join("")}</select>
      <button class="btn grow" data-a="analyser">Calculer</button></div>
      ${frequents.length ? `<div class="muted small mt">Ajout rapide :</div><div class="chips mt">${frequents.map((f) => `<button class="chip" data-a="rapide" data-t="${esc(f)}">${esc(f)}</button>`).join("")}</div>` : ""}
    </div>
    ${MOMENTS.map((m) => { const l = items.filter((x) => x.moment === m); if (!l.length) return ""; return `<div class="card"><div class="row between"><h3>${m}</h3><span class="muted">${fmt(l.reduce((t, x) => t + x.kcal, 0), 0)} kcal</span></div>
      ${l.map((x) => `<div class="repas-item"><div class="grow">${esc(x.nom)}<div class="muted small">${esc(x.qte || "")} · ${macrosTxt(x)}</div></div><span class="kcal">${x.kcal}</span><button class="x" data-a="suppr-repas" data-id="${x.id}">✕</button></div>`).join("")}</div>`; }).join("")}
    <p class="muted small">Objectif = dépense du jour (données Santé, sinon métabolisme ${metabolisme()} kcal × activité ${db.profil.activite} + séances) ${db.profil.objectif ? (db.profil.objectif > 0 ? "+ " : "− ") + Math.abs(db.profil.objectif) + " kcal (objectif)" : ""}${db.profil.ajust ? ` ${db.profil.ajust > 0 ? "+" : "−"} ${Math.abs(db.profil.ajust)} kcal (ajustement coach)` : ""}. Les valeurs des plats sont des estimations moyennes, modifiables avant validation. Réglages ⚙︎ pour ton profil.</p>`;
}
function alimentsFrequents() {
  const c = {};
  Object.values(db.repas).flat().forEach((x) => { if (x.texte) c[x.texte] = (c[x.texte] || 0) + 1; });
  return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 10).map((x) => x[0]);
}
let brouillon = [];
function ouvrirAnalyse(texte, moment) {
  brouillon = analyseRepas(texte);
  if (!brouillon.length) return toast("Écris au moins un plat ou un aliment.");
  dessinerAnalyse(moment);
}
const macrosTxt = (x) => `P ${fmt(x.prot || 0, 0)} g · G ${fmt(x.gl || 0, 0)} g · L ${fmt(x.li || 0, 0)} g`;
function totalMacros(l) {
  return l.reduce((t, x) => ({ kcal: t.kcal + (num(x.kcal) || 0), prot: t.prot + (num(x.prot) || 0), gl: t.gl + (num(x.gl) || 0), li: t.li + (num(x.li) || 0) }), { kcal: 0, prot: 0, gl: 0, li: 0 });
}
function dessinerAnalyse(moment) {
  const tot = brouillon.reduce((t, x) => t + (x.kcal || 0), 0);
  ouvrirModal(`<div class="row between"><h2>${moment}</h2><button class="x" data-a="fermer">✕</button></div>
    <p class="muted small">Vérifie et ajuste les quantités si besoin.</p>
    ${brouillon.map((x, i) => `<div class="card" style="padding:10px">
      <div class="row between"><b class="${x.inconnu ? "inconnu" : ""}">${x.inconnu ? "❓ " + esc(x.texte) : esc(x.nom)}</b><button class="x" data-a="suppr-brouillon" data-i="${i}">✕</button></div>
      ${x.inconnu ? `<div class="muted small">Plat inconnu : indique au moins ses calories (étiquette, appli du resto…). Laisse les macros vides si tu ne les connais pas, je les estime. Je le retiendrai pour la prochaine fois.</div>
        <div class="row mt"><input data-b="${i}" data-f="kcalLibre" inputmode="numeric" placeholder="kcal"><input data-b="${i}" data-f="protLibre" inputmode="decimal" placeholder="P (g)"><input data-b="${i}" data-f="glLibre" inputmode="decimal" placeholder="G (g)"><input data-b="${i}" data-f="liLibre" inputmode="decimal" placeholder="L (g)"></div>`
      : `<div class="muted small">${x.approx ? "≈ correspondance approximative · " : ""}${esc(x.qte)}</div>
        <div class="row mt"><input data-b="${i}" data-f="g" inputmode="numeric" value="${x.g}" style="width:90px"><span class="muted">g</span><span class="grow"></span><b data-kc="${i}">${x.kcal} kcal</b></div>
        <div class="muted small mt" data-mc="${i}">${macrosTxt(x)}</div>`}
    </div>`).join("")}
    <div class="row between mt"><b>Total</b><b id="tot-brouillon">${tot} kcal</b></div>
    <div class="muted small" id="tot-macros">${macrosTxt(totalMacros(brouillon))}</div>
    <button class="btn full mt" data-a="valider-repas" data-m="${moment}">Ajouter</button>`);
}

// ---------------------------------------------------------------------
//  Vue : Progrès
// ---------------------------------------------------------------------
function vueProgres() {
  const poids = [...db.poids].sort((a, b) => a.date.localeCompare(b.date));
  const ptsPoids = poids.map((p) => ({ x: new Date(p.date + "T12:00").getTime(), y: p.kg, label: `${fmt(p.kg)} kg` }));
  const dernier = poids[poids.length - 1];
  const var30 = (() => { if (poids.length < 2) return null; const lim = new Date(Date.now() - 30 * 864e5).toLocaleDateString("sv-SE"); const ref = poids.find((p) => p.date >= lim) || poids[0]; return dernier.kg - ref.kg; })();
  // stats séances
  const maint = Date.now();
  const sem = db.seances.filter((s) => maint - s.debut < 7 * 864e5).length;
  const mois = db.seances.filter((s) => maint - s.debut < 30 * 864e5).length;
  const exosFaits = [...new Set(db.seances.flatMap((s) => s.exos.filter((e) => !estCardio(e.nom)).map((e) => e.nom)))];
  if (!etat.exoProgres || !exosFaits.includes(etat.exoProgres)) etat.exoProgres = exosFaits[0] || null;
  let graphExo = "";
  if (etat.exoProgres) {
    const h = historique(etat.exoProgres).reverse();
    const sansCharge = h.every((x) => x.series.every((s) => !s.kg));
    const pts = h.map((x) => { const m = meilleur(x.series); return { x: new Date(x.date).getTime(), y: sansCharge ? Math.max(...x.series.map((s) => s.reps)) : Math.round(m.v * 10) / 10, label: seriesTxt(x.series) }; });
    const prem = pts[0], der = pts[pts.length - 1];
    graphExo = `${pts.length > 1 ? graphLigne(pts, { unite: sansCharge ? "reps" : "kg", titre: sansCharge ? "Meilleure série" : "1RM estimé" }) : `<div class="muted mt">Fais cet exercice au moins deux fois pour voir la courbe.</div>`}
      ${pts.length > 1 ? `<div class="muted small">Depuis le ${dateFr(prem.x, { day: "numeric", month: "short" })} : <b style="color:var(--txt)">${der.y >= prem.y ? "+" : ""}${fmt(der.y - prem.y)} ${sansCharge ? "reps" : "kg"}</b> (${prem.y ? fmt(((der.y - prem.y) / prem.y) * 100, 0) : 0} %)</div>` : ""}
      <div class="objectif">${objectifTxt(suggestion(etat.exoProgres, h[h.length - 1]?.seance.exos.find((e) => e.nom === etat.exoProgres)?.rmin || 8, h[h.length - 1]?.seance.exos.find((e) => e.nom === etat.exoProgres)?.rmax || 12, h[h.length - 1]?.series.length || 3), etat.exoProgres)}</div>`;
  }
  // calories 14 jours
  const jours = [];
  for (let i = 13; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5); const c = jourCle(d); const it = db.repas[c] || []; jours.push({ c, d, kcal: it.reduce((t, x) => t + x.kcal, 0), cible: cibleJour(c) }); }
  const joursRemplis = jours.filter((j) => j.kcal > 0);
  const moy = joursRemplis.length ? joursRemplis.reduce((t, j) => t + j.kcal, 0) / joursRemplis.length : 0;
  // volume par semaine (8 semaines)
  const semaines = [];
  const lundi = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime(); };
  for (let i = 7; i >= 0; i--) { const deb = lundi(Date.now()) - i * 7 * 864e5; const l = db.seances.filter((s) => s.debut >= deb && s.debut < deb + 7 * 864e5); semaines.push({ deb, n: l.length, series: l.reduce((t, s) => t + s.exos.reduce((u, e) => u + e.series.length, 0), 0) }); }

  return `<div class="stats mb"><div class="stat"><div class="v">${db.seances.length}</div><div class="l">séances au total</div></div>
      <div class="stat"><div class="v">${sem}</div><div class="l">7 derniers jours</div></div>
      <div class="stat"><div class="v">${mois}</div><div class="l">30 derniers jours</div></div></div>

    <div class="card"><div class="row between"><h2>Poids de corps</h2>${dernier ? `<b>${fmt(dernier.kg)} kg</b>` : ""}</div>
      ${var30 != null ? `<div class="muted small">Sur 30 jours : ${var30 > 0 ? "+" : ""}${fmt(var30)} kg</div>` : ""}
      ${ptsPoids.length > 1 ? graphLigne(ptsPoids, { unite: "kg", titre: "Poids" }) : `<div class="muted mt">Une pesée par semaine (le ${JOURS[Number(db.profil.jourPesee ?? 1)]}, le matin à jeun) suffit pour suivre ta courbe.</div>`}
      <div class="row mt"><input id="poids-val" inputmode="decimal" placeholder="Poids du jour (kg)" value="${poids.find((p) => p.date === jourCle())?.kg ?? ""}"><button class="btn" data-a="ajout-poids">Enregistrer</button></div>
      ${poids.length ? `<details class="mt"><summary>Toutes les pesées</summary>${[...poids].reverse().map((p) => `<div class="repas-item"><span class="grow">${dateFr(p.date + "T12:00")}</span><b>${fmt(p.kg)} kg</b><button class="x" data-a="suppr-poids" data-d="${p.date}">✕</button></div>`).join("")}</details>` : ""}
    </div>

    <div class="card"><h2>Performances</h2>
      ${exosFaits.length ? `<select id="sel-exo-prog">${exosFaits.sort((a, b) => a.localeCompare(b, "fr")).map((n) => `<option ${n === etat.exoProgres ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>${graphExo}`
      : `<div class="muted">Termine ta première séance pour voir ta progression ici.</div>`}
    </div>

    ${exosFaits.length ? `<div class="card"><h2>Records</h2>${exosFaits.map((n) => { const h = historique(n); const sansCharge = h.every((x) => x.series.every((s) => !s.kg)); let best = null, bd = null; h.forEach((x) => x.series.forEach((s) => { const v = sansCharge ? s.reps : e1rm(s.kg, s.reps); if (!best || v > best.v) { best = { ...s, v }; bd = x.date; } })); return { n, best, bd, sansCharge }; }).sort((a, b) => b.bd.localeCompare(a.bd)).slice(0, 12).map((r) => `<div class="repas-item"><div class="grow">${esc(r.n)}<div class="muted small">${dateFr(r.bd, { day: "numeric", month: "short" })}</div></div><b>${r.sansCharge ? r.best.reps + " reps" : `${fmt(r.best.kg)} kg × ${r.best.reps}`}</b></div>`).join("")}</div>` : ""}

    <div class="card"><h2>Séances par semaine</h2>${graphBarres(semaines.map((s) => ({ label: new Date(s.deb).toLocaleDateString("fr-FR", { day: "numeric", month: "numeric" }), y: s.n, info: `${s.n} séance(s) · ${s.series} séries` })), {})}</div>

    <div class="card"><h2>Calories (14 jours)</h2>${joursRemplis.length ? `<div class="muted small">Moyenne des jours renseignés : <b style="color:var(--txt)">${fmt(moy, 0)} kcal</b></div>` : ""}
      ${graphBarres(jours.map((j) => ({ label: j.d.toLocaleDateString("fr-FR", { day: "numeric" }), y: j.kcal, cible: j.cible, info: `${dateFr(j.c + "T12:00")} : ${j.kcal} / ${j.cible} kcal` })), { cible: true })}</div>`;
}

// ---------------------------------------------------------------------
//  Graphiques SVG (une série, survol avec infobulle)
// ---------------------------------------------------------------------
const GRAPHS = {};
function graphLigne(pts, { unite = "", titre = "" } = {}) {
  const id = "g" + uid();
  const W = 340, H = 170, pl = 38, pr = 10, pt = 10, pb = 22;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs); if (x0 === x1) { x0 -= 864e5; x1 += 864e5; }
  let y0 = Math.min(...ys), y1 = Math.max(...ys); const m = (y1 - y0) * 0.15 || Math.max(1, y1 * 0.05); y0 -= m; y1 += m;
  const X = (x) => pl + ((x - x0) / (x1 - x0)) * (W - pl - pr), Y = (y) => pt + (1 - (y - y0) / (y1 - y0)) * (H - pt - pb);
  const ticks = [0, 1, 2, 3].map((i) => y0 + ((y1 - y0) * i) / 3);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
  const dates = [pts[0], pts[pts.length - 1]];
  GRAPHS[id] = { type: "ligne", pts: pts.map((p) => ({ ...p, px: X(p.x), py: Y(p.y), txt: `${dateFr(p.x, { day: "numeric", month: "short" })} · <b>${fmt(p.y)} ${unite}</b>${p.label && !String(p.label).includes(fmt(p.y) + " " + unite) ? "<br>" + esc(p.label) : ""}` })), W, H, pt, pb };
  return `<svg class="graph mt" id="${id}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(titre)}">
    ${ticks.map((t) => `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${Y(t)}" y2="${Y(t)}"/><text class="axe" x="${pl - 6}" y="${Y(t) + 4}" text-anchor="end">${fmt(t, y1 - y0 < 10 ? 1 : 0)}</text>`).join("")}
    ${dates.map((p, i) => `<text class="axe" x="${X(p.x)}" y="${H - 6}" text-anchor="${i ? "end" : "start"}">${dateFr(p.x, { day: "numeric", month: "short" })}</text>`).join("")}
    <path class="ligne" d="${d}"/>
    ${pts.length <= 40 ? pts.map((p) => `<circle class="pt" cx="${X(p.x)}" cy="${Y(p.y)}" r="4"/>`).join("") : ""}
    <line class="cible hidden" id="${id}-x" y1="${pt}" y2="${H - pb}"/>
    <rect class="hit" x="0" y="0" width="${W}" height="${H}"/></svg>`;
}
function graphBarres(barres, { cible = false } = {}) {
  const id = "g" + uid();
  const W = 340, H = 150, pl = 38, pr = 6, pt = 10, pb = 20;
  const max = Math.max(1, ...barres.map((b) => Math.max(b.y, cible ? b.cible || 0 : 0))) * 1.1;
  const bw = (W - pl - pr) / barres.length;
  const Y = (y) => pt + (1 - y / max) * (H - pt - pb);
  const ticks = [0, 0.5, 1].map((f) => (max / 1.1) * f);
  GRAPHS[id] = { type: "barres", barres: barres.map((b, i) => ({ ...b, px: pl + i * bw + bw / 2 })), bw };
  return `<svg class="graph mt" id="${id}" viewBox="0 0 ${W} ${H}" role="img">
    ${ticks.map((t) => `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${Y(t)}" y2="${Y(t)}"/><text class="axe" x="${pl - 6}" y="${Y(t) + 4}" text-anchor="end">${fmt(t, 0)}</text>`).join("")}
    ${barres.map((b, i) => { const x = pl + i * bw + 1, w = Math.max(2, bw - 2), y = Y(b.y), h = H - pb - y;
      return `${b.y > 0 ? `<path class="barre-g ${cible && b.cible && b.y > b.cible ? "trop" : ""}" d="M${x},${H - pb}V${y + Math.min(4, h)}q0,-4 4,-4h${w - 8}q4,0 4,4V${H - pb}Z"/>` : ""}
      ${cible && b.cible ? `<line class="cible" x1="${x}" x2="${x + w}" y1="${Y(b.cible)}" y2="${Y(b.cible)}"/>` : ""}
      ${barres.length <= 8 || i % 2 === 1 ? `<text class="axe" x="${x + w / 2}" y="${H - 5}" text-anchor="middle">${esc(b.label)}</text>` : ""}`; }).join("")}
    <rect class="hit" x="0" y="0" width="${W}" height="${H}"/></svg>
    ${cible ? `<div class="muted small">Pointillés : objectif du jour · orange : au-dessus de l'objectif</div>` : ""}`;
}
function brancherGraphs() {
  $$("svg.graph").forEach((svg) => {
    const g = GRAPHS[svg.id]; if (!g || svg._ok) return; svg._ok = true;
    const tip = $("#tooltip");
    const bouge = (ev) => {
      const r = svg.getBoundingClientRect(); const sx = ((ev.clientX - r.left) / r.width) * 340;
      let txt, px;
      if (g.type === "ligne") {
        const p = g.pts.reduce((a, b) => (Math.abs(b.px - sx) < Math.abs(a.px - sx) ? b : a));
        txt = p.txt; px = p.px;
        const l = $("#" + svg.id + "-x"); l.classList.remove("hidden"); l.setAttribute("x1", p.px); l.setAttribute("x2", p.px);
      } else {
        const b = g.barres.reduce((a, c) => (Math.abs(c.px - sx) < Math.abs(a.px - sx) ? c : a));
        txt = b.info; px = b.px;
      }
      tip.innerHTML = txt; tip.classList.remove("hidden");
      const x = r.left + (px / 340) * r.width;
      tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 6, Math.max(6, x - tip.offsetWidth / 2)) + "px";
      tip.style.top = r.top - tip.offsetHeight - 6 + "px";
    };
    const sort = () => { tip.classList.add("hidden"); const l = $("#" + svg.id + "-x"); l && l.classList.add("hidden"); };
    svg.addEventListener("pointermove", bouge); svg.addEventListener("pointerdown", bouge); svg.addEventListener("pointerleave", sort);
  });
}
window.addEventListener("scroll", () => $("#tooltip").classList.add("hidden"), { passive: true });

// ---------------------------------------------------------------------
//  Vue : Réglages
// ---------------------------------------------------------------------
function vueReglages() {
  const p = db.profil;
  return `<div class="card"><h2>Mon profil</h2>
    <div class="row"><div class="grow"><label class="lbl">Sexe</label><select data-p="sexe"><option value="h" ${p.sexe === "h" ? "selected" : ""}>Homme</option><option value="f" ${p.sexe === "f" ? "selected" : ""}>Femme</option></select></div>
    <div class="grow"><label class="lbl">Âge</label><input data-p="age" inputmode="numeric" value="${p.age}"></div></div>
    <div class="row"><div class="grow"><label class="lbl">Taille (cm)</label><input data-p="taille" inputmode="numeric" value="${p.taille}"></div>
    <div class="grow"><label class="lbl">Poids (kg)</label><input data-p="poids" inputmode="decimal" value="${p.poids}"></div></div>
    <label class="lbl">Activité hors musculation</label><select data-p="activite">
      ${[[1.2, "Sédentaire (bureau, études)"], [1.375, "Légère (marche régulière)"], [1.55, "Active (debout, job physique)"], [1.725, "Très active"]].map(([v, l]) => `<option value="${v}" ${p.activite == v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <label class="lbl">Objectif</label><select data-p="objectif">
      ${[[-500, "Perte de gras (−500 kcal)"], [-300, "Sèche légère (−300 kcal)"], [0, "Maintien"], [250, "Prise de muscle propre (+250 kcal)"], [500, "Prise de masse (+500 kcal)"]].map(([v, l]) => `<option value="${v}" ${p.objectif == v ? "selected" : ""}>${l}</option>`).join("")}</select>
    <label class="lbl"><input type="checkbox" data-p="montre" ${p.montre ? "checked" : ""} style="width:auto"> Je porte une Apple Watch / montre pendant mes séances (ses calories sont déjà dans Santé)</label>
    <label class="lbl">Jour de la pesée hebdomadaire</label><select data-p="jourPesee">${[1, 2, 3, 4, 5, 6, 0].map((v) => `<option value="${v}" ${Number(p.jourPesee ?? 1) === v ? "selected" : ""}>${JOURS[v].charAt(0).toUpperCase() + JOURS[v].slice(1)}</option>`).join("")}</select>
    <label class="lbl">Temps de repos par défaut (secondes)</label><input data-p="repos" inputmode="numeric" value="${p.repos}">
    <p class="muted small">Métabolisme de base : ${metabolisme()} kcal · Besoin hors sport : ${Math.round(metabolisme() * p.activite)} kcal · Objectif sans séance : ${cibleJour("0000-00-00")} kcal</p></div>
    <div class="card"><h2>Données Santé (iPhone)</h2>
      <p class="muted small">Un Raccourci iPhone envoie chaque soir ton énergie active, ton énergie au repos, tes pas et ton poids. Mode d'emploi dans le fichier LISEZMOI du dépôt. Le Raccourci ouvre ce lien (adresse de cette page) :</p>
      <input readonly value="${esc(location.origin + location.pathname)}?actif=…&repos=…&pas=…&poids=…">
      <p class="muted small">${(() => { const k = Object.keys(db.sante || {}).sort().pop(); return k ? `Dernière réception : ${dateFr(k + "T12:00")}` : "Aucune donnée reçue pour l'instant."; })()}</p>
      <button class="btn sec full" data-a="coller-sante">Coller des données Santé (presse-papier)</button></div>
    <div class="card"><h2>Sauvegarde</h2>
      <p class="muted small">Tes données sont enregistrées sur cet appareil, dans ce navigateur. Exporte une sauvegarde de temps en temps (et avant de changer de téléphone) : tu pourras la réimporter n'importe où.</p>
      <div class="row"><button class="btn grow" data-a="exporter">⬇︎ Exporter</button><button class="btn sec grow" data-a="importer">⬆︎ Importer</button></div>
      <input type="file" id="fichier-import" accept="application/json,.json" class="hidden">
      <p class="muted small mt">${db.seances.length} séances · ${db.poids.length} pesées · ${Object.keys(db.repas).length} jours de repas · ${(JSON.stringify(db).length / 1024).toFixed(0)} Ko</p></div>
    <div class="card"><h2>Aliments mémorisés</h2>${db.alimentsPerso.length ? db.alimentsPerso.map((a, i) => `<div class="repas-item"><span class="grow">${esc(a[0])}</span><span class="muted">${Math.round(a[2] * a[4] / 100)} kcal</span><button class="x" data-a="suppr-alim" data-i="${i}">✕</button></div>`).join("") : `<div class="muted">Aucun. Quand un plat est inconnu, tu indiques ses calories et il est retenu ici.</div>`}</div>
    <button class="btn bad full mb" data-a="reset">Effacer toutes les données</button>
    <button class="btn sec full" data-a="retour">← Retour</button>`;
}

// ---------------------------------------------------------------------
//  Événements
// ---------------------------------------------------------------------
function trouverAction(t) { return t.closest("[data-a]"); }
document.addEventListener("click", (ev) => {
  if (ev.target.id === "modal") return fermerModal();
  const el = trouverAction(ev.target); if (!el) return;
  const a = el.dataset.a, d = el.dataset;
  const s = db.enCours;
  switch (a) {
    case "fermer": fermerModal(); break;
    case "retour": aller("seance"); break;
    case "demarrer":
      if (db.enCours && !confirm("Une séance est déjà en cours. La remplacer ?")) return;
      fermerModal(); onglet = "seance"; $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === "seance")); demarrer(d.id); break;
    case "fait": {
      const x = s.exos[d.e].series[d.s];
      x.fait = !x.fait;
      if (x.fait && (x.reps === "" || x.reps == null) && x.cible !== "") x.reps = x.cible;
      sauver(); render();
      if (x.fait) lancerMinuteur();
      break; }
    case "ajout-serie": { const e = s.exos[d.e]; const l = e.series[e.series.length - 1] || {}; e.series.push({ kg: l.kg ?? "", reps: "", cible: l.cible ?? "", fait: false }); sauver(); render(); break; }
    case "suppr-serie": { const e = s.exos[d.e]; if (e.series.length > 1) e.series.pop(); sauver(); render(); break; }
    case "ajout-exo-seance": choisirExo((nom) => { s.exos.push(exoPourSeance(nom)); sauver(); render(); setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 50); }); break;
    case "menu-exo": {
      const e = s.exos[d.e];
      ouvrirModal(`<h2>${esc(e.nom)}</h2>
        <div class="row"><div class="grow"><label class="lbl">Reps min</label><input id="me-min" inputmode="numeric" value="${e.rmin}"></div><div class="grow"><label class="lbl">Reps max</label><input id="me-max" inputmode="numeric" value="${e.rmax}"></div></div>
        <button class="btn full mt" data-a="me-ok" data-e="${d.e}">Appliquer la fourchette</button>
        <button class="btn sec full mt" data-a="me-remplacer" data-e="${d.e}">Remplacer par une autre machine</button>
        <button class="btn sec full mt" data-a="me-monter" data-e="${d.e}">Monter d'un cran</button>
        <button class="btn sec full mt" data-a="detail-exo" data-nom="${esc(e.nom)}">Voir l'historique</button>
        <button class="btn bad full mt" data-a="me-suppr" data-e="${d.e}">Retirer de la séance</button>`);
      break; }
    case "me-ok": { const e = s.exos[d.e]; e.rmin = num($("#me-min").value) || e.rmin; e.rmax = Math.max(e.rmin, num($("#me-max").value) || e.rmax); const n = exoPourSeance(e.nom, e.series.length, e.rmin, e.rmax); e.obj = n.obj; e.series.forEach((x, k) => (x.cible = n.series[k]?.cible ?? x.cible)); sauver(); fermerModal(); render(); break; }
    case "me-suppr": s.exos.splice(d.e, 1); sauver(); fermerModal(); render(); break;
    case "me-monter": if (d.e > 0) { const [x] = s.exos.splice(d.e, 1); s.exos.splice(d.e - 1, 0, x); } sauver(); fermerModal(); render(); break;
    case "me-remplacer": { const i = +d.e; choisirExo((nom) => { const e = s.exos[i]; s.exos[i] = exoPourSeance(nom, e.series.length, e.rmin, e.rmax); sauver(); render(); }); break; }
    case "annuler-seance": if (confirm("Abandonner cette séance ? Rien ne sera enregistré.")) { db.enCours = null; arreterMinuteur(); sauver(); render(); } break;
    case "terminer": terminer(); break;
    case "voir-seance": voirSeance(d.id); break;
    case "suppr-seance": if (confirm("Supprimer définitivement cette séance ?")) { db.seances = db.seances.filter((x) => x.id !== d.id); sauver(); fermerModal(); render(); } break;

    // sélecteur
    case "pick": { const cb = modalCb; fermerModal(); cb && cb(d.nom); break; }
    case "pick-g": pick.g = d.g || null; $$("#modal-box .chip").forEach((c) => c.classList.toggle("on", (c.dataset.g || null) === pick.g)); $("#pick-liste").innerHTML = listeExosHtml(pick.q, pick.g, "pick"); break;
    case "filtre-g": etat.filtreGroupe = d.g || null; etat.focusRech = false; render(); break;
    case "detail-exo": detailExo(d.nom); break;
    case "creer-exo": { const cb = modalCb; creerExo(d.nom || ""); modalCb = cb; break; }
    case "valider-exo": {
      const nom = $("#ne-nom").value.trim(); if (!nom) return toast("Donne un nom à l'exercice.");
      if (tousExos().some((e) => norm(e.nom) === norm(nom))) return toast("Cet exercice existe déjà.");
      db.exosPerso.push({ nom, groupe: $("#ne-g").value, materiel: $("#ne-m").value }); sauver();
      const cb = modalCb; fermerModal(); if (cb) cb(nom); else render(); toast("Exercice créé ✓"); break; }
    case "suppr-exo-perso": if (confirm("Supprimer cet exercice personnalisé ? (l'historique est conservé)")) { db.exosPerso = db.exosPerso.filter((e) => e.nom !== d.nom); sauver(); fermerModal(); render(); } break;
    case "exo-vers-seance": s.exos.push(exoPourSeance(d.nom)); sauver(); fermerModal(); aller("seance"); toast("Ajouté à la séance ✓"); break;
    case "exo-seance-libre": db.enCours = { id: uid(), debut: Date.now(), jourId: null, jour: "", exos: [exoPourSeance(d.nom)] }; sauver(); fermerModal(); aller("seance"); break;
    case "exo-vers-prog": {
      const nom = d.nom;
      ouvrirModal(`<h2>Ajouter à quelle journée ?</h2>${db.programme.jours.map((j, ji) => `<button class="btn sec full mt" data-a="exo-vers-jour" data-j="${ji}" data-nom="${esc(nom)}">${esc(j.nom)}</button>`).join("")}<button class="btn sec full mt" data-a="fermer">Annuler</button>`);
      break; }
    case "exo-vers-jour": db.programme.jours[d.j].exos.push({ nom: d.nom, series: 3, rmin: estCardio(d.nom) ? 10 : 8, rmax: estCardio(d.nom) ? 30 : 12 }); sauver(); fermerModal(); toast("Ajouté au programme ✓"); break;

    // programme
    case "types-prog":
      ouvrirModal(`<h2>Programmes types</h2><p class="muted small">Remplace ton programme actuel (ton historique de séances est conservé).</p>
        ${Object.keys(PROGRAMMES_TYPES).map((n) => `<button class="btn sec full mt" data-a="charger-type" data-n="${esc(n)}">${esc(n)}<div class="muted small">${PROGRAMMES_TYPES[n].map((j) => j.nom).join(" · ")}</div></button>`).join("")}
        <button class="btn sec full mt" data-a="charger-type" data-n="">Programme vide</button><button class="lien mt" data-a="fermer">Annuler</button>`); break;
    case "charger-type": if (confirm("Remplacer le programme actuel ?")) { db.programme = d.n ? programmeDepuisType(d.n) : { nom: "Mon programme", jours: [] }; sauver(); fermerModal(); render(); } break;
    case "renommer-prog": { const n = prompt("Nom du programme", db.programme.nom); if (n) { db.programme.nom = n; sauver(); render(); } break; }
    case "ajout-jour": { const n = prompt("Nom de la journée (ex : Pecs / Triceps)"); if (n) { db.programme.jours.push({ id: uid(), nom: n, exos: [] }); sauver(); render(); } break; }
    case "renommer-jour": { const j = db.programme.jours[d.j]; const n = prompt("Nom de la journée", j.nom); if (n) { j.nom = n; sauver(); render(); } break; }
    case "suppr-jour": if (confirm("Supprimer cette journée du programme ?")) { db.programme.jours.splice(d.j, 1); sauver(); render(); } break;
    case "jour-haut": if (d.j > 0) { const J = db.programme.jours; [J[d.j - 1], J[d.j]] = [J[d.j], J[d.j - 1]]; sauver(); render(); } break;
    case "exo-haut": if (d.e > 0) { const E = db.programme.jours[d.j].exos; [E[d.e - 1], E[d.e]] = [E[d.e], E[d.e - 1]]; sauver(); render(); } break;
    case "suppr-exo-prog": db.programme.jours[d.j].exos.splice(d.e, 1); sauver(); render(); break;
    case "edit-exo-prog": editExoProg(+d.j, +d.e); break;
    case "valider-exo-prog": { const e = db.programme.jours[d.j].exos[d.e]; e.series = Math.max(1, num($("#ep-s").value) || e.series); e.rmin = num($("#ep-min").value) || e.rmin; e.rmax = Math.max(e.rmin, num($("#ep-max").value) || e.rmax); sauver(); fermerModal(); render(); break; }
    case "ajout-exo-prog": { const ji = +d.j; choisirExo((nom) => { db.programme.jours[ji].exos.push({ nom, series: estCardio(nom) ? 1 : 3, rmin: estCardio(nom) ? 10 : 8, rmax: estCardio(nom) ? 30 : 12 }); sauver(); render(); }); break; }

    // repas
    case "analyser": ouvrirAnalyse($("#repas-txt").value, $("#repas-moment").value); break;
    case "rapide": ouvrirAnalyse(d.t, $("#repas-moment").value); break;
    case "jour-repas": { const x = new Date(etat.jourRepas + "T12:00"); x.setDate(x.getDate() + Number(d.d)); if (jourCle(x) <= jourCle()) { etat.jourRepas = jourCle(x); render(); } break; }
    case "suppr-brouillon": brouillon.splice(d.i, 1); dessinerAnalyse($("[data-a=valider-repas]").dataset.m); break;
    case "valider-repas": {
      const cle = etat.jourRepas;
      db.repas[cle] = db.repas[cle] || [];
      let nouveaux = 0;
      for (const x of brouillon) {
        if (x.inconnu) {
          const k = num(x.kcal); if (k == null) continue;
          const est = macrosEstimees(k);
          const m = { prot: num(x.prot) ?? est.prot, gl: num(x.gl) ?? est.gl, li: num(x.li) ?? est.li };
          const nom = x.texte.charAt(0).toUpperCase() + x.texte.slice(1);
          if (!db.alimentsPerso.some((a) => norm(a[0]) === norm(nom))) { db.alimentsPerso.push([nom, norm(x.texte), k, m.prot, 100, "1 portion", m.gl, m.li]); nouveaux++; }
          db.repas[cle].push({ id: uid(), moment: d.m, texte: x.texte, nom, qte: "1 portion", kcal: Math.round(k), ...m });
        } else db.repas[cle].push({ id: uid(), moment: d.m, texte: x.texte, nom: x.nom, qte: x.qte, kcal: x.kcal, prot: x.prot, gl: x.gl, li: x.li });
      }
      if (nouveaux) INDEX_ALIM = null;
      sauver(); fermerModal(); render(); toast(nouveaux ? `Ajouté ✓ · ${nouveaux} plat(s) mémorisé(s)` : "Ajouté ✓"); break; }
    case "suppr-repas": db.repas[etat.jourRepas] = (db.repas[etat.jourRepas] || []).filter((x) => x.id !== d.id); sauver(); render(); break;

    // progrès
    case "ajout-poids": {
      const v = num($("#poids-val").value); if (!v || v < 25 || v > 350) return toast("Poids invalide.");
      db.poids = db.poids.filter((p) => p.date !== jourCle()); db.poids.push({ date: jourCle(), kg: v }); db.profil.poids = v; sauver(); render(); toast("Poids enregistré ✓"); break; }
    case "suppr-poids": db.poids = db.poids.filter((p) => p.date !== d.d); sauver(); render(); break;

    case "ajuster": db.profil.ajust = Number(d.v) === 0 ? 0 : Number(db.profil.ajust || 0) + Number(d.v); sauver(); render(); toast(`Objectif ajusté : ${db.profil.ajust > 0 ? "+" : ""}${db.profil.ajust} kcal/j`); break;
    case "coller-sante":
      if (!navigator.clipboard || !navigator.clipboard.readText) { const t = prompt("Colle ici le texte copié par le Raccourci"); if (t) { const r = lireSante(t); toast(r ? "Données Santé importées ✓" : "Texte non reconnu"); render(); } break; }
      navigator.clipboard.readText().then((t) => { const r = lireSante(t); toast(r ? "Données Santé importées ✓" : "Le presse-papier ne contient pas de données Santé."); render(); })
        .catch(() => { const t = prompt("Colle ici le texte copié par le Raccourci"); if (t) { lireSante(t); render(); } });
      break;

    // réglages
    case "exporter": {
      const b = new Blob([JSON.stringify(db, null, 1)], { type: "application/json" });
      const u = URL.createObjectURL(b); const l = document.createElement("a"); l.href = u; l.download = `carnet-muscu-${jourCle()}.json`; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 2000); break; }
    case "importer": $("#fichier-import").click(); break;
    case "suppr-alim": db.alimentsPerso.splice(d.i, 1); INDEX_ALIM = null; sauver(); render(); break;
    case "reset": if (confirm("Tout effacer ? Exporte d'abord une sauvegarde si tu veux garder tes données.") && confirm("Vraiment tout effacer ?")) { localStorage.removeItem(CLE); charger(); sauver(); render(); } break;
  }
});
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.dataset.f && t.dataset.e != null && db.enCours) {
    const x = db.enCours.exos[t.dataset.e]?.series[t.dataset.s]; if (x) { x[t.dataset.f] = t.value; sauver(); }
  } else if (t.dataset.b != null) {
    const x = brouillon[t.dataset.b];
    if (t.dataset.f === "g") { x.g = num(t.value) || 0; Object.assign(x, macrosItem(x, x.g)); x.qte = `${x.g} g`; $(`[data-kc="${t.dataset.b}"]`).textContent = x.kcal + " kcal"; $(`[data-mc="${t.dataset.b}"]`).textContent = macrosTxt(x); }
    if (t.dataset.f === "kcalLibre") x.kcal = num(t.value);
    if (t.dataset.f === "protLibre") x.prot = num(t.value);
    if (t.dataset.f === "glLibre") x.gl = num(t.value);
    if (t.dataset.f === "liLibre") x.li = num(t.value);
    $("#tot-brouillon").textContent = brouillon.reduce((s, y) => s + (num(y.kcal) || 0), 0) + " kcal";
    $("#tot-macros").textContent = macrosTxt(totalMacros(brouillon));
  } else if (t.id === "rech-exo") {
    etat.recherche = t.value; $("#liste-biblio").innerHTML = listeExosHtml(etat.recherche, etat.filtreGroupe, "detail-exo");
  } else if (t.dataset.p && t.type !== "checkbox") {
    const k = t.dataset.p; db.profil[k] = k === "sexe" ? t.value : num(t.value) ?? db.profil[k]; sauver();
  }
});
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (t.id === "sel-exo-prog") { etat.exoProgres = t.value; render(); }
  if (t.dataset.p) { const k = t.dataset.p; db.profil[k] = t.type === "checkbox" ? t.checked : k === "sexe" ? t.value : num(t.value) ?? db.profil[k]; sauver(); if (onglet === "reglages") render(); }
  if (t.id === "fichier-import" && t.files[0]) {
    const r = new FileReader();
    r.onload = () => {
      try { const o = JSON.parse(r.result); if (!o.seances || !o.profil) throw new Error("fichier non reconnu");
        if (!confirm(`Importer ${o.seances.length} séances ? Les données actuelles seront remplacées.`)) return;
        db = Object.assign(DEFAUT(), o); INDEX_ALIM = null; sauver(); render(); toast("Sauvegarde importée ✓");
      } catch (e) { toast("Import impossible : " + e.message); }
    };
    r.readAsText(t.files[0]);
  }
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && ev.target.id === "repas-txt" && !ev.shiftKey) { ev.preventDefault(); $("[data-a=analyser]").click(); }
  if (ev.key === "Enter" && ev.target.id === "poids-val") $("[data-a=ajout-poids]").click();
});
$$(".tabs button").forEach((b) => b.addEventListener("click", () => aller(b.dataset.tab)));
$("#btn-reglages").addEventListener("click", () => aller("reglages"));
$("#minuteur-stop").addEventListener("click", arreterMinuteur);
$("#minuteur-plus").addEventListener("click", () => { minFin += 15000; majMinuteur(); });
$("#minuteur-moins").addEventListener("click", () => { minFin -= 15000; majMinuteur(); });

// ---------------------------------------------------------------------
charger();
if (/[?&](actif|repos|poids)=/.test(location.search)) {
  const r = lireSante(location.search);
  history.replaceState(null, "", location.pathname);
  if (r) { onglet = "repas"; setTimeout(() => toast(`❤️ Santé reçue : ${r.actif != null ? fmt(r.actif, 0) + " kcal actives" : ""}${r.poids ? " · " + fmt(r.poids) + " kg" : ""}`), 300); }
}
$$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === onglet));
render();
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
