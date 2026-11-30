/*!
 * voice-widget.js · Asistente de voz «Cristina» incrustada en la landing
 * Secretaria IA · Grupo Loang
 *
 * Cómo funciona:
 *  1. Al activar el widget (primer clic en el micro, en «Hablar con Cristina» o al escribir)
 *     suena el saludo GRABADO de Cristina (cristina-saludo.mp3).
 *  2. El visitante pulsa el micro y habla → Web Speech API (SpeechRecognition, es-ES)
 *     lo pasa a texto. Si el navegador no lo permite, puede escribir.
 *  3. getAssistantReply(texto) devuelve la respuesta → se muestra en burbuja y
 *     speak(texto) la dice en alto con speechSynthesis (mejor voz femenina es-ES).
 *  4. Toda la conversación se guarda EN MEMORIA (Transcript) durante la visita:
 *     - va dentro del lead cuando se envía el formulario de prueba (main.js),
 *     - y se manda sola con sendTranscript() al terminar la conversación
 *       (botón «Terminar», 2 min sin actividad o al salir de la página).
 *
 * PUNTOS DE ENCHUFE para un backend real (ElevenLabs, Vapi, OpenAI Realtime…):
 *  - getAssistantReply(text, ctx)  → sustituir por una llamada a tu agente de IA.
 *  - speak(text)                   → sustituir por el TTS con la voz clonada de Cristina.
 *  - LeadAPI.sendTranscript(data)  → en main.js (mismo endpoint que el formulario).
 */
