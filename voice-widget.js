/*!
 * voice-widget.js · Asistente de voz «Cristina» incrustada en la landing
 * Secretaria IA · Grupo Loang
 *
 * Cómo funciona:
 *  1. Hace falta el nombre del negocio antes de cualquier arranque (botón, Intro, micro,
 *     «O escríbele», «Hablar con Cristina»). Saludo en pantalla: «Hola, <empresa>, ¿en qué puedo ayudarte?».
 *     Se oye el MP3 de Cristina (voz-hola.mp3), nunca la voz robótica del navegador.
 *  2. Si el navegador lo permite, el visitante habla → Web Speech API (SpeechRecognition, es-ES).
 *     Si no (navegador in-app de iOS, Firefox…), puede escribir o pulsar una sugerencia;
 *     Cristina responde igual, en voz, con el MP3.
 *  3. getAssistantReply(texto) devuelve la respuesta → se muestra en burbuja y
 *     speak(texto, audioId) reproduce el MP3 genérico. Solo si no hay MP3 se usa TTS.
 *     El saludo inicial siempre usa el MP3 (nunca TTS). Tras el saludo se espera un instante
 *     (auriculares Bluetooth) y se reintenta el micro si aún no estaba listo.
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
  var GREETING_TEXT = 'Hola, %s, ¿en qué puedo ayudarte?';
  var NAME_NEEDED = 'Pon el nombre de tu negocio para empezar.';
  var PLACEHOLDER_ASK = 'Pregúntale lo que quieras…';

  var $ = function (sel) { return root.querySelector(sel); };
  var log = $('[data-log]'), form = $('[data-textform]'), input = $('[data-textinput]');
  var micBtn = $('[data-mic]'), micLabel = $('[data-mic-label]'), status = $('[data-status]');
  var notice = $('[data-notice]'), endBtn = $('[data-end]');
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
  var voicesReady = false;
  function pickVoice() {
    if (!tts) return;
    var voices = tts.getVoices() || [];
    if (voices.length) voicesReady = true;
    var es = voices.filter(function (v) { return /^es[-_]ES/i.test(v.lang); });
    if (!es.length) es = voices.filter(function (v) { return /^es/i.test(v.lang); });
    var female = /(elvira|helena|laura|lucia|lucía|monica|mónica|paulina|marisol|esperanza|elena|ximena|triana|abril|irene|sabina|conchita|paloma|dalia|female|femenin|mujer|woman|google español)/i;
    var male = /(male|hombre|jorge|pablo|diego|juan|enrique|antonio)\b/i;
    var females = es.filter(function (v) { return female.test(v.name) && !male.test(v.name); });
    voice = females.filter(function (v) { return /natural|online|neural/i.test(v.name); })[0] ||
            females[0] ||
            es.filter(function (v) { return !male.test(v.name); })[0] ||
            es[0] || null;
    return voice;
  }
  function ttsCanSpeak() {
    if (!tts || !window.SpeechSynthesisUtterance || typeof tts.speak !== 'function') return false;
    if (voicesReady && !(tts.getVoices() || []).length) return false;
    return true;
  }
  function speakGreeting(text) {
    /* Voz real de Cristina. Nunca speechSynthesis (suena a robot y no dice el MP3). */
    var file = (KB && KB.audioFile) ? KB.audioFile('hola') : 'voz-hola.mp3';
    if (file && voiceEl) return playMp3(audioUrl(file));
    dbg('greeting: falta voz-hola.mp3; no usamos TTS');
    return Promise.resolve();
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
    stopListening();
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
          if (why === 'timeout' && tts && (tts.speaking || tts.pending)) {
            setTimeout(function () { finish('timeout-retry'); }, 800);
            return;
          }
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
  var SILENCE_MS = 8000;
  var NUDGE_TEXT = '¿Sigues ahí? Pregúntame lo que quieras';
  var SILENCE_END_TEXT = 'Cuando quieras, escríbeme aquí abajo. Estoy para lo que necesites.';

  if (!canListen) {
    root.classList.add('is-no-voice');
    micBtn.disabled = true;
    micLabel.textContent = 'Micro no disponible';
    notice.hidden = false;
    notice.textContent = !SR
      ? 'En este dispositivo no puedo oírte por voz (en el iPhone, Safari y Chrome no lo permiten). Escríbeme aquí abajo y te contesto en alto.'
      : 'Para hablar por voz la página tiene que abrirse con https. Mientras, escríbeme aquí abajo.';
    var writeIntro = $('[data-write-intro]');
    if (writeIntro) writeIntro.hidden = false;
    var listenHint0 = $('[data-listen-hint]');
    if (listenHint0) listenHint0.textContent = 'Escríbeme aquí abajo.';
    setStatus('Escríbeme aquí abajo');
  }

  var micAccessPromise = null;
  function requestMicAccess() {
    if (!canListen) return Promise.resolve(false);
    if (micAccessPromise) return micAccessPromise;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      micAccessPromise = Promise.resolve(false);
      return micAccessPromise;
    }
    /* Mismo toque que «Probar»: así el permiso no se pide después del saludo. */
    micAccessPromise = navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
      return true;
    }).catch(function (err) {
      var name = (err && err.name) || '';
      notice.hidden = false;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        notice.textContent = 'No tengo permiso para usar el micro. En el iPhone: Ajustes → Safari → Micrófono, o el candado de la barra. Mientras, puedes escribirme aquí abajo.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        notice.textContent = 'No encuentro un micrófono. Si llevas auriculares, comprueba que tengan micro o escríbeme aquí abajo.';
      } else {
        notice.textContent = 'No he podido usar el micro. Si llevas auriculares, pruébalo otra vez o escríbeme aquí abajo.';
      }
      showTextFallback();
      return false;
    });
    return micAccessPromise;
  }

  function showTextFallback(msg) {
    if (msg) {
      notice.hidden = false;
      notice.textContent = msg;
    }
    var hint = $('[data-listen-hint]');
    if (hint) {
      hint.hidden = false;
      hint.textContent = canListen
        ? 'Si no te oye (pasa a veces con auriculares), pulsa el micro o escríbeme.'
        : 'Escríbeme aquí abajo.';
    }
    if (input) { try { input.focus(); } catch (e) {} }
  }

  function setStatus(t) { status.textContent = t; }
  function setMic(state) {
    root.setAttribute('data-state', state);
    micBtn.setAttribute('aria-pressed', state === 'listening' ? 'true' : 'false');
    micBtn.disabled = !canListen && state !== 'listening';
    if (!canListen) micLabel.textContent = 'Micro no disponible';
    else micLabel.textContent = state === 'listening' ? 'Te escucho… (pulsa para parar)' : state === 'speaking' ? 'Cristina está hablando' : state === 'thinking' ? 'Pensando…' : 'Pulsa y habla';
  }

  function clearSilence() { clearTimeout(silenceTimer); silenceTimer = null; }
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
    showTextFallback(msg);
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

  var isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  /** Tras el MP3/TTS: espera un poco (auriculares Bluetooth cambian de perfil) y reintenta. */
  function isAudioBusy() {
    return !!(speakingNow || (tts && (tts.speaking || tts.pending)) || (voiceEl && !voiceEl.paused && !voiceEl.ended));
  }
  var listenRetryTimer = null;
  function scheduleListenRetry(ms) {
    clearTimeout(listenRetryTimer);
    listenRetryTimer = setTimeout(function () {
      if (conversationOn && canListen && !busy && !listening) startListening();
    }, ms);
  }
  function listenAfterSpeak() {
    if (!canListen || !conversationOn) return;
    var delay = isIOS ? 650 : 550;
    var attempts = 0;
    function tryListen() {
      if (!conversationOn || !canListen || busy) return;
      if (isAudioBusy()) {
        attempts++;
        if (attempts < 16) scheduleListenRetry(250);
        else { setMic('idle'); setStatus('Pulsa el micro para hablarme'); showTextFallback(); }
        return;
      }
      if (micAccessPromise) {
        micAccessPromise.then(function () { setTimeout(function () {
          if (conversationOn && canListen && !busy && !listening && !isAudioBusy()) startListening();
        }, 200); });
        return;
      }
      startListening();
    }
    setTimeout(tryListen, delay);
  }

  function startListening() {
    if (!canListen) { showMicHint(); return; }
    wantListen = true;
    if (listening) return;
    // No cancelamos TTS aquí: si se llama al terminar el saludo, un cancel
    // tardío en iOS puede silenciar lo que aún se está oyendo o el siguiente turno.
    if (isAudioBusy()) {
      dbg('listen: deferred, audio still busy');
      scheduleListenRetry(300);
      return;
    }
    rec = new SR();
    rec.lang = 'es-ES'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    var finalText = '';
    var lastInterim = '';
    rec.onstart = function () {
      listening = true;
      setMic('listening');
      setStatus('Te escucho…');
      armSilence();
    };
    rec.onresult = function (e) {
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      lastInterim = (finalText + interim).trim();
      if (finalText || interim) { silenceNudged = false; armSilence(); }
      showInterim(finalText + interim);
    };
    rec.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        wantListen = false;
        conversationOn = false;
        clearSilence();
        setStatus('Activa el micrófono');
        showTextFallback('No tengo permiso para usar el micro. En el iPhone: Ajustes → Safari → Micrófono, o el candado de la barra, y luego pulsa otra vez «Pulsa y habla». Mientras, puedes escribirme aquí abajo.');
      } else if (e.error === 'audio-capture') {
        wantListen = false;
        setStatus('No te oigo');
        showTextFallback('No te oigo. Si llevas auriculares, comprueba el micrófono o escríbeme aquí abajo.');
      } else if (e.error === 'network') {
        wantListen = false;
        setStatus('Sin conexión de voz');
        showTextFallback('No he podido oírte (hace falta conexión). Escríbeme aquí abajo.');
      } else if (e.error === 'no-speech') {
        // No cortamos la conversación: el temporizador de silencio se encarga.
        setStatus('Te sigo esperando…');
      } else if (e.error === 'aborted') {
        // Reinicio o cambio de turno; no es un error para el visitante.
      }
    };
    rec.onend = function () {
      listening = false;
      clearInterim();
      var t = (finalText || lastInterim || '').trim();
      if (t) {
        silenceNudged = false;
        clearSilence();
        wantListen = false;
        handleUser(t, 'voz');
        return;
      }
      // En iOS hay que reiniciar cada frase (continuous=false) mientras siga el turno.
      if (conversationOn && wantListen && !busy) {
        setTimeout(function () {
          if (conversationOn && wantListen && !busy && !listening) {
            try { startListening(); } catch (err) { showMicHint(); }
          }
        }, 250);
      } else {
        setMic('idle');
        if (conversationOn) setStatus('Pulsa el micro');
      }
    };
    try {
      rec.start();
      dbg('rec:start');
    } catch (err) {
      dbg('rec:start throw', err && err.message);
      listening = false;
      setMic('idle');
      setStatus('Pulsa el micro para hablarme');
      showMicHint();
    }
    setTimeout(function () {
      if (wantListen && !listening && conversationOn && !busy) {
        if (!isAudioBusy()) {
          setMic('idle');
          setStatus('Pulsa el micro para hablarme');
          showTextFallback('Si no te oye (pasa a veces con auriculares), pulsa el micro o escríbeme aquí abajo.');
        } else {
          scheduleListenRetry(300);
        }
      }
    }, 1200);
  }
  function stopListening() {
    wantListen = false;
    if (rec && listening) { try { rec.stop(); } catch (e) {} }
    listening = false;
  }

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

  /** Saludo personalizado. El nombre ya está sanitizado y limitado a 60 caracteres. */
  function greetingOnScreen() {
    return GREETING_TEXT.replace('%s', ctx.businessName);
  }

  function activate(opts) {
    if (activated) return Promise.resolve();
    if (!ensureBusinessName()) return Promise.resolve();
    activated = true;
    root.classList.add('is-active');
    root.classList.add('is-started');
    var hint = $('[data-greeting-hint]');
    if (hint) hint.hidden = true;
    if (input) input.placeholder = PLACEHOLDER_ASK;
    var shown = greetingOnScreen();
    Transcript.add('Cristina', shown, 'saludo');
    bubble('Cristina', shown);
    setMic('speaking'); setStatus('Cristina está hablando…');
    touch();
    if (canListen) requestMicAccess();
    return speakGreeting(shown);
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
      setMic('speaking'); setStatus('Cristina está hablando…');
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
      setStatus(conversationOn ? 'Te escucho cuando quieras' : 'Pulsa el micro');
      // Turno natural: cuando termina de hablar, vuelve a escuchar.
      if (conversationOn) listenAfterSpeak();
    });
  }

  /** Fin de la conversación: se manda la transcripción (si hay algo nuevo). El cuadro de texto se queda. */
  function endConversation(reason, viaBeacon, opts) {
    opts = opts || {};
    clearTimeout(idleTimer);
    clearSilence();
    conversationOn = false; wantListen = false;
    stopListening(); if (!viaBeacon) stopSpeaking();
    setMic('idle'); setStatus('Puedes seguir escribiendo aquí abajo');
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
  micBtn.addEventListener('click', function () {
    if (listening) { wantListen = false; stopListening(); setMic('idle'); setStatus('Pulsa el micro cuando quieras'); return; }
    if (!activated) { startConversation(); return; }
    conversationOn = true;
    silenceNudged = false;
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

  function readBusinessField() {
    var el = document.getElementById('vw-negocio') || document.getElementById('hero-negocio');
    if (el && el.value.trim()) setBusiness(el.value.trim());
  }

  /** Arranca la conversación. Hay que llamarlo desde un toque: desbloquea voz y micro en iOS. */
  function startConversation(opts) {
    opts = opts || {};
    if (!ensureBusinessName()) return false;
    if (canListen) requestMicAccess();
    readBusinessField();
    root.classList.add('is-started');
    if (input) input.placeholder = PLACEHOLDER_ASK;
    conversationOn = !opts.textOnly && canListen;
    silenceNudged = false;
    var after = function () {
      if (opts.textOnly || !canListen) { if (input) input.focus(); }
      else listenAfterSpeak();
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
    b.addEventListener('click', function () { startConversation(); });
  });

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
  window.Cristina = { speak: speak, speakGreeting: speakGreeting, speakTts: speakTts, ttsCanSpeak: ttsCanSpeak, playMp3: playMp3, getAssistantReply: getAssistantReply, handleUser: handleUser, endConversation: endConversation, activate: activate, startConversation: startConversation, startListening: startListening, unlockSpeech: unlockSpeech, setBusiness: setBusiness, ensureBusinessName: ensureBusinessName, greetingOnScreen: greetingOnScreen, sanitizeName: sanitizeName, ctx: ctx, heldUtterances: heldUtterances, voiceEl: voiceEl, audioUrl: audioUrl, pickVoice: pickVoice };
})();
