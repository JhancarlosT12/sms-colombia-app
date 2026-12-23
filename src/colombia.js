/**
 * Utilidades específicas para SMS corporativo en Colombia:
 * - Validación y normalización de celulares colombianos (10 dígitos / E.164 +57)
 * - Cumplimiento de horarios de la Ley 2300 de 2023 ("Ley Dejen de Fregar") + festivos Colombia
 * - Análisis GSM-7 / UCS-2, segmentos, estimación de costos en COP y señales de confianza anti-spam
 */

const GSM7_BASIC = new Set(
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
);
const GSM7_EXTENDED = new Set('^{}\\[~]|€');

const BLOCKED_SHORTENERS = [
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'cutt.ly',
  'rebrand.ly',
  'shorturl.at',
];

/**
 * Normaliza un celular de Colombia.
 * Acepta formatos como: 3001234567, 300 123 4567, +57 300-123-4567, 573001234567
 */
export function normalizeColombiaPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  let national = digits;

  if (national.length === 12 && national.startsWith('57')) {
    national = national.slice(2);
  } else if (national.length === 13 && national.startsWith('057')) {
    national = national.slice(3);
  }

  // En Colombia los celulares tienen 10 dígitos y empiezan por 3 (300..351, etc.)
  const valid = /^3\d{9}$/.test(national);
  if (!valid) {
    return {
      valid: false,
      raw: String(raw || ''),
      error: 'Número inválido. Debe ser un celular de Colombia de 10 dígitos que inicie por 3 (ej. 3001234567).',
    };
  }

  return {
    valid: true,
    national,
    e164: `57${national}`,
    formatted: `+57 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`,
  };
}

/**
 * Calcula domingo de Pascua (algoritmo de Meeus/Jones/Butcher) para festivos móviles de Colombia.
 */
