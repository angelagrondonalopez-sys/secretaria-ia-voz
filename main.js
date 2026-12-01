/*!
 * main.js · Formulario de prueba gratis (popup), envío de leads y transcripciones
 * Secretaria IA · Grupo Loang
 *
 * ENDPOINT: el mismo que la landing de Google Ads en producción
 * (secretaria-ia-149.onrender.com → main.js): Web3Forms, POST JSON a
 * https://api.web3forms.com/submit con la misma access_key. Web3Forms acepta
 * campos libres y los reenvía por email al correo asociado a esa clave, así que
 * los leads y las conversaciones con Cristina llegan al mismo buzón que los
 * leads actuales. Conversión de Google Ads: mismo tag AW-18597096565 y la misma
 * etiqueta de conversión de formulario.
 *
 * Nada se guarda en el navegador (ni cookies ni localStorage con datos personales).
 * Solo se usa sessionStorage para recordar que el popup ya se mostró.
 */
(function () {
  'use strict';

  var CONFIG = {
    endpoint: 'https://api.web3forms.com/submit',
    accessKey: '5dedf6c3-c29d-44ff-9613-41d0ce4189f7',      // misma clave que la landing en producción
    // Copia de seguridad por FormSubmit (la 1.ª vez llega un correo «Activate» que hay que pulsar). Vacío = sin copia.
    backupEndpoint: 'https://formsubmit.co/ajax/angelagrondonalopez@gmail.com',
    fromName: 'Secretaria IA · Grupo Loang',
    landingName: 'Landing voz Cristina v2',
    adsId: 'AW-18597096565',
    adsFormLabel: 'rk7NCKqV7L8dEPXY5KNF',                    // conversión «formulario»
    adsTelLabel: 'H6OmCK2V7L8dEPXY5KNF',                     // conversión «clic en teléfono»
    popupDelayMs: 25000
  };

  function conversion(kind) {
    if (typeof window.gtag !== 'function') return;
    var label = kind === 'tel' ? CONFIG.adsTelLabel : CONFIG.adsFormLabel;
    window.gtag('event', 'conversion', { send_to: CONFIG.adsId + '/' + label });
  }
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('a[href^="tel:"]')) conversion('tel'); });

  function madridNow() { return new Date().toLocaleString('es-ES', { timeZone: 'Europe/Madrid' }); }
  function tracking() {
    var q = new URLSearchParams(location.search), utm = [];
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (k) { if (q.get(k)) utm.push(k + '=' + q.get(k)); });
    return { gclid: q.get('gclid') || '—', utm: utm.join('&') || '—' };
  }
  function transcriptData() {
    var T = window.CristinaTranscript;
    return T && T.visitorCount() > 0 ? T.toData('formulario de prueba enviado') : null;
  }

  function postOne(url, payload, keepalive) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
      keepalive: !!keepalive
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json().catch(function () { return {}; });
    }).then(function (d) {
      if (d && (d.success === false || d.success === 'false')) throw new Error(d.message || 'Envío rechazado');
      return d;
    });
  }
  /** Copia para FormSubmit: mismos campos, con _subject en vez de access_key/subject. */
  function backupPayload(payload) {
    var b = { _subject: payload.subject, _template: 'table', _captcha: 'false' };
    Object.keys(payload).forEach(function (k) { if (k !== 'access_key' && k !== 'subject' && k !== 'from_name') b[k] = payload[k]; });
    return b;
  }
  /** Envía por Web3Forms y (si hay) por la copia; vale con que llegue por una de las dos. */
  function postJSON(payload, keepalive) {
    var vias = [postOne(CONFIG.endpoint, payload, keepalive)];
    if (CONFIG.backupEndpoint) vias.push(postOne(CONFIG.backupEndpoint, backupPayload(payload), keepalive));
    return new Promise(function (resolve, reject) {
      var pend = vias.length, lastErr;
      vias.forEach(function (v) {
        v.then(resolve, function (e) { lastErr = e; if (--pend === 0) reject(lastErr); });
      });
    });
  }

  var LeadAPI = window.LeadAPI = {
    /**
     * Envía el lead del popup «Quiero más información» (con la conversación con Cristina, si la hubo).
     * @param {{negocio:string,email:string,telefono:string,plan:string,privacidad:boolean}} data
     * @returns {Promise}
     */
    sendLead: function (data) {
      var t = tracking(), conv = transcriptData();
      var payload = {
        access_key: CONFIG.accessKey,
        subject: 'Nueva solicitud de información Secretaria IA · ' + (data.negocio || 'sin nombre') + ' · landing voz v2',
        from_name: CONFIG.fromName,
        'Nombre del negocio': data.negocio,
        empresa_cristina: (conv && conv.businessName) || data.negocio || '',
        Telefono: data.telefono,
        Plan: data.plan || 'No indicado',
        Landing: CONFIG.landingName,
        'Acepta privacidad': data.privacidad ? 'Sí' : 'No',
        'Habló con Cristina': conv ? 'Sí (' + conv.channel + ', ' + conv.messages.length + ' mensajes)' : 'No',
        'Conversación con Cristina': conv ? conv.text : '—',
        GCLID: t.gclid, UTM: t.utm, Pagina: location.href, Fecha: madridNow()
      };
      return postJSON(payload).then(function (d) {
        if (conv && window.CristinaTranscript) window.CristinaTranscript.markSent();
        conversion('form');
        return d;
      });
    },

    /** Envía una petición rápida de llamada (solo teléfono). */
    sendCallback: function (telefono) {
      var t = tracking(), conv = transcriptData();
      return postJSON({
        access_key: CONFIG.accessKey,
        subject: 'Quiere que le llamen · ' + telefono + ' · landing voz v2',
        from_name: CONFIG.fromName,
        Telefono: telefono,
        empresa_cristina: (conv && conv.businessName) || '',
        'Acepta privacidad': 'Sí',
        'Conversación con Cristina': conv ? conv.text : '—',
        Landing: CONFIG.landingName,
        GCLID: t.gclid, UTM: t.utm, Pagina: location.href, Fecha: madridNow()
      }).then(function (d) { conversion('form'); return d; });
    },

    /**
     * Envía la conversación con Cristina aunque no se haya rellenado el formulario.
     * Se llama al terminar la conversación (botón «Terminar», 2 min sin actividad o al salir).
     * Al salir de la página se usa navigator.sendBeacon (FormData), que sobrevive al cierre.
     * @param {object} transcript  CristinaTranscript.toData()
     * @param {{beacon?:boolean}} opts
     */
    sendTranscript: function (transcript, opts) {
      if (!transcript || !transcript.messages || !transcript.messages.length) return Promise.resolve();
      var t = tracking();
      var fields = {
        access_key: CONFIG.accessKey,
        subject: 'Conversación con Cristina · ' + (transcript.businessName || 'visitante sin identificar') + ' · landing voz v2',
        from_name: CONFIG.fromName,
        'Nombre del negocio': transcript.businessName || '—',
        empresa_cristina: transcript.businessName || '',
        Sector: transcript.sector || '—',
        'Canal': transcript.channel || '—',
        'Motivo del envío': transcript.reason,
        Inicio: new Date(transcript.startedAt).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' }),
        Fin: madridNow(),
        'Mensajes': String(transcript.messages.length),
        'Conversación con Cristina': transcript.text,
        'ID conversación': transcript.id,
        Landing: CONFIG.landingName,
        GCLID: t.gclid, UTM: t.utm, Pagina: location.href
      };
      if (opts && opts.beacon && navigator.sendBeacon) {
        var fd = new FormData();
        Object.keys(fields).forEach(function (k) { fd.append(k, fields[k]); });
        navigator.sendBeacon(CONFIG.endpoint, fd);
        if (CONFIG.backupEndpoint) {
          var fd2 = new FormData(), bp = backupPayload(fields);
          Object.keys(bp).forEach(function (k) { fd2.append(k, bp[k]); });
          navigator.sendBeacon(CONFIG.backupEndpoint, fd2);
        }
        return Promise.resolve();
      }
      return postJSON(fields, true).catch(function (e) { if (window.console) console.warn('No se pudo enviar la conversación:', e.message); });
    }
  };

  /* ===================== Popup «Quiero más información» ===================== */
  var modal = document.getElementById('trial-modal');
  var trialForm = document.getElementById('trial-form');
  var okBox = document.getElementById('trial-ok');
  var errBox = document.getElementById('trial-err');
  var lastFocus = null;
  var POPUP_KEY = 'svoz-popup-auto';

  function focusables() { return modal.querySelectorAll('a[href], button:not([disabled]), input:not([type=hidden]):not([tabindex="-1"]), select'); }

  function openModal(opts) {
    opts = opts || {};
    if (!modal.hidden) return;
    lastFocus = document.activeElement;
    if (opts.negocio) trialForm.elements.negocio.value = opts.negocio;
    else if (!trialForm.elements.negocio.value && window.CristinaTranscript && window.CristinaTranscript.businessName) trialForm.elements.negocio.value = window.CristinaTranscript.businessName;
    if (opts.plan) trialForm.elements.plan.value = opts.plan;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    var first = trialForm.elements.negocio.value ? trialForm.elements.telefono : trialForm.elements.negocio;
    setTimeout(function () { (okBox.hidden ? first : okBox.querySelector('button')).focus(); }, 30);
  }
  function closeModal() {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  window.TrialModal = { open: openModal, close: closeModal };

  modal.addEventListener('click', function (e) { if (e.target.hasAttribute('data-close')) closeModal(); });
  document.addEventListener('keydown', function (e) {
    if (modal.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); }
    if (e.key === 'Tab') { // foco atrapado dentro del popup
      var f = Array.prototype.filter.call(focusables(), function (el) { return el.offsetParent !== null; });
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });

  // Botones de planes y otros CTA
  document.querySelectorAll('[data-open-trial]').forEach(function (b) {
    b.addEventListener('click', function (e) { e.preventDefault(); openModal({ plan: b.getAttribute('data-plan') || '' }); });
  });

  // Apertura automática: una vez por sesión, a los ~25 s o con intención de salida.
  function autoOpen() {
    try { if (sessionStorage.getItem(POPUP_KEY)) return; } catch (e) {}
    // No interrumpimos si está hablando con Cristina (activo hace menos de 20 s).
    var w = document.getElementById('cristina');
    var last = w && Number(w.dataset.lastActive || 0);
    if (last && Date.now() - last < 20000) { setTimeout(autoOpen, 10000); return; }
    if (!modal.hidden) return;
    try { sessionStorage.setItem(POPUP_KEY, '1'); } catch (e) {}
    openModal();
  }
  setTimeout(autoOpen, CONFIG.popupDelayMs);
  document.addEventListener('mouseout', function (e) { if (!e.relatedTarget && e.clientY <= 0) autoOpen(); });

  // Envío del formulario
  function digits(s) { return String(s || '').replace(/\D/g, ''); }
  trialForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var el = trialForm.elements, tel = el.telefono;
    var d = digits(tel.value);
    tel.setCustomValidity(d.length >= 9 && d.length <= 15 ? '' : 'Escribe un teléfono válido (al menos 9 dígitos).');
    if (!trialForm.checkValidity()) { trialForm.reportValidity(); return; }
    errBox.hidden = true;
    if (el._honey.value) { trialForm.hidden = true; okBox.hidden = false; return; } // bot

    var btn = trialForm.querySelector('button[type=submit]'), label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Enviando…';
    LeadAPI.sendLead({
      negocio: el.negocio.value.trim(), telefono: el.telefono.value.trim(),
      plan: el.plan.value, privacidad: el.privacidad.checked
    }).then(function () {
      trialForm.reset(); trialForm.hidden = true; okBox.hidden = false; okBox.querySelector('button').focus();
    }).catch(function (err) {
      if (window.console) console.warn('Envío del formulario no completado:', err && err.message);
      errBox.hidden = false;
    }).then(function () { btn.disabled = false; btn.textContent = label; });
  });
  trialForm.elements.telefono.addEventListener('input', function () { this.setCustomValidity(''); });

  /* ===================== «¿Quieres que te llamen?» en dos pasos ===================== */
  var cm = document.getElementById('callme');
  if (cm) {
    var cq = cm.querySelector('[data-step="q"]'), cf = cm.querySelector('[data-step="f"]'), cok = cm.querySelector('[data-step="ok"]'), cerr = cm.querySelector('[data-callme-err]');
    cm.querySelector('[data-callme-yes]').addEventListener('click', function () { cq.hidden = true; cf.hidden = false; cf.elements.telefono.focus(); });
    cm.querySelector('[data-callme-no]').addEventListener('click', function () { cm.hidden = true; });
    cf.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = digits(cf.elements.telefono.value);
      if (d.length < 9 || d.length > 15 || !cf.elements.privacidad.checked) { cerr.textContent = 'Revisa el teléfono y marca la casilla.'; cerr.hidden = false; return; }
      cerr.hidden = true;
      if (cf.elements._honey.value) { cf.hidden = true; cok.hidden = false; return; }
      var b = cf.querySelector('button[type=submit]'); b.disabled = true; b.textContent = 'Enviando…';
      LeadAPI.sendCallback(cf.elements.telefono.value.trim()).then(function () { cf.hidden = true; cok.hidden = false; })
        .catch(function () { cerr.textContent = 'No se ha podido enviar. Llámanos al 639 792 807.'; cerr.hidden = false; })
        .then(function () { b.disabled = false; b.textContent = 'Llamadme'; });
    });
  }
})();
