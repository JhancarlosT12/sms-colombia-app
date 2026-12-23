import crypto from 'node:crypto';
import { isGsm7Text } from '../colombia.js';

const REQUEST_TIMEOUT_MS = 15000;

/**
 * Adaptadores de envío para Colombia e internacional:
 * 1. simulator: Simulador local gratuito con código corto de 5 dígitos para desarrollo/pruebas
 * 2. vonage: Vonage SMS API (https://rest.nexmo.com/sms/json)
 * 3. onurix: API REST v1 de Onurix (https://www.onurix.com/api/v1/sms/send)
 * 4. hablame: API REST v6 de Háblame Colombia (https://developers.hablame.co/api/v6/sms)
 */

function fetchWithTimeout(fetchImpl, url, options = {}) {
  return fetchImpl(url, {
    ...options,
    signal: options.signal || AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
}

async function parseResponseBody(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

async function sendWithSimulator({ phone, sms, messageType, settings }) {
  const shortCode = settings.shortCodeDisplay || '89024';
  const id = `SIM-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  return {
    ok: true,
    status: 'simulated',
    provider: 'simulator',
    providerMessageId: id,
    shortCode,
    rawResponse: {
      mode: 'simulator',
      shortCode,
      to: phone.e164,
      messageType,
      note: 'Envío simulado localmente ($0 COP). Configura Vonage, Onurix o Háblame para enviar a celulares reales.',
    },
  };
}

async function sendWithOnurix({ phone, sms, messageType, settings, fetchImpl }) {
  const client = settings.onurixClient?.trim();
  const key = settings.onurixKey?.trim();
  if (!client || !key) {
    return {
      ok: false,
      status: 'failed',
      provider: 'onurix',
      error: 'Faltan credenciales de Onurix (ONURIX_CLIENT y ONURIX_KEY) en Configuración.',
    };
  }

  const params = new URLSearchParams({
    client,
    key,
    phone: phone.e164, // Formato 573XXXXXXXXX sin '+'
    sms,
    'is-transactional': messageType === 'transactional' ? '1' : '0',
  });

  const response = await fetchWithTimeout(fetchImpl, 'https://www.onurix.com/api/v1/sms/send', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: params.toString(),
  });

  const data = await parseResponseBody(response);

  if (!response.ok || data?.status === 0 || data?.error) {
    return {
      ok: false,
      status: 'failed',
      provider: 'onurix',
      error: data?.msg || data?.message || data?.error || `Error HTTP ${response.status} en Onurix`,
      rawResponse: data,
    };
  }

  return {
    ok: true,
    status: 'sent',
    provider: 'onurix',
    providerMessageId: String(data?.data?.id || data?.id || `ONX-${Date.now()}`),
    shortCode: settings.shortCodeDisplay || '5 dígitos (Onurix)',
    rawResponse: data,
  };
}

async function sendWithHablame({ phone, sms, settings, fetchImpl }) {
  const apiKey = settings.hablameApiKey?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 'failed',
      provider: 'hablame',
      error: 'Falta el API Key de Háblame v6 (HABLAME_API_KEY) en Configuración.',
    };
  }

  const response = await fetchWithTimeout(fetchImpl, 'https://developers.hablame.co/api/v6/sms', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      toNumber: phone.national, // 10 dígitos Colombia: 3XXXXXXXXX
      sms,
      shortenUrls: false,
    }),
  });

  const data = await parseResponseBody(response);

  if (!response.ok || data?.success === false) {
    return {
      ok: false,
      status: 'failed',
      provider: 'hablame',
      error: data?.message || data?.error || `Error HTTP ${response.status} en Háblame v6`,
      rawResponse: data,
    };
  }

  return {
    ok: true,
    status: 'sent',
    provider: 'hablame',
    providerMessageId: String(data?.data?.id || data?.id || `HAB-${Date.now()}`),
    shortCode: settings.shortCodeDisplay || '5 dígitos (Háblame)',
    rawResponse: data,
  };
}

const VONAGE_ERROR_HINTS = {
  '2': ' (Faltan parámetros requeridos en la petición a Vonage).',
  '4': ' (Credenciales Vonage inválidas: verifica API Key y API Secret).',
  '6': ' (Mensaje no enrutable hacia el número destino).',
  '9': ' (Saldo insuficiente en tu cuenta Vonage).',
  '15': ' (Remitente "from" no permitido para este destino).',
  '29': ' (Cuenta Trial Vonage: debes verificar primero este número en Vonage Dashboard -> Test Numbers).',
};

async function sendWithVonage({ phone, sms, settings, fetchImpl }) {
  const apiKey = settings.vonageApiKey?.trim();
  const apiSecret = settings.vonageApiSecret?.trim();
  if (!apiKey || !apiSecret) {
    return {
      ok: false,
      status: 'failed',
      provider: 'vonage',
      error: 'Faltan credenciales de Vonage (API Key y API Secret) en Configuración.',
    };
  }

  // Vonage acepta remitente alfanumérico de hasta 11 caracteres (sin espacios) o numérico
  const rawFrom = (settings.vonageFrom || settings.brandName || 'MiEmpresa').trim();
  const cleanFrom = rawFrom.replace(/[^a-zA-Z0-9]/g, '').slice(0, 11) || 'MiEmpresa';
  // Alinear detección GSM-7 / UCS-2 exactamente con analyzeSmsText()
  const useUnicode = !isGsm7Text(sms);

  const response = await fetchWithTimeout(fetchImpl, 'https://rest.nexmo.com/sms/json', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      api_key: apiKey,
      api_secret: apiSecret,
      from: cleanFrom,
      to: phone.e164, // Formato 573XXXXXXXXX sin '+'
      text: sms,
      type: useUnicode ? 'unicode' : 'text',
    }),
  });

  const data = await parseResponseBody(response);
  const messages = Array.isArray(data?.messages) ? data.messages : [];
  const failedMsg = messages.find((m) => m.status !== '0');
  const firstMsg = messages[0] || null;

  if (!response.ok || !firstMsg || failedMsg) {
    const targetMsg = failedMsg || firstMsg;
    const errText =
      targetMsg?.['error-text'] ||
      data?.message ||
      data?.error ||
      `Error HTTP ${response.status} en Vonage`;

    const friendlyHint = VONAGE_ERROR_HINTS[String(targetMsg?.status || '')] || '';

    return {
      ok: false,
      status: 'failed',
      provider: 'vonage',
      error: `${errText}${friendlyHint}`,
      rawResponse: data,
    };
  }

  const totalPriceEur = messages.reduce((sum, m) => sum + Number(m['message-price'] || 0), 0);
  const lastMsg = messages[messages.length - 1];
  const remainingBalance = lastMsg?.['remaining-balance'] ?? firstMsg['remaining-balance'] ?? null;

  return {
    ok: true,
    status: 'sent',
    provider: 'vonage',
    providerMessageId: String(firstMsg['message-id'] || `VON-${Date.now()}`),
    shortCode: cleanFrom,
    providerCost: totalPriceEur > 0 ? Number(totalPriceEur.toFixed(6)) : null,
    providerCurrency: totalPriceEur > 0 ? 'EUR' : null,
    remainingBalance: remainingBalance !== null ? Number(remainingBalance) : null,
    rawResponse: data,
  };
}

export async function dispatchSms({ phone, sms, messageType, settings, fetchImpl = fetch }) {
  const provider = settings.provider || 'simulator';
  try {
    if (provider === 'onurix') {
      return await sendWithOnurix({ phone, sms, messageType, settings, fetchImpl });
    }
    if (provider === 'hablame') {
      return await sendWithHablame({ phone, sms, settings, fetchImpl });
    }
    if (provider === 'vonage') {
      return await sendWithVonage({ phone, sms, settings, fetchImpl });
    }
    return await sendWithSimulator({ phone, sms, messageType, settings });
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: 'failed',
      provider,
      error: isTimeout
        ? `Tiempo de espera agotado al conectar con ${provider} (${REQUEST_TIMEOUT_MS / 1000}s).`
        : `Error de red al conectar con ${provider}: ${err.message}`,
    };
  }
}

/**
 * Prueba credenciales y consulta saldo del proveedor activo (o del indicado).
 */
export async function checkProviderConnection(settings, { providerOverride, fetchImpl = fetch } = {}) {
  const provider = providerOverride || settings.provider || 'simulator';

  if (provider === 'simulator') {
    return {
      ok: true,
      provider: 'simulator',
      message: 'Simulador local operativo ($0 COP). Listo para pruebas sin consumo de saldo.',
      balance: { value: 0, currency: 'COP', label: '$0 COP (Simulador)' },
    };
  }

  try {
    if (provider === 'vonage') {
      const apiKey = settings.vonageApiKey?.trim();
      const apiSecret = settings.vonageApiSecret?.trim();
      if (!apiKey || !apiSecret) {
        return {
          ok: false,
          provider: 'vonage',
          error: 'Faltan credenciales de Vonage (API Key y API Secret).',
        };
      }

      const qs = new URLSearchParams({ api_key: apiKey, api_secret: apiSecret });
      const response = await fetchWithTimeout(
        fetchImpl,
        `https://rest.nexmo.com/account/get-balance?${qs.toString()}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }
      );
      const data = await parseResponseBody(response);

      if (!response.ok || data?.value === undefined) {
        return {
          ok: false,
          provider: 'vonage',
          error:
            data?.['error-code-label'] ||
            data?.message ||
            `No se pudo autenticar con Vonage (HTTP ${response.status}). Revisa API Key y Secret.`,
          rawResponse: data,
        };
      }

      const numericVal = Number(data.value);
      return {
        ok: true,
        provider: 'vonage',
        message: 'Conexión verificada con Vonage SMS API.',
        balance: {
          value: numericVal,
          currency: 'EUR',
          label: `€${numericVal.toFixed(2)} EUR`,
          autoReload: Boolean(data.autoReload),
        },
        rawResponse: data,
      };
    }

    if (provider === 'onurix') {
      const client = settings.onurixClient?.trim();
      const key = settings.onurixKey?.trim();
      if (!client || !key) {
        return {
          ok: false,
          provider: 'onurix',
          error: 'Faltan credenciales de Onurix (Client ID y API Key).',
        };
      }

      const qs = new URLSearchParams({ client, key });
      const response = await fetchWithTimeout(
        fetchImpl,
        `https://www.onurix.com/api/v1/balance?${qs.toString()}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }
      );
      const data = await parseResponseBody(response);
      if (!response.ok || data?.status === 0 || data?.error) {
        return {
          ok: false,
          provider: 'onurix',
          error: data?.msg || data?.message || data?.error || `Error HTTP ${response.status} al consultar saldo en Onurix.`,
          rawResponse: data,
        };
      }

      const bal = data?.balance ?? data?.data?.balance ?? null;
      return {
        ok: true,
        provider: 'onurix',
        message: 'Conexión verificada con Onurix Colombia.',
        balance: bal !== null ? { value: Number(bal), currency: 'COP', label: `${bal} créditos/COP` } : null,
        rawResponse: data,
      };
    }

    if (provider === 'hablame') {
      const apiKey = settings.hablameApiKey?.trim();
      if (!apiKey) {
        return {
          ok: false,
          provider: 'hablame',
          error: 'Falta el Bearer API Key de Háblame Colombia v6.',
        };
      }

      const response = await fetchWithTimeout(fetchImpl, 'https://developers.hablame.co/api/v6/account', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
      });
      const data = await parseResponseBody(response);
      if (!response.ok || data?.success === false) {
        return {
          ok: false,
          provider: 'hablame',
          error: data?.message || data?.error || `Error HTTP ${response.status} al validar cuenta en Háblame v6.`,
          rawResponse: data,
        };
      }

      const bal = data?.data?.balance ?? data?.balance ?? null;
      return {
        ok: true,
        provider: 'hablame',
        message: 'Conexión verificada con Háblame Colombia API v6.',
        balance: bal !== null ? { value: Number(bal), currency: 'COP', label: `$${Number(bal).toLocaleString('es-CO')} COP` } : null,
        rawResponse: data,
      };
    }

    return { ok: false, provider, error: `Proveedor desconocido: ${provider}` };
  } catch (err) {
    const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      ok: false,
      provider,
      error: isTimeout
        ? `Tiempo de espera agotado al consultar ${provider}.`
        : `Error de red al verificar ${provider}: ${err.message}`,
    };
  }
}
