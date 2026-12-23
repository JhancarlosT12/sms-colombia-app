import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ENV_DEFAULTS, ROOT_DIR } from './config.js';
import { Store } from './store.js';
import {
  normalizeColombiaPhone,
  checkLey2300Window,
  getNextLey2300Window,
  checkLey2300Frequency,
  analyzeSmsText,
  normalizeToGsm7,
  extractTemplateVariables,
  renderTemplate,
} from './colombia.js';
import { dispatchSms, checkProviderConnection } from './providers/index.js';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function csvCell(value) {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  // Evitar inyección de fórmulas en Excel
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function sendCsv(res, filename, headers, rows) {
  const lines = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))];
  const csvBody = '\uFEFF' + lines.join('\r\n');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': Buffer.byteLength(csvBody),
    'Cache-Control': 'no-store',
  });
  res.end(csvBody);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('El cuerpo de la petición excede el límite permitido (2 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON inválido en el cuerpo de la petición.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const fullPath = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (fullPath !== PUBLIC_DIR && !fullPath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
  });
  fs.createReadStream(fullPath).pipe(res);
}

function resolveTargets(body, store) {
  const allContacts = store.listContacts();
  const contactsByPhone = new Map(allContacts.map((c) => [c.phone, c]));

  if (body.mode === 'contacts') {
    const tagFilter = String(body.tag || '').trim();
    const selectedIds = Array.isArray(body.contactIds) ? new Set(body.contactIds) : null;
    return allContacts
      .filter((c) => {
        if (selectedIds && selectedIds.size > 0) return selectedIds.has(c.id);
        if (tagFilter && tagFilter !== 'ALL') return c.tag === tagFilter;
        return true;
      })
      .map((c) => ({
        name: c.name,
        phoneRaw: c.phone,
        contact: c,
      }));
  }

  const rawList = Array.isArray(body.phones)
    ? body.phones
    : String(body.phone || '')
        .split(/[\n,;]+/)
        .map((x) => x.trim())
        .filter(Boolean);

  return rawList.map((phoneRaw) => {
    const norm = normalizeColombiaPhone(phoneRaw);
    const matched = norm.valid ? contactsByPhone.get(norm.national) : null;
    return {
      name: body.recipientName || matched?.name || 'Cliente',
      phoneRaw,
      contact: matched || null,
    };
  });
}

function getSenderDisplay(settings) {
  if (settings.provider === 'vonage') {
    const raw = (settings.vonageFrom || settings.brandName || 'MiEmpresa').trim();
    return raw.replace(/[^a-zA-Z0-9]/g, '').slice(0, 11) || 'MiEmpresa';
  }
  return settings.shortCodeDisplay || '89024';
}

