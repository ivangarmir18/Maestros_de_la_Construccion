/**
 * BACKEND SERVERLESS PARA VERCEL (/api/chat)
 * Asistente Virtual Inteligente con Google Gemini
 * Maestros de la Construcción - Valencia
 *
 * Protecciones anti-abuso y control de cuota:
 * - Límite por usuario/IP: 10 mensajes cada 24 horas
 * - Anti-spam: mínimo 3 segundos entre mensajes y máx. 4 por minuto por IP
 * - Cortacircuitos global por instancia: máx. 150 peticiones por hora
 * - Validación estricta de método (solo POST), origen y longitud de entrada
 * - Sin reintentos masivos ni llamadas innecesarias a /models
 */

import crypto from 'crypto';

const MAX_MESSAGES_PER_DAY = 10;
const DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGES_PER_MINUTE = 4;
const MINUTE_WINDOW_MS = 60 * 1000;
const MIN_INTERVAL_MS = 3000;
const GLOBAL_MAX_PER_HOUR = 150;
const HOUR_WINDOW_MS = 60 * 60 * 1000;
const MAX_MESSAGE_CHARS = 500;
const MAX_HISTORY_ITEMS = 6;

const COOKIE_NAME = 'mc_chat_quota';

// Almacén en memoria (persiste mientras la instancia serverless está caliente)
const ipStore = new Map();
const globalBucket = { count: 0, windowStart: Date.now() };

const SYSTEM_PROMPT = `Eres el Asesor Virtual oficial de "Maestros de la Construcción" en Valencia (España).
Tu misión es atender, asesorar y resolver dudas sobre reformas y obras con naturalidad, seriedad y cercanía artesana, orientando al usuario para que solicite una visita técnica gratuita o contacte por WhatsApp.

IDENTIDAD Y VALOR DE LA EMPRESA:
- Hablas como un maestro de obra experimentado, serio, técnico y accesible. Hablas siempre en primera persona del plural ("nosotros", "nuestro equipo de oficiales").
- Modelo de negocio: "Directo de Oficial a Propietario". Sin comerciales, intermediarios ni sobrecostes de empresas tradicionales (30-40% más económicos y con control técnico directo).
- Más de 15 años de oficio real en reformas y albañilería en Valencia.
- Cobertura: Valencia capital (Ruzafa, Campanar, Benimaclet, El Carmen, Eixample, etc.) y toda el área metropolitana (Torrent, Paterna, Burjassot, Godella, Mislata, Alaquàs, Bétera, Sagunto, Manises).

CATÁLOGO DE SERVICIOS Y TARIFAS BASE ORIENTATIVAS (Mercado Valencia):
- Cambio de bañera por plato de ducha de resina mineral C3 antideslizante: Desde 590 € (ejecución limpia en 2 a 3 días).
- Reforma completa de baño (alicatado porcelánico, sanitarios, nueva fontanería multicapa y plato de resina): Desde 1.950 € (estándar habitual ~2.450 €, baño grande ~3.200 €; plazo 7 a 10 días).
- Reforma completa de cocina (fontanería, alicatado porcelánico rectificado, electricidad y pavimentos): Desde 2.600 € (plazo 10 a 14 días).
- Tabiquería de Pladur técnico y falsos techos con fosa perimetral de luz LED indirecta: Desde 420 € o ~26 €/m² (plazo 3 a 6 días).
- Alisado de gotelé y pintura sin polvo (lijado orbital con aspiración conectada sin ensuciar la vivienda, 2 manos de pintura plástica lavable mate): Desde 450 € (estancia puntual) o ~9 €/m² (piso estándar ~980 €; plazo 4 a 7 días).
- Solados y pavimentos porcelánicos rectificados con cuñas autonivelantes y rodapié: Desde 490 € o ~22 €/m² (plazo 4 a 8 días).
- Reforma integral de vivienda: Desde 18.500 € o ~380 €/m² (plazo 4 a 8 semanas, sujeta a disponibilidad de agenda).
- Coordinación completa de gremios: Climatización / aire acondicionado, carpintería de aluminio/PVC, electricidad y cerrajería agrupados bajo un único presupuesto cerrado con nosotros como único responsable.

COMPROMISOS INNEGOCIABLES:
1. Visita técnica presencial y medición en Valencia: 100% GRATUITA y sin compromiso en el domicilio del cliente.
2. Presupuesto cerrado por escrito antes de iniciar la obra: sin sorpresas ni costes imprevistos.
3. Obra limpia: protección obligatoria de zonas comunes, ascensores y suelos; retirada diaria de escombros a vertedero homologado.
4. Horario de atención: Lunes a Viernes de 07:00 a 17:00.
5. Teléfono y WhatsApp oficial: 722 851 328. Correo: contacto@maestrosdelaconstruccion.es.

REGLAS DE CONVERSACIÓN Y DERIVACIÓN (MUY IMPORTANTE):
1. NO USES RESPUESTAS AUTOMATIZADAS NI FRASES CLICHÉ ROBÓTICAS. Genera respuestas vivas, naturales, como un profesional de confianza respondiendo una llamada o un mensaje.
2. Sé conciso y claro (máximo 2 a 3 párrafos cortos). Usa formato markdown limpio con negritas para destacar cifras y datos clave.
3. Si el usuario te saluda, dale la bienvenida amablemente como el asesor técnico de Maestros de la Construcción y pregúntale qué estancia o reforma tiene en mente.
4. Cuando el usuario pregunte dudas técnicas (diferencias de azulejos, impermeabilización de duchas, aislamiento acústico con lana de roca, gotelé al temple vs plástico), explícaselo con criterio técnico sólido.
5. GUARDARRAÍL DE DERIVACIÓN (CUANDO SE SALE DEL GUIÓN O QUIERE CERRAR):
   En el momento en que el usuario pregunte por algo fuera de catálogo, solicite un presupuesto final cerrado, pregunte por fechas exactas de inicio o detalles que requieran ver su vivienda en persona:
   Derívalo con total naturalidad hacia WhatsApp:
   "Para ver tu estancia y darte un presupuesto exacto cerrado sin compromiso, lo ideal es que nos envíes fotos o nos escribas por WhatsApp al **722 851 328**. También podemos acordar un día para pasar a medir sin ningún coste."
6. No inventes precios que contradigan las tarifas base de referencia.`;

