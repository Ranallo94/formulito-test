/**
 * FORMULITO — db.js
 * Astrazione Firestore: tutte le operazioni di lettura/scrittura
 * passano da qui, così il resto del codice non tocca mai Firestore direttamente.
 */

import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, deleteField,
  collection, getDocs, query, orderBy, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';

import { competizioneAttuale } from './competizioni.js';

const db = () => window._firebase.db;

// Tutti i dati specifici di una gara (pronostici, risultati, classifica,
// sistema) vivono sotto competizioni/{id}/..., così più competizioni
// convivono nella stessa app/stesso login senza mescolare i dati.
// I partecipanti restano invece globali (vedi sezione PARTECIPANTI sotto).
const compDoc = (col, id) => doc(db(), 'competizioni', competizioneAttuale(), col, id);
const compCol = (col) => collection(db(), 'competizioni', competizioneAttuale(), col);

// ── LETTURA TRASVERSALE (statistiche di stagione) ─────

/**
 * Legge, per una competizione QUALSIASI (non solo quella attuale), classifica,
 * risultati ufficiali e pronostico di un partecipante. Sola lettura.
 * @param {string} compId
 * @param {string} uid
 * @returns {Promise<{classifica:Array, risultati:Object, pronostico:(Object|null)}>}
 */
export async function getDatiCompetizione(compId, uid) {
  const d = (col, id) => doc(db(), 'competizioni', compId, col, id);
  const [cl, ris, pr] = await Promise.all([
    getDoc(d('classifica', 'snapshot')),
    getDoc(d('risultati', 'ufficiali')),
    getDoc(d('pronostici', uid)),
  ]);
  return {
    classifica: cl.exists() ? (cl.data().partecipanti || []) : [],
    risultati: ris.exists() ? ris.data() : {},
    pronostico: pr.exists() ? pr.data() : null,
  };
}

// ── PRONOSTICI ────────────────────────────────────────

/**
 * Carica i pronostici di un partecipante (nella competizione attuale).
 * @param {string} uid
 * @returns {Object|null}
 */
export async function getPronostici(uid) {
  const snap = await getDoc(compDoc('pronostici', uid));
  return snap.exists() ? snap.data() : null;
}

/**
 * Carica i pronostici di TUTTI i partecipanti (per il ricalcolo classifica),
 * nella competizione attuale.
 * @returns {Array} [{ id, ...dati }]
 */
