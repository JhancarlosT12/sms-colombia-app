import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, ENV_DEFAULTS } from './config.js';

function defaultData() {
  const brand = ENV_DEFAULTS.brandName || 'MiEmpresa';
  return {
    settings: {
      provider: ENV_DEFAULTS.provider,
      brandName: brand,
      shortCodeDisplay: ENV_DEFAULTS.shortCodeDisplay,
      costPerSmsCop: ENV_DEFAULTS.costPerSmsCop,
      onurixClient: ENV_DEFAULTS.onurixClient,
      onurixKey: ENV_DEFAULTS.onurixKey,
      hablameApiKey: ENV_DEFAULTS.hablameApiKey,
      vonageApiKey: ENV_DEFAULTS.vonageApiKey,
      vonageApiSecret: ENV_DEFAULTS.vonageApiSecret,
      vonageFrom: ENV_DEFAULTS.vonageFrom || brand,
      enforceLey2300Frequency: true,
      maxCommercialPerDay: 1,
      maxCommercialPerWeek: 1,
    },
    contacts: [
      {
        id: 'cnt-demo-1',
        name: 'Camila Rojas (Demo)',
        phone: '3001234567',
        e164: '573001234567',
        tag: 'VIP',
        optIn: true,
        excludedRne: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'cnt-demo-2',
        name: 'Andres Mejía (Demo)',
        phone: '3159876543',
        e164: '573159876543',
        tag: 'Clientes',
        optIn: true,
        excludedRne: false,
        createdAt: new Date().toISOString(),
      },
      {
        id: 'cnt-demo-3',
        name: 'Laura Gómez (Excluida RNE)',
        phone: '3205551212',
        e164: '573205551212',
        tag: 'Clientes',
        optIn: true,
        excludedRne: true,
        createdAt: new Date().toISOString(),
      },
    ],
    templates: [
      {
        id: 'tpl-otp',
        name: 'Código de verificación (OTP)',
        messageType: 'transactional',
        body: '{{marca}}: Tu codigo de verificacion es {{codigo}}. Valido por 5 minutos. No lo compartas con nadie.',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'tpl-pedido',
        name: 'Confirmación de pedido',
        messageType: 'transactional',
        body: '{{marca}}: Hola {{nombre}}, tu pedido #{{referencia}} fue confirmado y esta en preparacion.',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'tpl-cita',
        name: 'Recordatorio de cita',
        messageType: 'transactional',
        body: '{{marca}}: Hola {{nombre}}, te recordamos tu cita para mañana a las 10:00 AM. Info: {{marca}}.',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'tpl-promo',
        name: 'Campaña comercial (Ley 2300)',
        messageType: 'commercial',
        body: '{{marca}}: Hola {{nombre}}, aprovecha 15% de descuento hoy en nuestra tienda. Responde SALIR para no recibir mas.',
        createdAt: new Date().toISOString(),
      },
    ],
    messages: [],
    scheduled: [],
  };
}

export class Store {
  constructor(filePath = path.join(DATA_DIR, 'store.json')) {
    this.filePath = filePath;
    this.data = this._load();
  }

