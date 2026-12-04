/**
 * FORMULITO — scuderie.js
 * Vista "Scuderie" della classifica: coppie di partecipanti che sommano i punti.
 * Logica di calcolo in scuderie-logica.js; qui solo interfaccia e azioni.
 *
 * Flusso: chi non ha una scuderia ne crea una (con un nome) → invita un compagno →
 * il compagno accetta dal suo telefono → la scuderia entra in classifica.
 * Ciascun membro può rinominarla in ogni momento.
 */

import {
  creaScuderia, rinominaScuderia, invitaInScuderia, accettaInvito,
  rifiutaInvito, esciDaScuderia, eliminaScuderia,
} from './db.js';
import { showToast } from './ui.js';
import { classificaScuderie, invitiPer, nomeScuderiaValido } from './scuderie-logica.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Monta la vista nel contenitore. Restituisce { aggiorna({scuderie, partecipanti}), distruggi() }.
 * @param {HTMLElement} box
 * @param {{meId:string, nomeMio:string, onScheda:Function}} opts
 */
export function montaScuderie(box, { meId, nomeMio = '', onScheda } = {}) {
  let _scuderie = [], _partecipanti = [];
  let _errori = { elenco: false, scuderie: false };   // letture fallite (di solito: regole non pubblicate)
  let _bozza = { nome: '', rinomina: '' };           // testi in corso, per non perderli a ogni aggiornamento
  const ac = new AbortController();

  function render() {
    const { classifica, incomplete, scuderiaDi } = classificaScuderie(_scuderie, _partecipanti);
    const mia = _scuderie.find(s => s.id === scuderiaDi[meId]);
    const inviti = invitiPer(_scuderie, meId).filter(s => s.id !== mia?.id);
    const nome = (uid) => _partecipanti.find(p => p.id === uid)?.nome || '—';

    box.innerHTML = `
      ${_errori.scuderie ? '<div class="sc-card sc-card--errore">Non riesco a leggere le scuderie: le regole Firestore non sono state ancora pubblicate. Da terminale: <code>firebase deploy --only firestore:rules</code></div>' : ''}
      ${_renderMia(mia, inviti, scuderiaDi, nome)}
      <div class="sc-titolo">Classifica scuderie</div>
      ${classifica.length ? `<div class="classifica-list sc-list">${classifica.map(s => _riga(s, mia)).join('')}</div>`
        : '<div class="sc-vuoto">Nessuna scuderia completa ancora. Forma la tua coppia qui sopra!</div>'}
      ${incomplete.length ? `<div class="sc-titolo sc-titolo--sec">In attesa del compagno</div>
        <div class="sc-attesa">${incomplete.map(s => `<span class="sc-pill">${esc(s.nome)} · ${esc(s.membri[0]?.nome || nome(s.id))}</span>`).join('')}</div>` : ''}`;
    _lega();
  }

  function _riga(s, mia) {
    const pos = s._pos === 1 ? '🥇' : s._pos === 2 ? '🥈' : s._pos === 3 ? '🥉' : `${s._pos}°`;
    const mio = mia && s.id === mia.id ? ' row-me' : '';
    return `
      <div class="classifica-row sc-row${mio}">
        <div class="row-pos">${pos}</div>
        <div class="row-info">
          <span class="row-nome">🏎️ ${esc(s.nome)}${mio ? ' <span class="badge-tu">La tua</span>' : ''}</span>
          <div class="row-breakdown">${s.membri.map(m => `<button type="button" class="bd-chip sc-membro" data-uid="${esc(m.id)}">${esc(m.nome)}: <strong>${m.totale}</strong></button>`).join('')}</div>
        </div>
        <div class="row-totale">${s.totale}</div>
      </div>`;
  }

  function _renderMia(mia, inviti, scuderiaDi, nome) {
    let h = '';
    // inviti ricevuti (solo se non si è già in una scuderia)
    if (!mia && inviti.length) {
      h += inviti.map(s => `
        <div class="sc-card sc-card--invito">
          <div><strong>${esc(nome(s.id))}</strong> ti ha invitato nella scuderia <strong>${esc(s.nome)}</strong>.</div>
          <div class="sc-azioni">
            <button type="button" class="btn btn-primary" data-azione="accetta" data-sid="${esc(s.id)}">Accetta</button>
            <button type="button" class="btn" data-azione="rifiuta" data-sid="${esc(s.id)}">Rifiuta</button>
          </div>
        </div>`).join('');
    }

    if (!mia) {
      h += `
        <div class="sc-card">
          <div class="sc-card-t">Crea la tua scuderia</div>
          <div class="sc-card-d">Fate coppia con un altro partecipante: contano i punti di tutti e due. Poi scegli il nome (puoi cambiarlo quando vuoi).</div>
          <div class="sc-form">
            <input id="sc-nome-nuova" class="field-input" maxlength="24" placeholder="Nome scuderia" value="${esc(_bozza.nome || 'Scuderia ' + nomeMio)}">
            <button type="button" class="btn btn-primary" data-azione="crea">Crea</button>
          </div>
        </div>`;
      return h;
    }

    const completa = mia.membri.length === 2;
    const compagnoUid = mia.membri.find(u => u !== meId);
    h += `
      <div class="sc-card">
        <div class="sc-card-t">La tua scuderia${completa ? ' · con ' + esc(nome(compagnoUid)) : ''}</div>
        <label class="sc-label" for="sc-nome-mia">Nome della scuderia (lo possono cambiare entrambi)</label>
        <div class="sc-form">
          <input id="sc-nome-mia" class="field-input" maxlength="24" value="${esc(_bozza.rinomina || mia.nome)}">
          <button type="button" class="btn btn-primary sc-rinomina" data-azione="rinomina" data-sid="${esc(mia.id)}">✏️ Rinomina</button>
        </div>`;
    if (!completa) {
      if (mia.invitato) {
        h += `<div class="sc-card-d">Invito inviato a <strong>${esc(nome(mia.invitato))}</strong>: in attesa che accetti.</div>
          <div class="sc-azioni"><button type="button" class="btn" data-azione="annulla" data-sid="${esc(mia.id)}">Annulla invito</button></div>`;
      } else {
        const liberi = _partecipanti.filter(p => p.id !== meId && !scuderiaDi[p.id]).sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'it'));
        // Il blocco "Invita" c'è SEMPRE: se la lista è vuota lo si vede disabilitato, con il motivo.
        const altri = _partecipanti.some(p => p.id !== meId);
        let motivo = '';
        if (_errori.elenco) motivo = 'Non riesco a leggere l\'elenco dei partecipanti: le regole Firestore non sono state pubblicate (firebase deploy --only firestore:rules).';
        else if (!liberi.length) motivo = altri
          ? 'Tutti gli altri partecipanti hanno già una scuderia.'
          : 'Nessun altro partecipante in elenco: compaiono quando aprono l\'app (o quando un admin apre l\'app).';
        h += `
          <div class="sc-card-d">Scegli il tuo compagno di scuderia (anche chi non ha ancora fatto il pronostico):</div>
          <div class="sc-form">
            <select id="sc-invita" class="field-input" ${liberi.length ? '' : 'disabled'}>${liberi.length
              ? liberi.map(p => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('')
              : '<option>— nessuno disponibile —</option>'}</select>
            <button type="button" class="btn btn-primary" data-azione="invita" data-sid="${esc(mia.id)}" ${liberi.length ? '' : 'disabled'}>Invita</button>
          </div>
          ${motivo ? `<div class="sc-card-d sc-avviso">${esc(motivo)}</div>` : ''}`;
      }
    }
    // uscire / sciogliere
    h += `<div class="sc-azioni">${meId === mia.id
      ? `<button type="button" class="btn sc-danger" data-azione="elimina" data-sid="${esc(mia.id)}">Sciogli scuderia</button>`
      : `<button type="button" class="btn sc-danger" data-azione="esci" data-sid="${esc(mia.id)}">Esci dalla scuderia</button>`}</div>
      </div>`;
    return h;
  }

  async function _esegui(azione, sid, btn) {
    const mia = _scuderie.find(s => s.membri?.includes(meId));
    if (btn) btn.disabled = true;
    try {
      if (azione === 'crea') {
        const n = box.querySelector('#sc-nome-nuova')?.value ?? '';
        if (!nomeScuderiaValido(n)) { showToast('Il nome deve avere tra 2 e 24 caratteri.', 'warning'); return; }
        await creaScuderia(meId, n); _bozza.nome = '';
        showToast('Scuderia creata. Ora invita il tuo compagno!');
      } else if (azione === 'rinomina') {
        const n = box.querySelector('#sc-nome-mia')?.value ?? '';
        if (!nomeScuderiaValido(n)) { showToast('Il nome deve avere tra 2 e 24 caratteri.', 'warning'); return; }
        await rinominaScuderia(sid, n); _bozza.rinomina = '';
        showToast('Nome aggiornato.');
      } else if (azione === 'invita') {
        const uid = box.querySelector('#sc-invita')?.value;
        if (!uid) return;
        await invitaInScuderia(sid, uid);
        showToast('Invito inviato.');
      } else if (azione === 'annulla') {
        await invitaInScuderia(sid, null);
      } else if (azione === 'accetta') {
        if (mia) { showToast('Fai già parte di una scuderia.', 'warning'); return; }
        const s = _scuderie.find(x => x.id === sid);
        if (!s || s.membri.length !== 1 || s.invitato !== meId) { showToast("L'invito non è più valido.", 'warning'); return; }
        await accettaInvito(sid, s.membri, meId);
        showToast(`Benvenuto in ${s.nome}!`);
      } else if (azione === 'rifiuta') {
        await rifiutaInvito(sid);
      } else if (azione === 'esci') {
        if (!confirm('Vuoi uscire dalla scuderia?')) return;
        await esciDaScuderia(sid);
      } else if (azione === 'elimina') {
        if (!confirm('Sciogliere la scuderia? Il compagno resta senza scuderia.')) return;
        await eliminaScuderia(sid);
      }
    } catch (err) {
      console.error('[scuderie]', err);
      const perm = err?.code === 'permission-denied';
      showToast(perm ? 'Operazione non consentita (controlla di non avere già una scuderia).' : 'Errore: riprova.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function _lega() {
    box.querySelectorAll('[data-azione]').forEach(b =>
      b.addEventListener('click', () => _esegui(b.dataset.azione, b.dataset.sid, b)));
    box.querySelectorAll('.sc-membro').forEach(b =>
      b.addEventListener('click', () => onScheda && onScheda(b.dataset.uid)));
    // conserva quello che si sta scrivendo se la lista si aggiorna in tempo reale
    box.querySelector('#sc-nome-nuova')?.addEventListener('input', e => { _bozza.nome = e.target.value; });
    box.querySelector('#sc-nome-mia')?.addEventListener('input', e => { _bozza.rinomina = e.target.value; });
  }

  render();
  return {
    aggiorna({ scuderie, partecipanti, errori }) {
      if (scuderie) _scuderie = scuderie;
      if (partecipanti) _partecipanti = partecipanti;
      if (errori) _errori = { ..._errori, ...errori };
      // non ridisegnare mentre si sta scrivendo nel campo del nome
      if (box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
      render();
    },
    distruggi() { ac.abort(); box.innerHTML = ''; },
  };
}