function getEasterDate(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=Marzo, 4=Abril
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addDaysUtc(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function moveToNextMondayUtc(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  const dow = d.getUTCDay(); // 0=Dom, 1=Lun
  if (dow === 1) return d;
  const diff = (8 - dow) % 7;
  return addDaysUtc(d, diff);
}

function formatYmdUtc(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Devuelve el conjunto de festivos oficiales de Colombia (Ley 51 de 1983 - Ley Emiliani) para un año.
 */
export function getColombiaHolidays(year) {
  const holidays = new Map();
  const addFixed = (month, day, name) => {
    holidays.set(formatYmdUtc(new Date(Date.UTC(year, month - 1, day))), name);
  };
  const addEmiliani = (month, day, name) => {
    holidays.set(formatYmdUtc(moveToNextMondayUtc(year, month, day)), name);
  };

  // Fijos
  addFixed(1, 1, 'Año Nuevo');
  addFixed(5, 1, 'Día del Trabajo');
  addFixed(7, 20, 'Día de la Independencia');
  addFixed(8, 7, 'Batalla de Boyacá');
  addFixed(12, 8, 'Inmaculada Concepción');
  addFixed(12, 25, 'Navidad');

  // Ley Emiliani (trasladables al lunes)
  addEmiliani(1, 6, 'Día de los Reyes Magos');
  addEmiliani(3, 19, 'Día de San José');
  addEmiliani(6, 29, 'San Pedro y San Pablo');
  addEmiliani(8, 15, 'Asunción de la Virgen');
  addEmiliani(10, 12, 'Día de la Diversidad Étnica y Cultural');
  addEmiliani(11, 1, 'Todos los Santos');
  addEmiliani(11, 11, 'Independencia de Cartagena');

  // Relativos a Pascua
  const easter = getEasterDate(year);
  holidays.set(formatYmdUtc(addDaysUtc(easter, -3)), 'Jueves Santo');
  holidays.set(formatYmdUtc(addDaysUtc(easter, -2)), 'Viernes Santo');
  holidays.set(formatYmdUtc(addDaysUtc(easter, 43)), 'Ascensión del Señor');
  holidays.set(formatYmdUtc(addDaysUtc(easter, 64)), 'Corpus Christi');
  holidays.set(formatYmdUtc(addDaysUtc(easter, 71)), 'Sagrado Corazón de Jesús');

  return holidays;
}

/**
 * Obtiene componentes de fecha y hora en zona horaria de Colombia (America/Bogota, UTC-5).
 */
export function getBogotaDateParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = Number(parts.hour === '24' ? 0 : parts.hour);
  const minute = Number(parts.minute);
  const dow = weekdayMap[parts.weekday];
  const ymd = `${parts.year}-${parts.month}-${parts.day}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    dow,
    ymd,
    formatted: `${parts.day}/${parts.month}/${parts.year} ${String(hour).padStart(2, '0')}:${parts.minute} COT`,
  };
}

/**
 * Verifica cumplimiento horario de la Ley 2300 de 2023 en Colombia.
 * - transactional: permitido 24/7 (OTP, confirmación de compra, citas, alertas de seguridad)
 * - commercial / collection: Lun-Vie 07:00-19:00, Sáb 08:00-15:00, prohibido domingos y festivos.
 */
export function checkLey2300Window(messageType = 'transactional', now = new Date()) {
  const bogota = getBogotaDateParts(now);
  const holidays = getColombiaHolidays(bogota.year);
  const holidayName = holidays.get(bogota.ymd) || null;
  const isSunday = bogota.dow === 0;
  const isSaturday = bogota.dow === 6;

  if (messageType === 'transactional') {
    return {
      allowed: true,
      messageType,
      bogotaTime: bogota.formatted,
      holidayName,
      reason: 'SMS transaccional permitido 24/7 (OTP, citas, pedidos o alertas solicitadas).',
    };
  }

  if (holidayName) {
    return {
      allowed: false,
      messageType,
      bogotaTime: bogota.formatted,
      holidayName,
      reason: `Bloqueado por Ley 2300: hoy es festivo en Colombia (${holidayName}). No se permiten SMS comerciales ni de cobranza.`,
    };
  }

  if (isSunday) {
    return {
      allowed: false,
      messageType,
      bogotaTime: bogota.formatted,
      holidayName: null,
      reason: 'Bloqueado por Ley 2300: los domingos no se permiten SMS comerciales ni de cobranza.',
    };
  }

  const minutesOfDay = bogota.hour * 60 + bogota.minute;
  if (isSaturday) {
    const allowed = minutesOfDay >= 8 * 60 && minutesOfDay < 15 * 60;
    return {
      allowed,
      messageType,
      bogotaTime: bogota.formatted,
      holidayName: null,
      reason: allowed
        ? 'Dentro del horario permitido de sábado (8:00 a. m. – 3:00 p. m.).'
        : 'Bloqueado por Ley 2300: los sábados solo se permiten envíos comerciales entre 8:00 a. m. y 3:00 p. m.',
    };
  }

  // Lunes a viernes
  const allowed = minutesOfDay >= 7 * 60 && minutesOfDay < 19 * 60;
  return {
    allowed,
    messageType,
    bogotaTime: bogota.formatted,
    holidayName: null,
    reason: allowed
      ? 'Dentro del horario comercial permitido (lunes a viernes, 7:00 a. m. – 7:00 p. m.).'
      : 'Bloqueado por Ley 2300: de lunes a viernes solo se permiten envíos comerciales entre 7:00 a. m. y 7:00 p. m.',
  };
}

/**
 * Analiza longitud, codificación GSM-7 vs UCS-2, segmentos, costo COP y señales de confianza.
 */
export function analyzeSmsText(text, { brandName = '', messageType = 'transactional', costPerSmsCop = 20 } = {}) {
  const body = String(text || '');
  let isUnicode = false;
  let gsmUnits = 0;
  const nonGsmChars = new Set();

  for (const ch of body) {
    if (GSM7_BASIC.has(ch)) {
      gsmUnits += 1;
    } else if (GSM7_EXTENDED.has(ch)) {
      gsmUnits += 2;
    } else {
      isUnicode = true;
      nonGsmChars.add(ch);
    }
  }

  const length = isUnicode ? body.length : gsmUnits;
  const singleLimit = isUnicode ? 70 : 160;
  const multiLimit = isUnicode ? 67 : 153;
  const segments = length === 0 ? 0 : length <= singleLimit ? 1 : Math.ceil(length / multiLimit);

  const warnings = [];
  const tips = [];

  if (brandName && body.trim() && !body.toLowerCase().includes(brandName.toLowerCase())) {
    warnings.push(`Incluye el nombre de tu empresa ("${brandName}") al inicio para generar confianza inmediata.`);
  }

  const lower = body.toLowerCase();
  const foundShortener = BLOCKED_SHORTENERS.find((domain) => lower.includes(domain));
  if (foundShortener) {
    warnings.push(
      `Detectado acortador público (${foundShortener}). Las operadoras en Colombia suelen bloquearlo por anti-smishing; usa tu propio dominio.`
    );
  }

  if (isUnicode) {
    const sample = Array.from(nonGsmChars).slice(0, 6).join(' ');
    tips.push(
      `Usa caracteres especiales/tildes (${sample}) que activan UCS-2 (límite 70 chars/SMS en vez de 160). Si quitas tildes como á/í/ó/ú, ahorras segmentos.`
    );
  }

  if (messageType === 'commercial' && !/(baja|salir|stop|cancelar|no recibir)/i.test(body)) {
    tips.push('Para SMS comerciales, se recomienda mencionar cómo darse de baja (ej. "Responde SALIR para no recibir más").');
  }

  if (segments > 1) {
    tips.push(`Este mensaje consumirá ${segments} segmentos por destinatario.`);
  }

  let trustScore = 100;
  if (brandName && !body.toLowerCase().includes(brandName.toLowerCase())) trustScore -= 25;
  if (foundShortener) trustScore -= 40;
  if (/[A-ZÁÉÍÓÚ]{10,}/.test(body)) {
    warnings.push('Evita escribir frases largas en MAYÚSCULAS sostenidas; parece spam.');
    trustScore -= 15;
  }
  if (messageType === 'commercial' && !/(baja|salir|stop|cancelar|no recibir)/i.test(body)) {
    trustScore -= 10;
  }
  trustScore = Math.max(10, trustScore);

  return {
    encoding: isUnicode ? 'UCS-2' : 'GSM-7',
    length,
    singleLimit,
    multiLimit,
    segments,
    estimatedCostCop: segments * Number(costPerSmsCop || 20),
    trustScore,
    warnings,
    tips,
  };
}

/**
 * Verifica si un texto es 100% representable en GSM-7 (160 chars/segmento).
 */
export function isGsm7Text(text) {
  for (const ch of String(text || '')) {
    if (!GSM7_BASIC.has(ch) && !GSM7_EXTENDED.has(ch)) {
      return false;
    }
  }
  return true;
}

/**
 * Normaliza caracteres fuera de GSM-7 (como á, í, ó, ú, comillas tipográficas y guiones largos)
 * preservando caracteres del español que SÍ son válidos en GSM-7 (ñ, Ñ, é, É, ü, Ü, ¿, ¡).
 */
export function normalizeToGsm7(text) {
  const directMap = {
    á: 'a',
    Á: 'A',
    í: 'i',
    Í: 'I',
    ó: 'o',
    Ó: 'O',
    ú: 'u',
    Ú: 'U',
    '“': '"',
    '”': '"',
    '‘': "'",
    '’': "'",
    '—': '-',
    '–': '-',
    '…': '...',
    '\u00A0': ' ',
  };

  let out = '';
  for (const ch of String(text || '')) {
    if (GSM7_BASIC.has(ch) || GSM7_EXTENDED.has(ch)) {
      out += ch;
    } else if (directMap[ch] !== undefined) {
      out += directMap[ch];
    } else {
      const folded = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      for (const fch of folded) {
        if (GSM7_BASIC.has(fch) || GSM7_EXTENDED.has(fch)) {
          out += fch;
        }
      }
    }
  }
  return out;
}

/**
 * Calcula la próxima ventana horaria válida bajo Ley 2300 de 2023 en hora de Colombia (UTC-5).
 */
export function getNextLey2300Window(now = new Date()) {
  const current = checkLey2300Window('commercial', now);
  if (current.allowed) {
    return {
      allowedNow: true,
      nextWindowIso: now.toISOString(),
      nextWindowBogota: current.bogotaTime,
    };
  }

  // Colombia (America/Bogota) es UTC-5 fijo sin horario de verano.
  const bogotaNow = getBogotaDateParts(now);
  const startDayUtc = new Date(Date.UTC(bogotaNow.year, bogotaNow.month - 1, bogotaNow.day));

  for (let offset = 0; offset <= 14; offset++) {
    const dayDate = addDaysUtc(startDayUtc, offset);
    const y = dayDate.getUTCFullYear();
    const m = dayDate.getUTCMonth() + 1;
    const d = dayDate.getUTCDate();
    const dow = dayDate.getUTCDay(); // 0=Dom, 6=Sáb
    if (dow === 0) continue;

    const openHourCot = dow === 6 ? 8 : 7;
    // Hora local COT a UTC (+5h)
    const candidate = new Date(Date.UTC(y, m - 1, d, openHourCot + 5, 0, 0));
    if (candidate.getTime() <= now.getTime()) continue;

    const check = checkLey2300Window('commercial', candidate);
    if (check.allowed) {
      return {
        allowedNow: false,
        nextWindowIso: candidate.toISOString(),
        nextWindowBogota: check.bogotaTime,
      };
    }
  }

  return {
    allowedNow: false,
    nextWindowIso: null,
    nextWindowBogota: null,
  };
}

/**
 * Verifica el límite de frecuencia comercial/cobranza por contacto bajo Ley 2300 de 2023
 * (Art. 3: máximo 1 contacto al día y no más de 1 vez por semana por el mismo canal).
 */
export function checkLey2300Frequency({
  e164,
  messageType = 'transactional',
  messages = [],
  now = new Date(),
  maxPerDay = 1,
  maxPerWeek = 1,
} = {}) {
  if (messageType === 'transactional') {
    return { allowed: true, countToday: 0, countWeek: 0 };
  }

  const todayYmd = getBogotaDateParts(now).ymd;
  const sevenDaysMs = 7 * 86400000;
  let countToday = 0;
  let countWeek = 0;
  let lastSentAt = null;

  for (const msg of messages) {
    if (msg.e164 !== e164) continue;
    if (msg.messageType !== 'commercial' && msg.messageType !== 'collection') continue;
    if (msg.status !== 'sent' && msg.status !== 'simulated') continue;

    const msgDate = new Date(msg.createdAt);
    if (Number.isNaN(msgDate.getTime())) continue;

    const diffMs = now.getTime() - msgDate.getTime();
    if (diffMs < 0) continue;

    if (getBogotaDateParts(msgDate).ymd === todayYmd) {
      countToday += 1;
      if (!lastSentAt || msgDate > new Date(lastSentAt)) lastSentAt = msg.createdAt;
    }
    if (diffMs < sevenDaysMs) {
      countWeek += 1;
      if (!lastSentAt || msgDate > new Date(lastSentAt)) lastSentAt = msg.createdAt;
    }
  }

  if (maxPerDay > 0 && countToday >= maxPerDay) {
    return {
      allowed: false,
      countToday,
      countWeek,
      lastSentAt,
      reason: `Bloqueado por Ley 2300 (frecuencia diaria): este contacto ya recibió ${countToday} SMS comercial/cobranza hoy.`,
    };
  }

  if (maxPerWeek > 0 && countWeek >= maxPerWeek) {
    return {
      allowed: false,
      countToday,
      countWeek,
      lastSentAt,
      reason: `Bloqueado por Ley 2300 (frecuencia semanal): este contacto ya recibió ${countWeek} SMS comercial/cobranza en los últimos 7 días.`,
    };
  }

  return { allowed: true, countToday, countWeek, lastSentAt };
}

/**
 * Extrae nombres únicos de variables {{variable}} presentes en un texto.
 */
export function extractTemplateVariables(templateText) {
  const vars = new Set();
  const regex = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let match;
  while ((match = regex.exec(String(templateText || ''))) !== null) {
    vars.add(match[1]);
  }
  return Array.from(vars);
}

/**
 * Reemplaza variables estilo {{nombre}}, {{marca}}, {{codigo}} en una plantilla.
 */
export function renderTemplate(templateText, variables = {}) {
  return String(templateText || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = variables[key];
    return val !== undefined && val !== null && String(val).trim() !== '' ? String(val) : `{{${key}}}`;
  });
}