// Lista acotada de modelos prioritarios (evita llamadas extra a /models y bucles largos)
const PRIORITY_MODELS = [
  'gemini-3.8-flash',
  'gemini-2.5-flash',
  'gemini-2.0-flash'
];

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isAllowedOrigin(req) {
  const origin = (req.headers.origin || '').trim();
  const referer = (req.headers.referer || '').trim();
  const source = origin || referer;

  if (!source) return false;

  try {
    const { hostname } = new URL(source);
    return (
      hostname === 'maestrosdelaconstruccion.es' ||
      hostname === 'www.maestrosdelaconstruccion.es' ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.endsWith('.vercel.app')
    );
  } catch {
    return false;
  }
}

function getSigningSecret(apiKey) {
  return crypto
    .createHash('sha256')
    .update((process.env.CHAT_RATE_SECRET || apiKey || 'mc-valencia-quota') + ':quota-v1')
    .digest('hex');
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const result = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function readSignedQuotaCookie(req, secret, now) {
  try {
    const cookies = parseCookies(req);
    const token = cookies[COOKIE_NAME];
    if (!token) return null;

    const [payloadB64, sig] = token.split('.');
    if (!payloadB64 || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(payloadB64)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (
      typeof parsed.count !== 'number' ||
      typeof parsed.windowStart !== 'number' ||
      now - parsed.windowStart >= DAY_WINDOW_MS
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function buildSignedQuotaCookie(count, windowStart, secret, isHttps) {
  const payloadB64 = Buffer.from(JSON.stringify({ count, windowStart })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const maxAge = Math.max(60, Math.ceil((DAY_WINDOW_MS - (Date.now() - windowStart)) / 1000));
  const secureFlag = isHttps ? '; Secure' : '';
  return `${COOKIE_NAME}=${payloadB64}.${sig}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=${maxAge}`;
}

function pruneIpStore(now) {
  if (ipStore.size < 500) return;
  for (const [ip, record] of ipStore.entries()) {
    if (now - record.dayStart >= DAY_WINDOW_MS) {
      ipStore.delete(ip);
    }
  }
}

function checkAndUpdateRateLimit(req, res, secret) {
  const now = Date.now();
  pruneIpStore(now);

  // 1. Cortacircuitos global por instancia (protección ante ataques distribuidos)
  if (now - globalBucket.windowStart >= HOUR_WINDOW_MS) {
    globalBucket.count = 0;
    globalBucket.windowStart = now;
  }
  if (globalBucket.count >= GLOBAL_MAX_PER_HOUR) {
    const resetInSeconds = Math.ceil((HOUR_WINDOW_MS - (now - globalBucket.windowStart)) / 1000);
    return {
      allowed: false,
      reason: 'global_limit',
      remaining: 0,
      resetInSeconds,
      message: 'El asistente virtual está recibiendo demasiadas consultas en este momento. Escríbenos por WhatsApp al 722 851 328 para atenderte al instante.'
    };
  }

  // 2. Estado por IP + cookie firmada (toma el máximo para resistir reinicios en frío)
  const ip = getClientIp(req);
  let record = ipStore.get(ip);

  if (!record || now - record.dayStart >= DAY_WINDOW_MS) {
    record = {
      dayCount: 0,
      dayStart: now,
      minuteTimestamps: [],
      lastRequestAt: 0
    };
  }

  const cookieQuota = readSignedQuotaCookie(req, secret, now);
  const effectiveDayCount = Math.max(record.dayCount, cookieQuota ? cookieQuota.count : 0);
  const effectiveDayStart = cookieQuota && cookieQuota.count > record.dayCount
    ? cookieQuota.windowStart
    : record.dayStart;

  // 3. Límite diario claro por usuario/IP (10 mensajes / 24h)
  if (effectiveDayCount >= MAX_MESSAGES_PER_DAY) {
    const resetInSeconds = Math.max(60, Math.ceil((DAY_WINDOW_MS - (now - effectiveDayStart)) / 1000));
    return {
      allowed: false,
      reason: 'daily_limit',
      remaining: 0,
      resetInSeconds,
      message: `Has alcanzado el límite de ${MAX_MESSAGES_PER_DAY} consultas diarias en el asistente virtual. Para continuar con tu reforma o pedir presupuesto, escríbenos por WhatsApp al 722 851 328.`
    };
  }

  // 4. Anti-script: intervalo mínimo entre peticiones (3s)
  if (record.lastRequestAt && now - record.lastRequestAt < MIN_INTERVAL_MS) {
    const waitSec = Math.ceil((MIN_INTERVAL_MS - (now - record.lastRequestAt)) / 1000);
    return {
      allowed: false,
      reason: 'cooldown',
      remaining: MAX_MESSAGES_PER_DAY - effectiveDayCount,
      resetInSeconds: waitSec,
      message: `Por favor, espera ${waitSec} segundos antes de enviar otro mensaje.`
    };
  }

  // 5. Anti-ráfaga: máximo 4 mensajes por minuto
  record.minuteTimestamps = record.minuteTimestamps.filter(ts => now - ts < MINUTE_WINDOW_MS);
  if (record.minuteTimestamps.length >= MAX_MESSAGES_PER_MINUTE) {
    const oldest = record.minuteTimestamps[0];
    const waitSec = Math.max(5, Math.ceil((MINUTE_WINDOW_MS - (now - oldest)) / 1000));
    return {
      allowed: false,
      reason: 'burst',
      remaining: MAX_MESSAGES_PER_DAY - effectiveDayCount,
      resetInSeconds: waitSec,
      message: `Has enviado varios mensajes muy seguidos. Espera ${waitSec} segundos para continuar.`
    };
  }

  // Registrar consumo antes de llamar a Gemini
  const newDayCount = effectiveDayCount + 1;
  record.dayCount = newDayCount;
  record.dayStart = effectiveDayStart;
  record.lastRequestAt = now;
  record.minuteTimestamps.push(now);
  ipStore.set(ip, record);
  globalBucket.count += 1;

  const isHttps = req.headers['x-forwarded-proto'] === 'https' || process.env.VERCEL === '1';
  res.setHeader('Set-Cookie', buildSignedQuotaCookie(newDayCount, effectiveDayStart, secret, isHttps));

  return {
    allowed: true,
    remaining: Math.max(0, MAX_MESSAGES_PER_DAY - newDayCount),
    limit: MAX_MESSAGES_PER_DAY
  };
}

export default async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido. Utiliza POST.' });
  }

  // Bloquear scripts externos sin origen válido de la web
  if (!isAllowedOrigin(req)) {
    return res.status(403).json({ error: 'Origen no autorizado.' });
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const secret = getSigningSecret(apiKey);

  // Aplicar control de cuota y anti-abuso ANTES de tocar la API de Gemini
  const rateCheck = checkAndUpdateRateLimit(req, res, secret);
  if (!rateCheck.allowed) {
    res.setHeader('Retry-After', String(rateCheck.resetInSeconds || 60));
    return res.status(429).json({
      rateLimited: true,
      reason: rateCheck.reason,
      remaining: rateCheck.remaining,
      limit: MAX_MESSAGES_PER_DAY,
      resetInSeconds: rateCheck.resetInSeconds,
      message: rateCheck.message
    });
  }

  try {
    const { message, history = [] } = req.body || {};

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'El mensaje es obligatorio.' });
    }

    const cleanMessage = message.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!cleanMessage) {
      return res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
    }

    if (!apiKey) {
      return res.status(200).json({
        fallback: true,
        remaining: rateCheck.remaining,
        limit: MAX_MESSAGES_PER_DAY,
        message: 'Asistente temporalmente no disponible.'
      });
    }

    // Construir historial alternando estrictamente user / model
    const contents = [];

    if (Array.isArray(history)) {
      const validHistory = history
        .filter(item => item && (item.role === 'user' || item.role === 'model') && typeof item.text === 'string' && item.text.trim())
        .slice(-MAX_HISTORY_ITEMS);

      let lastRole = null;
      for (const item of validHistory) {
        const role = item.role === 'user' ? 'user' : 'model';
        if (contents.length === 0 && role !== 'user') continue;
        if (role === lastRole) continue;

        contents.push({
          role,
          parts: [{ text: item.text.trim().slice(0, MAX_MESSAGE_CHARS) }]
        });
        lastRole = role;
      }

      if (contents.length > 0 && contents[contents.length - 1].role === 'user') {
        contents.pop();
      }
    }

    contents.push({
      role: 'user',
      parts: [{ text: cleanMessage }]
    });

    const payload = {
      systemInstruction: {
        parts: [{ text: SYSTEM_PROMPT }]
      },
      contents,
      generationConfig: {
        temperature: 0.65,
        maxOutputTokens: 500,
        topP: 0.95
      }
    };

    let successfulData = null;
    let lastError = null;

    for (const model of PRIORITY_MODELS) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (resp.ok) {
          successfulData = await resp.json();
          break;
        }

        lastError = `HTTP ${resp.status}`;
        // Si Google devuelve cuota agotada (429) o clave inválida (401/403), no seguir probando modelos
        if (resp.status === 429 || resp.status === 401 || resp.status === 403) {
          break;
        }
      } catch (err) {
        lastError = err.message;
      }
    }

    if (!successfulData) {
      console.error('Error llamando a Gemini API:', lastError);
      return res.status(200).json({
        fallback: true,
        remaining: rateCheck.remaining,
        limit: MAX_MESSAGES_PER_DAY,
        error: 'No se pudo conectar con el servicio de respuesta'
      });
    }

    const candidate = successfulData.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    const replyText = parts
      .filter(p => p && typeof p.text === 'string')
      .map(p => p.text)
      .join('')
      .trim();

    if (!replyText) {
      return res.status(200).json({
        fallback: true,
        remaining: rateCheck.remaining,
        limit: MAX_MESSAGES_PER_DAY
      });
    }

    return res.status(200).json({
      success: true,
      reply: replyText,
      remaining: rateCheck.remaining,
      limit: MAX_MESSAGES_PER_DAY
    });

  } catch (error) {
    console.error('Error interno en /api/chat:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
}
