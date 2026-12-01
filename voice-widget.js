/*!
 * voice-widget.js · Asistente de voz «Cristina» incrustada en la landing
 * Secretaria IA · Grupo Loang
 *
 * Cómo funciona:
 *  1. Al activar el widget (primer toque en «Probar recepcionista IA», el micro o al escribir)
 *     Cristina te saluda en alto con un MP3 en un único <audio>, desbloqueado en ese toque.
 *  2. Si el navegador lo permite, el visitante habla → Web Speech API (SpeechRecognition, es-ES).
 *     Si no (navegador in-app de iOS, Firefox…), puede escribir o pulsar una sugerencia;
 *     Cristina responde igual, en voz, con el MP3.
 *  3. getAssistantReply(texto) devuelve la respuesta → se muestra en burbuja y
 *     speak(texto, audioId) reproduce el MP3 genérico. Solo si no hay MP3 se usa TTS.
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
  var GREETING_TEXT = 'Hola, ¿en qué puedo ayudarte?';
  var PLACEHOLDER_ASK = 'Pregúntale lo que quieras…';

  var $ = function (sel) { return root.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); };
  var log = $('[data-log]'), form = $('[data-textform]'), input = $('[data-textinput]');
  var micBtn = $('[data-mic]'), micLabel = $('[data-mic-label]'), status = $('[data-status]');
  var notice = $('[data-notice]'), endBtn = $('[data-end]');
  var callEl = $('[data-call]'), callCaption = $('[data-call-caption]'), callNotice = $('[data-call-notice]');
  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Barge-in solo fuera de iOS: ahí arrancar el reconocimiento mientras suena el MP3
  // suele cortar el audio o no está permitido sin un toque nuevo.
  function allowBargeIn() { return !isIOS; }
  var voiceEl = document.getElementById('cristina-voice');
  if (voiceEl) {
    try {
      voiceEl.setAttribute('playsinline', '');
      voiceEl.setAttribute('webkit-playsinline', '');
      voiceEl.playsInline = true;
      voiceEl.muted = false;
      voiceEl.volume = 1;
    } catch (e) {}
  }
  function audioBase() {
    return (voiceEl && voiceEl.getAttribute('data-audio-base')) || '';
  }
  function audioUrl(file) {
    return audioBase() + file + (file.indexOf('?') < 0 ? '?v=2' : '');
  }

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
   * @returns {Promise<{text:string, audioId:string, audioFile:string}>}
   */
  function getAssistantReply(text, c) {
    return Promise.resolve(KB.reply(text, c));
  }

  /* =====================================================================
   * Voz de salida: speak(text) es el ÚNICO sitio que habla
   * ===================================================================== */
  var tts = window.speechSynthesis || null;
  var voice = null;
  var heldUtterances = [];
  var speakingNow = false;
  var debugOn = /(?:\?|&)debug=1(?:&|$)/.test(location.search);
  var debugEl = null;
  function holdUtterance(u) {
    heldUtterances.push(u);
    if (heldUtterances.length > 8) heldUtterances.shift();
  }
  function ensureDebugEl() {
    if (debugEl) return debugEl;
    debugEl = document.querySelector('[data-debug]');
    if (!debugEl && debugOn) {
      debugEl = document.createElement('pre');
      debugEl.className = 'vw-debug';
      debugEl.setAttribute('data-debug', '');
      debugEl.setAttribute('role', 'log');
      (root.querySelector('.vw-chat') || root).appendChild(debugEl);
    }
    return debugEl;
  }
  function dbg() {
    if (!debugOn) return;
    var parts = [];
    for (var i = 0; i < arguments.length; i++) {
      var a = arguments[i];
      if (typeof a === 'string') parts.push(a);
      else { try { parts.push(JSON.stringify(a)); } catch (e) { parts.push(String(a)); } }
    }
    var line = new Date().toLocaleTimeString('es-ES') + ' ' + parts.join(' ');
    var el = ensureDebugEl();
    if (el) { el.hidden = false; el.textContent += line + '\n'; el.scrollTop = el.scrollHeight; }
    try { console.log.apply(console, ['[Cristina]'].concat([].slice.call(arguments))); } catch (e) {}
  }
  if (debugOn) {
    window.addEventListener('error', function (e) { dbg('error', e.message || String(e)); });
  }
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
  /**
   * Dice un texto en alto. Prefiere el MP3 pregrabado (audioId) en el <audio>
   * persistente; solo si no hay archivo cae a speechSynthesis (poco fiable en iOS).
   * El primer play() tiene que ir en el mismo toque del visitante.
   * @param {string} text
   * @param {string} [audioId]
   * @returns {Promise<void>}
   */
  var playGen = 0;
  function sameSrc(el, src) {
    try { return el.src === new URL(src, location.href).href; } catch (e) { return false; }
  }
  function playMp3(src) {
    if (!voiceEl) return Promise.resolve();
    if (!allowBargeIn()) stopListening({ keepWant: true });
    speakingNow = true;
    var gen = ++playGen;
    var el = voiceEl;
    // play() se llama en este mismo turno (síncrono) para iOS / in-app / Android.
    try { el.pause(); } catch (e) {}
    try {
      if (sameSrc(el, src)) {
        try { el.currentTime = 0; } catch (e2) {}
      } else {
        el.src = src;
      }
      el.muted = false;
      el.volume = 1;
    } catch (e) {}
    var playResult = null;
    try {
      playResult = el.play();
      dbg('audio:play', src);
    } catch (err) {
      dbg('audio:play throw', err && err.message);
    }
    // Chrome/Android: abrir el micro un momento después para poder interrumpir a Cristina.
    // En iOS no: el reconocimiento se come la sesión de audio.
    if (allowBargeIn() && conversationOn) {
      setTimeout(function () {
        if (speakingNow && conversationOn && !busy) startListening({ whileSpeaking: true });
      }, 280);
    }
    return new Promise(function (resolve) {
      var finished = false;
      var safety;
      function done(why) {
        if (gen !== playGen || finished) return;
        finished = true;
        speakingNow = false;
        try { el.removeEventListener('ended', onEnded); } catch (e) {}
        try { el.removeEventListener('error', onErr); } catch (e) {}
        if (safety) clearTimeout(safety);
        dbg('audio:end', why || 'ok', src);
        resolve();
      }
      function onEnded() { done('ended'); }
      function onErr() { done('error'); }
      el.addEventListener('ended', onEnded);
      el.addEventListener('error', onErr);
      var cap = 90000;
      try {
        if (el.duration && isFinite(el.duration)) cap = Math.max(8000, el.duration * 1000 + 2500);
      } catch (e) {}
      safety = setTimeout(function () { done('timeout'); }, cap);
      el.addEventListener('loadedmetadata', function once() {
        el.removeEventListener('loadedmetadata', once);
        if (finished) return;
        if (safety) clearTimeout(safety);
        var ms = Math.max(8000, ((el.duration || 30) * 1000) + 2500);
        safety = setTimeout(function () { done('timeout'); }, ms);
      });
      if (playResult && playResult.catch) {
        playResult.catch(function (err) {
          dbg('audio:play reject', err && (err.message || err.name));
          done('play-reject');
        });
      }
    });
  }

  function speak(text, audioId) {
    var file = (KB && KB.audioFile) ? KB.audioFile(audioId) : (audioId ? 'voz-' + audioId + '.mp3' : null);
    if (file && voiceEl) return playMp3(audioUrl(file));
    dbg('speak: no mp3, TTS fallback', audioId || '');
    return speakTts(text);
  }

  function speakTts(text) {
    if (!tts || !window.SpeechSynthesisUtterance) { dbg('speak: no speechSynthesis'); return Promise.resolve(); }
    pickVoice();
    try { if (tts.paused) tts.resume(); } catch (e) {}
    var raw = String(text || '').trim();
    if (!raw) return Promise.resolve();
    var parts = raw.match(/[^.!?]+[.!?]*/g) || [raw];
    parts = parts.map(function (p) { return p.trim(); }).filter(Boolean);
    if (!parts.length) return Promise.resolve();
    speakingNow = true;
    return new Promise(function (resolve) {
      var i = 0;
      function doneAll() { speakingNow = false; resolve(); }
      function next() {
        if (i >= parts.length) { doneAll(); return; }
        var part = parts[i++];
        var u = new SpeechSynthesisUtterance(part);
        holdUtterance(u);
        u.lang = 'es-ES';
        if (voice) { try { u.voice = voice; } catch (e) {} }
        u.rate = 0.95; u.pitch = 1;
        var finished = false;
        var finish = function (why) {
          if (finished) return;
          finished = true;
          dbg('tts:end', why || 'ok', part.slice(0, 40));
          next();
        };
        u.onend = function () { finish('onend'); };
        u.onerror = function (ev) { finish('onerror:' + ((ev && ev.error) || 'x')); };
        setTimeout(function () { finish('timeout'); }, Math.max(2800, part.length * 90) + 1600);
        try { tts.speak(u); dbg('tts:speak', part.slice(0, 80)); }
        catch (err) { dbg('tts:throw', err && err.message); finish('throw'); }
      }
      next();
    });
  }

  function stopSpeaking() {
    speakingNow = false;
    playGen += 1;
    if (voiceEl && !voiceEl.paused) {
      try { voiceEl.pause(); } catch (e) {}
    }
    if (tts && (tts.speaking || tts.pending)) {
      try { tts.cancel(); } catch (e) {}
    }
  }

  /* =====================================================================
   * Reconocimiento de voz (entrada)
   * ===================================================================== */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var secure = window.isSecureContext || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  var canListen = !!SR && secure;
  var rec = null, listening = false, conversationOn = false, busy = false, interimBubble = null;
  var wantListen = false, silenceNudged = false, silenceTimer = null;
  var SILENCE_MS = 12000;
  var ENDPOINT_MS = 800;
  var endpointTimer = null, lastInterim = '', startTries = 0;
  var NUDGE_TEXT = '¿Sigues ahí? Pregúntame lo que quieras';
  var SILENCE_END_TEXT = 'Cuando quieras, escríbeme aquí abajo. Estoy para lo que necesites.';

  if (!canListen) {
    micBtn.disabled = true;
    micLabel.textContent = 'Micro no disponible';
    notice.hidden = false;
    notice.textContent = !SR
      ? 'Tu navegador no permite hablar por voz con Cristina (funciona en Chrome, Edge y Safari). Escríbele aquí abajo y te contesta en alto.'
      : 'Para hablar por voz la página tiene que abrirse con https. Mientras, escríbele aquí abajo.';
  }

  function setStatus(t) {
    if (status) status.textContent = t;
    $$('[data-status-call]').forEach(function (el) { el.textContent = t; });
  }
  function setVoiceActivity(who) {
    if (who) root.setAttribute('data-voice', who);
    else root.removeAttribute('data-voice');
  }
  function setCallCaption(t) {
    if (callCaption) callCaption.textContent = t || '';
  }
  function setMic(state) {
    root.setAttribute('data-state', state);
    if (state !== 'listening') setVoiceActivity('');
    if (micBtn) {
      micBtn.setAttribute('aria-pressed', state === 'listening' ? 'true' : 'false');
      micBtn.disabled = !canListen && state !== 'listening';
      if (micLabel) {
        if (!canListen) micLabel.textContent = 'Micro no disponible';
        else micLabel.textContent = state === 'listening' ? 'Te escucho…' : state === 'speaking' ? 'Cristina habla…' : state === 'thinking' ? 'Un segundo…' : 'Te escucho cuando quieras';
      }
    }
  }
  function showCallNotice(msg) {
    var el = callNotice || notice;
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = msg;
  }
  function showCallTextForm(show) {
    var f = $('[data-call-textform]');
    if (f) f.hidden = !show;
  }
  function openCallView() {
    if (!callEl) return;
    callEl.hidden = false;
    root.classList.add('is-in-call');
    document.body.classList.add('vw-in-call');
  }
  function closeCallView() {
    root.classList.remove('is-in-call');
    document.body.classList.remove('vw-in-call');
    setVoiceActivity('');
    if (callEl) callEl.hidden = true;
  }

  function clearSilence() { clearTimeout(silenceTimer); silenceTimer = null; }
  function clearEndpoint() { clearTimeout(endpointTimer); endpointTimer = null; }
  function armSilence() {
    clearSilence();
    if (!conversationOn) return;
    silenceTimer = setTimeout(onSilence, SILENCE_MS);
  }
  function onSilence() {
    if (!conversationOn || busy) return;
    wantListen = false;
    stopListening();
    if (!silenceNudged) {
      silenceNudged = true;
      Transcript.add('Cristina', NUDGE_TEXT, 'aviso');
      bubble('Cristina', NUDGE_TEXT);
      setMic('speaking'); setStatus('Cristina te pregunta');
      speak(NUDGE_TEXT, 'silencio_aviso').then(function () {
        if (conversationOn) listenAfterSpeak();
      });
    } else {
      Transcript.add('Cristina', SILENCE_END_TEXT, 'despedida');
      bubble('Cristina', SILENCE_END_TEXT, 'msg-end');
      setMic('speaking');
      speak(SILENCE_END_TEXT, 'silencio_fin').then(function () {
        endConversation('silencio tras aviso', false, { alreadySaidBye: true });
      });
    }
  }

  function showMicHint(msg) {
    var hint = $('[data-listen-hint]');
    if (hint) hint.hidden = false;
    if (msg) {
      notice.hidden = false;
      notice.textContent = msg;
    }
  }

  /**
   * Solo reanuda el TTS si estaba en pausa. No encolamos un utterance silencioso
   * ni arrancamos el reconocimiento aquí: en iOS eso se come la sesión de audio
   * y el saludo no suena. El saludo se dice con speak() en el mismo toque.
   */
  function unlockSpeech() {
    if (tts) {
      try { if (tts.paused) tts.resume(); } catch (e) {}
    }
  }

  /** En iOS hay que dejar soltar la sesión de audio al terminar el MP3 antes de escuchar. */
  function listenAfterSpeak() {
    if (!canListen || !conversationOn) return;
    // En iOS el primer start() ya se hizo en el toque; aquí solo reabrimos el mismo rec.
    // Un hueco corto deja soltar la sesión de audio; los reintentos cubren si aún está ocupada.
    var delay = isIOS ? 160 : 0;
    setTimeout(function () {
      if (conversationOn && canListen && !speakingNow) startListening();
    }, delay);
  }

  function looksLikeEcho(said) {
    said = String(said || '').toLowerCase().replace(/\s+/g, ' ').trim();
    var ref = String(lastBotText || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!said || !ref) return false;
    if (ref.indexOf(said) !== -1) return true;
    var words = said.split(' ').filter(function (w) { return w.length > 2; });
    if (!words.length) return true;
    var hits = 0;
    for (var i = 0; i < words.length; i++) if (ref.indexOf(words[i]) !== -1) hits++;
    return hits / words.length >= 0.7;
  }

  function maybeBargeIn(heard) {
    if (!speakingNow || !allowBargeIn()) return false;
    var raw = String(heard || '').trim();
    if (raw.length < 12 && raw.split(/\s+/).length < 3) return false;
    if (looksLikeEcho(raw)) return false;
    dbg('barge-in', raw);
    stopSpeaking();
    setMic('listening');
    setStatus('Te escucho…');
    return true;
  }

  var recHandlersBound = false;
  var recStarting = false;
  var recFinal = '';
  var restartTimer = null;
  var iosMicStream = null;
  var iosRecPrimed = false;

  function clearRestart() { clearTimeout(restartTimer); restartTimer = null; }

  function requestIosMic() {
    if (!isIOS || iosMicStream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    var p;
    try {
      p = navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    } catch (e) {
      dbg('ios-mic: throw', e && e.message);
      return;
    }
    p.then(function (stream) {
      iosMicStream = stream;
      dbg('ios-mic: ok');
    }).catch(function (err) {
      dbg('ios-mic: fail', err && (err.name || err.message));
      if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
        showCallNotice('No tengo permiso para usar el micro. En el iPhone: Ajustes → Safari → Micrófono (o el candado de la barra) y vuelve a probar. Sigo aquí, puedes colgar cuando quieras.');
        setStatus('Activa el micrófono');
      }
    });
  }

  function releaseIosMic() {
    if (!iosMicStream) return;
    try {
      iosMicStream.getTracks().forEach(function (tr) { try { tr.stop(); } catch (e) {} });
    } catch (e) {}
    iosMicStream = null;
  }

  /** Misma instancia de SpeechRecognition en iOS: crear una nueva en cada turno suele fallar. */
  function ensureRec() {
    if (!SR) return null;
    if (isIOS && rec) return rec;
    rec = new SR();
    rec.lang = 'es-ES';
    rec.interimResults = true;
    rec.continuous = !isIOS;
    rec.maxAlternatives = 1;
    if (isIOS && recHandlersBound) return rec;
    bindRecHandlers(rec);
    if (isIOS) recHandlersBound = true;
    return rec;
  }

  function bindRecHandlers(instance) {
    instance.onstart = function () {
      listening = true;
      recStarting = false;
      startTries = 0;
      iosRecPrimed = true;
      if (!speakingNow) {
        setMic('listening');
        setStatus('Te escucho…');
      }
      armSilence();
    };
    instance.onresult = function (e) {
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) recFinal += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      lastInterim = interim;
      var heard = (recFinal + ' ' + interim).trim();
      if (heard) {
        silenceNudged = false;
        armSilence();
        setVoiceActivity('user');
        maybeBargeIn(heard);
        showInterim(heard);
        setCallCaption(heard);
        if (!isIOS && heard) {
          clearEndpoint();
          endpointTimer = setTimeout(function () {
            if (!listening || busy) return;
            var t = (recFinal || lastInterim || '').trim();
            if (!t) return;
            try { rec.stop(); } catch (err) {}
          }, ENDPOINT_MS);
        }
      }
    };
    instance.onerror = function (e) {
      var code = e && e.error;
      dbg('rec:error', code);
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        wantListen = false;
        clearSilence();
        clearEndpoint();
        clearRestart();
        showCallNotice('No tengo permiso para usar el micro. En el iPhone: Ajustes → Safari → Micrófono (o el candado de la barra) y vuelve a entrar. Puedes colgar cuando quieras.');
        setStatus('Activa el micrófono');
      } else if (code === 'audio-capture') {
        setStatus('Reintentando el micro…');
        listening = false;
        recStarting = false;
        scheduleRestart(300);
      } else if (code === 'no-speech') {
        setStatus('Te sigo esperando…');
        // onend reiniciará si sigue la llamada
      } else if (code === 'aborted') {
        // Cambio de turno o stopListening al hablar Cristina; no es un error.
      } else if (code) {
        scheduleRestart(400);
      }
    };
    instance.onend = function () {
      listening = false;
      recStarting = false;
      clearEndpoint();
      clearInterim();
      var spoken = (recFinal || lastInterim || '').trim();
      recFinal = '';
      lastInterim = '';
      if (spoken && speakingNow && allowBargeIn() && looksLikeEcho(spoken)) {
        spoken = '';
      }
      if (spoken) {
        silenceNudged = false;
        clearSilence();
        wantListen = false;
        setVoiceActivity('');
        handleUser(spoken, 'voz');
        return;
      }
      if (conversationOn && wantListen && !busy && !speakingNow) {
        scheduleRestart(isIOS ? 180 : 120);
      } else if (conversationOn && speakingNow && allowBargeIn() && wantListen) {
        // El MP3 sigue: se reabrirá el micro de barge-in si hace falta.
      } else if (conversationOn && !busy && !speakingNow) {
        setMic('idle');
        setStatus('Te escucho…');
      }
    };
  }

  function scheduleRestart(delay) {
    if (!conversationOn || !wantListen) return;
    clearRestart();
    restartTimer = setTimeout(function () {
      if (conversationOn && wantListen && !busy && !listening && !speakingNow && !recStarting) {
        startListening();
      }
    }, delay || 0);
  }

  /**
   * En iOS hay que arrancar el reconocimiento DENTRO del toque (nombre + Enter/botón):
   * pide el permiso y deja la sesión de audio en captura. Luego play() puede abortarlo;
   * el mismo objeto se reabre al terminar el MP3, ya sin gesto.
   */
  function primeIosRecognition() {
    if (!isIOS || !canListen) return;
    requestIosMic();
    wantListen = true;
    ensureRec();
    recFinal = '';
    lastInterim = '';
    recStarting = true;
    try {
      rec.start();
      iosRecPrimed = true;
      dbg('rec:prime');
    } catch (err) {
      recStarting = false;
      dbg('rec:prime throw', err && err.message);
    }
  }

  function startListening(opts) {
    opts = opts || {};
    if (!canListen) { showCallNotice('Tu navegador no permite hablar por voz.'); return; }
    wantListen = true;
    if (listening || recStarting) return;
    if (!opts.whileSpeaking && (speakingNow || (tts && (tts.speaking || tts.pending)))) {
      dbg('listen: deferred, Cristina still speaking');
      return;
    }
    if (opts.whileSpeaking && !allowBargeIn()) return;
    ensureRec();
    recFinal = '';
    lastInterim = '';
    clearEndpoint();
    recStarting = true;
    try {
      rec.start();
      dbg('rec:start', isIOS ? (iosRecPrimed ? 'ios-reopen' : 'ios-first') : 'cont');
    } catch (err) {
      recStarting = false;
      dbg('rec:start throw', err && err.message);
      startTries += 1;
      if (wantListen && conversationOn && !listening && startTries <= 6) {
        scheduleRestart(Math.min(1800, 160 * startTries));
      } else if (startTries > 6) {
        showCallNotice('Estoy teniendo problemas para oírte. Revisa el micro en Ajustes → Safari. Sigo intentándolo; puedes colgar cuando quieras.');
        setStatus('Reintentando…');
        startTries = 3;
        scheduleRestart(2000);
      }
    }
    setTimeout(function () {
      if (wantListen && !listening && conversationOn && !busy && !speakingNow) {
        startTries += 1;
        dbg('rec:watchdog', startTries);
        if (startTries <= 6) scheduleRestart(200 * startTries);
        else {
          showCallNotice('Estoy teniendo problemas para oírte. Revisa el micro en Ajustes → Safari. Sigo intentándolo; puedes colgar cuando quieras.');
          setStatus('Reintentando…');
          startTries = 3;
          scheduleRestart(2000);
        }
      }
    }, isIOS ? 1100 : 1000);
  }

  function stopListening(opts) {
    opts = opts || {};
    if (!opts.keepWant) wantListen = false;
    clearEndpoint();
    clearRestart();
    recFinal = '';
    lastInterim = '';
    if (rec && (listening || recStarting)) {
      try { rec.stop(); } catch (e) {}
    }
    recStarting = false;
    listening = false;
  }

  /* =====================================================================
   * Pintar la conversación
   * ===================================================================== */

  function bubble(who, text, extraClass) {
    var li = document.createElement('li');
    li.className = 'msg ' + (who === 'Visitante' ? 'msg-user' : 'msg-bot') + (extraClass ? ' ' + extraClass : '');
    li.textContent = text;
    if (log) { log.appendChild(li); log.scrollTop = log.scrollHeight; }
    if (who !== 'Visitante') lastBotText = text || '';
    if (text && !(extraClass && extraClass.indexOf('msg-interim') !== -1)) setCallCaption(text);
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

  /** Saludo en pantalla: «Hola, <empresa>, ¿en qué puedo ayudarte?». La voz es el MP3, no TTS. */
  function greetingOnScreen() {
    return ctx.businessName ? 'Hola, ' + ctx.businessName + ', ¿en qué puedo ayudarte?' : GREETING_TEXT;
  }

  /** Voz real de Cristina para el saludo. Nunca speechSynthesis (suena a robot). */
  function speakGreeting() {
    var file = (KB && KB.audioFile) ? KB.audioFile('hola') : 'voz-hola.mp3';
    if (file && voiceEl) return playMp3(audioUrl(file));
    dbg('greeting: falta voz-hola.mp3; no usamos TTS');
    return Promise.resolve();
  }

  function activate(opts) {
    if (activated) return Promise.resolve();
    activated = true;
    root.classList.add('is-active');
    root.classList.add('is-started');
    var heroName = document.getElementById('vw-negocio') || document.getElementById('hero-negocio');
    if (heroName && heroName.value.trim()) setBusiness(heroName.value.trim());
    if (input) input.placeholder = PLACEHOLDER_ASK;
    var shown = greetingOnScreen();
    Transcript.add('Cristina', shown, 'saludo');
    bubble('Cristina', shown);
    setMic('speaking'); setStatus('Cristina habla…');
    touch();
    // play() del MP3 de saludo AHORA, en el mismo toque (iOS / Android / in-app).
    return speakGreeting();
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
    wantListen = false;
    clearSilence();
    clearEndpoint();
    silenceNudged = false;
    Transcript.add('Visitante', text, via);
    bubble('Visitante', text);
    setMic('thinking');
    touch();
    function afterAnswer(r) {
      var answer = (r && r.text) ? r.text : String(r || '');
      var audioId = (r && r.audioId) || '';
      if (ctx.businessName && ctx.businessName !== Transcript.businessName) setBusiness(ctx.businessName);
      if (ctx.sector) Transcript.sector = ctx.sector;
      Transcript.add('Cristina', answer, 'respuesta');
      bubble('Cristina', answer);
      setMic('speaking'); setStatus('Cristina habla…');
      return speak(answer, audioId);
    }
    var p;
    try {
      // KB local es síncrono: así play() sigue dentro del toque (escribir / chips).
      var local = KB && KB.reply ? KB.reply(text, ctx) : null;
      p = local && local.text ? afterAnswer(local) : getAssistantReply(text, ctx).then(afterAnswer);
    } catch (e) {
      p = getAssistantReply(text, ctx).then(afterAnswer);
    }
    p.catch(function () {
      var t = 'Perdona, se me ha cortado. ¿Me lo repites?';
      bubble('Cristina', t); return speak(t, 'error');
    }).then(function () {
      busy = false; touch();
      setMic('idle');
      setStatus(conversationOn ? 'Te escucho…' : 'Puedes escribirme aquí abajo');
      // Turno natural: cuando termina de hablar, vuelve a escuchar.
      if (conversationOn) listenAfterSpeak();
    });
  }

  /** Fin de la conversación: se manda la transcripción (si hay algo nuevo). El cuadro de texto se queda. */
  function endConversation(reason, viaBeacon, opts) {
    opts = opts || {};
    closeCallView();
    clearTimeout(idleTimer);
    clearSilence();
    clearEndpoint();
    clearRestart();
    conversationOn = false; wantListen = false;
    stopListening(); if (!viaBeacon) stopSpeaking();
    releaseIosMic();
    setMic('idle'); setStatus('Llamada terminada. Puedes escribirme aquí abajo');
    if (!Transcript.hasUnsent() && !opts.alreadySaidBye) return;
    if (Transcript.hasUnsent()) {
      var data = Transcript.toData(reason);
      Transcript.markSent();
      if (window.LeadAPI) window.LeadAPI.sendTranscript(data, { beacon: !!viaBeacon });
    }
    if (!viaBeacon && !opts.alreadySaidBye) {
      bubble('Cristina', '¡Gracias por hablar conmigo! Si quieres, pide tu semana gratis y te la dejamos funcionando. También puedes escribirme aquí abajo.', 'msg-end');
    }
  }

  /* =====================================================================
   * Eventos
   * ===================================================================== */
  if (micBtn) micBtn.addEventListener('click', function () {
    // En la llamada el micro es manos libres: pulsar no para ni reanuda. Solo «Colgar» cierra.
    if (root.classList.contains('is-in-call')) {
      if (!listening && !speakingNow && conversationOn) startListening();
      return;
    }
    if (listening) { wantListen = false; stopListening(); setMic('idle'); setStatus('Te escucho cuando quieras'); return; }
    conversationOn = true;
    silenceNudged = false;
    if (!activated) { startConversation(); return; }
    if (speakingNow) stopSpeaking();
    startListening();
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var t = input.value.trim();
    if (!t) return;
    input.value = '';
    unlockSpeech();
    var go = function () { handleUser(t, 'texto'); };
    if (!activated) {
      if (!startConversation({ textOnly: true, skipGreetingSpeak: true })) return;
      go();
    } else { stopSpeaking(); go(); }
  });

  function businessField() {
    return document.getElementById('vw-negocio') || document.getElementById('hero-negocio');
  }

  function sanitizeName(name) {
    if (KB && KB.sanitizeBusinessName) return KB.sanitizeBusinessName(name);
    return String(name || '').replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  }

  function nameErrorEl() {
    return $('[data-negocio-err]') || document.getElementById('vw-negocio-err');
  }

  var NAME_NEEDED = 'Pon el nombre de tu negocio para empezar.';

  function showNameNeeded() {
    var el = businessField();
    var err = nameErrorEl();
    if (err) { err.hidden = false; err.textContent = NAME_NEEDED; }
    if (el) {
      el.classList.add('is-invalid');
      el.setAttribute('aria-invalid', 'true');
      try { el.focus(); } catch (e) {}
      try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e2) {}
    }
  }

  function clearNameNeeded() {
    var el = businessField();
    var err = nameErrorEl();
    if (err) err.hidden = true;
    if (el) {
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
    }
  }

  /** True si hay un nombre usable; si no, muestra el aviso y enfoca el campo. */
  function ensureBusinessName() {
    var name = sanitizeName(businessField() && businessField().value);
    if (!name) { showNameNeeded(); return false; }
    clearNameNeeded();
    setBusiness(name);
    return !!ctx.businessName;
  }

  function readBusinessField() {
    var el = businessField();
    if (el && el.value.trim()) setBusiness(el.value.trim());
  }

  /** Enfoca el campo del nombre. No arranca audio ni micro (hace falta un gesto con el nombre). */
  function focusCristina() {
    if (activated) {
      try { root.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
      return;
    }
    var el = businessField();
    try { root.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
    if (el) {
      setTimeout(function () { try { el.focus(); } catch (e2) {} }, 80);
    }
  }

  /** Arranca la conversación. Hay que llamarlo desde un toque: desbloquea voz y micro en iOS. */
  function startConversation(opts) {
    opts = opts || {};
    if (!ensureBusinessName()) return false;
    readBusinessField();
    root.classList.add('is-started');
    if (input) input.placeholder = PLACEHOLDER_ASK;
    conversationOn = !opts.textOnly && canListen;
    silenceNudged = false;
    if (!opts.textOnly) {
      openCallView();
      if (!canListen) showCallTextForm(true);
      else if (isIOS) primeIosRecognition();
    }
    var after = function () {
      if (opts.textOnly) { if (input) input.focus(); }
      else if (!canListen) {
        showCallTextForm(true);
        var ci = $('[data-call-textinput]');
        if (ci) try { ci.focus(); } catch (e) {}
      } else listenAfterSpeak();
    };
    if (!activated) {
      if (opts.skipGreetingSpeak) {
        activated = true;
        root.classList.add('is-active');
        root.classList.add('is-started');
        after();
      } else {
        // speak() se llama aquí, en el mismo toque, para que iOS suelte la voz.
        activate().then(after);
      }
    } else {
      after();
    }
    try { root.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
    return true;
  }

  var startBtn = $('[data-start-voice]');
  if (startBtn) startBtn.addEventListener('click', function () { startConversation(); });
  var showText = $('[data-show-text]');
  if (showText) showText.addEventListener('click', function () { startConversation({ textOnly: true }); });
  var biz = document.getElementById('vw-negocio');
  if (biz) {
    biz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); startConversation(); }
    });
    biz.addEventListener('input', function () {
      if (sanitizeName(biz.value)) clearNameNeeded();
    });
  }

  document.querySelectorAll('[data-talk]').forEach(function (b) {
    b.addEventListener('click', function () { focusCristina(); });
  });

  function onCristinaHash() {
    if ((location.hash || '') !== '#cristina') return;
    focusCristina();
  }
  window.addEventListener('hashchange', onCristinaHash);
  if ((location.hash || '') === '#cristina') onCristinaHash();

  // Sugerencias / chips (si los hay): misma ruta que escribir, con voz MP3.
  root.addEventListener('click', function (e) {
    var chip = e.target.closest('[data-suggest], [data-chip]');
    if (!chip || !root.contains(chip)) return;
    var t = (chip.getAttribute('data-suggest') || chip.getAttribute('data-chip') || chip.textContent || '').trim();
    if (!t) return;
    e.preventDefault();
    conversationOn = conversationOn || canListen;
    silenceNudged = false;
    var go = function () { handleUser(t, 'sugerencia'); };
    if (!activated) {
      if (!startConversation({ textOnly: !canListen, skipGreetingSpeak: true })) return;
    } else stopSpeaking();
    go();
  });

  $$('[data-end], [data-hangup]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      endConversation(btn.hasAttribute('data-hangup') ? 'el visitante pulsó «Colgar»' : 'el visitante pulsó «Terminar»');
    });
  });
  var callForm = $('[data-call-textform]');
  if (callForm) callForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var field = $('[data-call-textinput]');
    var txt = field ? field.value.trim() : '';
    if (!txt) return;
    field.value = '';
    unlockSpeech();
    var go = function () { handleUser(txt, 'texto'); };
    if (!activated) {
      if (!startConversation({ skipGreetingSpeak: true })) return;
      go();
    } else { stopSpeaking(); go(); }
  });

  // Al salir de la página (o pasarla a segundo plano en móvil) se manda lo que haya.
  window.addEventListener('pagehide', function () { endConversation('el visitante salió de la página', true); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') endConversation('el visitante salió de la página', true);
  });

  // Si el visitante escribe el nombre del negocio en el hero, Cristina lo sabe.
  document.addEventListener('hero:business', function (e) { if (e.detail) { ctx.businessName = e.detail; Transcript.businessName = e.detail; } });

  setMic('idle');

  // Para tests/depuración.
  window.Cristina = { speak: speak, playMp3: playMp3, speakGreeting: speakGreeting, getAssistantReply: getAssistantReply, handleUser: handleUser, endConversation: endConversation, activate: activate, startConversation: startConversation, startListening: startListening, listenAfterSpeak: listenAfterSpeak, unlockSpeech: unlockSpeech, setBusiness: setBusiness, ensureBusinessName: ensureBusinessName, greetingOnScreen: greetingOnScreen, focusCristina: focusCristina, openCallView: openCallView, closeCallView: closeCallView, allowBargeIn: allowBargeIn, primeIosRecognition: primeIosRecognition, requestIosMic: requestIosMic, ensureRec: ensureRec, ENDPOINT_MS: ENDPOINT_MS, ctx: ctx, heldUtterances: heldUtterances, voiceEl: voiceEl, audioUrl: audioUrl, isIOS: isIOS, getRec: function () { return rec; }, getIosMicStream: function () { return iosMicStream; } };
})();
