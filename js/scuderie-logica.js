/**
 * FORMULITO — scuderie-logica.js
 * Calcolo puro (nessun accesso a Firebase né al DOM) della classifica a scuderie.
 *
 * Una scuderia è una coppia di partecipanti: il suo punteggio è la somma dei totali
 * dei due membri nella competizione. Documento Firestore (competizioni/{id}/scuderie/{sid}):
 *   { nome, membri: [uid] | [uid, uid], invitato: uid|null, updatedAt }
 *
 * Se per errore o per gara tra due inviti un partecipante comparisse in più scuderie,
 * conta solo nella prima (ordine per id): non si sommano mai i suoi punti due volte.
 */

/** Rende 1 se l'array ha esattamente due membri validi. */
export const completa = (s) => Array.isArray(s?.membri) && new Set(s.membri.filter(Boolean)).size === 2;

/**
 * @param {Array} scuderie       documenti { id, nome, membri, invitato }
 * @param {Array} partecipanti   righe della classifica { id, nome, totale, spareggio }
 * @returns {{ classifica:Array, incomplete:Array, scuderiaDi:Object }}
 *   classifica: scuderie complete ordinate per punti, con posizione `_pos` (gestisce i pari merito)
 *   incomplete: scuderie con un solo membro (in attesa del compagno)
 *   scuderiaDi: { [uid]: id scuderia } per chi appartiene a una scuderia
 */
export function classificaScuderie(scuderie, partecipanti) {
  const per = new Map((partecipanti || []).map(p => [p.id, p]));
  const scuderiaDi = {};
  const complete = [], incomplete = [];

  [...(scuderie || [])].sort((a, b) => String(a.id).localeCompare(String(b.id))).forEach(s => {
    // un partecipante conta solo nella sua prima scuderia
    const membri = [...new Set((s.membri || []).filter(Boolean))].filter(uid => !scuderiaDi[uid]);
    membri.forEach(uid => { scuderiaDi[uid] = s.id; });
    const righe = membri.map(uid => {
      const p = per.get(uid);
      return { id: uid, nome: p?.nome || '—', totale: Number(p?.totale) || 0 };
    });
    const voce = { id: s.id, nome: s.nome || 'Scuderia', membri: righe, invitato: s.invitato || null };
    if (righe.length === 2) {
      voce.totale = righe[0].totale + righe[1].totale;
      voce.migliore = Math.max(righe[0].totale, righe[1].totale);
      complete.push(voce);
    } else {
      incomplete.push(voce);
    }
  });

  // punti DESC; a pari punti vince la scuderia col miglior singolo, poi ordine alfabetico
  complete.sort((a, b) =>
    (b.totale - a.totale) || (b.migliore - a.migliore) || a.nome.localeCompare(b.nome, 'it'));
  complete.forEach((s, i) => {
    const prev = complete[i - 1];
    s._pos = (prev && prev.totale === s.totale && prev.migliore === s.migliore) ? prev._pos : i + 1;
  });

  return { classifica: complete, incomplete, scuderiaDi };
}

/** Nome valido per le regole: stringa di 2–24 caratteri (dopo il trim). */
export function nomeScuderiaValido(nome) {
  const n = String(nome ?? '').trim();
  return n.length >= 2 && n.length <= 24;
}

/** Inviti rivolti a `uid` (scuderie con un solo membro che hanno invitato proprio lui). */
export function invitiPer(scuderie, uid) {
  return (scuderie || []).filter(s => s.invitato === uid && (s.membri || []).length === 1);
}