async function executeSmsBatch({ body, store, now, fetchImpl = fetch, scheduledJobId = null }) {
  const settings = store.getSettings();
  const messageType = ['transactional', 'commercial', 'collection'].includes(body.messageType)
    ? body.messageType
    : 'transactional';
  const rawText = String(body.text || '').trim();
  if (!rawText) {
    return { statusCode: 400, payload: { ok: false, error: 'El mensaje no puede estar vacío.' } };
  }

  // 1. Verificar horario Ley 2300
  const leyCheck = checkLey2300Window(messageType, now);
  if (!leyCheck.allowed) {
    return {
      statusCode: 422,
      payload: {
        ok: false,
        code: 'LEY_2300_BLOCKED',
        error: leyCheck.reason,
        ley2300: leyCheck,
        nextWindow: getNextLey2300Window(now),
      },
    };
  }

  // 2. Resolver destinatarios
  const targets = resolveTargets(body, store);
  if (targets.length === 0) {
    return { statusCode: 400, payload: { ok: false, error: 'Debes indicar al menos un destinatario válido.' } };
  }

  const results = [];
  const seenE164 = new Set();
  let sent = 0;
  let blocked = 0;
  let failed = 0;
  const senderFallback = getSenderDisplay(settings);
  const enforceFreq = settings.enforceLey2300Frequency !== false && !body.skipFrequencyCheck;

  for (const target of targets) {
    const phone = normalizeColombiaPhone(target.phoneRaw);
    if (!phone.valid) {
      failed += 1;
      const log = store.addMessageLog(
        {
          createdAt: now.toISOString(),
          recipientName: target.name,
          to: target.phoneRaw,
          messageType,
          text: rawText,
          provider: settings.provider,
          shortCode: senderFallback,
          status: 'failed',
          reason: phone.error,
          segments: 0,
          estimatedCostCop: 0,
          scheduledJobId,
        },
        { persist: false }
      );
      results.push(log);
      continue;
    }

    // Evitar duplicados dentro del mismo lote
    if (seenE164.has(phone.e164)) {
      blocked += 1;
      const log = store.addMessageLog(
        {
          createdAt: now.toISOString(),
          recipientName: target.name,
          to: phone.formatted,
          e164: phone.e164,
          messageType,
          text: rawText,
          provider: settings.provider,
          shortCode: senderFallback,
          status: 'blocked',
          reason: 'Omitido: destinatario duplicado dentro del mismo lote.',
          segments: 0,
          estimatedCostCop: 0,
          scheduledJobId,
        },
        { persist: false }
      );
      results.push(log);
      continue;
    }
    seenE164.add(phone.e164);

    // Verificar RNE y Opt-In si es comercial/cobranza
    if (messageType !== 'transactional' && target.contact) {
      if (target.contact.excludedRne) {
        blocked += 1;
        const log = store.addMessageLog(
          {
            createdAt: now.toISOString(),
            recipientName: target.name,
            to: phone.formatted,
            e164: phone.e164,
            messageType,
            text: rawText,
            provider: settings.provider,
            shortCode: senderFallback,
            status: 'blocked',
            reason: 'Bloqueado: contacto inscrito en RNE (Registro de Números Excluidos).',
            segments: 0,
            estimatedCostCop: 0,
            scheduledJobId,
          },
          { persist: false }
        );
        results.push(log);
        continue;
      }
      if (!target.contact.optIn) {
        blocked += 1;
        const log = store.addMessageLog(
          {
            createdAt: now.toISOString(),
            recipientName: target.name,
            to: phone.formatted,
            e164: phone.e164,
            messageType,
            text: rawText,
            provider: settings.provider,
            shortCode: senderFallback,
            status: 'blocked',
            reason: 'Bloqueado: contacto sin autorización Opt-in (Habeas Data).',
            segments: 0,
            estimatedCostCop: 0,
            scheduledJobId,
          },
          { persist: false }
        );
        results.push(log);
        continue;
      }
    }

    // Verificar control de frecuencia Ley 2300 (diario y semanal)
    if (messageType !== 'transactional' && enforceFreq) {
      const freqCheck = checkLey2300Frequency({
        e164: phone.e164,
        messageType,
        messages: store.listAllMessages(),
        now,
        maxPerDay: Number(settings.maxCommercialPerDay ?? 1),
        maxPerWeek: Number(settings.maxCommercialPerWeek ?? 1),
      });
      if (!freqCheck.allowed) {
        blocked += 1;
        const log = store.addMessageLog(
          {
            createdAt: now.toISOString(),
            recipientName: target.name,
            to: phone.formatted,
            e164: phone.e164,
            messageType,
            text: rawText,
            provider: settings.provider,
            shortCode: senderFallback,
            status: 'blocked',
            reason: freqCheck.reason,
            segments: 0,
            estimatedCostCop: 0,
            scheduledJobId,
          },
          { persist: false }
        );
        results.push(log);
        continue;
      }
    }

    const finalSms = renderTemplate(rawText, {
      marca: settings.brandName,
      nombre: target.name.replace(/\s*\(Demo\)$/i, ''),
      codigo: body.variables?.codigo || String(Math.floor(100000 + Math.random() * 900000)),
      referencia: body.variables?.referencia || '1042',
      ...(body.variables || {}),
    });

    const analysis = analyzeSmsText(finalSms, {
      brandName: settings.brandName,
      messageType,
      costPerSmsCop: settings.costPerSmsCop,
    });

    const dispatch = await dispatchSms({
      phone,
      sms: finalSms,
      messageType,
      settings,
      fetchImpl,
    });

    if (dispatch.ok) sent += 1;
    else failed += 1;

    const log = store.addMessageLog(
      {
        createdAt: now.toISOString(),
        recipientName: target.name,
        to: phone.formatted,
        e164: phone.e164,
        messageType,
        text: finalSms,
        provider: dispatch.provider,
        providerMessageId: dispatch.providerMessageId || null,
        shortCode: dispatch.shortCode || senderFallback,
        status: dispatch.status,
        reason: dispatch.error || 'Entregado a pasarela',
        segments: analysis.segments,
        encoding: analysis.encoding,
        estimatedCostCop: dispatch.status === 'simulated' ? 0 : analysis.estimatedCostCop,
        providerCost: dispatch.providerCost ?? null,
        providerCurrency: dispatch.providerCurrency ?? null,
        remainingBalance: dispatch.remainingBalance ?? null,
        scheduledJobId,
      },
      { persist: false }
    );
    results.push(log);
  }

  store.save();

  return {
    statusCode: 200,
    payload: {
      ok: true,
      summary: { total: targets.length, sent, blocked, failed },
      ley2300: leyCheck,
      results,
    },
  };
}

