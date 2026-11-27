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
      const mn = t.match(/^(\d+(?:[.,]\d+)?|1\/2|1\/4|3\/4)(?:\s*x)?(?=\s|$)/) || t.match(/\s(?:x\s*)?(\d+(?:[.,]\d+)?)$/);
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
    const requete = t.replace(/\s+/g, " ").trim();
    if (!hit0) { res.push({ texte: brut, nom: brut, inconnu: true, g: null, kcal: null, prot: null, gl: null, li: null, requete, grammes, nb, web: "auto" }); continue; }
    const a = hit0.a;
    const g = Math.round(grammes ?? (nb ?? 1) * a.portion * facteur);
    const qte = grammes != null ? `${g} g` : `${nb && nb !== 1 ? fmt(nb) + " × " : ""}${a.label}${facteur !== 1 ? (facteur > 1 ? " (grand)" : " (petit)") : ""} ≈ ${g} g`;
    const item = { texte: brut, nom: a.nom, g, qte, ...macrosItem(a, g), approx: !!hit0.approx, requete, grammes, nb };
    res.push(item);
    // un deuxième aliment dans le même morceau (« steak frites salade »)
    // produit de marque ? (mots qui ne sont ni une quantité ni un aliment connu)
    let sansAliments = reste; const trouves = [hit0];
    for (let k = 0; k < 3; k++) { const h = trouveAliment(sansAliments); if (!h || h.approx) break; trouves.push(h); sansAliments = (" " + sansAliments + " ").replace(" " + h.al + " ", " "); }
    const marque = hit0.a.perso ? null : motsMarque(sansAliments);
    if (marque) {
      // l'aliment principal du produit (« pizza » plutôt que « fromage » dans « pizza Buitoni 4 fromages »)
      const princ = trouves.reduce((m, h) => (h.a.portion * h.a.k100 > m.a.portion * m.a.k100 ? h : m));
      if (princ !== hit0) { const g2 = Math.round(grammes ?? (nb ?? 1) * princ.a.portion * facteur); Object.assign(item, { g: g2, qte: grammes != null ? `${g2} g` : `${nb && nb !== 1 ? fmt(nb) + " × " : ""}${princ.a.label} ≈ ${g2} g` }, macrosItem(princ.a, g2)); }
      item.nom = princ.a.nom; item.marque = marque; item.web = "marque"; item.base = princ.a.alias; item.baseAl = princ.al; item.nom = `${item.nom} (${brut})`; continue; } // un seul produit : on cherche sa fiche
    let reste2 = reste;
    const vus = new Set([a.nom]);
    for (let k = 0; k < 3; k++) {
      const h2 = trouveAliment(reste2);
      if (!h2 || h2.approx || h2.al.length < 3) break;
      const b = h2.a;
      reste2 = (" " + reste2 + " ").replace(" " + h2.al + " ", " ");
      if (vus.has(b.nom)) continue;
      vus.add(b.nom);
      reste = reste2;
      res.push({ texte: h2.al, nom: b.nom, g: b.portion, qte: `${b.label} ≈ ${b.portion} g`, ...macrosItem(b, b.portion) });
    }
  }
  return res;
}
const MOTS_NEUTRES = new Set(["assiette", "bol", "portion", "part", "tranche", "verre", "canette", "pot", "poignee", "cuillere", "cuilleree", "c", "s", "cas", "cac", "soupe", "cafe",
  "paquet", "sachet", "barquette", "boite", "bouteille", "tasse", "morceau", "piece", "carre", "grand", "grande", "gros", "grosse", "petit", "petite", "mini", "maxi", "xl", "double",
  "copieux", "copieuse", "maison", "fait", "nature", "classique", "normal", "normale", "moyen", "moyenne", "bien", "cuit", "cuite", "cru", "crue", "chaud", "chaude", "froid", "froide",
  "frais", "fraiche", "demi", "moitie", "entier", "entiere", "plein", "pleine", "dose", "scoop", "kcal", "repas", "midi", "soir", "matin", "encore", "aussi", "peu", "beaucoup", "tout", "toute"]);
function motsMarque(reste) {
  const m = String(reste).split(" ").filter((w) => w.length >= 2 && !STOP.has(w) && !MOTS_NEUTRES.has(w) && NOMBRES[w] == null && !/\d/.test(w));
  return m.length ? m.join(" ") : null;
}

// ---------------------------------------------------------------------
//  Recherche en ligne des fiches nutritionnelles (Open Food Facts)
// ---------------------------------------------------------------------
const OFF_CHAMPS = "code,product_name,product_name_fr,brands,nutriments,serving_quantity,serving_size,quantity";
async function getJSON(url, ms) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
function produitOFF(p) {
  const n = p.nutriments || {};
  let k = n["energy-kcal_100g"]; if (k == null && n.energy_100g != null) k = n.energy_100g / 4.184;
  const nom = (p.product_name_fr || p.product_name || "").trim();
  const marque = [].concat(p.brands || []).join(", ").split(",").map((b) => b.replace(/^[a-z]{2}:/, "").trim()).filter(Boolean)[0] || "";
  if (k == null || !nom || k < 0 || k > 950) return null;
  if (n.proteins_100g == null && n.carbohydrates_100g == null && n.fat_100g == null) return null;
  // fiche incohérente (kcal très loin de 4 × P + 4 × G + 9 × L) : on l'écarte
  const calc = 4 * (n.proteins_100g || 0) + 4 * (n.carbohydrates_100g || 0) + 9 * (n.fat_100g || 0);
  if (calc > k * 1.35 + 25 || k > calc * 1.6 + 40) return null;
  const v = (x) => (x == null || isNaN(x) ? 0 : Math.round(Number(x) * 10) / 10);
  const portion = Number(p.serving_quantity) > 0 && Number(p.serving_quantity) < 2000 ? Math.round(Number(p.serving_quantity)) : null;
  return { nom, marque: marque.charAt(0).toUpperCase() + marque.slice(1), k100: Math.round(k), p100: v(n.proteins_100g), g100: v(n.carbohydrates_100g), l100: v(n.fat_100g),
    portion, portionLabel: p.serving_size || "", code: p.code || "" };
}
const CACHE_WEB = {};
// traductions utiles : beaucoup de fiches de marque sont nommées en anglais (Protein+, bar, drink…)
const SYNONYMES = { proteine: "protein", proteinee: "protein", proteines: "protein", proteinees: "protein", proteinés: "protein", hyperproteine: "protein",
  pate: "pasta", pates: "pasta", barre: "bar", boisson: "drink", chocolat: "chocolate", fromage: "cheese", poulet: "chicken", glace: "ice cream" };
