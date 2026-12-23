import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeColombiaPhone,
  checkLey2300Window,
  getNextLey2300Window,
  checkLey2300Frequency,
  analyzeSmsText,
  isGsm7Text,
  normalizeToGsm7,
  extractTemplateVariables,
  renderTemplate,
  getColombiaHolidays,
} from '../src/colombia.js';
import { dispatchSms, checkProviderConnection } from '../src/providers/index.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/server.js';

test('normalizeColombiaPhone valida y normaliza celulares colombianos', () => {
  const a = normalizeColombiaPhone('300 123 4567');
  assert.equal(a.valid, true);
  assert.equal(a.national, '3001234567');
  assert.equal(a.e164, '573001234567');

  const b = normalizeColombiaPhone('+57 315-987-6543');
  assert.equal(b.valid, true);
  assert.equal(b.national, '3159876543');
  assert.equal(b.e164, '573159876543');

  const invalid = normalizeColombiaPhone('6012345678'); // fijo, no celular
  assert.equal(invalid.valid, false);
});

test('checkLey2300Window y getNextLey2300Window respetan horarios, domingos, festivos y año nuevo', () => {
  // Martes 2026-12-22 10:00 AM COT -> comercial permitido
  const tueMorning = new Date('2026-12-22T15:00:00Z');
  assert.equal(checkLey2300Window('commercial', tueMorning).allowed, true);
  assert.equal(getNextLey2300Window(tueMorning).allowedNow, true);

  // Martes 2026-12-22 9:30 PM COT -> comercial bloqueado, próxima ventana Miércoles 23 07:00 COT
  const tueNight = new Date('2026-12-23T02:30:00Z');
  assert.equal(checkLey2300Window('commercial', tueNight).allowed, false);
  assert.equal(checkLey2300Window('transactional', tueNight).allowed, true);
  const nextFromTueNight = getNextLey2300Window(tueNight);
  assert.equal(nextFromTueNight.allowedNow, false);
  assert.equal(nextFromTueNight.nextWindowIso, '2026-12-23T12:00:00.000Z');

  // Sábado 2026-12-19 10:00 AM COT -> permitido; 4:00 PM COT -> bloqueado, salta domingo a lunes 07:00 COT
  assert.equal(checkLey2300Window('commercial', new Date('2026-12-19T15:00:00Z')).allowed, true);
  const satAfternoon = new Date('2026-12-19T21:00:00Z');
  assert.equal(checkLey2300Window('commercial', satAfternoon).allowed, false);
  assert.equal(getNextLey2300Window(satAfternoon).nextWindowIso, '2026-12-21T12:00:00.000Z');

  // Domingo 2026-07-19 (lunes 2026-07-20 es festivo Independencia) -> salta hasta martes 2026-07-21 07:00 COT
  const holidays2026 = getColombiaHolidays(2026);
  assert.equal(holidays2026.has('2026-07-20'), true);
  const sunBeforeHoliday = new Date('2026-07-19T16:00:00Z');
  assert.equal(getNextLey2300Window(sunBeforeHoliday).nextWindowIso, '2026-07-21T12:00:00.000Z');

  // Fin de año 2026-12-31 8:00 PM COT (enero 1 es Año Nuevo festivo) -> salta al sábado 2027-01-02 08:00 COT
  const nyeNight = new Date('2027-01-01T01:00:00Z');
  assert.equal(getNextLey2300Window(nyeNight).nextWindowIso, '2027-01-02T13:00:00.000Z');
});

