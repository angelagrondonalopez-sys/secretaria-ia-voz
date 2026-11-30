/*!
 * kb.js · Base de conocimiento y "cerebro" local de la asistente de voz
 * Secretaria IA · Grupo Loang (Móstoles)
 *
 * - Sin dependencias. Funciona en el navegador (window.SecretariaKB) y en Node
 *   (module.exports) para poder hacer tests unitarios del emparejador de intenciones.
 * - Todos los datos comerciales están en OFFER: si cambia un precio, se cambia aquí
 *   (y en el HTML de la sección de precios / JSON-LD).
 * - Las respuestas de las FAQ están reescritas con nuestras palabras. Las marcadas
 *   con "TODO confirmar con Iván" son genéricas a propósito: no prometen nada.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SecretariaKB = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- Datos verificados de la oferta ---------- */
  var OFFER = {
    trial: '1 semana',
    plans: [
      { id: 'esencial', name: 'Esencial', price: 59, calls: 80 },
      { id: 'profesional', name: 'Profesional', price: 99, calls: 150 }
    ],
    phoneText: '639 792 807',
    company: 'Grupo Loang',
    city: 'Móstoles'
  };

  /* ---------- Utilidades de texto ---------- */
  /** Minúsculas, sin tildes ni signos, espacios simples. "¿Cuánto CUESTA?" -> "cuanto cuesta" */
  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9ñ€\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** ¿Aparece la palabra/frase clave (ya normalizada) como palabra completa o prefijo de palabra? */
  function hasKeyword(norm, kw) {
    var k = normalize(kw);
    if (!k) return false;
    // Las claves que acaban en "*" funcionan como prefijo: "configur*" -> configurar, configuración…
    var prefix = /\*$/.test(kw);
    if (prefix) k = k.replace(/\*$/, '');
    var re = new RegExp('(^| )' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (prefix ? '' : '( |$)'));
    return re.test(norm);
  }

  function plansSentence() {
    return 'Tenemos dos planes, más IVA y sin permanencia: el Esencial, por ' + OFFER.plans[0].price +
      ' euros al mes, con ' + OFFER.plans[0].calls + ' llamadas incluidas, y el Profesional, por ' +
      OFFER.plans[1].price + ' euros al mes, con ' + OFFER.plans[1].calls + ' llamadas incluidas. ' +
      'Los dos atienden 24 horas, con la configuración incluida y una semana de prueba gratis sin tarjeta.';
  }

  /* ---------- Intenciones ----------
   * keywords: palabras o frases (con "*" = prefijo). Cada coincidencia suma su peso.
   * answer: string o función(ctx) -> string. ctx = { businessName, sector }.
   * faq: número de la pregunta de la FAQ de la web a la que corresponde (si aplica).
   */
  var INTENTS = [
    { id: 'saludo', weight: 0.5,
      keywords: ['hola', 'buenas', 'buenos dias', 'buenas tardes', 'buenas noches', 'que tal', 'hey'],
      answer: function (c) {
        return '¡Hola' + (c.businessName ? ', encantada de hablar con ' + c.businessName : '') +
          '! Soy la secretaria con IA de Grupo Loang. Pregúntame lo que quieras: qué hago, cuánto cuesto o cómo empezar la prueba gratis.';
      } },
    { id: 'que_es', faq: 1,
      keywords: ['que es', 'que eres', 'quien eres', 'en que consiste', 'recepcionista', 'secretaria', 'inteligencia artificial', 'que haces', 'para que sirve', 'que ofreceis'],
      answer: 'Soy una secretaria con inteligencia artificial: cojo el teléfono de tu negocio cuando tú no puedes, atiendo a tus clientes con voz natural, resuelvo sus dudas con la información de tu negocio, doy citas y te paso los contactos interesados. Y estoy disponible las 24 horas, todos los días.' },
    { id: 'como_funciona',
      keywords: ['como funciona', 'funciona', 'como va', 'como lo haceis', 'pasos', 'proceso'],
      answer: 'Es muy sencillo. Nos cuentas cómo es tu negocio, nosotros te dejamos la secretaria configurada con tus horarios, servicios y agenda, y a partir de ahí ella coge tus llamadas. Tú solo miras los resultados.' },
    { id: 'precio',
      keywords: ['precio*', 'cuanto cuesta', 'cuanto vale', 'cuanto sale', 'cuanto es', 'coste', 'tarifa*', 'plan', 'planes', 'euros', 'mensual*', 'al mes', 'barato', 'caro', 'pagar', 'esencial', 'profesional', 'iva', '€'],
      answer: function () { return plansSentence(); } },
    { id: 'exceso_llamadas', faq: 10, weight: 1.5,
      keywords: ['me paso', 'pasarme', 'mas llamadas', 'limite', 'llamadas incluidas', 'cuantas llamadas', 'exceso', 'si supero', 'gasto las llamadas'],
      // TODO confirmar con Iván: qué pasa exactamente si se superan las llamadas incluidas (precio por llamada extra, cambio de plan…)
      answer: 'El Esencial incluye 80 llamadas al mes y el Profesional, 150. Si ves que te quedas corto, lo hablamos contigo y vemos juntos qué plan te conviene, sin sorpresas.' },
    { id: 'prueba', faq: 8,
      keywords: ['prueba*', 'probar', 'gratis', 'gratuit*', 'tarjeta', 'demo', 'periodo de prueba'],
      answer: 'Sí, puedes probarla una semana gratis, sin dar tarjeta. Nosotros te la dejamos configurada y tú ves cómo atiende a tus clientes antes de decidir nada.' },
    { id: 'permanencia', faq: 8,
      keywords: ['permanencia', 'compromiso', 'contrato', 'darme de baja', 'baja', 'cancelar', 'atado', 'cuota de alta'],
      answer: 'No hay permanencia: si un mes no te convence, te das de baja y listo. Y la configuración va incluida.' },
    { id: 'fin_prueba', faq: 9, weight: 1.5,
      keywords: ['termina la prueba', 'acaba la prueba', 'despues de la prueba', 'cuando termine', 'semana de prueba', 'al acabar', 'se cobra', 'me cobrais'],
      answer: 'Cuando acaba la semana, hablamos contigo y decides tú. Si te quedas, eliges el plan Esencial o el Profesional. Si no, no pagas nada: como no te pedimos tarjeta, no se cobra nada solo.' },
    { id: 'configuracion', faq: 6,
      keywords: ['configur*', 'instal*', 'montar', 'tengo que hacer', 'lo hago yo', 'complicado', 'dificil', 'tecnologia', 'informatica', 'conocimientos', 'poner en marcha'],
      answer: 'No tienes que hacer nada técnico. Nosotros te lo organizamos todo: te la configuramos con la información de tu negocio y la vamos afinando contigo. Tú solo miras los resultados.' },
    { id: 'plazo', faq: 7,
      keywords: ['cuanto tarda', 'cuanto tiempo', 'cuando estaria', 'cuando esta lista', 'plazo', 'rapido', 'pronto', 'funcionando'],
      // TODO confirmar con Iván: plazo real de puesta en marcha
      answer: 'Depende de tu negocio y de lo que necesites. En cuanto nos pases la información nos ponemos con ella y te avisamos cuando esté lista para probar.' },
    { id: 'citas', faq: 4,
      keywords: ['cita*', 'reserva*', 'agenda', 'calendario', 'hueco*', 'turno*', 'apunta', 'anular'],
      answer: 'Sí, el calendario de citas va incluido: mira los huecos libres y apunta la cita en tu agenda, para que tú no tengas que estar pendiente del teléfono.' },
    { id: 'transferir', faq: 3,
      keywords: ['pasar la llamada', 'pasa la llamada', 'transferir', 'transfiere', 'desviar', 'centralita', 'persona de mi equipo', 'hablar con una persona', 'con un humano', 'mi equipo', 'extension'],
      answer: 'Sí. Se conecta con tu centralita y puede pasar la llamada a la persona de tu equipo que tú digas cuando haga falta. Tú decides en qué casos.' },
    { id: 'numero', faq: 5,
      keywords: ['cambiar mi numero', 'cambiar el numero', 'mi numero', 'numero de telefono', 'mismo numero', 'nuevo numero', 'portabilidad'],
      // TODO confirmar con Iván: cómo encaja con el número actual del cliente (desvío, número nuevo…)
      answer: 'La idea es que tus clientes sigan llamando al número de siempre. Cómo encaja con tu línea o tu centralita te lo explicamos en tu caso concreto cuando la configuremos.' },
    { id: 'se_nota_ia', faq: 2,
      keywords: ['se nota', 'robot', 'suena', 'voz natural', 'no sabe', 'no sabe responder', 'no entiende', 'se equivoca', 'humana', 'parece una persona'],
      // TODO confirmar con Iván: comportamiento exacto cuando no sabe responder
      answer: 'Habla con calma y con naturalidad, y solo usa la información de tu negocio. Si le preguntan algo que no sabe, no se lo inventa: toma nota de los datos del cliente para que le llaméis, o pasa la llamada a tu equipo.' },
    { id: 'whatsapp',
      keywords: ['whatsapp', 'wasap', 'guasap', 'mensaje*', 'sms', 'chat'],
      // TODO confirmar con Iván: si se ofrece atención por WhatsApp
      answer: 'Ahora mismo te hablo de la atención de llamadas. Si te interesa también WhatsApp, cuéntanoslo al pedir la prueba y te explicamos las opciones.' },
    { id: 'horario',
      keywords: ['24 horas', '24 h', '24h', '24 7', 'horario', 'noche*', 'fin de semana', 'fines de semana', 'festivo*', 'domingo*', 'sabado*', 'siempre', 'a cualquier hora', 'de madrugada', 'vacaciones'],
      answer: 'Atiendo las 24 horas, todos los días: noches, fines de semana y festivos incluidos. Ninguna llamada se queda sin respuesta.' },
    { id: 'sectores', faq: 11,
      keywords: ['sector*', 'mi negocio', 'tipo de negocio', 'sirve para', 'vale para', 'como me ayuda*', 'en que me ayuda*', 'clinica*', 'dentista', 'dental*', 'taller*', 'mecanic*', 'peluqueria*', 'belleza', 'estetica', 'unas', 'manicura', 'comercio*', 'sastreria*', 'sastre*', 'trajes', 'traje', 'novia*', 'asesoria*', 'gestoria*', 'inmobiliaria*', 'restaurante*', 'despacho*', 'abogad*', 'fisio*', 'veterinari*', 'reformas', 'tienda*', 'academia*', 'autonomo*', 'empresa'],
      answer: function (c) {
        var tip = c.sector && SECTOR_TIPS[c.sector];
        if (tip) return tip + ' Y en Grupo Loang me configuran con la forma de trabajar de tu negocio.';
        return 'Encajo en todo tipo de negocios donde suena el teléfono: belleza y estética, clínicas dentales, talleres, comercios, tiendas de trajes y sastrerías, y muchos más. En Grupo Loang me configuran a tu medida.';
      } },
    { id: 'rgpd', faq: 12,
      keywords: ['rgpd', 'seguro', 'seguridad', 'privacidad', 'proteccion de datos', 'datos personales', 'lopd', 'graba*', 'legal'],
      // TODO confirmar con Iván: dónde se alojan los datos, proveedores y si se graban las llamadas
      answer: 'Sí. Tratamos los datos según el RGPD y solo para atender las llamadas de tu negocio. El responsable es Grupo Loang, y tú o tus clientes podéis pedir acceso o borrado cuando queráis. Te damos todos los detalles por escrito al contratar.' },
    { id: 'empezar', weight: 0.9,
      keywords: ['empezar', 'como empiezo', 'contratar', 'apuntarme', 'quiero', 'me interesa', 'darme de alta', 'alta', 'siguiente paso', 'lo quiero'],
      answer: function (c) {
        return '¡Genial! Pulsa en «Quiero más información» y déjanos tus datos' + (c.businessName ? ' de ' + c.businessName : '') +
          '. Nosotros te llamamos, te la configuramos y en nada la tienes atendiendo tus llamadas.';
      } },
    { id: 'contacto',
      keywords: ['contacto', 'contactar', 'telefono', 'llamar*', 'llamaros', 'email', 'correo', 'donde estais', 'direccion', 'quienes sois', 'grupo loang', 'mostoles', 'hablar con alguien'],
      answer: 'Somos Grupo Loang, en Móstoles. Puedes llamarnos al 639 792 807 o dejar tus datos en «Quiero más información» y te llamamos nosotros.' },
    { id: 'gracias', weight: 0.6,
      keywords: ['gracias', 'genial', 'perfecto', 'vale', 'de acuerdo', 'entendido', 'estupendo'],
      answer: '¡A ti! Si quieres, pide tu semana de prueba gratis y te la dejamos funcionando. ¿Te puedo ayudar con algo más?' },
    { id: 'despedida', weight: 0.8,
      keywords: ['adios', 'hasta luego', 'chao', 'nos vemos', 'eso es todo', 'nada mas'],
      answer: '¡Un placer! Cuando quieras, aquí estoy. Que tengas un buen día.' }
  ];

  var FALLBACK = function (c) {
    return 'Esa pregunta prefiero que te la responda una persona de nuestro equipo' + (c.businessName ? ' para ' + c.businessName : '') +
      '. Déjanos tus datos en «Quiero más información» o llámanos al 639 792 807 y te lo contamos con calma.';
  };

  /* ---------- Contexto: nombre del negocio y sector ---------- */
  /** v2: frase específica por sector (sección «Sectores» de la web). */
  var SECTOR_TIPS = {
    'centro de belleza y estética': 'En un centro de belleza y estética doy cita para tratamientos, uñas o peluquería mientras tú tienes las manos ocupadas.',
    'clínica dental': 'En una clínica dental atiendo a tus pacientes, les doy cita y resuelvo sus dudas aunque estéis en consulta.',
    taller: 'En un taller cojo el teléfono cuando estás con un coche y apunto la cita para la revisión.',
    comercio: 'En un comercio informo de horarios y de lo que vendes, sin que dejes solo al cliente del mostrador.',
    'tienda de trajes o sastrería': 'En una tienda de trajes o una sastrería doy cita para tomar medidas, pruebas y arreglos, sin interrumpir a quien tienes delante.'
  };
  var SECTORS = ['clinica dental', 'dentista', 'centro de estetica', 'estetica', 'belleza', 'unas', 'sastreria', 'tienda de trajes', 'trajes', 'traje', 'comercio', 'clinica', 'taller', 'peluqueria', 'asesoria', 'gestoria', 'inmobiliaria', 'restaurante', 'despacho', 'fisioterapia', 'veterinaria', 'academia', 'tienda', 'farmacia', 'hotel'];
  var SECTOR_LABEL = { dentista: 'clínica dental', 'centro de estetica': 'centro de belleza y estética', estetica: 'centro de belleza y estética', belleza: 'centro de belleza y estética', unas: 'centro de belleza y estética', sastreria: 'tienda de trajes o sastrería', 'tienda de trajes': 'tienda de trajes o sastrería', trajes: 'tienda de trajes o sastrería', traje: 'tienda de trajes o sastrería', comercio: 'comercio', 'clinica dental': 'clínica dental', clinica: 'clínica', taller: 'taller', peluqueria: 'centro de belleza y estética', asesoria: 'asesoría', gestoria: 'gestoría', inmobiliaria: 'inmobiliaria', restaurante: 'restaurante', despacho: 'despacho', fisioterapia: 'clínica de fisioterapia', veterinaria: 'clínica veterinaria', academia: 'academia', tienda: 'comercio', farmacia: 'farmacia', hotel: 'hotel' };

  /**
   * Saca el nombre del negocio de frases como "mi negocio se llama Taller Pepe",
   * "mi empresa es Dental Sonrisas", "tengo una peluquería que se llama Rizos",
   * "llamo de Asesoría López". Devuelve el texto original (con mayúsculas) o ''.
   */
  function extractBusinessName(text) { return parseBusinessName(text).name; }

  /** Igual que extractBusinessName pero devuelve también el trozo de frase usado ({ name, matched }). */
  function parseBusinessName(text) {
    var raw = String(text || '').trim();
    var patterns = [
      /(?:mi|nuestro|nuestra)\s+(?:negocio|empresa|tienda|clínica|clinica|taller|peluquería|peluqueria|despacho|restaurante|asesoría|asesoria|academia|local)\s+(?:se\s+llama|es|:)\s+(.+)/i,
      /(?:que|y)\s+se\s+llama\s+(.+)/i,
      /(?:llamo|hablo|te\s+llamo|escribo)\s+(?:de|desde)\s+(?:la\s+|el\s+)?(.+)/i,
      /(?:soy|somos)\s+(?:de|del)\s+(?:la\s+|el\s+)?(.+)/i
    ];
    for (var i = 0; i < patterns.length; i++) {
      var m = raw.match(patterns[i]);
      if (m && m[1]) {
        var name = m[1].split(/[.,;!?¿¡]| y (?:quer|quier|me |te )| y$|\bpero\b/i)[0].trim();
        name = name.replace(/^(?:un|una)\s+/i, '');
        var words = name.split(/\s+/).slice(0, 5).join(' ');
        if (words.length >= 2 && !/^(mostoles|madrid|aqui|casa)$/i.test(normalize(words))) {
          return { name: words, matched: m[0].slice(0, m[0].indexOf(m[1]) + name.length) };
        }
      }
    }
    return { name: '', matched: '' };
  }

  function extractSector(text) {
    var n = normalize(text);
    for (var i = 0; i < SECTORS.length; i++) if (hasKeyword(n, SECTORS[i])) return SECTOR_LABEL[SECTORS[i]];
    return '';
  }

  /* ---------- Emparejador ---------- */
  /** Devuelve { intent, score } con la intención de mayor puntuación (null si ninguna). */
  function matchIntent(text) {
    var norm = normalize(text);
    var best = null, bestScore = 0;
    INTENTS.forEach(function (it) {
      var hits = 0;
      it.keywords.forEach(function (kw) { if (hasKeyword(norm, kw)) hits += 1 + normalize(kw).split(' ').length * 0.25; });
      var score = hits * (it.weight || 1);
      if (score > bestScore) { bestScore = score; best = it; }
    });
    return { intent: best, score: bestScore };
  }

  /**
   * Respuesta local. ctx (opcional, se actualiza): { businessName, sector }.
   * Devuelve { text, intent, businessName, sector }.
   */
  function reply(text, ctx) {
    ctx = ctx || {};
    var parsed = parseBusinessName(text);
    var name = parsed.name;
    if (name) ctx.businessName = name;
    var sector = extractSector(text);
    if (sector) ctx.sector = sector;

    // Quitamos "mi negocio se llama X" antes de buscar la intención, para que el nombre no la contamine.
    var m = matchIntent(name ? String(text).replace(parsed.matched, ' ') : text);
    var out;
    if (!m.intent) {
      // Solo ha dicho el nombre del negocio: lo saludamos por su nombre.
      out = name ? '¡Encantada, ' + name + '! Pregúntame lo que quieras: cómo funciono, cuánto cuesto o cómo empezar la semana de prueba gratis.' : FALLBACK(ctx);
    } else {
      out = typeof m.intent.answer === 'function' ? m.intent.answer(ctx) : m.intent.answer;
      if (name && m.intent.id !== 'saludo' && out.indexOf(name) === -1) out = 'Perfecto, ' + name + '. ' + out;
    }
    return { text: out, intent: m.intent ? m.intent.id : 'fallback', businessName: ctx.businessName || '', sector: ctx.sector || '' };
  }

  return { OFFER: OFFER, INTENTS: INTENTS, normalize: normalize, matchIntent: matchIntent, reply: reply, extractBusinessName: extractBusinessName, extractSector: extractSector, plansSentence: plansSentence };
});