function filterMessages(messages, searchParams) {
  const status = (searchParams.get('status') || '').trim();
  const type = (searchParams.get('type') || '').trim();
  const provider = (searchParams.get('provider') || '').trim();
  const q = (searchParams.get('q') || '').trim().toLowerCase();

  return messages.filter((m) => {
    if (status && status !== 'ALL' && m.status !== status) return false;
    if (type && type !== 'ALL' && m.messageType !== type) return false;
    if (provider && provider !== 'ALL' && m.provider !== provider) return false;
    if (q) {
      const hay = `${m.recipientName || ''} ${m.to || ''} ${m.text || ''} ${m.reason || ''} ${m.shortCode || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''), 'utf8');
  const bufB = Buffer.from(String(b ?? ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorizedRequest(req, auth) {
  const hasPassword = Boolean(auth?.password);
  const hasApiKey = Boolean(auth?.apiKey);
  if (!hasPassword && !hasApiKey) return true;

  const headerApiKey = req.headers['x-api-key'];
  const authHeader = String(req.headers.authorization || '');

  if (hasApiKey) {
    if (typeof headerApiKey === 'string' && safeEqual(headerApiKey.trim(), auth.apiKey)) {
      return true;
    }
    if (authHeader.startsWith('Bearer ') && safeEqual(authHeader.slice(7).trim(), auth.apiKey)) {
      return true;
    }
  }

  if (hasPassword && authHeader.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
      const sep = decoded.indexOf(':');
      if (sep !== -1) {
        const user = decoded.slice(0, sep);
        const pass = decoded.slice(sep + 1);
        const expectedUser = auth.user || 'admin';
        if (safeEqual(user, expectedUser) && safeEqual(pass, auth.password)) {
          return true;
        }
      }
    } catch {
      return false;
    }
  }

  return false;
}

export function createApp({
  store = new Store(),
  nowProvider = () => new Date(),
  fetchImpl = fetch,
  schedulerIntervalMs = 20000,
  auth = {
    user: ENV_DEFAULTS.appUser,
    password: ENV_DEFAULTS.appPassword,
    apiKey: ENV_DEFAULTS.apiKey,
  },
} = {}) {
  let processingQueue = false;

  async function runScheduledJob(job) {
    const now = nowProvider();
    const res = await executeSmsBatch({
      body: job,
      store,
      now,
      fetchImpl,
      scheduledJobId: job.id,
    });

    if (res.statusCode === 200) {
      const updated = store.updateScheduledJob(job.id, {
        status: 'completed',
        executedAt: now.toISOString(),
        summary: res.payload.summary,
        error: null,
      });
      return { ok: true, job: updated, batch: res.payload };
    }

    // Si falló por Ley 2300 (ej. el servidor estuvo apagado y pasó a horario prohibido), reprogramar automáticamente
    if (res.payload?.code === 'LEY_2300_BLOCKED' && res.payload?.nextWindow?.nextWindowIso) {
      const updated = store.updateScheduledJob(job.id, {
        status: 'pending',
        scheduledFor: res.payload.nextWindow.nextWindowIso,
        error: `Reprogramado automáticamente a ${res.payload.nextWindow.nextWindowBogota} por Ley 2300.`,
      });
      return { ok: false, rescheduled: true, job: updated, batch: res.payload };
    }

    const updated = store.updateScheduledJob(job.id, {
      status: 'failed',
      executedAt: now.toISOString(),
      error: res.payload?.error || 'Error ejecutando envío programado.',
    });
    return { ok: false, job: updated, batch: res.payload };
  }

  async function processDueJobs() {
    if (processingQueue) return [];
    processingQueue = true;
    const processed = [];
    try {
      const due = store.getDueScheduledJobs(nowProvider());
      for (const job of due) {
        processed.push(await runScheduledJob(job));
      }
      return processed;
    } finally {
      processingQueue = false;
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const { pathname } = url;
      const method = req.method || 'GET';

      // --- Healthcheck público (para Railway / Render / Docker) ---
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, { ok: true, service: 'sms-colombia-app', time: new Date().toISOString() });
      }

      // --- Protección de acceso en producción ---
      if (!isAuthorizedRequest(req, auth)) {
        const headers = {
          'Cache-Control': 'no-store',
        };
        if (auth?.password) {
          headers['WWW-Authenticate'] = 'Basic realm="SMS Empresarial Colombia", charset="UTF-8"';
        }
        if (pathname.startsWith('/api/')) {
          const body = JSON.stringify({
            ok: false,
            error: 'Autenticación requerida. Inicia sesión o envía el header X-API-Key.',
          });
          res.writeHead(401, {
            ...headers,
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': Buffer.byteLength(body),
          });
          res.end(body);
          return;
        }
        res.writeHead(401, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Autenticación requerida.');
        return;
      }

      if (pathname === '/api/dashboard' && method === 'GET') {
        const now = nowProvider();
        const settings = store.getPublicSettings();
        const contacts = store.listContacts();
        const messages = store.listAllMessages();
        const scheduled = store.listScheduled();
        const commercialWindow = checkLey2300Window('commercial', now);
        const nextWindow = getNextLey2300Window(now);

        const realSentCount = messages.filter((m) => m.status === 'sent').length;
        const simulatedCount = messages.filter((m) => m.status === 'simulated').length;
        const sentCount = realSentCount + simulatedCount;
        const blockedCount = messages.filter((m) => m.status === 'blocked').length;
        const failedCount = messages.filter((m) => m.status === 'failed').length;
        const totalCostCop = messages
          .filter((m) => m.status === 'sent')
          .reduce((acc, m) => acc + Number(m.estimatedCostCop || 0), 0);
        const totalCostEur = messages
          .filter((m) => m.status === 'sent' && m.providerCurrency === 'EUR')
          .reduce((acc, m) => acc + Number(m.providerCost || 0), 0);
        const lastVonageWithBalance = messages.find(
          (m) => m.provider === 'vonage' && m.remainingBalance !== null && m.remainingBalance !== undefined
        );

        const byType = { transactional: 0, commercial: 0, collection: 0 };
        const byProvider = {};
        for (const m of messages) {
          if (byType[m.messageType] !== undefined) byType[m.messageType] += 1;
          const p = m.provider || 'unknown';
          byProvider[p] = (byProvider[p] || 0) + 1;
        }

        return sendJson(res, 200, {
          settings,
          senderDisplay: getSenderDisplay(store.getSettings()),
          ley2300: { ...commercialWindow, nextWindow },
          stats: {
            contactsTotal: contacts.length,
            contactsOptIn: contacts.filter((c) => c.optIn && !c.excludedRne).length,
            contactsExcludedRne: contacts.filter((c) => c.excludedRne).length,
            sentCount,
            realSentCount,
            simulatedCount,
            blockedCount,
            failedCount,
            pendingScheduledCount: scheduled.filter((j) => j.status === 'pending').length,
            totalCostCop,
            totalCostEur: Number(totalCostEur.toFixed(4)),
            lastVonageBalance: lastVonageWithBalance ? lastVonageWithBalance.remainingBalance : null,
            byType,
            byProvider,
          },
          recentMessages: messages.slice(0, 20),
        });
      }

      if (pathname === '/api/settings' && method === 'GET') {
        return sendJson(res, 200, { settings: store.getPublicSettings() });
      }

      if (pathname === '/api/settings' && method === 'PUT') {
        const body = await readJsonBody(req);
        const updated = store.updateSettings(body);
        return sendJson(res, 200, { ok: true, settings: updated });
      }

      if (pathname === '/api/settings/test' && method === 'POST') {
        const body = await readJsonBody(req);
        const saved = store.getSettings();
        const merged = {
          ...saved,
          provider: body.provider || saved.provider,
          onurixClient: body.onurixClient !== undefined ? body.onurixClient : saved.onurixClient,
          onurixKey: body.onurixKey ? body.onurixKey : saved.onurixKey,
          hablameApiKey: body.hablameApiKey ? body.hablameApiKey : saved.hablameApiKey,
          vonageApiKey: body.vonageApiKey !== undefined ? body.vonageApiKey : saved.vonageApiKey,
          vonageApiSecret: body.vonageApiSecret ? body.vonageApiSecret : saved.vonageApiSecret,
        };
        const result = await checkProviderConnection(merged, {
          providerOverride: merged.provider,
          fetchImpl,
        });
        return sendJson(res, result.ok ? 200 : 400, result);
      }

      if (pathname === '/api/contacts' && method === 'GET') {
        return sendJson(res, 200, { contacts: store.listContacts() });
      }

      if (pathname === '/api/contacts/export' && method === 'GET') {
        const contacts = store.listContacts();
        return sendCsv(
          res,
          'contactos-sms-colombia.csv',
          ['Nombre', 'Celular', 'E164', 'Grupo', 'OptIn', 'ExcluidoRNE', 'Creado'],
          contacts.map((c) => [
            c.name,
            c.phone,
            c.e164,
            c.tag,
            c.optIn ? 'SI' : 'NO',
            c.excludedRne ? 'SI' : 'NO',
            c.createdAt,
          ])
        );
      }

      if (pathname === '/api/contacts' && method === 'POST') {
        const body = await readJsonBody(req);
        const normalized = normalizeColombiaPhone(body.phone);
        if (!normalized.valid) {
          return sendJson(res, 400, { ok: false, error: normalized.error });
        }
        const { contact, created } = store.addOrUpdateContact({
          name: String(body.name || 'Cliente').trim(),
          phone: normalized.national,
          e164: normalized.e164,
          tag: String(body.tag || 'General').trim(),
          optIn: body.optIn !== undefined ? Boolean(body.optIn) : true,
          excludedRne: Boolean(body.excludedRne),
        });
        return sendJson(res, created ? 201 : 200, { ok: true, created, contact });
      }

      if (pathname === '/api/contacts/import' && method === 'POST') {
        const body = await readJsonBody(req);
        const rawLines = String(body.text || '').split(/\r?\n/);
        const defaultTag = String(body.tag || 'Importados').trim() || 'Importados';
        let imported = 0;
        let updated = 0;
        const errors = [];

        for (let i = 0; i < rawLines.length; i++) {
          const line = rawLines[i].trim();
          if (!line || /^(nombre|name|celular|telefono|phone)[,;\t]/i.test(line)) continue;
          const parts = line.split(/[,;\t]/).map((p) => p.trim().replace(/^"|"$/g, ''));
          let name = 'Cliente';
          let phoneRaw = parts[0];
          let tag = defaultTag;

          if (parts.length >= 2) {
            const firstTry = normalizeColombiaPhone(parts[0]);
            if (firstTry.valid) {
              phoneRaw = parts[0];
              name = parts[1] || 'Cliente';
            } else {
              name = parts[0] || 'Cliente';
              phoneRaw = parts[1];
            }
            if (parts[2] && !/^57\d{10}$/.test(parts[2])) {
              tag = parts[2];
            } else if (parts[3]) {
              tag = parts[3];
            }
          }

          const normalized = normalizeColombiaPhone(phoneRaw);
          if (!normalized.valid) {
            errors.push(`Línea ${i + 1}: "${line}" no contiene un celular colombiano válido.`);
            continue;
          }

          const result = store.addOrUpdateContact({
            name,
            phone: normalized.national,
            e164: normalized.e164,
            tag,
            optIn: true,
            excludedRne: false,
          });
          if (result.created) imported += 1;
          else updated += 1;
        }

        return sendJson(res, 200, {
          ok: true,
          imported,
          updated,
          errors,
          contacts: store.listContacts(),
        });
      }

      const contactMatch = pathname.match(/^\/api\/contacts\/([^/]+)$/);
      if (contactMatch && method === 'PATCH') {
        const body = await readJsonBody(req);
        const patch = { ...body };
        if (body.phone !== undefined) {
          const normalized = normalizeColombiaPhone(body.phone);
          if (!normalized.valid) {
            return sendJson(res, 400, { ok: false, error: normalized.error });
          }
          patch.phone = normalized.national;
          patch.e164 = normalized.e164;
        }
        try {
          const updated = store.patchContact(contactMatch[1], patch);
          if (!updated) return sendJson(res, 404, { ok: false, error: 'Contacto no encontrado.' });
          return sendJson(res, 200, { ok: true, contact: updated });
        } catch (err) {
          return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
        }
      }

      if (contactMatch && method === 'DELETE') {
        const deleted = store.deleteContact(contactMatch[1]);
        if (!deleted) return sendJson(res, 404, { ok: false, error: 'Contacto no encontrado.' });
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/templates' && method === 'GET') {
        return sendJson(res, 200, { templates: store.listTemplates() });
      }

      if (pathname === '/api/templates' && method === 'POST') {
        const body = await readJsonBody(req);
        if (!String(body.name || '').trim() || !String(body.body || '').trim()) {
          return sendJson(res, 400, { ok: false, error: 'Nombre y texto de la plantilla son obligatorios.' });
        }
        const tpl = store.addTemplate(body);
        return sendJson(res, 201, { ok: true, template: tpl });
      }

      const tplMatch = pathname.match(/^\/api\/templates\/([^/]+)$/);
      if (tplMatch && method === 'PATCH') {
        const body = await readJsonBody(req);
        if (body.name !== undefined && !String(body.name).trim()) {
          return sendJson(res, 400, { ok: false, error: 'El nombre de la plantilla no puede estar vacío.' });
        }
        if (body.body !== undefined && !String(body.body).trim()) {
          return sendJson(res, 400, { ok: false, error: 'El texto de la plantilla no puede estar vacío.' });
        }
        const updated = store.patchTemplate(tplMatch[1], body);
        if (!updated) return sendJson(res, 404, { ok: false, error: 'Plantilla no encontrada.' });
        return sendJson(res, 200, { ok: true, template: updated });
      }

      if (tplMatch && method === 'DELETE') {
        const deleted = store.deleteTemplate(tplMatch[1]);
        if (!deleted) return sendJson(res, 404, { ok: false, error: 'Plantilla no encontrada.' });
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/sms/analyze' && method === 'POST') {
        const body = await readJsonBody(req);
        const now = nowProvider();
        const settings = store.getSettings();
        const messageType = body.messageType || 'transactional';
        const rawText = String(body.text || '');
        const rendered = renderTemplate(rawText, {
          marca: settings.brandName,
          nombre: body.sampleName || 'Camila',
          codigo: body.sampleCode || '482910',
          referencia: body.sampleRef || '1042',
          ...(body.variables || {}),
        });
        const analysis = analyzeSmsText(rendered, {
          brandName: settings.brandName,
          messageType,
          costPerSmsCop: settings.costPerSmsCop,
        });
        const ley2300 = checkLey2300Window(messageType, now);
        const nextWindow = getNextLey2300Window(now);
        return sendJson(res, 200, {
          ok: true,
          previewText: rendered,
          normalizedGsm7: normalizeToGsm7(rawText),
          detectedVariables: extractTemplateVariables(rawText),
          shortCode: settings.shortCodeDisplay,
          senderDisplay: getSenderDisplay(settings),
          provider: settings.provider,
          analysis,
          ley2300,
          nextWindow,
        });
      }

      if (pathname === '/api/sms/send' && method === 'POST') {
        const body = await readJsonBody(req);
        const result = await executeSmsBatch({
          body,
          store,
          now: nowProvider(),
          fetchImpl,
        });
        return sendJson(res, result.statusCode, result.payload);
      }

      // --- Envíos programados (Cola Ley 2300) ---
      if (pathname === '/api/scheduled' && method === 'GET') {
        return sendJson(res, 200, {
          scheduled: store.listScheduled(),
          nextWindow: getNextLey2300Window(nowProvider()),
        });
      }

      if (pathname === '/api/scheduled' && method === 'POST') {
        const body = await readJsonBody(req);
        const now = nowProvider();
        const messageType = ['transactional', 'commercial', 'collection'].includes(body.messageType)
          ? body.messageType
          : 'transactional';
        const rawText = String(body.text || '').trim();
        if (!rawText) {
          return sendJson(res, 400, { ok: false, error: 'El mensaje no puede estar vacío.' });
        }

        const targets = resolveTargets(body, store);
        if (targets.length === 0) {
          return sendJson(res, 400, { ok: false, error: 'Debes seleccionar al menos un destinatario.' });
        }

        let scheduledDate;
        if (!body.scheduledFor || body.scheduledFor === 'next_ley2300_window') {
          const next = getNextLey2300Window(now);
          if (!next.nextWindowIso) {
            return sendJson(res, 400, { ok: false, error: 'No se pudo calcular la próxima ventana Ley 2300.' });
          }
          scheduledDate = new Date(next.nextWindowIso);
        } else {
          scheduledDate = new Date(body.scheduledFor);
          if (Number.isNaN(scheduledDate.getTime())) {
            return sendJson(res, 400, { ok: false, error: 'Fecha/hora de programación inválida.' });
          }
        }

        const targetWindow = checkLey2300Window(messageType, scheduledDate);
        if (!targetWindow.allowed) {
          return sendJson(res, 422, {
            ok: false,
            code: 'LEY_2300_SCHEDULE_BLOCKED',
            error: `La fecha programada cae fuera de horario Ley 2300: ${targetWindow.reason}`,
            nextWindow: getNextLey2300Window(scheduledDate),
          });
        }

        const job = store.addScheduledJob({
          mode: body.mode === 'contacts' ? 'contacts' : 'manual',
          phone: body.phone || '',
          phones: Array.isArray(body.phones) ? body.phones : undefined,
          tag: body.tag || 'ALL',
          contactIds: Array.isArray(body.contactIds) ? body.contactIds : undefined,
          recipientCount: targets.length,
          messageType,
          text: rawText,
          variables: body.variables || {},
          scheduledFor: scheduledDate.toISOString(),
          scheduledForBogota: targetWindow.bogotaTime,
        });

        return sendJson(res, 201, { ok: true, job });
      }

      if (pathname === '/api/scheduled/process' && method === 'POST') {
        const processed = await processDueJobs();
        return sendJson(res, 200, { ok: true, processedCount: processed.length, processed });
      }

      const schRunMatch = pathname.match(/^\/api\/scheduled\/([^/]+)\/run$/);
      if (schRunMatch && method === 'POST') {
        const job = store.getScheduledJob(schRunMatch[1]);
        if (!job) return sendJson(res, 404, { ok: false, error: 'Envío programado no encontrado.' });
        if (job.status !== 'pending') {
          return sendJson(res, 400, { ok: false, error: 'Solo se pueden ejecutar envíos pendientes.' });
        }
        const outcome = await runScheduledJob(job);
        return sendJson(res, outcome.ok ? 200 : 422, outcome);
      }

      const schMatch = pathname.match(/^\/api\/scheduled\/([^/]+)$/);
      if (schMatch && method === 'DELETE') {
        const deleted = store.deleteScheduledJob(schMatch[1]);
        if (!deleted) return sendJson(res, 404, { ok: false, error: 'Envío programado no encontrado.' });
        return sendJson(res, 200, { ok: true });
      }

      // --- Historial y Exportación ---
      if (pathname === '/api/messages' && method === 'GET') {
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 150)));
        const filtered = filterMessages(store.listAllMessages(), url.searchParams);
        return sendJson(res, 200, { messages: filtered.slice(0, limit), total: filtered.length });
      }

      if (pathname === '/api/messages/export' && method === 'GET') {
        const filtered = filterMessages(store.listAllMessages(), url.searchParams);
        return sendCsv(
          res,
          'historial-sms-colombia.csv',
          ['Fecha', 'Destinatario', 'Telefono', 'Tipo', 'Proveedor', 'Remitente', 'Mensaje', 'Estado', 'Detalle', 'Segmentos', 'Codificacion', 'CostoCOP', 'CostoProveedor', 'Moneda'],
          filtered.map((m) => [
            m.createdAt,
            m.recipientName,
            m.to,
            m.messageType,
            m.provider,
            m.shortCode || '',
            m.text,
            m.status,
            m.reason || '',
            m.segments ?? 0,
            m.encoding || '',
            m.estimatedCostCop ?? 0,
            m.providerCost ?? '',
            m.providerCurrency || '',
          ])
        );
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { ok: false, error: 'Endpoint no encontrado.' });
      }

      return serveStatic(req, res, pathname);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || 'Error interno del servidor.' });
    }
  });

  if (schedulerIntervalMs > 0) {
    const timer = setInterval(() => {
      processDueJobs().catch(() => {});
    }, schedulerIntervalMs);
    timer.unref();
    server.on('close', () => clearInterval(timer));
  }

  server.processDueJobs = processDueJobs;
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const host = ENV_DEFAULTS.host;
  const port = ENV_DEFAULTS.port;
  const server = createApp();
  const onListening = () => {
    const authStatus = ENV_DEFAULTS.appPassword || ENV_DEFAULTS.apiKey ? 'PROTEGIDO' : 'SIN CONTRASEÑA (solo local)';
    const displayHost = !host || host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`\n✅ SMS Empresarial Colombia listo en: http://${displayHost}:${port}`);
    console.log(`   Bind: ${host || 'dual-stack (IPv4/IPv6)'} | Proveedor: ${ENV_DEFAULTS.provider} | Datos: ${ENV_DEFAULTS.dataDir} | Acceso: ${authStatus}`);
    console.log('   Presiona Ctrl+C para detener.\n');
  };
  if (host) {
    server.listen(port, host, onListening);
  } else {
    server.listen(port, onListening);
  }

  const shutdown = (signal) => {
    console.log(`\nRecibido ${signal}, cerrando servidor de forma segura...`);
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
