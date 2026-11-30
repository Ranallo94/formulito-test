/**
 * FORMULITO — functions/punteggi.js  (CommonJS, usato dalle Cloud Functions)
 * Porting fedele di js/punteggi.js + js/griglia.js, adattato a CommonJS perché
 * le Cloud Functions non usano i moduli ES.
 *
 * Il pronostico è un ORDINAMENTO di tutti i 22 piloti per Qualifiche e Gara,
 * più 6 bonus di gara, più — SOLO nei weekend con Sprint (vedi
 * competizioni.js → haSprint) — un ordinamento dei primi 8 all'arrivo in
 * Sprint (punti ufficiali 8-7-6-5-4-3-2-1 sulla posizione esatta, +1 se
 * pronostichi un pilota a podio Sprint e arriva a podio). Vedi js/punteggi.js
 * per la spiegazione dettagliata della formula (identica qui).
 *
 * A differenza della versione client, qui calcolaPunteggio() riceve il
 * compId esplicitamente (passato dal trigger Firestore in index.js): le
 * Cloud Functions non hanno uno stato "competizione attuale" letto da
 * localStorage come js/competizioni.js lato client.
 */
'use strict';

const DB = require('./f1_db.json');
const { haSprint } = require('./competizioni.js');

const N_PILOTI = 22;
const N_SPRINT = 8;

// ── GRIGLIA HELPERS (porting da js/griglia.js) ────────────────────────
function normalizzaOrdine(arr, n) {
  const len = n || N_PILOTI;
  const out = Array.isArray(arr) ? arr.slice(0, len) : [];
  while (out.length < len) out.push(null);
  return out.map((v) => v || null);
}

function mappaPosizioni(ordine) {
  const m = {};
  (ordine || []).forEach((pid, i) => { if (pid) m[pid] = i; });
  return m;
}

// ── PUNTEGGI (porting da js/punteggi.js) ──────────────────────────────
const QUALI_POLE_PUNTI = 10;
const QUALI_ALTRA_PUNTI = 3;
const QUALI_VICINO_PUNTI = 1;

const POSIZIONE_PUNTI_F1 = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const GARA_BONUS_PODIO = 3;
const GARA_BONUS_PUNTI = 1;

// Sprint: punti ufficiali per posizione esatta (P1..P8) + bonus podio ridotto
const POSIZIONE_PUNTI_SPRINT = [8, 7, 6, 5, 4, 3, 2, 1];
const SPRINT_BONUS_PODIO = 1;

const BONUS_PUNTI = {
  giroVeloce: 5,
  pitStopVeloce: 5,
  gommaLunga: 5,
  primoRitirato: 5,
  maggiorGuadagno: 5,
  safetyCar: { esatto: 5 },
};

function puntiQualiPosizione(posPrevista, posReale) {
  if (posReale == null) return 0;
  if (posPrevista === posReale) return posPrevista === 0 ? QUALI_POLE_PUNTI : QUALI_ALTRA_PUNTI;
  if (Math.abs(posPrevista - posReale) === 1) return QUALI_VICINO_PUNTI;
  return 0;
}

function calcolaQualifica(grigliaPron, grigliaReale) {
  const posReale = mappaPosizioni(grigliaReale);
  let punti = 0;
  grigliaPron.forEach((pid, i) => {
    if (!pid) return;
    const pr = Object.prototype.hasOwnProperty.call(posReale, pid) ? posReale[pid] : null;
    punti += puntiQualiPosizione(i, pr);
  });
  return { punti };
}

function calcolaGara(arrivoPron, arrivoReale) {
  const posReale = mappaPosizioni(arrivoReale);
  let punti = 0;
  let vincitoreOk = false;

  arrivoPron.forEach((pid, i) => {
    if (!pid) return;
    const pr = Object.prototype.hasOwnProperty.call(posReale, pid) ? posReale[pid] : null;
    if (pr == null) return;

    let pt = 0;
    if (i === pr) pt += POSIZIONE_PUNTI_F1[pr] || 0;
    if (i < 3 && pr < 3) pt += GARA_BONUS_PODIO;
    if (i < 10 && pr < 10) pt += GARA_BONUS_PUNTI;

    punti += pt;
    if (i === 0 && pr === 0) vincitoreOk = true;
  });

  return { punti, vincitoreOk };
}