test('GSM-7 inteligente, normalización preservando ñ/é/¿/¡ y variables de plantilla', () => {
  assert.equal(isGsm7Text('MiEmpresa: ¡Hola! Tu cita es mañana, café listo?'), true);
  assert.equal(isGsm7Text('MiEmpresa: Tu código está listo'), false); // ó y á rompen GSM-7

  const normalized = normalizeToGsm7('MiEmpresa: ¡Hola! Tu código mañana está listo — ¿confirmas?');
  assert.equal(isGsm7Text(normalized), true);
  assert.ok(normalized.includes('mañana'));
  assert.ok(normalized.includes('¡Hola!'));
  assert.ok(normalized.includes('¿confirmas?'));
  assert.ok(normalized.includes('codigo'));

  const clean = analyzeSmsText('MiEmpresa: Tu codigo es 482910.', { brandName: 'MiEmpresa', costPerSmsCop: 20 });
  assert.equal(clean.encoding, 'GSM-7');
  assert.equal(clean.segments, 1);
  assert.equal(clean.estimatedCostCop, 20);
  assert.equal(clean.trustScore, 100);

  const risky = analyzeSmsText('Aprovecha ya en https://bit.ly/oferta 🔥', {
    brandName: 'MiEmpresa',
    messageType: 'commercial',
  });
  assert.equal(risky.encoding, 'UCS-2');
  assert.ok(risky.warnings.some((w) => w.includes('bit.ly')));
  assert.ok(risky.trustScore < 50);

  assert.deepEqual(extractTemplateVariables('Hola {{nombre}}, cita {{fecha}} en {{sede}}'), ['nombre', 'fecha', 'sede']);
  assert.equal(renderTemplate('Hola {{nombre}}, codigo {{codigo}}', { nombre: 'Ana', codigo: '1234' }), 'Hola Ana, codigo 1234');
});

test('checkLey2300Frequency bloquea exceso diario/semanal en comerciales y permite transaccionales', () => {
  const now = new Date('2026-12-22T15:00:00Z');
  const prevMessages = [
    {
      e164: '573001234567',
      messageType: 'commercial',
      status: 'sent',
      createdAt: '2026-12-21T15:00:00Z', // ayer (dentro de 7 días)
    },
  ];

  const commBlocked = checkLey2300Frequency({
    e164: '573001234567',
    messageType: 'commercial',
    messages: prevMessages,
    now,
  });
  assert.equal(commBlocked.allowed, false);
  assert.match(commBlocked.reason, /frecuencia semanal/i);

  const transAllowed = checkLey2300Frequency({
    e164: '573001234567',
    messageType: 'transactional',
    messages: prevMessages,
    now,
  });
  assert.equal(transAllowed.allowed, true);

  // Después de 8 días vuelve a permitirse
  const eightDaysLater = new Date('2026-12-30T15:00:00Z');
  const allowedLater = checkLey2300Frequency({
    e164: '573001234567',
    messageType: 'commercial',
    messages: prevMessages,
    now: eightDaysLater,
  });
  assert.equal(allowedLater.allowed, true);
});

test('Proveedor Vonage alinea GSM-7/Unicode, registra costo/saldo EUR y consulta balance', async () => {
  const capturedPayloads = [];
  const mockFetch = async (url, opts) => {
    if (String(url).includes('/account/get-balance')) {
      return new Response(JSON.stringify({ value: '1.85000000', autoReload: false }), { status: 200 });
    }
    capturedPayloads.push(JSON.parse(opts.body));
    return new Response(
      JSON.stringify({
        'message-count': '1',
        messages: [
          {
            to: '573001234567',
            'message-id': 'VON-MOCK-123',
            status: '0',
            'remaining-balance': '1.79500000',
            'message-price': '0.05500000',
          },
        ],
      }),
      { status: 200 }
    );
  };

  const settings = {
    provider: 'vonage',
    brandName: 'MiEmpresa',
    vonageApiKey: 'testkey',
    vonageApiSecret: 'testsecret',
    vonageFrom: 'MiEmpresa',
  };

  // 1. Consulta de saldo
  const bal = await checkProviderConnection(settings, { fetchImpl: mockFetch });
  assert.equal(bal.ok, true);
  assert.equal(bal.balance.currency, 'EUR');
  assert.equal(bal.balance.label, '€1.85 EUR');

  // 2. Envío con ñ y ¿ debe ir como GSM-7 ('text'), no 'unicode'
  const phone = normalizeColombiaPhone('3001234567');
  const sendRes = await dispatchSms({
    phone,
    sms: 'MiEmpresa: Mañana te esperamos, ¿confirmas?',
    messageType: 'transactional',
    settings,
    fetchImpl: mockFetch,
  });
  assert.equal(sendRes.ok, true);
  assert.equal(sendRes.providerCost, 0.055);
  assert.equal(sendRes.remainingBalance, 1.795);
  assert.equal(capturedPayloads[0].type, 'text');

  // 3. Envío con 'ó' (fuera de GSM-7) debe ir como 'unicode'
  await dispatchSms({
    phone,
    sms: 'MiEmpresa: Código 123456',
    messageType: 'transactional',
    settings,
    fetchImpl: mockFetch,
  });
  assert.equal(capturedPayloads[1].type, 'unicode');
});