  _load() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) {
      const initial = defaultData();
      this._write(initial);
      return initial;
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const defaults = defaultData();
      return {
        ...defaults,
        ...parsed,
        settings: { ...defaults.settings, ...(parsed.settings || {}) },
        scheduled: Array.isArray(parsed.scheduled) ? parsed.scheduled : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        contacts: Array.isArray(parsed.contacts) ? parsed.contacts : defaults.contacts,
        templates: Array.isArray(parsed.templates) ? parsed.templates : defaults.templates,
      };
    } catch {
      const initial = defaultData();
      this._write(initial);
      return initial;
    }
  }

  _write(data = this.data) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const uniqueSuffix = `${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    const tmpPath = `${this.filePath}.${uniqueSuffix}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  save() {
    this._write();
  }

  getSettings() {
    return { ...this.data.settings };
  }

  getPublicSettings() {
    const s = this.data.settings;
    return {
      provider: s.provider,
      brandName: s.brandName,
      shortCodeDisplay: s.shortCodeDisplay,
      costPerSmsCop: s.costPerSmsCop,
      onurixClient: s.onurixClient,
      hasOnurixKey: Boolean(s.onurixKey),
      hasHablameApiKey: Boolean(s.hablameApiKey),
      vonageApiKey: s.vonageApiKey || '',
      hasVonageApiSecret: Boolean(s.vonageApiSecret),
      vonageFrom: s.vonageFrom || s.brandName,
      enforceLey2300Frequency: s.enforceLey2300Frequency !== false,
      maxCommercialPerDay: Number(s.maxCommercialPerDay ?? 1),
      maxCommercialPerWeek: Number(s.maxCommercialPerWeek ?? 1),
    };
  }

  updateSettings(patch) {
    const next = { ...this.data.settings };
    if (patch.provider && ['simulator', 'onurix', 'hablame', 'vonage'].includes(patch.provider)) {
      next.provider = patch.provider;
    }
    if (typeof patch.brandName === 'string' && patch.brandName.trim()) {
      next.brandName = patch.brandName.trim().slice(0, 32);
    }
    if (typeof patch.shortCodeDisplay === 'string' && /^\d{4,6}$/.test(patch.shortCodeDisplay.trim())) {
      next.shortCodeDisplay = patch.shortCodeDisplay.trim();
    }
    if (patch.costPerSmsCop !== undefined && Number.isFinite(Number(patch.costPerSmsCop))) {
      next.costPerSmsCop = Math.max(0, Number(patch.costPerSmsCop));
    }
    if (typeof patch.onurixClient === 'string') {
      next.onurixClient = patch.onurixClient.trim();
    }
    if (typeof patch.onurixKey === 'string' && patch.onurixKey.trim() !== '') {
      next.onurixKey = patch.onurixKey.trim();
    }
    if (typeof patch.hablameApiKey === 'string' && patch.hablameApiKey.trim() !== '') {
      next.hablameApiKey = patch.hablameApiKey.trim();
    }
    if (typeof patch.vonageApiKey === 'string') {
      next.vonageApiKey = patch.vonageApiKey.trim();
    }
    if (typeof patch.vonageApiSecret === 'string' && patch.vonageApiSecret.trim() !== '') {
      next.vonageApiSecret = patch.vonageApiSecret.trim();
    }
    if (typeof patch.vonageFrom === 'string' && patch.vonageFrom.trim() !== '') {
      next.vonageFrom = patch.vonageFrom.trim().slice(0, 11);
    }
    if (typeof patch.enforceLey2300Frequency === 'boolean') {
      next.enforceLey2300Frequency = patch.enforceLey2300Frequency;
    }
    if (patch.maxCommercialPerDay !== undefined && Number.isFinite(Number(patch.maxCommercialPerDay))) {
      next.maxCommercialPerDay = Math.max(0, Math.min(10, Math.floor(Number(patch.maxCommercialPerDay))));
    }
    if (patch.maxCommercialPerWeek !== undefined && Number.isFinite(Number(patch.maxCommercialPerWeek))) {
      next.maxCommercialPerWeek = Math.max(0, Math.min(30, Math.floor(Number(patch.maxCommercialPerWeek))));
    }

    this.data.settings = next;
    this._write();
    return this.getPublicSettings();
  }

  listContacts() {
    return [...this.data.contacts];
  }

  addOrUpdateContact({ name, phone, e164, tag = 'General', optIn = true, excludedRne = false }) {
    const existing = this.data.contacts.find((c) => c.phone === phone);
    if (existing) {
      existing.name = name || existing.name;
      existing.tag = tag || existing.tag;
      existing.optIn = Boolean(optIn);
      existing.excludedRne = Boolean(excludedRne);
      this._write();
      return { contact: existing, created: false };
    }
    const contact = {
      id: `cnt-${crypto.randomBytes(4).toString('hex')}`,
      name: name || 'Cliente',
      phone,
      e164,
      tag: tag || 'General',
      optIn: Boolean(optIn),
      excludedRne: Boolean(excludedRne),
      createdAt: new Date().toISOString(),
    };
    this.data.contacts.unshift(contact);
    this._write();
    return { contact, created: true };
  }

  patchContact(id, patch) {
    const contact = this.data.contacts.find((c) => c.id === id);
    if (!contact) return null;
    if (typeof patch.phone === 'string' && typeof patch.e164 === 'string') {
      const duplicate = this.data.contacts.find((c) => c.id !== id && c.phone === patch.phone);
      if (duplicate) {
        const err = new Error('Ya existe otro contacto con ese número de celular.');
        err.statusCode = 409;
        throw err;
      }
      contact.phone = patch.phone;
      contact.e164 = patch.e164;
    }
    if (typeof patch.name === 'string' && patch.name.trim()) contact.name = patch.name.trim();
    if (typeof patch.tag === 'string') contact.tag = patch.tag.trim() || 'General';
    if (typeof patch.optIn === 'boolean') contact.optIn = patch.optIn;
    if (typeof patch.excludedRne === 'boolean') contact.excludedRne = patch.excludedRne;
    contact.updatedAt = new Date().toISOString();
    this._write();
    return contact;
  }

  deleteContact(id) {
    const before = this.data.contacts.length;
    this.data.contacts = this.data.contacts.filter((c) => c.id !== id);
    if (this.data.contacts.length !== before) {
      this._write();
      return true;
    }
    return false;
  }

  listTemplates() {
    return [...this.data.templates];
  }

  addTemplate({ name, messageType = 'transactional', body }) {
    const tpl = {
      id: `tpl-${crypto.randomBytes(4).toString('hex')}`,
      name: String(name || 'Plantilla sin título').trim(),
      messageType: ['transactional', 'commercial', 'collection'].includes(messageType)
        ? messageType
        : 'transactional',
      body: String(body || '').trim(),
      createdAt: new Date().toISOString(),
    };
    this.data.templates.unshift(tpl);
    this._write();
    return tpl;
  }

  patchTemplate(id, patch) {
    const tpl = this.data.templates.find((t) => t.id === id);
    if (!tpl) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) {
      tpl.name = patch.name.trim();
    }
    if (['transactional', 'commercial', 'collection'].includes(patch.messageType)) {
      tpl.messageType = patch.messageType;
    }
    if (typeof patch.body === 'string' && patch.body.trim()) {
      tpl.body = patch.body.trim();
    }
    tpl.updatedAt = new Date().toISOString();
    this._write();
    return tpl;
  }

  deleteTemplate(id) {
    const before = this.data.templates.length;
    this.data.templates = this.data.templates.filter((t) => t.id !== id);
    if (this.data.templates.length !== before) {
      this._write();
      return true;
    }
    return false;
  }

  addMessageLog(entry, { persist = true } = {}) {
    const record = {
      id: `msg-${crypto.randomBytes(5).toString('hex')}`,
      createdAt: new Date().toISOString(),
      ...entry,
    };
    this.data.messages.unshift(record);
    if (this.data.messages.length > 2000) {
      this.data.messages = this.data.messages.slice(0, 2000);
    }
    if (persist) {
      this._write();
    }
    return record;
  }

  listMessages(limit = 100) {
    return this.data.messages.slice(0, limit);
  }

  listAllMessages() {
    return [...this.data.messages];
  }

  // --- Scheduled Campaigns / Queue ---
  listScheduled() {
    return [...this.data.scheduled];
  }

  getScheduledJob(id) {
    return this.data.scheduled.find((j) => j.id === id) || null;
  }

  addScheduledJob(jobInput) {
    const job = {
      id: `sch-${crypto.randomBytes(4).toString('hex')}`,
      status: 'pending',
      createdAt: new Date().toISOString(),
      executedAt: null,
      summary: null,
      error: null,
      ...jobInput,
    };
    this.data.scheduled.unshift(job);
    if (this.data.scheduled.length > 500) {
      this.data.scheduled = this.data.scheduled.slice(0, 500);
    }
    this._write();
    return job;
  }

  updateScheduledJob(id, patch) {
    const job = this.data.scheduled.find((j) => j.id === id);
    if (!job) return null;
    Object.assign(job, patch);
    this._write();
    return job;
  }

  deleteScheduledJob(id) {
    const before = this.data.scheduled.length;
    this.data.scheduled = this.data.scheduled.filter((j) => j.id !== id);
    if (this.data.scheduled.length !== before) {
      this._write();
      return true;
    }
    return false;
  }

  getDueScheduledJobs(now = new Date()) {
    const nowMs = now.getTime();
    return this.data.scheduled.filter((j) => {
      if (j.status !== 'pending') return false;
      const runAt = new Date(j.scheduledFor).getTime();
      return Number.isFinite(runAt) && runAt <= nowMs;
    });
  }
}