/** Sprint: posizione esatta (punti ufficiali 8..1) + bonus podio (+1), solo sugli 8 piloti pronosticati. */
function calcolaSprint(top8Pron, top8Reale) {
  const posReale = mappaPosizioni(top8Reale);
  let punti = 0;

  top8Pron.forEach((pid, i) => {
    if (!pid) return;
    const pr = Object.prototype.hasOwnProperty.call(posReale, pid) ? posReale[pid] : null;
    if (pr == null) return;

    let pt = 0;
    if (i === pr) pt += POSIZIONE_PUNTI_SPRINT[pr] || 0;
    if (i < 3 && pr < 3) pt += SPRINT_BONUS_PODIO;

    punti += pt;
  });

  return { punti };
}

function calcolaBonus(bonusPron, bonusReale) {
  let punti = 0, indovinati = 0;

  ['giroVeloce', 'pitStopVeloce', 'gommaLunga', 'primoRitirato', 'maggiorGuadagno'].forEach((id) => {
    const scelto = bonusPron && bonusPron[id];
    const reale = bonusReale && bonusReale[id];
    // Pari merito: bonusReale[id + 'Pari'] = [pid, …] (copia di js/punteggi.js)
    const pari = bonusReale && Array.isArray(bonusReale[id + 'Pari']) ? bonusReale[id + 'Pari'] : [];
    const validi = [reale].concat(pari).filter(Boolean);
    if (scelto && validi.indexOf(scelto) !== -1) {
      punti += BONUS_PUNTI[id];
      indovinati++;
    }
  });

  const scNum = bonusPron && bonusPron.safetyCar;
  const scReale = bonusReale && bonusReale.safetyCar;
  if (scNum != null && scReale != null && scNum !== '' && scReale !== '') {
    if (Number(scNum) === Number(scReale)) { punti += BONUS_PUNTI.safetyCar.esatto; indovinati++; }
  }

  return { punti, indovinati };
}

/**
 * Calcola il punteggio completo di un pronostico.
 * @param {Object} pron       documento pronostici/{uid}
 * @param {Object} risultati  documento risultati/ufficiali
 * @param {string} [compId]   id della competizione: determina se includere lo
 *                             Sprint (vedi competizioni.js → haSprint). Se
 *                             omesso, lo Sprint non viene calcolato — stesso
 *                             comportamento di prima, sicuro per le
 *                             competizioni che non lo prevedono.
 */
function calcolaPunteggio(pron, risultati, compId) {
  const grigliaPron  = normalizzaOrdine(pron && pron.qualifica && pron.qualifica.griglia);
  const grigliaReale = normalizzaOrdine(risultati && risultati.qualifica && risultati.qualifica.griglia);
  const arrivoPron   = normalizzaOrdine(pron && pron.gara && pron.gara.arrivo);
  const arrivoReale  = normalizzaOrdine(risultati && risultati.gara && risultati.gara.arrivo);
  const bonusPron    = (pron && pron.gara && pron.gara.bonus) || {};
  const bonusReale   = (risultati && risultati.gara && risultati.gara.bonus) || {};

  const quali = calcolaQualifica(grigliaPron, grigliaReale);
  const gara  = calcolaGara(arrivoPron, arrivoReale);
  const bonus = calcolaBonus(bonusPron, bonusReale);

  let totale = quali.punti + gara.punti + bonus.punti;
  const breakdown = { qualifica: quali.punti, gara: gara.punti, bonus: bonus.punti };

  if (compId && haSprint(compId)) {
    const top8Pron  = normalizzaOrdine(pron && pron.sprint && pron.sprint.top8, N_SPRINT);
    const top8Reale = normalizzaOrdine(risultati && risultati.sprint && risultati.sprint.top8, N_SPRINT);
    const sprint = calcolaSprint(top8Pron, top8Reale);
    breakdown.sprint = sprint.punti;
    totale += sprint.punti;
  }

  const poleOk = grigliaPron[0] && grigliaReale[0] && grigliaPron[0] === grigliaReale[0];
  const spareggio = [gara.vincitoreOk ? 1 : 0, poleOk ? 1 : 0, bonus.indovinati];

  return { totale, breakdown, spareggio };
}

module.exports = {
  DB,
  calcolaPunteggio,
};