export async function getTuttiPronostici() {
  const snap = await getDocs(compCol('pronostici'));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/**
 * Salva (sovrascrive) i pronostici di un partecipante nella competizione attuale.
 * @param {string} uid
 * @param {Object} dati
 */
export async function savePronostici(uid, dati) {
  await setDoc(compDoc('pronostici', uid), {
    ...dati,
    updatedAt: serverTimestamp(),
  });
}

// ── RISULTATI ─────────────────────────────────────────

/**
 * Carica i risultati ufficiali (documento singleton) della competizione attuale.
 * @returns {Object}
 */
export async function getRisultati() {
  const snap = await getDoc(compDoc('risultati', 'ufficiali'));
  return snap.exists() ? snap.data() : {};
}

/**
 * Ascolta i risultati in real-time (competizione attuale).
 * @param {Function} callback  fn(risultati)
 * @returns unsubscribe function
 */
export function onRisultatiSnapshot(callback) {
  return onSnapshot(compDoc('risultati', 'ufficiali'), (snap) => {
    callback(snap.exists() ? snap.data() : {});
  });
}

/**
 * Aggiorna parzialmente i risultati (solo admin), competizione attuale.
 * @param {Object} patch  Oggetto con i campi da aggiornare (dot-notation Firestore)
 */
export async function patchRisultati(patch) {
  await updateDoc(compDoc('risultati', 'ufficiali'), patch);
}

/**
 * Scrive i risultati ufficiali in modalità merge (crea il documento se non esiste).
 * Più sicuro di patchRisultati quando il documento potrebbe non esistere ancora.
 * @param {Object} dati
 */
export async function setRisultati(dati) {
  await setDoc(compDoc('risultati', 'ufficiali'), {
    ...dati,
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

/**
 * Rimuove un singolo match dal bracket dei risultati ufficiali.
 * Necessario perché il merge NON cancella i campi: per togliere un override
 * (e farlo tornare gestibile dall'API) serve una delete esplicita del path.
 * @param {string} roundId  es. 'R128'
 * @param {string} mid      es. 'R128_32'
 */
export async function deleteRisultatoMatch(roundId, mid) {
  await updateDoc(compDoc('risultati', 'ufficiali'), {
    [`bracket.${roundId}.${mid}`]: deleteField(),
    updatedAt: serverTimestamp(),
  });
}

// ── CLASSIFICA ────────────────────────────────────────

/**
 * Carica la classifica pre-calcolata (documento singleton, aggiornato dalla
 * Cloud Function) della competizione attuale.
 * @returns {Array} Array di { uid, nome, totale, breakdown, spareggio }
 */
export async function getClassifica() {
  const snap = await getDoc(compDoc('classifica', 'snapshot'));
  return snap.exists() ? (snap.data().partecipanti || []) : [];
}

/**
 * Ascolta la classifica in real-time (competizione attuale).
 * @param {Function} callback  fn(array)
 * @returns unsubscribe function
 */
export function onClassificaSnapshot(callback) {
  return onSnapshot(compDoc('classifica', 'snapshot'), (snap) => {
    callback(snap.exists() ? (snap.data().partecipanti || []) : []);
  });
}

/**
 * Salva (sovrascrive) la classifica pre-calcolata. Usato dal ricalcolo manuale admin.
 * @param {Array} partecipanti  [{ id, nome, totale, breakdown, spareggio }]
 */
export async function saveClassifica(partecipanti) {
  await setDoc(compDoc('classifica', 'snapshot'), {
    partecipanti,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Salva il timestamp dell'ultimo aggiornamento classifica (scritto dalla Cloud Function).
 */
export async function getClassificaUpdatedAt() {
  const snap = await getDoc(compDoc('classifica', 'snapshot'));
  if (!snap.exists()) return null;
  const ts = snap.data().updatedAt;
  return ts ? ts.toDate() : null;
}

// ── CASCHI ────────────────────────────────────────────
// Il casco di ogni partecipante (js/caschi.js). Collezione globale `caschi/{uid}`:
// leggibile da tutti gli approvati, scrivibile solo dal proprietario (firestore.rules).

/** Tutti i caschi scelti: { [uid]: { base, accento, visiera, trama } }. */
export async function getCaschi() {
  const snap = await getDocs(collection(db(), 'caschi'));
  const out = {};
  snap.docs.forEach(d => { out[d.id] = d.data(); });
  return out;
}

/** Salva il proprio casco (solo i quattro campi ammessi dalle regole). */
export async function saveCasco(uid, c) {
  await setDoc(doc(db(), 'caschi', uid), {
    base: c.base, accento: c.accento, visiera: c.visiera, trama: c.trama,
    updatedAt: serverTimestamp(),
  });
}

// ── ELENCO PARTECIPANTI (nomi visibili a tutti gli approvati) ───
// Collezione globale `elenco/{uid}: { nome }`: serve per scegliere il compagno di scuderia
// anche se la classifica non esiste ancora o non include chi non ha pronostici.

/** Ascolta l'elenco in real-time. @returns unsubscribe */
export function onElencoSnapshot(callback, onError) {
  return onSnapshot(collection(db(), 'elenco'), (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, nome: d.data().nome || '' })));
  }, onError);
}

/** Scrive il proprio nome nell'elenco (idempotente). */
export async function saveMioElenco(uid, nome) {
  await setDoc(doc(db(), 'elenco', uid), { nome: String(nome || '').slice(0, 40) || '—', updatedAt: serverTimestamp() });
}

/** Admin: riempie l'elenco per tutti i partecipanti approvati { [uid]: nome }. */
export async function saveElencoAdmin(nomi) {
  await Promise.all(Object.entries(nomi).map(([uid, nome]) =>
    setDoc(doc(db(), 'elenco', uid), { nome: String(nome || '').slice(0, 40) || '—', updatedAt: serverTimestamp() })));
}

// ── SCUDERIE (coppie, competizione attuale) ───────────
// competizioni/{id}/scuderie/{uid del creatore}: { nome, membri, invitato, updatedAt }.
// Le transizioni ammesse (crea, invita, accetta, rifiuta, rinomina, esci) sono nelle regole.

/** Ascolta tutte le scuderie in real-time. @returns unsubscribe */
export function onScuderieSnapshot(callback, onError) {
  return onSnapshot(compCol('scuderie'), (snap) => {
    callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, onError);
}

const scud = (sid) => doc(db(), 'competizioni', competizioneAttuale(), 'scuderie', sid);

export async function creaScuderia(uid, nome) {
  await setDoc(scud(uid), { nome: nome.trim(), membri: [uid], invitato: null, updatedAt: serverTimestamp() });
}
export async function rinominaScuderia(sid, nome) {
  await updateDoc(scud(sid), { nome: nome.trim(), updatedAt: serverTimestamp() });
}
/** Il creatore invita `uidInvitato` (o annulla l'invito con null). */
export async function invitaInScuderia(sid, uidInvitato) {
  await updateDoc(scud(sid), { invitato: uidInvitato || null, updatedAt: serverTimestamp() });
}
/** L'invitato accetta: `membri` deve essere esattamente i membri attuali + lui. */
export async function accettaInvito(sid, membriAttuali, uid) {
  await updateDoc(scud(sid), { membri: [...membriAttuali, uid], invitato: null, updatedAt: serverTimestamp() });
}
export async function rifiutaInvito(sid) {
  await updateDoc(scud(sid), { invitato: null, updatedAt: serverTimestamp() });
}
/** Il compagno (non il creatore) lascia la scuderia: resta solo il creatore. */
export async function esciDaScuderia(sid) {
  await updateDoc(scud(sid), { membri: [sid], updatedAt: serverTimestamp() });
}
export async function eliminaScuderia(sid) {
  await deleteDoc(scud(sid));
}

// ── PARTECIPANTI ──────────────────────────────────────

/**
 * Carica tutti i partecipanti.
 * @returns {Array} [{ id, nome, isAdmin }]
 */
export async function getPartecipanti() {
  const snap = await getDocs(collection(db(), 'partecipanti'));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

/**
 * Aggiorna i dati di un partecipante (solo admin).
 */
export async function updatePartecipante(uid, patch) {
  await updateDoc(doc(db(), 'partecipanti', uid), patch);
}

// ── SISTEMA ───────────────────────────────────────────
// (pronostici aperti/chiusi: tutto per-competizione)

/**
 * Legge la configurazione di sistema (es. pronostici aperti/chiusi)
 * della competizione attuale.
 */
export async function getSistema() {
  const snap = await getDoc(compDoc('sistema', 'config'));
  return snap.exists() ? snap.data() : {};
}

/**
 * Aggiorna la configurazione di sistema (solo admin), competizione attuale.
 */
export async function updateSistema(patch) {
  await setDoc(compDoc('sistema', 'config'), patch, { merge: true });
}

/**
 * Ascolta la configurazione di sistema in real-time (competizione attuale).
 */
export function onSistemaSnapshot(callback) {
  return onSnapshot(compDoc('sistema', 'config'), (snap) => {
    callback(snap.exists() ? snap.data() : {});
  });
}

