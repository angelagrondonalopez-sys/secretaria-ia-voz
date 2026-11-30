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
 * - Cristina persuade con calma: dolor (llamada perdida = cliente que se va),
 *   beneficios y una prueba de 1 semana, sin inventar datos ni testimonios.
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

  /* Archivos de voz pregrabados (HeyGen Montserrat). Las respuestas con
   * el nombre del negocio usan el audio genérico (sin el nombre). */
  var AUDIO_FILES = {
    hola: 'voz-hola.mp3',
    digame: 'voz-digame.mp3',
    silencio_aviso: 'voz-silencio_aviso.mp3',
    silencio_fin: 'voz-silencio_fin.mp3',
    error: 'voz-error.mp3',
    nombre_negocio: 'voz-nombre_negocio.mp3',
    fallback: 'voz-fallback.mp3',
    saludo: 'voz-saludo.mp3',
    que_es: 'voz-que_es.mp3',
    como_funciona: 'voz-como_funciona.mp3',
    precio: 'voz-precio.mp3',
    objecion_precio: 'voz-objecion_precio.mp3',
    exceso_llamadas: 'voz-exceso_llamadas.mp3',
    prueba: 'voz-prueba.mp3',
    permanencia: 'voz-permanencia.mp3',
    fin_prueba: 'voz-fin_prueba.mp3',
    configuracion: 'voz-configuracion.mp3',
    plazo: 'voz-plazo.mp3',
    citas: 'voz-citas.mp3',
    transferir: 'voz-transferir.mp3',
    numero: 'voz-numero.mp3',
    se_nota_ia: 'voz-se_nota_ia.mp3',
    objecion_tengo_alguien: 'voz-objecion_tengo_alguien.mp3',
    objecion_prefieren_personas: 'voz-objecion_prefieren_personas.mp3',
    objecion_desconfianza: 'voz-objecion_desconfianza.mp3',
    whatsapp: 'voz-whatsapp.mp3',
    horario: 'voz-horario.mp3',
    sectores: 'voz-sectores.mp3',
    rgpd: 'voz-rgpd.mp3',
    empezar: 'voz-empezar.mp3',
    contacto: 'voz-contacto.mp3',
    gracias: 'voz-gracias.mp3',
    despedida: 'voz-despedida.mp3',
    sector_estetica: 'voz-sector_estetica.mp3',
    sector_dental: 'voz-sector_dental.mp3',
    sector_taller: 'voz-sector_taller.mp3',
    sector_comercio: 'voz-sector_comercio.mp3',
    sector_sastreria: 'voz-sector_sastreria.mp3'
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

  /**
   * Limpia el nombre del negocio: recorta, máximo 60 caracteres, sin HTML.
   * El pintado en pantalla usa textContent; esto evita que el nombre sucio
   * llegue también al correo o a la transcripción.
   */
  function sanitizeBusinessName(name) {
    var s = String(name || '')
      .replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/[<>]/g, ' ')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (s.length > 60) s = s.slice(0, 60).replace(/\s+\S*$/, '').trim();
    if (s.length > 60) s = s.slice(0, 60).trim();
    return s;
  }

  /** « para Taller Pepe» o '' si aún no hay nombre. prefix por defecto: ' para '. */
  function forBiz(c, prefix) {
    return (c && c.businessName) ? (prefix || ' para ') + c.businessName : '';
  }

  function plansSentence(c) {
    return 'Tenemos dos planes, más IVA y sin permanencia: el Esencial, por ' + OFFER.plans[0].price +
      ' euros al mes, con ' + OFFER.plans[0].calls + ' llamadas incluidas, y el Profesional, por ' +
      OFFER.plans[1].price + ' euros al mes, con ' + OFFER.plans[1].calls + ' llamadas incluidas. ' +
      'Los dos atienden 24 horas, con la configuración incluida y una semana de prueba gratis sin tarjeta. ' +
      'Piénsalo así: cada llamada que no coges es un cliente que puede irse a otro, y eso suele costar más que el plan. ' +
      'Si quieres verlo' + forBiz(c, ' en ') + ', pide la semana de prueba en «Quiero más información»: no te pedimos tarjeta.';
  }

  function nameGreeting(name) {
    return '¡Encantada, ' + name + '! Soy Cristina. Imagina que soy la recepcionista de ' + name +
      ': atiendo tus llamadas 24 h, cojo citas y te paso los recados. ¿Qué te gustaría saber? Por ejemplo, precios o cómo funciona.';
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
        if (c.businessName) {
          return '¡Hola, encantada de hablar con ' + c.businessName +
            '! Soy Cristina, la secretaria con IA de Grupo Loang. Cada llamada que no cogéis es un cliente que puede irse a otro: yo las atiendo 24 h. Pregúntame qué hago, cuánto cuesto o cómo empezar la prueba de una semana, gratis y sin tarjeta.';
        }
        return '¡Hola! Soy Cristina, la secretaria con IA de Grupo Loang. Cada llamada que no coges es un cliente que puede irse a otro: yo las atiendo 24 h. Si quieres, dime el nombre de tu empresa y te cuento cómo te ayudaría. También puedes preguntarme por precios o por la prueba de una semana, gratis y sin tarjeta.';
      } },
    { id: 'que_es', faq: 1,
      keywords: ['que es', 'que eres', 'quien eres', 'en que consiste', 'recepcionista', 'secretaria', 'inteligencia artificial', 'que haces', 'para que sirve', 'que ofreceis'],
      answer: function (c) {
        return 'Soy Cristina, una secretaria con inteligencia artificial: cojo el teléfono de tu negocio cuando tú no puedes, atiendo a tus clientes con voz natural, resuelvo sus dudas con la información de tu negocio, doy citas y te paso los recados. Estoy las 24 horas, todos los días, para que ninguna llamada' + forBiz(c, ' de ') +
          ' se quede sin respuesta o se vaya a la competencia. Si quieres verlo en tu propio teléfono, la prueba es de una semana, gratis y sin tarjeta.';
      } },
    { id: 'como_funciona',
      keywords: ['como funciona', 'funciona', 'como va', 'como lo haceis', 'pasos', 'proceso'],
      answer: function (c) {
        return 'Es muy sencillo. Nos cuentas cómo es tu negocio, nosotros te dejamos la secretaria configurada con tus horarios, servicios y agenda, y a partir de ahí ella coge tus llamadas. Tú no tienes que pelearte con nada técnico: nosotros se lo organizamos todo. Tú solo miras los resultados. ¿Hacemos una prueba de una semana' +
          forBiz(c) + ', sin tarjeta y sin permanencia? Déjanos tus datos en «Quiero más información».';
      } },
    { id: 'precio',
      keywords: ['precio*', 'cuanto cuesta', 'cuanto vale', 'cuanto sale', 'cuanto es', 'coste', 'tarifa*', 'plan', 'planes', 'euros', 'mensual*', 'al mes', 'barato', 'pagar', 'esencial', 'profesional', 'iva', '€'],
      answer: function (c) { return plansSentence(c); } },
    { id: 'objecion_precio', weight: 1.6,
      keywords: ['es caro', 'muy caro', 'sale caro', 'mucho dinero', 'no puedo pagarlo', 'me parece caro', 'esta caro', 'demasiado', 'un dineral', 'caro'],
      answer: function (c) {
        return 'Entiendo que mires el precio' + forBiz(c) + '. El Esencial son 59 euros al mes, con 80 llamadas, y el Profesional, 99 euros al mes, con 150 llamadas, más IVA y sin permanencia. Una sola cita o un cliente que hoy se va a la competencia porque no cogiste el teléfono suele valer más que eso. Pruébalo una semana gratis, sin tarjeta, y lo ves con tus propias llamadas.';
      } },
    { id: 'exceso_llamadas', faq: 10, weight: 1.5,
      keywords: ['me paso', 'pasarme', 'mas llamadas', 'limite', 'llamadas incluidas', 'cuantas llamadas', 'exceso', 'si supero', 'gasto las llamadas'],
      // TODO confirmar con Iván: qué pasa exactamente si se superan las llamadas incluidas (precio por llamada extra, cambio de plan…)
      answer: function (c) {
        return 'El Esencial incluye 80 llamadas al mes y el Profesional, 150. Si ves que te quedas corto' + forBiz(c) +
          ', lo hablamos contigo y vemos juntos qué plan te conviene, sin sorpresas. Empieza con la semana de prueba, gratis y sin tarjeta, y así calculas con calma cuántas llamadas tienes de verdad.';
      } },
    { id: 'prueba', faq: 8,
      keywords: ['prueba*', 'probar', 'gratis', 'gratuit*', 'tarjeta', 'demo', 'periodo de prueba'],
      answer: function (c) {
        return 'Sí, puedes probarla una semana gratis' + forBiz(c) +
          ', sin dar tarjeta y sin permanencia. Nosotros te la dejamos configurada y tú ves cómo atiende a tus clientes antes de decidir nada. Si te encaja, eliges plan; si no, no pagas nada. Déjanos tus datos en «Quiero más información» y te la ponemos en marcha.';
      } },
    { id: 'permanencia', faq: 8,
      keywords: ['permanencia', 'compromiso', 'contrato', 'darme de baja', 'baja', 'cancelar', 'atado', 'cuota de alta'],
      answer: 'No hay permanencia: si un mes no te convence, te das de baja y listo. Y la configuración va incluida. Por eso la semana de prueba es tan fácil de pedir: no te pedimos tarjeta, y si no te encaja, no te quedas atado. Cuando quieras, pulsa «Quiero más información».' },
    { id: 'fin_prueba', faq: 9, weight: 1.5,
      keywords: ['termina la prueba', 'acaba la prueba', 'despues de la prueba', 'cuando termine', 'semana de prueba', 'al acabar', 'se cobra', 'me cobrais'],
      answer: 'Cuando acaba la semana, hablamos contigo y decides tú. Si te quedas, eliges el plan Esencial o el Profesional. Si no, no pagas nada: como no te pedimos tarjeta, no se cobra nada solo. Así de simple. Si quieres empezar esa semana de prueba, déjanos tus datos en «Quiero más información».' },
    { id: 'configuracion', faq: 6,
      keywords: ['configur*', 'instal*', 'montar', 'tengo que hacer', 'lo hago yo', 'complicado', 'dificil', 'tecnologia', 'informatica', 'conocimientos', 'poner en marcha'],
      answer: function (c) {
        return 'No tienes que hacer nada técnico. Nosotros te lo organizamos todo: te la configuramos con la información de tu negocio y la vamos afinando contigo. Tú solo miras los resultados. Pide la semana de prueba en «Quiero más información» y te la dejamos funcionando' + forBiz(c) + ', sin tarjeta.';
      } },
    { id: 'plazo', faq: 7,
      keywords: ['cuanto tarda', 'cuanto tiempo', 'cuando estaria', 'cuando esta lista', 'plazo', 'rapido', 'pronto', 'funcionando'],
      // TODO confirmar con Iván: plazo real de puesta en marcha
      answer: 'Depende de tu negocio y de lo que necesites. En cuanto nos pases la información nos ponemos con ella y te avisamos cuando esté lista para probar. Si quieres ponernos en marcha, déjanos tus datos en «Quiero más información»: la primera semana es gratis y no te pedimos tarjeta.' },
    { id: 'citas', faq: 4,
      keywords: ['cita*', 'reserva*', 'agenda', 'calendario', 'hueco*', 'turno*', 'apunta', 'anular'],
      answer: function (c) {
        return 'Sí, el calendario de citas va incluido: mira los huecos libres y apunta la cita en tu agenda, para que tú no tengas que estar pendiente del teléfono' + forBiz(c) +
          '. Así no pierdes esa reserva porque estabas ocupado. Si quieres verlo con tus propias llamadas, la prueba es de una semana, gratis y sin tarjeta.';
      } },
    { id: 'transferir', faq: 3,
      keywords: ['pasar la llamada', 'pasa la llamada', 'transferir', 'transfiere', 'desviar', 'centralita', 'persona de mi equipo', 'hablar con una persona', 'con un humano', 'mi equipo', 'extension'],
      answer: 'Sí. Se conecta con tu centralita y puede pasar la llamada a la persona de tu equipo que tú digas cuando haga falta. Tú decides en qué casos. Yo filtro y atiendo lo rutinario; lo importante llega a quien tiene que llegar. Si quieres ver cómo encaja, pide la semana de prueba en «Quiero más información», sin tarjeta.' },
    { id: 'numero', faq: 5,
      keywords: ['cambiar mi numero', 'cambiar el numero', 'mi numero', 'numero de telefono', 'mismo numero', 'nuevo numero', 'portabilidad'],
      // TODO confirmar con Iván: cómo encaja con el número actual del cliente (desvío, número nuevo…)
      answer: 'La idea es que tus clientes sigan llamando al número de siempre. Cómo encaja con tu línea o tu centralita te lo explicamos en tu caso concreto cuando la configuremos. Déjanos tus datos en «Quiero más información» y lo vemos contigo; la primera semana es gratis y sin tarjeta.' },
    { id: 'se_nota_ia', faq: 2,
      keywords: ['se nota', 'robot', 'suena', 'voz natural', 'no sabe', 'no sabe responder', 'humana', 'parece una persona'],
      // TODO confirmar con Iván: comportamiento exacto cuando no sabe responder
      answer: 'Hablo con calma y con naturalidad, y solo uso la información de tu negocio. Si me preguntan algo que no sé, no me lo invento: tomo nota de los datos del cliente para que le llaméis, o paso la llamada a tu equipo. Tus clientes notan que les atienden bien, que es lo que importa. Si quieres oírme en tu propio teléfono, pide la semana de prueba en «Quiero más información», sin tarjeta.' },
    { id: 'objecion_tengo_alguien', weight: 1.7,
      keywords: ['ya tengo a alguien', 'ya tengo secretaria', 'ya tengo una secretaria', 'ya tengo recepcionista', 'ya tengo una recepcionista', 'tengo una secretaria', 'tengo una recepcionista', 'ya tengo personal', 'tengo personal', 'ya tengo quien', 'ya esta cubierto', 'mi recepcionista', 'ya contratado', 'ya tengo una persona'],
      answer: function (c) {
        return 'Qué bien que ya tengas a alguien' + forBiz(c) +
          '. Yo no vengo a sustituir a tu equipo: estoy cuando ellos no pueden —a mediodía, por la noche, el fin de semana o cuando están con un cliente—. Así no se te escapa ninguna llamada hacia la competencia. Pruébalo una semana gratis, sin tarjeta, y ves si te encaja.';
      } },
    { id: 'objecion_prefieren_personas', weight: 1.7,
      keywords: ['prefieren personas', 'prefieren una persona', 'quieren una persona', 'no quieren un robot', 'mis clientes prefieren', 'gente de verdad', 'persona real', 'trato humano', 'prefieren humanos'],
      answer: function (c) {
        return 'Entiendo: a tus clientes' + forBiz(c, ' de ') +
          ' les gusta que les atienda alguien con naturalidad. Yo hablo con calma, solo con la información de tu negocio, y si hace falta paso la llamada a tu equipo. No sustituyo el trato humano: evito que la llamada se pierda o se vaya a otro. Si quieres comprobar cómo sueno, pide la semana de prueba en «Quiero más información», sin tarjeta.';
      } },
    { id: 'objecion_desconfianza', weight: 1.7,
      keywords: ['no me fio', 'desconfi*', 'no me convence la ia', 'miedo', 'peligroso', 'inventa', 'no fiarme', 'no confio', 'desconfianza', 'se equivoca'],
      answer: function (c) {
        return 'Es normal tener dudas. Yo no me invento nada: solo uso lo que me habéis contado de tu negocio, y si no sé algo, tomo nota o paso la llamada. Los datos se tratan según el RGPD, y la prueba dura una semana, sin tarjeta y sin permanencia: la ves funcionar' +
          forBiz(c) + ' antes de decidir. Cuando quieras, déjanos tus datos en «Quiero más información».';
      } },
    { id: 'whatsapp',
      keywords: ['whatsapp', 'wasap', 'guasap', 'mensaje*', 'sms', 'chat'],
      // TODO confirmar con Iván: si se ofrece atención por WhatsApp
      answer: 'Ahora mismo te hablo de la atención de llamadas, que es donde más clientes se pierden cuando no coges. Si te interesa también WhatsApp, cuéntanoslo al pedir la prueba y te explicamos las opciones. La semana de prueba es gratis, sin tarjeta: déjanos tus datos en «Quiero más información».' },
    { id: 'horario',
      keywords: ['24 horas', '24 h', '24h', '24 7', 'horario', 'noche*', 'fin de semana', 'fines de semana', 'festivo*', 'domingo*', 'sabado*', 'siempre', 'a cualquier hora', 'de madrugada', 'vacaciones'],
      answer: function (c) {
        return 'Atiendo las 24 horas, todos los días: noches, fines de semana y festivos incluidos. Ninguna llamada' + forBiz(c, ' de ') +
          ' se queda sin respuesta, que es justo cuando más clientes se van a otro si nadie coge. Pruébalo una semana gratis, sin tarjeta, y lo ves también fuera de tu horario.';
      } },
    { id: 'sectores', faq: 11,
      keywords: ['sector*', 'mi negocio', 'tipo de negocio', 'sirve para', 'vale para', 'como me ayuda*', 'en que me ayuda*', 'clinica*', 'dentista', 'dental*', 'taller*', 'mecanic*', 'peluqueria*', 'belleza', 'estetica', 'unas', 'manicura', 'comercio*', 'sastreria*', 'sastre*', 'trajes', 'traje', 'novia*', 'asesoria*', 'gestoria*', 'inmobiliaria*', 'restaurante*', 'despacho*', 'abogad*', 'fisio*', 'veterinari*', 'reformas', 'tienda*', 'academia*', 'autonomo*', 'empresa'],
      answer: function (c) {
        var tip = c.sector && SECTOR_TIPS[c.sector];
        var cta = ' Si quieres verlo en tu propio teléfono, pide la semana de prueba en «Quiero más información»: es gratis, sin tarjeta y sin permanencia.';
        if (tip) return tip + ' Y en Grupo Loang me configuran con la forma de trabajar de tu negocio.' + cta;
        return 'Encajo en todo tipo de negocios donde suena el teléfono: belleza y estética, clínicas dentales, talleres, comercios, tiendas de trajes y sastrerías, y muchos más. En Grupo Loang me configuran a tu medida.' + cta;
      } },
    { id: 'rgpd', faq: 12,
      keywords: ['rgpd', 'seguro', 'seguridad', 'privacidad', 'proteccion de datos', 'datos personales', 'lopd', 'graba*', 'legal'],
      // TODO confirmar con Iván: dónde se alojan los datos, proveedores y si se graban las llamadas
      answer: 'Sí. Tratamos los datos según el RGPD y solo para atender las llamadas de tu negocio. El responsable es Grupo Loang, y tú o tus clientes podéis pedir acceso o borrado cuando queráis. Te damos todos los detalles por escrito al contratar. Si quieres empezar con calma, la prueba es de una semana, sin tarjeta y sin permanencia: pulsa «Quiero más información».' },
    { id: 'empezar', weight: 0.9,
      keywords: ['empezar', 'como empiezo', 'contratar', 'apuntarme', 'quiero', 'me interesa', 'darme de alta', 'alta', 'siguiente paso', 'lo quiero'],
      answer: function (c) {
        return '¡Genial! Pulsa en «Quiero más información» y déjanos tus datos' + (c.businessName ? ' de ' + c.businessName : '') +
          '. Nosotros te llamamos, te la configuramos y en nada la tienes atendiendo tus llamadas. La primera semana es gratis, sin tarjeta y sin permanencia: la pruebas y decides tú.';
      } },
    { id: 'contacto',
      keywords: ['contacto', 'contactar', 'telefono', 'llamar*', 'llamaros', 'email', 'correo', 'donde estais', 'direccion', 'quienes sois', 'grupo loang', 'mostoles', 'hablar con alguien'],
      answer: 'Somos Grupo Loang, en Móstoles. Puedes llamarnos al 639 792 807 o dejar tus datos en «Quiero más información» y te llamamos nosotros. Si lo prefieres, empieza por la semana de prueba: es gratis, sin tarjeta y sin permanencia.' },
    { id: 'gracias', weight: 0.6,
      keywords: ['gracias', 'genial', 'perfecto', 'vale', 'de acuerdo', 'entendido', 'estupendo'],
      answer: '¡A ti! Si quieres, pide tu semana de prueba gratis en «Quiero más información»: no te pedimos tarjeta ni hay permanencia. ¿Te puedo ayudar con algo más?' },
    { id: 'despedida', weight: 0.8,
      keywords: ['adios', 'hasta luego', 'chao', 'nos vemos', 'eso es todo', 'nada mas'],
      answer: '¡Un placer! Cuando quieras, pide la semana de prueba en «Quiero más información» o llama al 639 792 807. Aquí estaré. Que tengas un buen día.' }
  ];

  var FALLBACK = function (c) {
    return 'Esa pregunta prefiero que te la responda una persona de nuestro equipo' + (c.businessName ? ' para ' + c.businessName : '') +
      '. Déjanos tus datos en «Quiero más información» o llámanos al 639 792 807 y te lo contamos con calma. Si quieres, también puedes pedir la semana de prueba, gratis y sin tarjeta.';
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
  var SECTOR_AUDIO = {
    'centro de belleza y estética': 'sector_estetica',
    'clínica dental': 'sector_dental',
    taller: 'sector_taller',
    comercio: 'sector_comercio',
    'tienda de trajes o sastrería': 'sector_sastreria'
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
        words = sanitizeBusinessName(words);
        if (words.length >= 2 && !/^(mostoles|madrid|aqui|casa)$/i.test(normalize(words))) {
          return { name: words, matched: m[0].slice(0, m[0].indexOf(m[1]) + name.length) };
        }
      }
    }
    return { name: '', matched: '' };
  }

  /**
   * ¿Parece el nombre de un negocio suelto (primera intervención),
   * y no una pregunta o una intención conocida?
   * Ej.: "Taller Pepe" sí; "¿Cuánto cuesta?" no; "Tengo una clínica dental" no.
   */
  function looksLikeBareName(text) {
    var raw = String(text || '').replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw || raw.length < 2 || raw.length > 60) return false;
    if (/[?¿]/.test(raw)) return false;
    var words = raw.split(/\s+/).filter(Boolean);
    if (words.length > 6) return false;
    if (/^\d+$/.test(raw.replace(/\s/g, ''))) return false;
    var n = normalize(raw);
    if (!n) return false;
    // Frases que son claramente una pregunta o una petición, aunque no lleven ¿?
    if (/^(dime |puedes |puede |podrias |quiero |me gustaria |necesito |busco |tienes |teneis |hay |sirve |vale |cuanto |cuando |como |que |cual |donde |quien |por que |en que |para que |hola |buenas |buenos |adios |gracias )/.test(n)) return false;
    if (/\b(cuanto cuesta|como funciona|me ayuda|vale para|sirve para|quiero empezar|una pregunta|tengo un|tengo una|tenemos un|tenemos una|soy un|somos un)\b/.test(n)) return false;
    if (/^(tengo|tenemos|trabajo|llevo|busco|necesito|quiero|me llamo|llamo)\b/.test(n)) return false;
    var m = matchIntent(raw);
    // Un nombre corto como «Taller Pepe» puede coincidir con el sector; lo aceptamos igual.
    if (m.intent && m.intent.id !== 'sectores') return false;
    return true;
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
   * Si aún no hay nombre y el texto parece el nombre del negocio (corto, sin «?»,
   * sin una intención clara), se guarda y Cristina saluda usándolo.
   * Devuelve { text, intent, audioId, audioFile, businessName, sector }.
   * audioId apunta al MP3 genérico (sin el nombre del negocio).
   */
  function audioIdFor(intentId, ctx) {
    if (intentId === 'sectores' && ctx && ctx.sector && SECTOR_AUDIO[ctx.sector]) {
      return SECTOR_AUDIO[ctx.sector];
    }
    return intentId || '';
  }
  function audioFile(id) {
    return (id && AUDIO_FILES[id]) || null;
  }

  function reply(text, ctx) {
    ctx = ctx || {};
    var parsed = parseBusinessName(text);
    var name = sanitizeBusinessName(parsed.name);
    var bare = false;
    if (!name && !ctx.businessName && looksLikeBareName(text)) {
      name = sanitizeBusinessName(text);
      bare = !!name;
    }
    if (name) ctx.businessName = name;
    var sector = extractSector(text);
    if (sector) ctx.sector = sector;

    // Si el visitante solo ha dado el nombre suelto, no lo tratamos como pregunta de sector.
    var m = (bare && name) ? { intent: null, score: 0 } : matchIntent(name && parsed.matched ? String(text).replace(parsed.matched, ' ') : text);
    var out;
    var intentId;
    if (!m.intent) {
      if (name) {
        out = nameGreeting(name);
        intentId = 'nombre_negocio';
      } else {
        out = FALLBACK(ctx);
        intentId = 'fallback';
      }
    } else {
      out = typeof m.intent.answer === 'function' ? m.intent.answer(ctx) : m.intent.answer;
      if (name && parsed.matched && m.intent.id !== 'saludo' && out.indexOf(name) === -1) out = 'Perfecto, ' + name + '. ' + out;
      intentId = m.intent.id;
    }
    var aid = audioIdFor(intentId, ctx);
    return {
      text: out,
      intent: intentId,
      audioId: aid,
      audioFile: audioFile(aid),
      businessName: ctx.businessName || '',
      sector: ctx.sector || ''
    };
  }

  return {
    OFFER: OFFER,
    INTENTS: INTENTS,
    normalize: normalize,
    matchIntent: matchIntent,
    reply: reply,
    extractBusinessName: extractBusinessName,
    extractSector: extractSector,
    plansSentence: plansSentence,
    sanitizeBusinessName: sanitizeBusinessName,
    looksLikeBareName: looksLikeBareName,
    AUDIO_FILES: AUDIO_FILES,
    audioIdFor: audioIdFor,
    audioFile: audioFile
  };
});