(function () {
  'use strict';

  var KB = window.SecretariaKB;
  var root = document.getElementById('cristina');
  if (!root || !KB) return;

  var IDLE_MS = 2 * 60 * 1000;          // 2 min sin actividad = conversación terminada
  var GREETING_TEXT = 'Hola, soy la secretaria con inteligencia artificial de tu empresa. Atiendo tu teléfono las 24 horas, doy citas en el calendario y me integro con la centralita que ya tienes.';
  var NAME_PROMPT = 'Para empezar, ¿cómo se llama tu empresa?';
  var PLACEHOLDER_ASK = 'Pregúntale lo que quieras…';

  var $ = function (sel) { return root.querySelector(sel); };
  var log = $('[data-log]'), form = $('[data-textform]'), input = $('[data-textinput]');
  var micBtn = $('[data-mic]'), micLabel = $('[data-mic-label]'), status = $('[data-status]');
  var notice = $('[data-notice]'), endBtn = $('[data-end]');
  var greetAudio = document.getElementById('cristina-saludo');
  var demoAudio = document.getElementById('cristina-demo');

  /* =====================================================================
   * Transcript: la conversación en memoria (no se guarda en el navegador)
   * ===================================================================== */
  var Transcript = window.CristinaTranscript = {
    id: 'conv-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    startedAt: null,
    businessName: '',
    sector: '',
    channel: '',             // 'voz', 'texto' o 'voz y texto'
    messages: [],            // { at: ISO, time: 'HH:MM:SS' Madrid, who: 'Visitante'|'Cristina', text, via }
    sentCount: 0,            // cuántos mensajes ya se enviaron con sendTranscript/lead
    add: function (who, text, via) {
      var now = new Date();
      if (!this.startedAt) this.startedAt = now.toISOString();
      this.messages.push({ at: now.toISOString(), time: now.toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid' }), who: who, text: text, via: via || '' });
      if (who === 'Visitante') {
        var v = via === 'voz' ? 'voz' : 'texto';
        this.channel = !this.channel ? v : (this.channel.indexOf(v) === -1 ? 'voz y texto' : this.channel);
      }
    },
    visitorCount: function () { return this.messages.filter(function (m) { return m.who === 'Visitante'; }).length; },
    hasUnsent: function () { return this.visitorCount() > 0 && this.messages.length > this.sentCount; },
    /** Texto legible, una línea por mensaje: "[13:42:05] Visitante (voz): ¿Cuánto cuesta?" */
    toText: function () {
      return this.messages.map(function (m) { return '[' + m.time + '] ' + m.who + (m.via ? ' (' + m.via + ')' : '') + ': ' + m.text; }).join('\n');
    },
    /** Datos listos para enviar (los usa main.js en sendLead y sendTranscript). */
    toData: function (reason) {
      return {
        id: this.id,
        reason: reason || '',
        startedAt: this.startedAt,
        endedAt: new Date().toISOString(),
        businessName: this.businessName,
        sector: this.sector,
        channel: this.channel,
        messages: this.messages.slice(),
        text: this.toText()
      };
    },
    markSent: function () { this.sentCount = this.messages.length; }
  };

  /* =====================================================================
   * Cerebro: AQUÍ se enchufa el backend de IA real
   * ===================================================================== */
  var ctx = { businessName: '', sector: '' };
  /**
   * Devuelve la respuesta de Cristina a lo que ha dicho el visitante.
   * Ahora: base de conocimiento local (kb.js), sin red.
   * Para un agente real: hacer aquí un fetch a tu backend y devolver su texto, p. ej.
   *   return fetch('/api/cristina', {method:'POST', body: JSON.stringify({text, ctx, history: Transcript.messages})})
   *     .then(r => r.json()).then(d => d.text);
   * @param {string} text  Lo que ha dicho/escrito el visitante.
   * @param {{businessName:string, sector:string}} c  Contexto de la conversación.
   * @returns {Promise<string>}
   */
  function getAssistantReply(text, c) {
    var r = KB.reply(text, c);
    return Promise.resolve(r.text);
  }

  /* =====================================================================
   * Voz de salida: speak(text) es el ÚNICO sitio que habla
   * ===================================================================== */
  var tts = window.speechSynthesis || null;
  var voice = null;
  /** Elige la mejor voz femenina en español de España que tenga el navegador. */
  function pickVoice() {
    if (!tts) return;
    var voices = tts.getVoices() || [];
    var es = voices.filter(function (v) { return /^es[-_]ES/i.test(v.lang); });
    if (!es.length) es = voices.filter(function (v) { return /^es/i.test(v.lang); });
    var female = /(elvira|helena|laura|lucia|lucía|monica|mónica|paulina|marisol|esperanza|elena|ximena|triana|abril|irene|female|mujer|google español$)/i;
    voice = es.filter(function (v) { return female.test(v.name) && /natural|online|neural/i.test(v.name); })[0] ||
            es.filter(function (v) { return female.test(v.name); })[0] || es[0] || null;
  }
  if (tts) { pickVoice(); if ('onvoiceschanged' in tts) tts.onvoiceschanged = pickVoice; }

  /**
   * Dice un texto en alto. Devuelve una promesa que se resuelve al terminar.
   * PARA LA VOZ CLONADA DE CRISTINA: sustituir el cuerpo por algo como
   *   return fetch('/api/tts', {method:'POST', body: JSON.stringify({text})})
   *     .then(r => r.blob()).then(b => playAudio(URL.createObjectURL(b)));
   * El resto del widget no cambia.
   * @param {string} text
   * @returns {Promise<void>}
   */
  function speak(text) {
    if (!tts || !window.SpeechSynthesisUtterance) return Promise.resolve();
    tts.cancel();
    // Chrome corta las frases largas: se dice frase a frase.
    var parts = String(text).match(/[^.!?]+[.!?]*/g) || [text];
    return parts.reduce(function (p, part) {
      return p.then(function () {
        return new Promise(function (resolve) {
          var u = new SpeechSynthesisUtterance(part.trim());
          u.lang = 'es-ES';
          if (voice) u.voice = voice;
          u.rate = 0.95; u.pitch = 1;
          u.onend = u.onerror = function () { resolve(); };
          tts.speak(u);
        });
      });
    }, Promise.resolve());
  }

  function stopSpeaking() {
    if (tts) tts.cancel();
    [greetAudio, demoAudio].forEach(function (a) { if (a && !a.paused) a.pause(); });
  }

  /** Reproduce un <audio> y resuelve al acabar (o si falla/no se puede reproducir). */
  function playAudio(el) {
    return new Promise(function (resolve) {
      if (!el) return resolve();
      el.currentTime = 0;
      var done = function () { el.removeEventListener('ended', done); el.removeEventListener('error', done); resolve(); };
      el.addEventListener('ended', done); el.addEventListener('error', done);
      var p = el.play(); if (p && p.catch) p.catch(done);
    });
  }

  /* =====================================================================
   * Reconocimiento de voz (entrada)
   * ===================================================================== */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var secure = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  var canListen = !!SR && secure;
  var rec = null, listening = false, conversationOn = false, busy = false, interimBubble = null;

  if (!canListen) {
    micBtn.disabled = true;
    micLabel.textContent = 'Micro no disponible';
    notice.hidden = false;
    notice.textContent = !SR
      ? 'Tu navegador no permite hablar por voz con Cristina (funciona en Chrome, Edge y Safari). Escríbele aquí abajo y te contesta en alto.'
      : 'Para hablar por voz la página tiene que abrirse con https. Mientras, escríbele aquí abajo.';
  }

  function setStatus(t) { status.textContent = t; }
  function setMic(state) {
    root.setAttribute('data-state', state);
    micBtn.setAttribute('aria-pressed', state === 'listening' ? 'true' : 'false');
    micLabel.textContent = state === 'listening' ? 'Te escucho… (pulsa para parar)' : state === 'speaking' ? 'Cristina está hablando' : state === 'thinking' ? 'Pensando…' : 'Pulsa y habla';
  }

  function startListening() {
    if (!canListen || listening) return;
    stopSpeaking();
    rec = new SR();
    rec.lang = 'es-ES'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    var finalText = '';
    rec.onstart = function () { listening = true; setMic('listening'); setStatus('Te escucho'); };
    rec.onresult = function (e) {
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      showInterim(finalText + interim);
    };
    rec.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        conversationOn = false;
        notice.hidden = false;
        notice.textContent = 'No tengo permiso para usar el micro. Actívalo en el candado de la barra de direcciones o escríbeme aquí abajo.';
      } else if (e.error === 'no-speech') {
        conversationOn = false; setStatus('No te he oído. Pulsa el micro cuando quieras.');
      }
    };
    rec.onend = function () {
      listening = false; clearInterim();
      var t = finalText.trim();
      if (t) handleUser(t, 'voz'); else setMic('idle');
    };
    try { rec.start(); } catch (err) { listening = false; setMic('idle'); }
  }
  function stopListening() { if (rec && listening) { try { rec.stop(); } catch (e) {} } }

  /* =====================================================================
   * Pintar la conversación
   * ===================================================================== */
  function bubble(who, text, extraClass) {
    var li = document.createElement('li');
    li.className = 'msg ' + (who === 'Visitante' ? 'msg-user' : 'msg-bot') + (extraClass ? ' ' + extraClass : '');
    li.textContent = text;
    log.appendChild(li);
    log.scrollTop = log.scrollHeight;
    return li;
  }
  function showInterim(t) { if (!interimBubble) interimBubble = bubble('Visitante', '', 'msg-interim'); interimBubble.textContent = t || '…'; log.scrollTop = log.scrollHeight; }
  function clearInterim() { if (interimBubble) { interimBubble.remove(); interimBubble = null; } }

  /* =====================================================================
   * Flujo de la conversación
   * ===================================================================== */
  var activated = false, idleTimer = null;
  function touch() {
    root.dataset.lastActive = String(Date.now());
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () { endConversation('2 minutos sin actividad'); }, IDLE_MS);
  }

  function updatePlaceholder() {
    if (input) input.placeholder = ctx.businessName ? PLACEHOLDER_ASK : 'Pon el nombre de tu empresa';
  }

  /** Primera activación: saludo grabado de Cristina.
   *  Si entra por voz y aún no hay nombre, después del audio pregunta cómo se llama la empresa.
   *  Si entra escribiendo (opts.skipNamePrompt), no pregunta: el primer texto se trata como nombre si lo parece. */
  function activate(opts) {
    if (activated) return Promise.resolve();
    activated = true;
    root.classList.add('is-active');
    // Si el visitante ya escribió el nombre de su negocio, lo usamos.
    root.classList.add('is-started');
    var heroName = document.getElementById('vw-negocio') || document.getElementById('hero-negocio');
    if (heroName && heroName.value.trim()) setBusiness(heroName.value.trim());
    var askName = !(opts && opts.skipNamePrompt) && !ctx.businessName;
    var follow = askName ? (' ' + NAME_PROMPT) : (ctx.businessName ? ' ¿Qué quieres saber para ' + ctx.businessName + '?' : ' ¿En qué te ayudo?');
    Transcript.add('Cristina', GREETING_TEXT + follow, 'saludo grabado');
    bubble('Cristina', GREETING_TEXT + follow);
    setMic('speaking'); setStatus('Cristina te saluda');
    touch();
    return playAudio(greetAudio).then(function () {
      if (!askName) {
        setMic('idle'); setStatus('Pulsa el micro y pregúntame lo que quieras');
        return;
      }
      setStatus('Dime el nombre de tu empresa');
      return speak(NAME_PROMPT).then(function () {
        setMic('idle');
        setStatus('Dime el nombre de tu empresa o escríbelo abajo');
      });
    });
  }

  function setBusiness(name) {
    name = KB.sanitizeBusinessName ? KB.sanitizeBusinessName(name) : String(name || '').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) return;
    ctx.businessName = name; Transcript.businessName = name;
    updatePlaceholder();
    var heroName = document.getElementById('hero-negocio');
    if (heroName && !heroName.value.trim()) heroName.value = name;
    document.dispatchEvent(new CustomEvent('cristina:business', { detail: name }));
  }

  function handleUser(text, via) {
    if (busy) return;
    busy = true;
    Transcript.add('Visitante', text, via);
    bubble('Visitante', text);
    setMic('thinking');
    touch();
    getAssistantReply(text, ctx).then(function (answer) {
      if (ctx.businessName && ctx.businessName !== Transcript.businessName) setBusiness(ctx.businessName);
      if (ctx.sector) Transcript.sector = ctx.sector;
      Transcript.add('Cristina', answer, 'respuesta');
      bubble('Cristina', answer);
      setMic('speaking'); setStatus('Cristina responde');
      return speak(answer);
    }).catch(function () {
      var t = 'Perdona, se me ha cortado. ¿Me lo repites?';
      bubble('Cristina', t); return speak(t);
    }).then(function () {
      busy = false; touch();
      setMic('idle'); setStatus('Pulsa el micro y pregúntame lo que quieras');
      // Modo conversación: si habló por voz, volvemos a escuchar sola.
      if (via === 'voz' && conversationOn) startListening();
    });
  }

  /** Fin de la conversación: se manda la transcripción (si hay algo nuevo). */
  function endConversation(reason, viaBeacon) {
    clearTimeout(idleTimer);
    conversationOn = false; stopListening(); if (!viaBeacon) stopSpeaking();
    if (!Transcript.hasUnsent()) return;
    var data = Transcript.toData(reason);
    Transcript.markSent();
    if (window.LeadAPI) window.LeadAPI.sendTranscript(data, { beacon: !!viaBeacon });
    if (!viaBeacon) { bubble('Cristina', '¡Gracias por hablar conmigo! Si quieres, pide tu semana gratis y te la dejamos funcionando.', 'msg-end'); setMic('idle'); setStatus('Conversación terminada'); }
  }

  /* =====================================================================
   * Eventos
   * ===================================================================== */
  micBtn.addEventListener('click', function () {
    if (listening) { conversationOn = false; stopListening(); return; }
    conversationOn = true;
    if (!activated) { activate().then(startListening); return; }
    startListening();
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var t = input.value.trim();
    if (!t) return;
    input.value = '';
    var go = function () { handleUser(t, 'texto'); };
    if (!activated) activate({ skipNamePrompt: true }).then(go); else { stopSpeaking(); go(); }
  });

  function readBusinessField() {
    var el = document.getElementById('vw-negocio') || document.getElementById('hero-negocio');
    if (el && el.value.trim()) setBusiness(el.value.trim());
  }

  /** Arranca la conversación (voz o texto) usando el nombre si ya está escrito. */
  function startConversation(opts) {
    opts = opts || {};
    readBusinessField();
    root.classList.add('is-started');
    root.scrollIntoView({ behavior: 'smooth', block: 'center' });
    var go = function () {
      if (opts.textOnly || !canListen) { if (input) input.focus(); }
      else { conversationOn = true; startListening(); }
    };
    if (!activated) activate({ skipNamePrompt: !!ctx.businessName }).then(go);
    else go();
  }

  var startBtn = $('[data-start-voice]');
  if (startBtn) startBtn.addEventListener('click', function () { startConversation(); });
  var showText = $('[data-show-text]');
  if (showText) showText.addEventListener('click', function () { startConversation({ textOnly: true }); });
  var biz = document.getElementById('vw-negocio');
  if (biz) biz.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); startConversation(); }
  });

  document.querySelectorAll('[data-talk]').forEach(function (b) {
    b.addEventListener('click', function () { startConversation(); });
  });

  // Botón «Escuchar una llamada de ejemplo»
  var demoBtn = $('[data-demo]');
  if (demoBtn && demoAudio) {
    demoBtn.addEventListener('click', function () {
      if (!demoAudio.paused) { demoAudio.pause(); demoBtn.setAttribute('aria-pressed', 'false'); return; }
      stopListening(); if (tts) tts.cancel(); if (greetAudio) greetAudio.pause();
      demoBtn.setAttribute('aria-pressed', 'true');
      playAudio(demoAudio).then(function () { demoBtn.setAttribute('aria-pressed', 'false'); });
    });
    demoAudio.addEventListener('pause', function () { demoBtn.setAttribute('aria-pressed', 'false'); });
  }

  endBtn.addEventListener('click', function () { endConversation('el visitante pulsó «Terminar»'); });

  // Al salir de la página (o pasarla a segundo plano en móvil) se manda lo que haya.
  window.addEventListener('pagehide', function () { endConversation('el visitante salió de la página', true); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') endConversation('el visitante salió de la página', true);
  });

  // Si el visitante escribe el nombre del negocio en el hero, Cristina lo sabe.
  document.addEventListener('hero:business', function (e) { if (e.detail) { ctx.businessName = e.detail; Transcript.businessName = e.detail; } });

  setMic('idle');

  // Para tests/depuración.
  window.Cristina = { speak: speak, getAssistantReply: getAssistantReply, handleUser: handleUser, endConversation: endConversation, activate: activate, startConversation: startConversation, setBusiness: setBusiness, ctx: ctx };
})();