test('API end-to-end: frecuencia Ley 2300, cola programada, edición, filtros y exportación CSV', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sms-colombia-test-'));
  const store = new Store(path.join(tmpDir, 'store.json'));
  store.updateSettings({ provider: 'simulator', enforceLey2300Frequency: true, maxCommercialPerDay: 1, maxCommercialPerWeek: 1 });

  // Simular hora comercial válida: Martes 2026-12-22 10:00 AM COT
  let fakeNow = new Date('2026-12-22T15:00:00Z');
  const server = createApp({ store, nowProvider: () => fakeNow, schedulerIntervalMs: 0 });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Dashboard responde OK con próxima ventana
    const dashRes = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.ley2300.allowed, true);
    assert.equal(dash.settings.shortCodeDisplay, '89024');

    // 2. Editar contacto y plantilla
    const editContact = await fetch(`${baseUrl}/api/contacts/cnt-demo-1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Camila Rojas VIP', phone: '3001234567', tag: 'VIP' }),
    });
    assert.equal(editContact.status, 200);

    const editTpl = await fetch(`${baseUrl}/api/templates/tpl-otp`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'OTP Actualizado' }),
    });
    assert.equal(editTpl.status, 200);
    const editTplData = await editTpl.json();
    assert.equal(editTplData.template.name, 'OTP Actualizado');

    // 3. Envío comercial a todos los contactos demo: 2 enviados (simulados) + 1 bloqueado por RNE
    const bulkRes = await fetch(`${baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'contacts',
        tag: 'ALL',
        messageType: 'commercial',
        text: '{{marca}}: Hola {{nombre}}, promo especial. Responde SALIR para no recibir mas.',
      }),
    });
    assert.equal(bulkRes.status, 200);
    const bulk = await bulkRes.json();
    assert.equal(bulk.summary.total, 3);
    assert.equal(bulk.summary.sent, 2);
    assert.equal(bulk.summary.blocked, 1);

    // 4. Segundo envío comercial al mismo contacto en el mismo día: bloqueado por control de frecuencia Ley 2300
    const freqRes = await fetch(`${baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'contacts',
        contactIds: ['cnt-demo-1'],
        messageType: 'commercial',
        text: '{{marca}}: Segunda promo mismo dia. Responde SALIR.',
      }),
    });
    assert.equal(freqRes.status, 200);
    const freqData = await freqRes.json();
    assert.equal(freqData.summary.sent, 0);
    assert.equal(freqData.summary.blocked, 1);
    assert.match(freqData.results[0].reason, /frecuencia/i);

    // 5. Cambiar a horario nocturno (10:00 PM COT): comercial retorna 422 con nextWindow; transaccional 200
    fakeNow = new Date('2026-12-23T03:00:00Z');
    const nightComm = await fetch(`${baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'manual',
        phone: '3112223344',
        messageType: 'commercial',
        text: 'MiEmpresa: Descuento nocturno',
      }),
    });
    assert.equal(nightComm.status, 422);
    const nightCommData = await nightComm.json();
    assert.equal(nightCommData.code, 'LEY_2300_BLOCKED');
    assert.equal(nightCommData.nextWindow.nextWindowIso, '2026-12-23T12:00:00.000Z');

    // 6. Programar campaña para la próxima ventana Ley 2300 y ejecutarla cuando llega la hora
    const schRes = await fetch(`${baseUrl}/api/scheduled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'manual',
        phone: '3112223344',
        messageType: 'commercial',
        text: '{{marca}}: Oferta programada para la mañana. Responde SALIR.',
        scheduledFor: 'next_ley2300_window',
      }),
    });
    assert.equal(schRes.status, 201);
    const schData = await schRes.json();
    assert.equal(schData.job.status, 'pending');
    assert.equal(schData.job.scheduledFor, '2026-12-23T12:00:00.000Z');

    // Programar en domingo debe rechazarse con 422
    const badSch = await fetch(`${baseUrl}/api/scheduled`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'manual',
        phone: '3112223344',
        messageType: 'commercial',
        text: 'MiEmpresa: Promo domingo',
        scheduledFor: '2026-12-27T16:00:00.000Z',
      }),
    });
    assert.equal(badSch.status, 422);

    // Avanzar reloj al Miércoles 23 07:05 AM COT y procesar cola
    fakeNow = new Date('2026-12-23T12:05:00Z');
    const processed = await server.processDueJobs();
    assert.equal(processed.length, 1);
    assert.equal(processed[0].ok, true);
    assert.equal(processed[0].job.status, 'completed');
    assert.equal(processed[0].job.summary.sent, 1);

    // 7. Filtros de historial y exportación CSV
    const filteredMsgRes = await fetch(`${baseUrl}/api/messages?status=blocked`);
    const filteredMsgs = await filteredMsgRes.json();
    assert.ok(filteredMsgs.messages.length >= 2);
    assert.ok(filteredMsgs.messages.every((m) => m.status === 'blocked'));

    const contactsCsv = await fetch(`${baseUrl}/api/contacts/export`);
    assert.equal(contactsCsv.status, 200);
    assert.match(contactsCsv.headers.get('content-type'), /text\/csv/);
    const contactsCsvText = await contactsCsv.text();
    assert.ok(contactsCsvText.includes('Camila Rojas VIP'));

    const historyCsv = await fetch(`${baseUrl}/api/messages/export?status=simulated`);
    assert.equal(historyCsv.status, 200);
    const historyCsvText = await historyCsv.text();
    assert.ok(historyCsvText.includes('311 222 3344'));

    // 8. Prueba de conexión simulador
    const testConn = await fetch(`${baseUrl}/api/settings/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'simulator' }),
    });
    assert.equal(testConn.status, 200);
    const testConnData = await testConn.json();
    assert.equal(testConnData.ok, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Autenticación en producción: Basic Auth, X-API-Key y /api/health público', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sms-colombia-auth-'));
  const store = new Store(path.join(tmpDir, 'store.json'));
  const server = createApp({
    store,
    schedulerIntervalMs: 0,
    auth: { user: 'admin', password: 'super-secret-password', apiKey: 'my-secret-api-key' },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. /api/health siempre abierto para Railway/Render
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);

    // 2. Sin credenciales: 401 tanto en HTML como en API
    const noAuthPage = await fetch(`${baseUrl}/`);
    assert.equal(noAuthPage.status, 401);
    assert.match(noAuthPage.headers.get('www-authenticate') || '', /Basic/);

    const noAuthApi = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(noAuthApi.status, 401);

    // 3. Contraseña incorrecta: 401
    const badBasic = Buffer.from('admin:wrong').toString('base64');
    const badRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { Authorization: `Basic ${badBasic}` },
    });
    assert.equal(badRes.status, 401);

    // 4. Basic Auth correcto: 200
    const goodBasic = Buffer.from('admin:super-secret-password').toString('base64');
    const goodRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { Authorization: `Basic ${goodBasic}` },
    });
    assert.equal(goodRes.status, 200);

    // 5. X-API-Key y Bearer correctos: 200
    const keyRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { 'X-API-Key': 'my-secret-api-key' },
    });
    assert.equal(keyRes.status, 200);

    const bearerRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { Authorization: 'Bearer my-secret-api-key' },
    });
    assert.equal(bearerRes.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