async function chercherOFF(q) {
  try { const d = await getJSON(`https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&page_size=30&fields=${OFF_CHAMPS}`, 10000); return d.hits || []; }
  catch { return null; }
}
async function chercherEnLigne(texte, marque = null, base = [], baseAl = "") {
  const mots = norm(texte).replace(/\d+(?:[.,]\d+)?\s*(g|kg|ml|cl|l)\b/g, " ").split(" ")
    .filter((w) => w.length > 1 && !STOP.has(w) && !MOTS_NEUTRES.has(w) && NOMBRES[w] == null && !/^\d/.test(w));
  if (!mots.length) return [];
  const cle = mots.join(" ") + "|" + (marque || "");
  if (CACHE_WEB[cle]) return CACHE_WEB[cle];
  const trad = (w) => SYNONYMES[w] || SYNONYMES[singulier(w)] || w;
  const traduits = mots.map(trad);
  const mq = marque ? norm(marque).split(" ").map(singulier) : [];
  const estMq = (w) => mq.includes(singulier(w));
  const variantes = [mots.join(" "), traduits.join(" ")];
  // paires de mots (la recherche exige tous les mots) : d'abord celles avec la marque et un mot traduit, ex. « barilla protein »
  const tous = [...new Set(mots.concat(traduits))];
  const paires = [];
  for (let a = 0; a < tous.length; a++) for (let b = a + 1; b < tous.length; b++) {
    const u = tous[a], v = tous[b]; if (trad(u) === trad(v)) continue;
    paires.push({ q: `${u} ${v}`, p: (estMq(u) || estMq(v) ? 2 : 0) + (traduits.includes(u) && !mots.includes(u) ? 0.5 : 0) + (traduits.includes(v) && !mots.includes(v) ? 0.5 : 0) });
  }
  paires.sort((x, y) => y.p - x.p).forEach((x) => variantes.push(x.q));
  mq.forEach((w) => variantes.push(w));
  let bruts = [], horsLigne = true;
  const reponses = await Promise.all([...new Set(variantes)].slice(0, 8).map(chercherOFF));
  reponses.forEach((r) => { if (r) { horsLigne = false; bruts = bruts.concat(r); } });
  if (!bruts.length) { // dernier recours : ancienne recherche, plus lente
    try { const d = await getJSON(`https://fr.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(mots.join(" "))}&search_simple=1&action=process&json=1&page_size=30&fields=${OFF_CHAMPS}`, 15000); bruts = d.products || []; horsLigne = false; } catch {}
  }
  if (horsLigne && !bruts.length) throw new Error("hors ligne");
  // mots qui distinguent le produit (on écarte l'aliment générique déjà reconnu, ex. « pâtes »)
  const baseMots = [...new Set([].concat(base).join(" ").split(" ").filter((w) => w.length > 2).map(singulier))];
  let cles = mots.filter((w) => !baseMots.includes(singulier(w)));
  if (!cles.length) cles = mots;
  const cibles = (w) => [w, trad(w)].filter((x) => x.length >= 2);
  const vus = new Set(); const res = [];
  bruts.forEach((p, i) => {
    const o = produitOFF(p); if (!o) return;
    const k = norm(o.nom + o.marque) + o.k100; if (vus.has(k)) return; vus.add(k);
    const txt = singulier(norm(o.nom + " " + o.marque));
    const touche = cles.filter((w) => cibles(w).some((c) => (" " + txt + " ").includes(" " + singulier(c)) || (c.length > 3 && txt.includes(singulier(c))))).length;
    const alMots = baseAl.split(" ").filter((w) => w.length > 2);
    const alTouche = alMots.filter((w) => [w, trad(w)].some((c) => (" " + txt + " ").includes(" " + singulier(c)))).length;
    o.score = touche / cles.length + (alMots.length ? 0.1 * alTouche / alMots.length : 0) - txt.split(" ").length * 0.005;
    // le produit doit être du même type que l'aliment reconnu (spaghetti ⊂ pâtes, bar ⊂ barre…)
    o.typeOK = !baseMots.length || baseMots.some((w) => [w, trad(w)].some((c) => (" " + txt + " ").includes(" " + singulier(c))));
    o.marqueOK = !mq.length || mq.some((m) => norm(o.marque + " " + o.nom).includes(m));
    o.rang = i; res.push(o);
  });
  res.sort((a, b) => (b.marqueOK + b.typeOK) - (a.marqueOK + a.typeOK) || b.score - a.score || a.rang - b.rang);
  return (CACHE_WEB[cle] = res.slice(0, 8));
}
// applique un produit trouvé en ligne à une ligne du brouillon
function appliquerProduit(x, o) {
  // quantité : poids indiqué > portion de l'aliment reconnu > portion de la fiche > 100 g
  const avant = x.avantWeb || x;
  const sec = /\bcuite?s?\b/i.test(avant.nom || "") && o.k100 > 250;
  let g = x.grammes != null ? Math.round(x.grammes) : null;
  if (g == null) g = !avant.inconnu && avant.g ? Math.round(sec ? avant.g / 2.5 : avant.g) : Math.round((x.nb ?? 1) * (o.portion || 100));
  if (!x.avantWeb) x.avantWeb = { nom: x.nom, k100: x.k100, p100: x.p100, g100: x.g100, l100: x.l100, g: x.g, qte: x.qte, inconnu: x.inconnu };
  Object.assign(x, { nom: o.marque ? `${o.nom} – ${o.marque}` : o.nom, k100: o.k100, p100: o.p100, g100: o.g100, l100: o.l100, g, inconnu: false, approx: false, produit: o });
  x.sec = sec && x.grammes != null;
  x.qte = x.grammes != null ? `${g} g` : sec ? `portion ≈ ${g} g sec (≈ ${Math.round(g * 2.5)} g cuit)` : !avant.inconnu && avant.qte ? avant.qte.replace(/≈ \d+ g/, `≈ ${g} g`) : o.portion ? `${x.nb && x.nb !== 1 ? fmt(x.nb) + " × " : ""}${o.portionLabel || o.portion + " g"} ≈ ${g} g` : `${g} g`;
  Object.assign(x, macrosItem(x, g));
}
function lancerRechercheWeb(i, manuel = false, requete = null) {
  const x = brouillon[i]; if (!x) return;
  x.etatWeb = "cherche"; majCarteBrouillon(i);
  const q = requete || x.texte;
  chercherEnLigne(q, requete ? null : x.marque, requete ? [] : x.base || [], requete ? "" : x.baseAl || "").then((l) => {
    if (brouillon[i] !== x) return;
    x.choix = l; x.etatWeb = l.length ? "ok" : "rien";
    const meilleur = l[0];
    // application automatique : produit qui correspond au texte (et à la marque si on en a détecté une)
    if (meilleur && (manuel || (meilleur.marqueOK && meilleur.typeOK && meilleur.score >= 0.6))) appliquerProduit(x, meilleur);
    else if (l.length) x.voirChoix = true;
    if (manuel) x.voirChoix = l.length > 1;
    majCarteBrouillon(i);
  }).catch(() => { x.etatWeb = "horsligne"; majCarteBrouillon(i); });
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
const TITRES = { seance: "Séance", programme: "Programme", exercices: "Exercices & machines", repas: "Repas & calories", photo: "Photo du repas", progres: "Progression", reglages: "Réglages" };

function aller(t) {
  onglet = t;
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
  render();
  window.scrollTo(0, 0);
}
function render() {
  $("#titre").textContent = TITRES[onglet];
  const v = $("#vue");
  v.innerHTML = { seance: vueSeance, programme: vueProgramme, exercices: vueExercices, repas: vueRepas, photo: vuePhoto, progres: vueProgres, reglages: vueReglages }[onglet]();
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
      <div class="card"><h3>Autre activité</h3>
        <div class="muted small mb">Pilates, yoga, foot, vélo… écris ce que tu as fait, je l'ajoute à tes dépenses du jour.</div>
        <div class="row"><input id="activite-txt" placeholder="Ex : pilates 45 min" autocomplete="off"><button class="btn" data-a="activite">Ajouter</button></div></div>
      <div class="card"><h3>Historique</h3>
        ${derniers.length ? derniers.map((x) => `<div class="repas-item" data-a="voir-seance" data-id="${x.id}">
          <div class="grow"><b>${esc(x.jour || "Séance libre")}</b><div class="muted">${dateFr(x.date)} · ${Math.round((x.fin - x.debut) / 60000)} min · ${x.activite ? "activité" : x.exos.length + " exos"}${x.records ? ` · <span class="pr">${x.records} record${x.records > 1 ? "s" : ""}</span>` : ""}</div></div>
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
    <div class="muted mb">${dateFr(s.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · ${Math.round((s.fin - s.debut) / 60000)} min · ${s.kcal} kcal${s.activite ? " · activité hors musculation" : ""}</div>
    ${s.exos.map((e) => `<div class="repas-item"><div class="grow"><b>${esc(e.nom)}</b><div class="muted">${seriesTxt(e.series)}</div></div></div>`).join("")}
    <button class="btn bad full mt" data-a="suppr-seance" data-id="${s.id}">Supprimer cette séance</button>`);
}

// --- Activités hors musculation (pilates, yoga, sports…) ---
// MET moyens (Compendium des activités physiques)
const ACTIVITES = [
  [/pilates/, "Pilates", 3.5], [/yoga/, "Yoga", 2.8], [/stretch|etirement|mobilite/, "Étirements / mobilité", 2.3],
  [/course|footing|jogging|running|courir/, "Course à pied", 9], [/marche|balade|promenade/, "Marche", 3.5], [/rando/, "Randonnée", 6],
  [/velo|vtt|cyclisme|spinning|biking/, "Vélo", 7], [/natation|nage|piscine/, "Natation", 7], [/foot|futsal|five/, "Football", 7],
  [/basket/, "Basket", 6.5], [/hand/, "Handball", 8], [/rugby/, "Rugby", 8], [/volley/, "Volley", 4], [/tennis(?! de table)/, "Tennis", 7.3],
  [/padel/, "Padel", 6], [/squash/, "Squash", 7.3], [/badminton/, "Badminton", 5.5], [/ping|tennis de table/, "Tennis de table", 4],
  [/boxe|mma|jjb|judo|karate|lutte|combat|kick/, "Sport de combat", 9], [/danse|zumba/, "Danse", 5], [/escalade|bloc|grimpe/, "Escalade", 7.5],
  [/ski|snow/, "Ski / snowboard", 6], [/surf/, "Surf", 3.5], [/crossfit|hiit|circuit|tabata/, "HIIT / CrossFit", 8], [/golf/, "Golf", 4.3],
  [/rameur|aviron/, "Rameur", 7], [/corde/, "Corde à sauter", 11], [/muscu|renfo/, "Renforcement", 5],
];
function analyseActivite(txt) {
  const t = norm(txt);
  let min = null;
  const h = t.match(/(\d+(?:[.,]\d+)?)\s*h(?:eures?)?\s*(\d+)?/);
  const m = t.match(/(\d+)\s*(?:min|mn|minutes?)\b/);
  if (h) min = parseFloat(h[1].replace(",", ".")) * 60 + (h[2] ? parseInt(h[2]) : 0);
  else if (m) min = parseInt(m[1]);
  else { const n = t.match(/\b(\d+)\b/); if (n) min = parseInt(n[1]); }
  const a = ACTIVITES.find(([re]) => re.test(t));
  const nom = a ? a[1] : (txt.replace(/\d+[\s,.]*(h(eures?)?|min(utes?)?|mn)?/gi, "").replace(/\b(de|du|d')\b/gi, " ").replace(/\s+/g, " ").trim() || "Activité");
  const met = a ? a[2] : 5;
  return { nom: nom.charAt(0).toUpperCase() + nom.slice(1), min: Math.round(min || 60), met, connue: !!a };
}
const kcalActivite = (met, min) => Math.round(met * poidsActuel() * (min / 60));
function ouvrirActivite(txt) {
  if (!txt.trim()) return toast("Écris l'activité et sa durée, ex : pilates 45 min");
  const a = analyseActivite(txt);
  ouvrirModal(`<h2>Ajouter une activité</h2>
    <label class="lbl">Activité</label><input id="act-nom" value="${esc(a.nom)}">
    <div class="row"><div class="grow"><label class="lbl">Durée (min)</label><input id="act-min" inputmode="numeric" value="${a.min}"></div>
    <div class="grow"><label class="lbl">Calories dépensées</label><input id="act-kcal" inputmode="numeric" value="${kcalActivite(a.met, a.min)}"></div></div>
    <div class="row"><div class="grow"><label class="lbl">Jour</label><select id="act-jour"><option value="0">Aujourd'hui</option><option value="1">Hier</option></select></div></div>
    <p class="muted small">${a.connue ? `Estimation : intensité ${fmt(a.met)} MET × ${fmt(poidsActuel())} kg × durée.` : "Activité non reconnue : estimation d'intensité moyenne, corrige les calories si ta montre te donne un chiffre."} Si tu importes tes données Santé avec une montre, ces calories y sont peut-être déjà.</p>
    <input type="hidden" id="act-met" value="${a.met}">
    <div class="row mt"><button class="btn sec grow" data-a="fermer">Annuler</button><button class="btn ok grow" data-a="valider-activite">Enregistrer</button></div>`);
  $("#act-min").addEventListener("input", (e) => { $("#act-kcal").value = kcalActivite(num($("#act-met").value), num(e.target.value) || 0); });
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
      <textarea id="repas-txt" placeholder="Ex : 2 œufs, 200g pâtes protéinées Barilla, skyr Danone, une pomme&#10;ou : kebab frites et un coca"></textarea>
      <div class="row mt"><button class="btn grow" data-a="analyser">Calculer les macros</button>
      ${cleIA() ? `<button class="btn sec" data-a="analyser-ia-repas" title="Claude cherche les fiches sur le web">✨ Claude</button>` : ""}</div>
      ${frequents.length ? `<div class="muted small mt">Ajout rapide :</div><div class="chips mt">${frequents.map((f) => `<button class="chip" data-a="rapide" data-t="${esc(f)}">${esc(f)}</button>`).join("")}</div>` : ""}
    </div>
    ${items.length ? `<div class="card"><div class="row between"><h3>Mangé ${estAuj ? "aujourd'hui" : "ce jour-là"}</h3><span class="muted">${items.length} élément${items.length > 1 ? "s" : ""}</span></div>
      ${items.map((x) => `<div class="repas-item"><div class="grow">${esc(x.nom)}<div class="muted small">${esc(x.qte || "")} · ${macrosTxt(x)}</div></div><span class="kcal">${x.kcal}</span><button class="x" data-a="suppr-repas" data-id="${x.id}">✕</button></div>`).join("")}</div>` : ""}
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
  ouvrirModal(`<div class="row between"><h2>Ce que tu as mangé</h2><button class="x" data-a="fermer">✕</button></div>
    <p class="muted small">Les produits de marque sont cherchés automatiquement en ligne. Vérifie et ajuste les quantités si besoin.</p>
    ${brouillon.map((x, i) => `<div class="card" style="padding:10px" id="bc-${i}">${carteBrouillon(x, i)}</div>`).join("")}
    ${brouillon.remarque ? `<div class="small muted">💬 ${esc(brouillon.remarque)}</div>` : ""}
    <div class="row between mt"><b>Total</b><b id="tot-brouillon">${tot} kcal</b></div>
    <div class="muted small" id="tot-macros">${macrosTxt(totalMacros(brouillon))}</div>
    <button class="btn full mt" data-a="valider-repas" data-m="${moment}">Ajouter</button>`);
  brouillon.forEach((x, i) => { if (x.web && !x.etatWeb) lancerRechercheWeb(i); });
}
function carteBrouillon(x, i) {
  const web = x.etatWeb === "cherche" ? `<div class="small" style="color:var(--acc)">🌐 Recherche de la fiche nutritionnelle sur Internet…</div>`
    : x.etatWeb === "horsligne" ? `<div class="small inconnu">Pas de connexion : recherche en ligne impossible.</div>`
    : x.etatWeb === "rien" ? `<div class="small muted">🌐 Aucune fiche trouvée en ligne${x.inconnu ? "" : ", j'utilise une estimation moyenne"}.</div>` : "";
  const iaTxt = x.ia ? `<div class="small" style="color:var(--ok)">✨ ${{ etiquette: "Étiquette lue sur la photo", site: "Fiche trouvée en ligne", estimation: "Estimation de Claude" }[x.ia.source] || "Claude"}${x.ia.detail ? " · " + esc(x.ia.detail) : ""} · ${fmt(x.k100, 0)} kcal / 100 g</div>` : "";
  const prod = x.ia ? iaTxt : x.produit ? `<div class="small" style="color:var(--ok)">🌐 Fiche ${esc(x.produit.nom)}${x.produit.marque ? " – " + esc(x.produit.marque) : ""} · ${x.produit.k100} kcal / 100 g${x.produit.portion ? ` · portion ${esc(x.produit.portionLabel || x.produit.portion + " g")}` : ""}</div>` : "";
  const choix = x.voirChoix && x.choix && x.choix.length ? `<div class="mt">${x.choix.map((o, k) => `<div class="repas-item" data-a="choisir-produit" data-i="${i}" data-k="${k}">
      <div class="grow small"><b>${esc(o.nom)}</b>${o.marque ? ` · ${esc(o.marque)}` : ""}<div class="muted">${o.k100} kcal · P ${fmt(o.p100)} · G ${fmt(o.g100)} · L ${fmt(o.l100)} /100 g${o.portion ? ` · portion ${o.portion} g` : ""}</div></div><span class="lien">Choisir</span></div>`).join("")}
      ${x.avantWeb && x.produit ? `<button class="lien" data-a="annuler-produit" data-i="${i}">↩︎ Revenir à l'estimation</button>` : ""}</div>` : "";
  const liens = `<div class="row wrap mt">${x.choix && x.choix.length ? `<button class="lien" data-a="voir-choix" data-i="${i}">${x.voirChoix ? "Masquer" : "Autres produits"} (${x.choix.length})</button>` : ""}
      <button class="lien" data-a="web-manuel" data-i="${i}">🔎 Chercher une marque</button></div>`;
  return `<div class="row between"><b class="${x.inconnu ? "inconnu" : ""}">${x.inconnu ? "❓ " + esc(x.texte) : esc(x.nom)}</b><button class="x" data-a="suppr-brouillon" data-i="${i}">✕</button></div>
    ${web}${prod}
    ${x.sec ? `<div class="small" style="color:var(--warn)">⚠️ Fiche pour 100 g de produit <b>sec</b> (avant cuisson). Si tu as pesé tes pâtes cuites : <button class="lien" data-a="cuit-sec" data-i="${i}">convertir le poids cuit en sec (÷ 2,5)</button></div>` : ""}
    ${x.inconnu ? (x.etatWeb === "cherche" ? "" : `<div class="muted small">Plat inconnu : indique au moins ses calories (étiquette, appli du resto…), ou cherche-le en ligne. Laisse les macros vides si tu ne les connais pas, je les estime. Je le retiendrai pour la prochaine fois.</div>
      <div class="row mt"><input data-b="${i}" data-f="kcalLibre" inputmode="numeric" placeholder="kcal" value="${x.kcal ?? ""}"><input data-b="${i}" data-f="protLibre" inputmode="decimal" placeholder="P (g)"><input data-b="${i}" data-f="glLibre" inputmode="decimal" placeholder="G (g)"><input data-b="${i}" data-f="liLibre" inputmode="decimal" placeholder="L (g)"></div>`)
    : `<div class="muted small">${x.approx ? "≈ correspondance approximative · " : ""}${esc(x.qte)}</div>
      <div class="row mt"><input data-b="${i}" data-f="g" inputmode="numeric" value="${x.g}" style="width:90px"><span class="muted">g</span><span class="grow"></span><b data-kc="${i}">${x.kcal} kcal</b></div>
      <div class="muted small mt" data-mc="${i}">${macrosTxt(x)}</div>`}
    ${choix}${liens}`;
}
function majCarteBrouillon(i) {
  const c = $("#bc-" + i); if (c) c.innerHTML = carteBrouillon(brouillon[i], i);
  const t = $("#tot-brouillon"); if (t) t.textContent = brouillon.reduce((s, y) => s + (num(y.kcal) || 0), 0) + " kcal";
  const m = $("#tot-macros"); if (m) m.textContent = macrosTxt(totalMacros(brouillon));
}

// ---------------------------------------------------------------------
//  Claude : photo du repas, étiquettes nutritionnelles, recherche web
//  (appel direct depuis le téléphone avec la clé API de l'utilisateur)
// ---------------------------------------------------------------------
const CLE_API = "carnetMuscu.cleAPI"; // stockée à part : jamais incluse dans les sauvegardes exportées
const cleIA = () => localStorage.getItem(CLE_API) || "";
let SDK = null;
async function clientIA() {
  if (!SDK) SDK = await import("https://esm.sh/@anthropic-ai/sdk@1.14.0");
  return new SDK.default({ apiKey: cleIA(), dangerouslyAllowBrowser: true });
}
const PROMPT_NUTRI = `Tu es le coach nutrition d'une appli de suivi de musculation (utilisateur en France, prise de muscle propre).
On te donne une photo de ce qu'il mange et/ou une description. Identifie chaque aliment ou plat et donne ses valeurs nutritionnelles.

Règles, par ordre de priorité :
1. Si un tableau de valeurs nutritionnelles ou une étiquette est lisible sur la photo, base-toi UNIQUEMENT sur ces chiffres (pour 100 g et, si indiquée, la portion). Source = "etiquette".
2. Sinon, si c'est un produit de marque (marque visible ou citée), cherche sa fiche avec la recherche web : site officiel de la marque en priorité, puis Open Food Facts, puis un site ou un blog fiable. Source = "site". Indique le site dans "detail".
3. Sinon, estime à partir de valeurs moyennes françaises (Ciqual) pour un plat de ce type. Source = "estimation".
Pour les pâtes, le riz et les autres féculents, précise si les valeurs sont pour le produit cru/sec ou cuit, et donne la quantité dans le même état.
Estime la quantité réellement mangée (en grammes) d'après la photo, la taille de l'assiette, la portion indiquée sur l'emballage ou la description. Si l'utilisateur donne une quantité, utilise-la.

Réponds UNIQUEMENT avec un bloc \`\`\`json contenant :
{"aliments":[{"nom":"nom court en français","marque":"marque ou null","quantite_g":nombre,"pour_100g":{"kcal":nombre,"proteines":nombre,"glucides":nombre,"lipides":nombre},"source":"etiquette|site|estimation","detail":"précision courte (ex : étiquette lue, barilla.fr, valeurs pour pâtes sèches)"}],"remarque":"une phrase utile ou chaîne vide"}`;
async function analyserIA({ texte = "", image = null }) {
  if (!cleIA()) throw new Error("Ajoute ta clé API Claude dans l'onglet Photo ou dans Réglages.");
  const client = await clientIA();
  const content = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } });
  content.push({ type: "text", text: image ? `Photo de ce que je mange.${texte ? " Précisions : " + texte : ""}` : `Ce que j'ai mangé : ${texte}` });
  const user = { role: "user", content };
  let contenuAssistant = [], r;
  try {
    for (let k = 0; k < 4; k++) {
      r = await client.beta.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium" },
        system: PROMPT_NUTRI,
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 5, user_location: { type: "approximate", country: "FR" } }],
        messages: contenuAssistant.length ? [user, { role: "assistant", content: contenuAssistant }] : [user],
      });
      contenuAssistant = contenuAssistant.concat(r.content);
      if (r.stop_reason !== "pause_turn") break; // pause_turn : la recherche web continue, on relance
    }
  } catch (e) {
    const A = SDK && SDK.default;
    if (A && e instanceof A.AuthenticationError) throw new Error("Clé API refusée : vérifie-la dans Réglages.");
    if (A && e instanceof A.PermissionDeniedError) throw new Error("Cette clé n'a pas accès au modèle (vérifie ton compte Claude).");
    if (A && e instanceof A.RateLimitError) throw new Error("Trop de demandes ou crédit épuisé : réessaie dans un moment, ou vérifie ton crédit API.");
    if (A && e instanceof A.APIConnectionError) throw new Error("Pas de connexion à Internet.");
    if (A && e instanceof A.APIError) throw new Error(`Erreur de l'API Claude (${e.status ?? "?"}) : ${e.message}`);
    throw new Error("Impossible de joindre Claude : " + (e.message || e));
  }
  if (r.stop_reason === "refusal") throw new Error("Claude n'a pas pu analyser cette demande.");
  return extraireJSON(contenuAssistant.filter((b) => b.type === "text").map((b) => b.text).join(""));
}
function extraireJSON(txt) {
  const m = String(txt).match(/```(?:json)?\s*([\s\S]*?)```/) || String(txt).match(/(\{[\s\S]*\})/);
  if (!m) throw new Error("Je ne trouve pas les données dans ce texte : copie toute la réponse de Claude.");
  const j = m[1].trim().replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, "$1");
  try { return JSON.parse(j); } catch { throw new Error("La réponse de Claude est incomplète : recopie-la en entier."); }
}
// --- Mode gratuit : consigne à coller dans l'app Claude (abonnement), réponse à recoller ici ---
const CONSIGNE_CLAUDE = `Tu es mon coach nutrition (je suis en prise de muscle propre). Analyse la photo jointe et/ou ma description de ce que je mange, et donne les valeurs nutritionnelles de chaque aliment.

Règles, par ordre de priorité :
1. Si un tableau de valeurs nutritionnelles ou une étiquette est lisible sur la photo, utilise UNIQUEMENT ces chiffres (source "etiquette").
2. Sinon, pour un produit de marque, cherche sa fiche sur le web : site officiel de la marque d'abord, puis Open Food Facts, puis un site ou blog fiable (source "site", et indique le site dans "detail").
3. Sinon, estime avec des valeurs moyennes françaises (Ciqual) (source "estimation").
Pour les pâtes, le riz et les féculents, précise si c'est cru/sec ou cuit, et donne la quantité dans le même état.
Estime la quantité que je mange vraiment, en grammes (taille de l'assiette, portion de l'emballage ou ce que je précise).

Réponds UNIQUEMENT avec un bloc de code json, sans autre texte, au format :
{"aliments":[{"nom":"nom court","marque":"marque ou null","quantite_g":0,"pour_100g":{"kcal":0,"proteines":0,"glucides":0,"lipides":0},"source":"etiquette|site|estimation","detail":"précision courte"}],"remarque":""}

Ce que je mange (photo jointe et/ou description) : `;
function importerReponse(txt) {
  const r = extraireJSON(txt);
  const items = itemsDepuisIA(r);
  if (!items.length) throw new Error("Aucun aliment dans cette réponse.");
  brouillon = items; brouillon.remarque = r.remarque || "";
  dessinerAnalyse("Journée");
}
// réponse de Claude → lignes du brouillon (quantité modifiable, macros recalculées)
function itemsDepuisIA(rep) {
  return (rep.aliments || []).map((a) => {
    const c = a.pour_100g || {};
    const g = Math.max(1, Math.round(Number(a.quantite_g) || 100));
    const nom = a.marque && !String(a.nom).toLowerCase().includes(String(a.marque).toLowerCase()) ? `${a.nom} – ${a.marque}` : a.nom;
    const x = { texte: nom, nom, g, qte: `${g} g`, k100: Number(c.kcal) || 0, p100: Number(c.proteines) || 0, g100: Number(c.glucides) || 0, l100: Number(c.lipides) || 0,
      ia: { source: a.source, detail: a.detail || "" } };
    if (a.source === "etiquette" || a.source === "site") {
      x.requete = norm(nom);
      x.produit = { nom: a.nom, marque: a.marque || "", k100: x.k100, p100: x.p100, g100: x.g100, l100: x.l100, portion: g, portionLabel: `${g} g` };
    }
    return Object.assign(x, macrosItem(x, g));
  });
}
let photoIA = { image: null, apercu: null, enCours: false, erreur: "" };
function lireImage(file) {
  return new Promise((ok, ko) => {
    const img = new Image();
    img.onload = () => {
      const max = 1568, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      ok(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => ko(new Error("Image illisible"));
    img.src = URL.createObjectURL(file);
  });
}
async function lancerIA(params, bouton) {
  if (photoIA.enCours) return;
  photoIA.enCours = true; photoIA.erreur = "";
  if (onglet === "photo") render(); else if (bouton) { bouton.disabled = true; bouton.textContent = "✨ Claude cherche…"; }
  try {
    const rep = await analyserIA(params);
    const items = itemsDepuisIA(rep);
    if (!items.length) throw new Error("Aucun aliment reconnu.");
    brouillon = items; brouillon.remarque = rep.remarque || "";
    photoIA = { image: null, apercu: null, enCours: false, erreur: "" };
    dessinerAnalyse("Journée");
  } catch (e) { photoIA.enCours = false; photoIA.erreur = e.message; toast("⚠️ " + e.message, 5000); }
  if (onglet === "photo" || onglet === "repas") render();
}
function vuePhoto() {
  if (photoIA.enCours) return `<div class="card vide"><div style="font-size:40px">✨</div><b>Claude analyse ton repas…</b><div class="muted small mt">Lecture de la photo et recherche des fiches nutritionnelles, environ 10 à 40 secondes.</div></div>`;
  const gratuit = `<div class="card"><h2>📷 Photo avec l'app Claude</h2>
      <p class="muted small">Gratuit avec ton abonnement Claude. Si un tableau nutritionnel est lisible sur la photo, ce sont ses chiffres qui sont utilisés. Sinon, Claude cherche la marque sur le web ou estime.</p>
      <ol class="small" style="padding-left:20px;margin:8px 0">
        <li>Touche <b>Copier la consigne</b>, puis ouvre l'app Claude.</li>
        <li>Colle la consigne, ajoute ta photo (bouton +) ou décris ton repas, puis envoie.</li>
        <li>Copie la réponse de Claude (icône copier sous sa réponse).</li>
        <li>Reviens ici et touche <b>Coller la réponse de Claude</b>.</li>
      </ol>
      <div class="row"><button class="btn grow" data-a="copier-consigne">1 · Copier la consigne</button>
        <a class="btn sec" href="https://claude.ai/new" target="_blank">Ouvrir Claude ↗</a></div>
      <button class="btn ok full mt" data-a="coller-reponse">2 · Coller la réponse de Claude</button>
      <details class="mt" id="det-coller"><summary>Le bouton Coller ne marche pas ?</summary>
        <textarea id="rep-claude" class="mt" placeholder="Appuie longuement ici puis « Coller »"></textarea>
        <button class="btn sec full mt" data-a="lire-reponse">Valider</button></details>
    </div>`;
  if (!cleIA()) return gratuit + `<details class="card"><summary>Option payante : analyse directe dans l'appli (clé API)</summary>
    <p class="muted small mt">Avec une clé API Claude (platform.claude.com, facturée à part, environ 2 à 5 centimes par analyse), la photo est analysée directement ici, sans copier-coller.</p>
    <input id="cle-api" type="password" placeholder="sk-ant-…" autocomplete="off"><button class="btn sec full mt" data-a="sauver-cle">Enregistrer la clé</button></details>`;
  return gratuit + `<div class="card"><h2>⚡ Analyse directe (clé API)</h2>
      ${photoIA.apercu ? `<img src="${photoIA.apercu}" style="width:100%;border-radius:12px;margin:6px 0" alt="Photo du repas">` : ""}
      <div class="row">
        <label class="btn grow">📷 Photo<input type="file" id="photo-cam" accept="image/*" capture="environment" class="hidden"></label>
        <label class="btn sec grow">🖼️ Galerie<input type="file" id="photo-gal" accept="image/*" class="hidden"></label>
      </div>
      <label class="lbl">Précisions (facultatif)</label>
      <input id="photo-txt" placeholder="Ex : j'en ai mangé la moitié, 250 g de pâtes cuites…">
      ${photoIA.image ? `<button class="btn ok full mt" data-a="analyser-photo">✨ Analyser la photo</button>` : ""}
      ${photoIA.erreur ? `<div class="small inconnu mt">⚠️ ${esc(photoIA.erreur)}</div>` : ""}
      <label class="lbl">Ou décris ton repas</label>
      <textarea id="ia-txt" placeholder="Ex : 120 g de pâtes protéinées Barilla, sauce tomate Panzani"></textarea>
      <button class="btn full mt" data-a="analyser-ia-texte">✨ Analyser avec Claude</button></div>`;
}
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
    <div class="card"><h2>Claude (photos et recherche web)</h2>
      ${cleIA() ? `<p class="small">Clé API enregistrée sur ce téléphone (…${esc(cleIA().slice(-4))}). Elle n'est jamais incluse dans les sauvegardes exportées.</p><button class="btn bad full" data-a="suppr-cle">Supprimer la clé</button>`
      : `<p class="muted small">Ajoute une clé API Claude (platform.claude.com) pour analyser des photos de repas et chercher les fiches des marques sur le web. Environ 2 à 5 centimes par analyse.</p><input id="cle-api" type="password" placeholder="sk-ant-…" autocomplete="off"><button class="btn full mt" data-a="sauver-cle">Enregistrer la clé</button>`}</div>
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
    case "copier-consigne":
      (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(CONSIGNE_CLAUDE) : Promise.reject(new Error("x")))
        .then(() => toast("Consigne copiée ✓ Colle-la dans l'app Claude avec ta photo."))
        .catch(() => ouvrirModal(`<h2>Consigne à copier</h2><p class="muted small">Sélectionne tout le texte puis copie-le.</p><textarea style="min-height:260px">${esc(CONSIGNE_CLAUDE)}</textarea><button class="btn full mt" data-a="fermer">OK</button>`));
      break;
    case "coller-reponse": {
      const ouvrirCase = (msg) => { const d = $("#det-coller"); if (d) d.open = true; toast("⚠️ " + msg, 5000); };
      if (!navigator.clipboard || !navigator.clipboard.readText) { ouvrirCase("Colle la réponse dans la case ci-dessous."); break; }
      navigator.clipboard.readText()
        .then((t) => { try { importerReponse(t); } catch (e) { ouvrirCase(e.message); } })
        .catch(() => ouvrirCase("Collage refusé : colle la réponse dans la case ci-dessous."));
      break; }
    case "lire-reponse": try { importerReponse($("#rep-claude").value); } catch (e) { toast("⚠️ " + e.message, 5000); } break;
    case "sauver-cle": { const k = ($("#cle-api") || {}).value?.trim(); if (!k || !k.startsWith("sk-")) return toast("Colle une clé API qui commence par sk-ant-…"); localStorage.setItem(CLE_API, k); render(); toast("Clé enregistrée sur ce téléphone ✓"); break; }
    case "suppr-cle": if (confirm("Supprimer la clé API de ce téléphone ?")) { localStorage.removeItem(CLE_API); render(); } break;
    case "analyser-photo": lancerIA({ image: photoIA.image, texte: $("#photo-txt").value.trim() }); break;
    case "analyser-ia-texte": { const t = $("#ia-txt").value.trim(); if (!t) return toast("Décris ce que tu as mangé."); lancerIA({ texte: t }); break; }
    case "analyser-ia-repas": { const t = $("#repas-txt").value.trim(); if (!t) return toast("Écris ce que tu as mangé."); lancerIA({ texte: t }, el); break; }
    case "activite": ouvrirActivite($("#activite-txt").value); break;
    case "valider-activite": {
      const min = num($("#act-min").value) || 0, kcal = num($("#act-kcal").value) || 0;
      if (!min) return toast("Indique une durée.");
      const fin = new Date(); fin.setDate(fin.getDate() - Number($("#act-jour").value)); if ($("#act-jour").value !== "0") fin.setHours(19, 0, 0, 0);
      const debut = fin.getTime() - min * 60000;
      db.seances.push({ id: uid(), date: new Date(debut).toISOString(), debut, fin: fin.getTime(), jourId: null, jour: $("#act-nom").value.trim() || "Activité", activite: true, exos: [], kcal: Math.round(kcal) });
      db.seances.sort((a, b) => a.debut - b.debut);
      sauver(); fermerModal(); render(); toast(`Ajouté : +${Math.round(kcal)} kcal dépensées ✓`); break; }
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
    case "analyser": ouvrirAnalyse($("#repas-txt").value, "Journée"); break;
    case "rapide": ouvrirAnalyse(d.t, "Journée"); break;
    case "jour-repas": { const x = new Date(etat.jourRepas + "T12:00"); x.setDate(x.getDate() + Number(d.d)); if (jourCle(x) <= jourCle()) { etat.jourRepas = jourCle(x); render(); } break; }
    case "choisir-produit": { const x = brouillon[d.i]; appliquerProduit(x, x.choix[d.k]); x.voirChoix = false; majCarteBrouillon(+d.i); break; }
    case "cuit-sec": { const x = brouillon[d.i]; x.g = Math.round(x.g / 2.5); x.qte = `${x.g} g sec (pesé cuit)`; x.sec = false; Object.assign(x, macrosItem(x, x.g)); majCarteBrouillon(+d.i); break; }
    case "voir-choix": brouillon[d.i].voirChoix = !brouillon[d.i].voirChoix; majCarteBrouillon(+d.i); break;
    case "annuler-produit": { const x = brouillon[d.i]; Object.assign(x, x.avantWeb, { produit: null, avantWeb: null }); if (!x.inconnu) Object.assign(x, macrosItem(x, x.g)); else Object.assign(x, { kcal: null, prot: null, gl: null, li: null }); majCarteBrouillon(+d.i); break; }
    case "web-manuel": { const x = brouillon[d.i]; const q = prompt("Produit et marque à chercher (ex : skyr danone, prince lu, big mac)", x.requete || x.texte); if (q) { x.voirChoix = true; lancerRechercheWeb(+d.i, true, q); } break; }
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
        } else {
          db.repas[cle].push({ id: uid(), moment: d.m, texte: x.texte, nom: x.nom, qte: x.qte, kcal: x.kcal, prot: x.prot, gl: x.gl, li: x.li });
          // produit trouvé en ligne : mémorisé pour la prochaine fois (et hors connexion)
          if (x.produit && x.requete && !db.alimentsPerso.some((a) => norm(a[0]) === norm(x.nom))) {
            const o = x.produit;
            db.alimentsPerso.push([x.nom, [x.requete, norm(o.nom), norm(o.nom + " " + o.marque)].join("|"), o.k100, o.p100, o.portion || x.g || 100, o.portionLabel || (o.portion ? o.portion + " g" : "1 portion"), o.g100, o.l100]);
            nouveaux++;
          }
        }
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
  if ((t.id === "photo-cam" || t.id === "photo-gal") && t.files[0]) {
    lireImage(t.files[0]).then((url) => { photoIA.apercu = url; photoIA.image = url.split(",")[1]; photoIA.erreur = ""; render(); }).catch((e) => toast(e.message));
  }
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
  if (ev.key === "Enter" && ev.target.id === "activite-txt") $("[data-a=activite]").click();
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
