const state = {
  settings: null,
  senderDisplay: '89024',
  ley2300: null,
  contacts: [],
  selectedContactIds: new Set(),
  templates: [],
  messages: [],
  scheduled: [],
  lastAnalysis: null,
  customVars: {},
};

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCop(amount) {
  return `$${Number(amount || 0).toLocaleString('es-CO')}`;
}

function showToast(message, type = 'info', durationMs = 4200) {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const icon = type === 'ok' ? '✅' : type === 'err' ? '❌' : type === 'warn' ? '⚠️' : 'ℹ️';
  el.textContent = `${icon} ${message}`;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, durationMs);
}

function toBogotaDateTimeLocal(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  // Convertir a hora de Colombia (UTC-5) para input datetime-local
  const cot = new Date(d.getTime() - 5 * 3600000);
  return cot.toISOString().slice(0, 16);
}

function fromBogotaDateTimeLocal(localVal) {
  if (!localVal) return null;
  // Interpretar como hora Colombia (-05:00)
  const d = new Date(`${localVal}:00-05:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || `Error HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

// --- Tabs ---
function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
  const btn = document.querySelector(`.tab[data-tab="${tabName}"]`);
  if (btn) btn.classList.add('active');
  const panel = $(`tab-${tabName}`);
  if (panel) panel.classList.add('active');
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

$('cardScheduledStat').addEventListener('click', () => switchTab('scheduled'));

// --- Dashboard & Loaders ---
function renderReportBars(stats) {
  const totalStatus = (stats.realSentCount || 0) + (stats.simulatedCount || 0) + (stats.blockedCount || 0) + (stats.failedCount || 0);
  const statusBar = $('reportStatusBar');
  const statusLegend = $('reportStatusLegend');
  if (totalStatus === 0) {
    statusBar.innerHTML = '';
    statusLegend.textContent = 'Sin envíos registrados';
  } else {
    const pct = (n) => `${((n / totalStatus) * 100).toFixed(1)}%`;
    statusBar.innerHTML = `
      <div class="bar-seg bar-sent" style="width:${pct(stats.realSentCount)}" title="Enviados reales: ${stats.realSentCount}"></div>
      <div class="bar-seg bar-sim" style="width:${pct(stats.simulatedCount)}" title="Simulados: ${stats.simulatedCount}"></div>
      <div class="bar-seg bar-blocked" style="width:${pct(stats.blockedCount)}" title="Bloqueados: ${stats.blockedCount}"></div>
      <div class="bar-seg bar-failed" style="width:${pct(stats.failedCount)}" title="Fallidos: ${stats.failedCount}"></div>
    `;
    statusLegend.textContent = `Reales: ${stats.realSentCount} • Simulados: ${stats.simulatedCount} • Bloqueados: ${stats.blockedCount} • Fallidos: ${stats.failedCount}`;
  }

  const bt = stats.byType || { transactional: 0, commercial: 0, collection: 0 };
  const totalType = (bt.transactional || 0) + (bt.commercial || 0) + (bt.collection || 0);
  const typeBar = $('reportTypeBar');
  const typeLegend = $('reportTypeLegend');
  if (totalType === 0) {
    typeBar.innerHTML = '';
    typeLegend.textContent = 'Sin envíos registrados';
  } else {
    const pct = (n) => `${((n / totalType) * 100).toFixed(1)}%`;
    typeBar.innerHTML = `
      <div class="bar-seg bar-trans" style="width:${pct(bt.transactional)}" title="Transaccionales: ${bt.transactional}"></div>
      <div class="bar-seg bar-comm" style="width:${pct(bt.commercial)}" title="Comerciales: ${bt.commercial}"></div>
      <div class="bar-seg bar-coll" style="width:${pct(bt.collection)}" title="Cobranza: ${bt.collection}"></div>
    `;
    typeLegend.textContent = `Transaccional: ${bt.transactional} • Comercial: ${bt.commercial} • Cobranza: ${bt.collection}`;
  }
}

function updatePhoneSenderPreview(settings, senderDisplay) {
  const isVonage = settings.provider === 'vonage';
  const sender = senderDisplay || (isVonage ? settings.vonageFrom || settings.brandName : settings.shortCodeDisplay);
  $('badgeShortCode').textContent = isVonage ? `Remitente: ${sender}` : `Código: ${sender}`;
  $('brandIcon').textContent = isVonage ? 'VN' : '5D';
  $('phoneShortCode').textContent = sender;
  $('phoneAvatar').textContent = sender.slice(0, 2).toUpperCase();
  $('phoneVerifiedChip').textContent = isVonage ? 'Vonage SMS' : 'Empresa 5D';
  $('phoneSub').textContent = isVonage ? 'SMS Corporativo • Vonage' : 'SMS • Red Móvil Colombia';
}

async function loadDashboard() {
  const data = await api('/api/dashboard');
  state.settings = data.settings;
  state.senderDisplay = data.senderDisplay;
  state.ley2300 = data.ley2300;

  $('headerBrandTitle').textContent = `${data.settings.brandName} — SMS Empresarial`;
  updatePhoneSenderPreview(data.settings, data.senderDisplay);

  const providerLabels = {
    simulator: 'Simulador ($0)',
    vonage: 'Vonage SMS API',
    onurix: 'Onurix Colombia',
    hablame: 'Háblame API v6',
  };
  $('badgeProvider').textContent = providerLabels[data.settings.provider] || data.settings.provider;

  if (data.stats.lastVonageBalance !== null && data.settings.provider === 'vonage') {
    $('badgeBalanceBtn').textContent = `Saldo: €${Number(data.stats.lastVonageBalance).toFixed(2)} EUR`;
  }

  const leyBadge = $('badgeLey2300');
  if (data.ley2300.allowed) {
    leyBadge.className = 'badge badge-ok';
    leyBadge.textContent = `Ley 2300: Horario comercial OK (${data.ley2300.bogotaTime})`;
  } else {
    leyBadge.className = 'badge badge-warn';
    leyBadge.textContent = `Ley 2300: Solo transaccional (${data.ley2300.bogotaTime})`;
  }

  $('phoneTime').textContent = `Colombia • ${data.ley2300.bogotaTime}`;

  $('statContacts').textContent = data.stats.contactsOptIn;
  $('statContactsSub').textContent = `${data.stats.contactsTotal} totales • ${data.stats.contactsExcludedRne} RNE`;
  $('statSent').textContent = data.stats.sentCount;
  $('statSentSub').textContent = `${data.stats.realSentCount} reales • ${data.stats.simulatedCount} simulados`;
  $('statBlocked').textContent = data.stats.blockedCount;
  $('statFailedSub').textContent = `${data.stats.failedCount} fallidos`;
  $('statScheduled').textContent = data.stats.pendingScheduledCount;

  const pill = $('tabScheduledCount');
  if (data.stats.pendingScheduledCount > 0) {
    pill.textContent = data.stats.pendingScheduledCount;
    pill.classList.remove('hidden');
  } else {
    pill.classList.add('hidden');
  }

  if (data.stats.totalCostEur > 0) {
    $('statCost').textContent = `€${Number(data.stats.totalCostEur).toFixed(4)}`;
    $('statCostSub').textContent = `Est. local: ${formatCop(data.stats.totalCostCop)} COP`;
  } else {
    $('statCost').textContent = formatCop(data.stats.totalCostCop);
    $('statCostSub').textContent = 'Tarifa estimada COP';
  }

  renderReportBars(data.stats);
  fillSettingsForm(data.settings);
  updateCurlExample(data.settings);
}

function fillSettingsForm(s) {
  $('sProvider').value = s.provider;
  $('sBrand').value = s.brandName;
  $('sShortCode').value = s.shortCodeDisplay;
  $('sCost').value = s.costPerSmsCop;
  $('sEnforceFreq').checked = s.enforceLey2300Frequency !== false;
  $('sMaxDay').value = s.maxCommercialPerDay ?? 1;
  $('sMaxWeek').value = s.maxCommercialPerWeek ?? 1;
  $('sOnurixClient').value = s.onurixClient || '';
  $('onurixKeyStatus').textContent = s.hasOnurixKey ? '(configurada)' : '(sin configurar)';
  $('hablameKeyStatus').textContent = s.hasHablameApiKey ? '(configurada)' : '(sin configurar)';
  $('sVonageKey').value = s.vonageApiKey || '';
  $('sVonageFrom').value = s.vonageFrom || s.brandName || '';
  $('vonageSecretStatus').textContent = s.hasVonageApiSecret ? '(configurado)' : '(sin configurar)';
}

function updateCurlExample(s) {
  const origin = window.location.origin;
  $('apiCurlExample').textContent = `curl -X POST "${origin}/api/sms/send" \\
  -H "Content-Type: application/json" \\
  -d '{
    "mode": "manual",
    "phone": "3001234567",
    "messageType": "transactional",
    "text": "${s.brandName}: Tu codigo de verificacion es {{codigo}}.",
    "variables": { "codigo": "482910" }
  }'`;
}

// --- Contacts & Picker ---
function getFilteredPickerContacts() {
  const tag = $('contactTagFilter').value;
  const q = ($('pickerSearch').value || '').trim().toLowerCase();
  return state.contacts.filter((c) => {
    if (tag && tag !== 'ALL' && c.tag !== tag) return false;
    if (q) {
      const hay = `${c.name} ${c.phone} ${c.tag}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderContactPicker() {
  const list = getFilteredPickerContacts();
  const container = $('pickerList');

  if (list.length === 0) {
    container.innerHTML = '<div class="hint" style="padding:8px;">No hay contactos que coincidan con el filtro.</div>';
  } else {
    container.innerHTML = list
      .map((c) => {
        const checked = state.selectedContactIds.has(c.id) ? 'checked' : '';
        const flag = c.excludedRne ? ' • RNE' : !c.optIn ? ' • Sin Opt-in' : '';
        return `
          <label class="picker-item">
            <input type="checkbox" data-pick-id="${escapeHtml(c.id)}" ${checked} />
            <div class="picker-item-info">
              <span class="picker-item-name">${escapeHtml(c.name)}</span>
              <span class="picker-item-meta">+57 ${escapeHtml(c.phone)} • ${escapeHtml(c.tag)}${flag}</span>
            </div>
          </label>
        `;
      })
      .join('');
  }

  const selectedCount = state.selectedContactIds.size;
  $('pickerSummary').textContent =
    selectedCount > 0
      ? `${selectedCount} contacto(s) seleccionados individualmente`
      : `Sin selección individual: se enviará a todo el filtro actual (${list.length} contactos)`;
  updateRecipientEstimate();
}

function getEffectiveRecipientCount() {
  if ($('sendMode').value === 'contacts') {
    if (state.selectedContactIds.size > 0) return state.selectedContactIds.size;
    const tag = $('contactTagFilter').value;
    return state.contacts.filter((c) => tag === 'ALL' || c.tag === tag).length;
  }
  const manual = String($('manualPhone').value || '')
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return manual.length;
}

function getSampleRecipientName() {
  if ($('sendMode').value === 'contacts') {
    const firstSelected = state.contacts.find((c) => state.selectedContactIds.has(c.id));
    if (firstSelected) return firstSelected.name.replace(/\s*\(Demo\)$/i, '');
    const tag = $('contactTagFilter').value;
    const firstInTag = state.contacts.find((c) => tag === 'ALL' || c.tag === tag);
    if (firstInTag) return firstInTag.name.replace(/\s*\(Demo\)$/i, '');
  }
  return 'Camila';
}

function updateRecipientEstimate() {
  const count = getEffectiveRecipientCount();
  $('metaRecipients').textContent = count;
  if (state.lastAnalysis) {
    const perRecipient = Number(state.lastAnalysis.estimatedCostCop || 0);
    $('metaCost').textContent = formatCop(perRecipient * Math.max(1, count));
  }
}

function renderContactsTable() {
  const q = ($('contactsSearch').value || '').trim().toLowerCase();
  const tag = $('contactsTagFilterList').value;
  const status = $('contactsStatusFilter').value;

  const filtered = state.contacts.filter((c) => {
    if (tag !== 'ALL' && c.tag !== tag) return false;
    if (status === 'ACTIVE' && (!c.optIn || c.excludedRne)) return false;
    if (status === 'RNE' && !c.excludedRne) return false;
    if (status === 'NO_OPTIN' && c.optIn) return false;
    if (q) {
      const hay = `${c.name} ${c.phone} ${c.tag}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  $('contactsFilteredCount').textContent = filtered.length;
  const tbody = $('contactsTableBody');
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="hint">No se encontraron contactos con estos filtros.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map(
      (c) => `
    <tr>
      <td><strong>${escapeHtml(c.name)}</strong></td>
      <td>+57 ${escapeHtml(c.phone)}</td>
      <td><span class="badge badge-neutral">${escapeHtml(c.tag)}</span></td>
      <td>
        <button class="btn btn-sm ${c.optIn ? 'badge-ok' : 'badge-err'}" data-toggle-optin="${escapeHtml(c.id)}" data-val="${c.optIn}">
          ${c.optIn ? 'Sí (Opt-in)' : 'No'}
        </button>
      </td>
      <td>
        <button class="btn btn-sm ${c.excludedRne ? 'badge-warn' : 'badge-ok'}" data-toggle-rne="${escapeHtml(c.id)}" data-val="${c.excludedRne}">
          ${c.excludedRne ? 'Excluido RNE' : 'Habilitado'}
        </button>
      </td>
      <td>
        <div class="actions">
          <button class="btn btn-sm btn-secondary" data-edit-contact="${escapeHtml(c.id)}">Editar</button>
          <button class="btn btn-sm btn-danger" data-del-contact="${escapeHtml(c.id)}">Eliminar</button>
        </div>
      </td>
    </tr>
  `
    )
    .join('');
}

async function loadContacts() {
  const data = await api('/api/contacts');
  state.contacts = data.contacts;

  // Limpiar IDs seleccionados que ya no existan
  const validIds = new Set(state.contacts.map((c) => c.id));
  for (const id of Array.from(state.selectedContactIds)) {
    if (!validIds.has(id)) state.selectedContactIds.delete(id);
  }

  const tags = Array.from(new Set(state.contacts.map((c) => c.tag).filter(Boolean))).sort();
  const populateTagSelect = (sel, allLabel) => {
    const prev = sel.value;
    sel.innerHTML =
      `<option value="ALL">${allLabel}</option>` +
      tags.map((t) => `<option value="${escapeHtml(t)}">Grupo: ${escapeHtml(t)}</option>`).join('');
    if (prev && Array.from(sel.options).some((o) => o.value === prev)) {
      sel.value = prev;
    }
  };

  populateTagSelect($('contactTagFilter'), `Todos los contactos (${state.contacts.length})`);
  populateTagSelect($('contactsTagFilterList'), 'Todos los grupos');

  renderContactPicker();
  renderContactsTable();
}

// --- Templates ---
async function loadTemplates() {
  const data = await api('/api/templates');
  state.templates = data.templates;

  const sel = $('templateSelect');
  sel.innerHTML =
    '<option value="">-- Escribir mensaje libre --</option>' +
    state.templates
      .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${escapeHtml(t.messageType)})</option>`)
      .join('');

  const list = $('templatesList');
  if (state.templates.length === 0) {
    list.innerHTML = '<div class="hint">Aún no hay plantillas guardadas.</div>';
  } else {
    list.innerHTML = state.templates
      .map(
        (t) => `
      <div class="tpl-item">
        <div class="tpl-head">
          <strong>${escapeHtml(t.name)}</strong>
          <div class="actions">
            <button class="btn btn-sm btn-primary" data-use-tpl="${escapeHtml(t.id)}">Usar</button>
            <button class="btn btn-sm btn-secondary" data-edit-tpl="${escapeHtml(t.id)}">Editar</button>
            <button class="btn btn-sm btn-danger" data-del-tpl="${escapeHtml(t.id)}">Eliminar</button>
          </div>
        </div>
        <div class="hint" style="margin-bottom:4px;">Tipo: ${escapeHtml(t.messageType)} • ${t.body.length} caracteres</div>
        <div>${escapeHtml(t.body)}</div>
      </div>
    `
      )
      .join('');
  }

  if (!$('smsText').value && state.templates[0]) {
    $('smsText').value = state.templates[0].body;
    $('messageType').value = state.templates[0].messageType;
  }
}

// --- Scheduled Queue ---
async function loadScheduled() {
  const data = await api('/api/scheduled');
  state.scheduled = data.scheduled;

  if (data.nextWindow?.nextWindowBogota) {
    $('scheduledWindowHint').textContent = data.nextWindow.allowedNow
      ? `Ventana comercial activa ahora (${data.nextWindow.nextWindowBogota}).`
      : `Próxima ventana comercial Ley 2300: ${data.nextWindow.nextWindowBogota}.`;
  }

  const tbody = $('scheduledTableBody');
  if (state.scheduled.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="hint">No hay envíos programados en la cola.</td></tr>';
    return;
  }

  const badge = (s) => {
    if (s === 'pending') return '<span class="badge badge-primary">Pendiente</span>';
    if (s === 'completed') return '<span class="badge badge-ok">Completado</span>';
    return '<span class="badge badge-err">Fallido</span>';
  };

  tbody.innerHTML = state.scheduled
    .map((j) => {
      const targetDesc =
        j.mode === 'contacts'
          ? j.contactIds?.length
            ? `${j.contactIds.length} seleccionados`
            : `Grupo: ${j.tag || 'ALL'} (${j.recipientCount || '?'})`
          : `${j.recipientCount || 1} manual(es)`;
      const resDesc = j.summary
        ? `Enviados: ${j.summary.sent} | Bloq: ${j.summary.blocked} | Fallo: ${j.summary.failed}`
        : j.error || (j.status === 'pending' ? 'En espera de ventana horaria' : '-');
      return `
        <tr>
          <td><strong>${escapeHtml(j.scheduledForBogota || new Date(j.scheduledFor).toLocaleString('es-CO'))}</strong></td>
          <td>${escapeHtml(j.messageType)}</td>
          <td>${escapeHtml(targetDesc)}</td>
          <td>${escapeHtml(j.text)}</td>
          <td>${badge(j.status)}</td>
          <td><span class="hint">${escapeHtml(resDesc)}</span></td>
          <td>
            <div class="actions">
              ${j.status === 'pending' ? `<button class="btn btn-sm btn-secondary" data-run-sch="${escapeHtml(j.id)}">Enviar ya</button>` : ''}
              <button class="btn btn-sm btn-danger" data-del-sch="${escapeHtml(j.id)}">${j.status === 'pending' ? 'Cancelar' : 'Quitar'}</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

// --- History ---
function getHistoryQueryParams() {
  const params = new URLSearchParams();
  params.set('limit', '200');
  const q = ($('historySearch').value || '').trim();
  if (q) params.set('q', q);
  if ($('historyStatusFilter').value !== 'ALL') params.set('status', $('historyStatusFilter').value);
  if ($('historyTypeFilter').value !== 'ALL') params.set('type', $('historyTypeFilter').value);
  if ($('historyProviderFilter').value !== 'ALL') params.set('provider', $('historyProviderFilter').value);
  return params;
}

async function loadHistory() {
  const params = getHistoryQueryParams();
  const data = await api(`/api/messages?${params.toString()}`);
  state.messages = data.messages;
  $('historyCount').textContent = data.total ?? data.messages.length;
  const tbody = $('historyTableBody');

  if (state.messages.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="hint">No hay mensajes que coincidan con los filtros.</td></tr>';
    return;
  }

  const statusBadge = (status) => {
    if (status === 'sent') return '<span class="badge badge-ok">Enviado</span>';
    if (status === 'simulated') return '<span class="badge badge-primary">Simulado ($0)</span>';
    if (status === 'blocked') return '<span class="badge badge-warn">Bloqueado</span>';
    return '<span class="badge badge-err">Fallido</span>';
  };

  tbody.innerHTML = state.messages
    .map((m) => {
      const costCell =
        m.providerCost && m.providerCurrency === 'EUR'
          ? `<strong>€${Number(m.providerCost).toFixed(4)}</strong><br/><span class="hint">${formatCop(m.estimatedCostCop)} COP</span>`
          : formatCop(m.estimatedCostCop);
      return `
      <tr>
        <td>${new Date(m.createdAt).toLocaleString('es-CO')}</td>
        <td><strong>${escapeHtml(m.recipientName)}</strong><br/><span class="hint">${escapeHtml(m.to)}</span></td>
        <td>${escapeHtml(m.messageType)}</td>
        <td><strong>${escapeHtml(m.shortCode || '-')}</strong><br/><span class="hint">${escapeHtml(m.provider)}</span></td>
        <td>${escapeHtml(m.text)}<br/><span class="hint">${escapeHtml(m.reason || '')}</span></td>
        <td>${statusBadge(m.status)}</td>
        <td>${costCell}</td>
      </tr>
    `;
    })
    .join('');
}

// --- Live SMS Analyzer ---
let analyzeTimer = null;
function scheduleAnalyze() {
  clearTimeout(analyzeTimer);
  analyzeTimer = setTimeout(runAnalyze, 120);
}

function syncCustomVariableInputs(detectedVars) {
  const standard = new Set(['marca', 'nombre', 'codigo', 'referencia']);
  const extras = (detectedVars || []).filter((v) => !standard.has(v));
  const wrap = $('customVarsWrap');
  if (extras.length === 0) {
    wrap.classList.add('hidden');
    wrap.innerHTML = '';
    return;
  }
  wrap.classList.remove('hidden');
  const existingKeys = Array.from(wrap.querySelectorAll('input[data-custom-var]')).map((i) => i.dataset.customVar);
  if (existingKeys.join(',') === extras.join(',')) return;

  wrap.innerHTML = extras
    .map(
      (key) => `
      <div class="field">
        <label for="cvar-${escapeHtml(key)}">Variable {{${escapeHtml(key)}}}</label>
        <input id="cvar-${escapeHtml(key)}" data-custom-var="${escapeHtml(key)}" type="text" value="${escapeHtml(state.customVars[key] || '')}" placeholder="Valor para {{${escapeHtml(key)}}}" />
      </div>
    `
    )
    .join('');
}

function collectVariables() {
  const vars = {
    codigo: $('varCode').value.trim(),
    referencia: $('varRef').value.trim(),
  };
  document.querySelectorAll('input[data-custom-var]').forEach((inp) => {
    const k = inp.dataset.customVar;
    state.customVars[k] = inp.value;
    if (inp.value.trim()) vars[k] = inp.value.trim();
  });
  return vars;
}

async function runAnalyze() {
  try {
    const vars = collectVariables();
    const data = await api('/api/sms/analyze', {
      method: 'POST',
      body: JSON.stringify({
        text: $('smsText').value,
        messageType: $('messageType').value,
        sampleName: getSampleRecipientName(),
        sampleCode: vars.codigo || '482910',
        sampleRef: vars.referencia || '1042',
        variables: vars,
      }),
    });

    const a = data.analysis;
    state.lastAnalysis = a;
    state.lastAnalyzeResponse = data;

    syncCustomVariableInputs(data.detectedVariables);

    $('phonePreviewText').textContent = data.previewText || 'Escribe un mensaje para previsualizar...';
    $('phoneMetaChip').textContent = `${a.encoding} • ${a.segments} segmento(s) • Confianza ${a.trustScore}%`;
    $('metaEncoding').textContent = a.encoding;
    $('metaLength').textContent = `${a.length} / ${a.segments > 1 ? a.multiLimit * a.segments : a.singleLimit}`;
    $('metaSegments').textContent = a.segments;
    $('metaTrust').textContent = `${a.trustScore}%`;
    updateRecipientEstimate();

    const alertsEl = $('analysisAlerts');
    alertsEl.innerHTML = [
      ...a.warnings.map((w) => `<div class="alert alert-err">⚠️ ${escapeHtml(w)}</div>`),
      ...a.tips.map((t) => `<div class="alert alert-warn">💡 ${escapeHtml(t)}</div>`),
    ].join('');

    const leyEl = $('ley2300Notice');
    const nextBtn = $('btnScheduleNextWindow');
    if (data.ley2300.allowed) {
      leyEl.innerHTML = `<div class="alert alert-ok">✅ ${escapeHtml(data.ley2300.reason)} (${escapeHtml(data.ley2300.bogotaTime)})</div>`;
      nextBtn.classList.add('hidden');
    } else {
      const nextLabel = data.nextWindow?.nextWindowBogota || '';
      leyEl.innerHTML = `<div class="alert alert-err">🛑 ${escapeHtml(data.ley2300.reason)} (${escapeHtml(data.ley2300.bogotaTime)})${
        nextLabel ? `<br/><strong>Próxima ventana válida:</strong> ${escapeHtml(nextLabel)}` : ''
      }</div>`;
      if (nextLabel) {
        nextBtn.textContent = `Programar para ${nextLabel}`;
        nextBtn.classList.remove('hidden');
      }
    }
  } catch {
    // silencioso durante tipeo
  }
}

$('smsText').addEventListener('input', scheduleAnalyze);
$('messageType').addEventListener('change', scheduleAnalyze);
$('varCode').addEventListener('input', scheduleAnalyze);
$('varRef').addEventListener('input', scheduleAnalyze);
$('manualPhone').addEventListener('input', updateRecipientEstimate);
$('customVarsWrap').addEventListener('input', scheduleAnalyze);

$('sendMode').addEventListener('change', () => {
  const isContacts = $('sendMode').value === 'contacts';
  $('manualPhoneWrap').classList.toggle('hidden', isContacts);
  $('contactTagWrap').classList.toggle('hidden', !isContacts);
  $('contactPickerWrap').classList.toggle('hidden', !isContacts);
  renderContactPicker();
  runAnalyze();
});

$('contactTagFilter').addEventListener('change', () => {
  renderContactPicker();
  runAnalyze();
});
$('pickerSearch').addEventListener('input', renderContactPicker);

$('pickerList').addEventListener('change', (e) => {
  const cb = e.target.closest('input[data-pick-id]');
  if (!cb) return;
  if (cb.checked) state.selectedContactIds.add(cb.dataset.pickId);
  else state.selectedContactIds.delete(cb.dataset.pickId);
  renderContactPicker();
  runAnalyze();
});

$('btnPickAll').addEventListener('click', () => {
  for (const c of getFilteredPickerContacts()) state.selectedContactIds.add(c.id);
  renderContactPicker();
  runAnalyze();
});

$('btnPickOptIn').addEventListener('click', () => {
  state.selectedContactIds.clear();
  for (const c of getFilteredPickerContacts()) {
    if (c.optIn && !c.excludedRne) state.selectedContactIds.add(c.id);
  }
  renderContactPicker();
  runAnalyze();
});

$('btnPickClear').addEventListener('click', () => {
  state.selectedContactIds.clear();
  renderContactPicker();
  runAnalyze();
});

$('templateSelect').addEventListener('change', () => {
  const tpl = state.templates.find((t) => t.id === $('templateSelect').value);
  if (!tpl) return;
  $('smsText').value = tpl.body;
  $('messageType').value = tpl.messageType;
  runAnalyze();
});

$('btnNormalizeAccents').addEventListener('click', async () => {
  await runAnalyze();
  if (state.lastAnalyzeResponse?.normalizedGsm7 !== undefined) {
    $('smsText').value = state.lastAnalyzeResponse.normalizedGsm7;
    await runAnalyze();
    showToast('Texto optimizado para GSM-7 preservando ñ, é, ¿ y ¡.', 'ok');
  }
});

$('chkSchedule').addEventListener('change', () => {
  const checked = $('chkSchedule').checked;
  $('scheduleDateWrap').classList.toggle('hidden', !checked);
  $('btnSend').textContent = checked ? 'Programar SMS' : 'Enviar SMS';
  if (checked && !$('scheduleDateTime').value && state.lastAnalyzeResponse?.nextWindow?.nextWindowIso) {
    $('scheduleDateTime').value = toBogotaDateTimeLocal(state.lastAnalyzeResponse.nextWindow.nextWindowIso);
  }
});

$('btnFillNextWindow').addEventListener('click', () => {
  const iso = state.lastAnalyzeResponse?.nextWindow?.nextWindowIso || state.ley2300?.nextWindow?.nextWindowIso;
  if (iso) {
    $('scheduleDateTime').value = toBogotaDateTimeLocal(iso);
    showToast('Fecha ajustada a la próxima ventana Ley 2300.', 'info');
  }
});

function buildComposePayload() {
  const mode = $('sendMode').value;
  const payload = {
    mode,
    messageType: $('messageType').value,
    text: $('smsText').value,
    variables: collectVariables(),
  };
  if (mode === 'manual') {
    payload.phone = $('manualPhone').value;
  } else {
    payload.tag = $('contactTagFilter').value;
    if (state.selectedContactIds.size > 0) {
      payload.contactIds = Array.from(state.selectedContactIds);
    }
  }
  return payload;
}

// --- Schedule next valid Ley 2300 window in 1 click ---
$('btnScheduleNextWindow').addEventListener('click', async () => {
  try {
    const payload = {
      ...buildComposePayload(),
      scheduledFor: 'next_ley2300_window',
    };
    const res = await api('/api/scheduled', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    showToast(`Envío programado para ${res.job.scheduledForBogota}`, 'ok');
    await Promise.all([loadDashboard(), loadScheduled()]);
  } catch (err) {
    showToast(err.message, 'err');
  }
});

// --- Send or Schedule SMS ---
$('sendForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('btnSend');
  const box = $('sendResultBox');
  const isScheduling = $('chkSchedule').checked;
  btn.disabled = true;
  btn.textContent = isScheduling ? 'Programando...' : 'Enviando...';
  box.classList.add('hidden');

  try {
    const payload = buildComposePayload();
    if (isScheduling) {
      const scheduledIso = fromBogotaDateTimeLocal($('scheduleDateTime').value);
      if (!scheduledIso) {
        throw new Error('Selecciona una fecha y hora válida para programar el envío.');
      }
      const res = await api('/api/scheduled', {
        method: 'POST',
        body: JSON.stringify({ ...payload, scheduledFor: scheduledIso }),
      });
      box.classList.remove('hidden');
      box.innerHTML = `<div class="alert alert-ok">📅 Envío programado correctamente para <strong>${escapeHtml(res.job.scheduledForBogota)}</strong> (${res.job.recipientCount} destinatario(s)).</div>`;
      showToast(`Programado para ${res.job.scheduledForBogota}`, 'ok');
      await Promise.all([loadDashboard(), loadScheduled()]);
    } else {
      const res = await api('/api/sms/send', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      box.classList.remove('hidden');
      box.innerHTML = `
        <strong>Resultado del lote:</strong>
        Enviados/Simulados: <strong>${res.summary.sent}</strong> |
        Bloqueados: <strong>${res.summary.blocked}</strong> |
        Fallidos: <strong>${res.summary.failed}</strong>
        <ul style="margin:8px 0 0;padding-left:18px;">
          ${res.results
            .map(
              (r) =>
                `<li><strong>${escapeHtml(r.to)}</strong> — ${escapeHtml(r.status)} (${escapeHtml(r.reason)})${
                  r.providerCost ? ` • €${Number(r.providerCost).toFixed(4)} EUR` : ''
                }</li>`
            )
            .join('')}
        </ul>
      `;
      if (res.summary.sent > 0) {
        showToast(`Lote completado: ${res.summary.sent} enviado(s), ${res.summary.blocked} bloqueado(s).`, 'ok');
      } else {
        showToast(`Ningún SMS enviado (${res.summary.blocked} bloqueados, ${res.summary.failed} fallidos).`, 'warn');
      }
      await Promise.all([loadDashboard(), loadHistory()]);
    }
  } catch (err) {
    box.classList.remove('hidden');
    const nextHint = err.data?.nextWindow?.nextWindowBogota
      ? `<div class="hint" style="margin-top:6px;">Puedes usar el botón <strong>Programar para ${escapeHtml(err.data.nextWindow.nextWindowBogota)}</strong>.</div>`
      : '';
    box.innerHTML = `<div class="alert alert-err">❌ ${escapeHtml(err.message)}</div>${nextHint}`;
    showToast(err.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = $('chkSchedule').checked ? 'Programar SMS' : 'Enviar SMS';
  }
});

// --- Scheduled Events ---
$('btnRefreshScheduled').addEventListener('click', loadScheduled);
$('btnProcessQueue').addEventListener('click', async () => {
  try {
    const res = await api('/api/scheduled/process', { method: 'POST' });
    showToast(`Cola verificada: ${res.processedCount} envío(s) procesados.`, 'info');
    await Promise.all([loadDashboard(), loadScheduled(), loadHistory()]);
  } catch (err) {
    showToast(err.message, 'err');
  }
});

$('scheduledTableBody').addEventListener('click', async (e) => {
  const runBtn = e.target.closest('[data-run-sch]');
  if (runBtn) {
    try {
      const res = await api(`/api/scheduled/${runBtn.dataset.runSch}/run`, { method: 'POST' });
      showToast(`Envío ejecutado: ${res.batch?.summary?.sent ?? 0} enviado(s).`, 'ok');
      await Promise.all([loadDashboard(), loadScheduled(), loadHistory()]);
    } catch (err) {
      showToast(err.message, 'err');
      await loadScheduled();
    }
    return;
  }
  const delBtn = e.target.closest('[data-del-sch]');
  if (delBtn) {
    try {
      await api(`/api/scheduled/${delBtn.dataset.delSch}`, { method: 'DELETE' });
      showToast('Envío programado eliminado.', 'info');
      await Promise.all([loadDashboard(), loadScheduled()]);
    } catch (err) {
      showToast(err.message, 'err');
    }
  }
});

// --- Contacts Events ---
function resetContactForm() {
  $('cEditId').value = '';
  $('cName').value = '';
  $('cPhone').value = '';
  $('cTag').value = 'Clientes';
  $('cOptIn').checked = true;
  $('cRne').checked = false;
  $('contactFormTitle').textContent = 'Agregar contacto';
  $('btnSaveContact').textContent = 'Guardar contacto';
  $('btnCancelContactEdit').classList.add('hidden');
}

$('btnCancelContactEdit').addEventListener('click', resetContactForm);

$('contactForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const editId = $('cEditId').value;
  try {
    const payload = {
      name: $('cName').value,
      phone: $('cPhone').value,
      tag: $('cTag').value,
      optIn: $('cOptIn').checked,
      excludedRne: $('cRne').checked,
    };
    if (editId) {
      await api(`/api/contacts/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      showToast('Contacto actualizado.', 'ok');
    } else {
      await api('/api/contacts', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Contacto guardado.', 'ok');
    }
    resetContactForm();
    await Promise.all([loadContacts(), loadDashboard()]);
  } catch (err) {
    showToast(err.message, 'err');
  }
});

$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  $('importText').value = text;
  showToast(`Archivo "${file.name}" cargado. Haz clic en Importar contactos.`, 'info');
});

$('importForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/contacts/import', {
      method: 'POST',
      body: JSON.stringify({
        tag: $('importTag').value,
        text: $('importText').value,
      }),
    });
    const summary = `Importados: ${res.imported} | Actualizados: ${res.updated} | Errores: ${res.errors.length}`;
    $('importResult').textContent = summary;
    showToast(summary, res.errors.length > 0 ? 'warn' : 'ok');
    if (res.errors.length === 0) {
      $('importText').value = '';
      $('importFile').value = '';
    }
    await Promise.all([loadContacts(), loadDashboard()]);
  } catch (err) {
    $('importResult').textContent = err.message;
    showToast(err.message, 'err');
  }
});

$('contactsSearch').addEventListener('input', renderContactsTable);
$('contactsTagFilterList').addEventListener('change', renderContactsTable);
$('contactsStatusFilter').addEventListener('change', renderContactsTable);

$('contactsTableBody').addEventListener('click', async (e) => {
  const editBtn = e.target.closest('[data-edit-contact]');
  if (editBtn) {
    const c = state.contacts.find((item) => item.id === editBtn.dataset.editContact);
    if (!c) return;
    $('cEditId').value = c.id;
    $('cName').value = c.name;
    $('cPhone').value = c.phone;
    $('cTag').value = c.tag;
    $('cOptIn').checked = Boolean(c.optIn);
    $('cRne').checked = Boolean(c.excludedRne);
    $('contactFormTitle').textContent = `Editar contacto: ${c.name}`;
    $('btnSaveContact').textContent = 'Actualizar contacto';
    $('btnCancelContactEdit').classList.remove('hidden');
    $('cName').focus();
    return;
  }
  const optBtn = e.target.closest('[data-toggle-optin]');
  if (optBtn) {
    await api(`/api/contacts/${optBtn.dataset.toggleOptin}`, {
      method: 'PATCH',
      body: JSON.stringify({ optIn: optBtn.dataset.val !== 'true' }),
    });
    showToast('Estado Opt-in actualizado.', 'info');
    await Promise.all([loadContacts(), loadDashboard()]);
    return;
  }
  const rneBtn = e.target.closest('[data-toggle-rne]');
  if (rneBtn) {
    await api(`/api/contacts/${rneBtn.dataset.toggleRne}`, {
      method: 'PATCH',
      body: JSON.stringify({ excludedRne: rneBtn.dataset.val !== 'true' }),
    });
    showToast('Estado RNE actualizado.', 'info');
    await Promise.all([loadContacts(), loadDashboard()]);
    return;
  }
  const delBtn = e.target.closest('[data-del-contact]');
  if (delBtn) {
    await api(`/api/contacts/${delBtn.dataset.delContact}`, { method: 'DELETE' });
    showToast('Contacto eliminado.', 'info');
    await Promise.all([loadContacts(), loadDashboard()]);
  }
});

// --- Templates Events ---
function resetTemplateForm() {
  $('tEditId').value = '';
  $('tName').value = '';
  $('tType').value = 'transactional';
  $('tBody').value = '';
  $('tplFormTitle').textContent = 'Nueva plantilla';
  $('btnSaveTpl').textContent = 'Guardar plantilla';
  $('btnCancelTplEdit').classList.add('hidden');
}

$('btnCancelTplEdit').addEventListener('click', resetTemplateForm);

$('templateForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const editId = $('tEditId').value;
  try {
    const payload = {
      name: $('tName').value,
      messageType: $('tType').value,
      body: $('tBody').value,
    };
    if (editId) {
      await api(`/api/templates/${editId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      showToast('Plantilla actualizada.', 'ok');
    } else {
      await api('/api/templates', { method: 'POST', body: JSON.stringify(payload) });
      showToast('Plantilla guardada.', 'ok');
    }
    resetTemplateForm();
    await loadTemplates();
  } catch (err) {
    showToast(err.message, 'err');
  }
});

$('templatesList').addEventListener('click', async (e) => {
  const useBtn = e.target.closest('[data-use-tpl]');
  if (useBtn) {
    const tpl = state.templates.find((t) => t.id === useBtn.dataset.useTpl);
    if (tpl) {
      $('smsText').value = tpl.body;
      $('messageType').value = tpl.messageType;
      switchTab('compose');
      runAnalyze();
      showToast(`Plantilla "${tpl.name}" cargada.`, 'info');
    }
    return;
  }
  const editBtn = e.target.closest('[data-edit-tpl]');
  if (editBtn) {
    const tpl = state.templates.find((t) => t.id === editBtn.dataset.editTpl);
    if (!tpl) return;
    $('tEditId').value = tpl.id;
    $('tName').value = tpl.name;
    $('tType').value = tpl.messageType;
    $('tBody').value = tpl.body;
    $('tplFormTitle').textContent = `Editar plantilla: ${tpl.name}`;
    $('btnSaveTpl').textContent = 'Actualizar plantilla';
    $('btnCancelTplEdit').classList.remove('hidden');
    $('tName').focus();
    return;
  }
  const delBtn = e.target.closest('[data-del-tpl]');
  if (delBtn) {
    await api(`/api/templates/${delBtn.dataset.delTpl}`, { method: 'DELETE' });
    showToast('Plantilla eliminada.', 'info');
    await loadTemplates();
  }
});

// --- History Filters & Export ---
let historyTimer = null;
$('historySearch').addEventListener('input', () => {
  clearTimeout(historyTimer);
  historyTimer = setTimeout(loadHistory, 180);
});
$('historyStatusFilter').addEventListener('change', loadHistory);
$('historyTypeFilter').addEventListener('change', loadHistory);
$('historyProviderFilter').addEventListener('change', loadHistory);
$('btnRefreshHistory').addEventListener('click', loadHistory);
$('btnExportHistory').addEventListener('click', () => {
  const params = getHistoryQueryParams();
  window.location.href = `/api/messages/export?${params.toString()}`;
});

// --- Connection & Balance Test ---
async function testProviderConnection(fromSettingsForm = false) {
  const testBox = $('connectionTestBox');
  const topBtn = $('badgeBalanceBtn');
  topBtn.textContent = 'Consultando...';

  try {
    const payload = fromSettingsForm
      ? {
          provider: $('sProvider').value,
          onurixClient: $('sOnurixClient').value,
          onurixKey: $('sOnurixKey').value,
          hablameApiKey: $('sHablameKey').value,
          vonageApiKey: $('sVonageKey').value,
          vonageApiSecret: $('sVonageSecret').value,
        }
      : {};

    const res = await api('/api/settings/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const balLabel = res.balance?.label || 'OK';
    topBtn.textContent = `Saldo: ${balLabel}`;
    testBox.classList.remove('hidden');
    testBox.innerHTML = `<div class="alert alert-ok">✅ ${escapeHtml(res.message)} <strong>Saldo: ${escapeHtml(balLabel)}</strong></div>`;
    showToast(`${res.message} Saldo: ${balLabel}`, 'ok');
  } catch (err) {
    topBtn.textContent = 'Error de saldo';
    testBox.classList.remove('hidden');
    testBox.innerHTML = `<div class="alert alert-err">❌ ${escapeHtml(err.message)}</div>`;
    showToast(err.message, 'err');
  }
}

$('btnTestConnection').addEventListener('click', () => testProviderConnection(true));
$('badgeBalanceBtn').addEventListener('click', () => testProviderConnection(false));

// --- Settings ---
$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        provider: $('sProvider').value,
        brandName: $('sBrand').value,
        shortCodeDisplay: $('sShortCode').value,
        costPerSmsCop: Number($('sCost').value || 20),
        enforceLey2300Frequency: $('sEnforceFreq').checked,
        maxCommercialPerDay: Number($('sMaxDay').value ?? 1),
        maxCommercialPerWeek: Number($('sMaxWeek').value ?? 1),
        onurixClient: $('sOnurixClient').value,
        onurixKey: $('sOnurixKey').value,
        hablameApiKey: $('sHablameKey').value,
        vonageApiKey: $('sVonageKey').value,
        vonageApiSecret: $('sVonageSecret').value,
        vonageFrom: $('sVonageFrom').value,
      }),
    });
    $('sOnurixKey').value = '';
    $('sHablameKey').value = '';
    $('sVonageSecret').value = '';
    $('settingsStatus').textContent = '✅ Configuración guardada correctamente.';
    showToast('Configuración guardada correctamente.', 'ok');
    await loadDashboard();
    runAnalyze();
  } catch (err) {
    $('settingsStatus').textContent = `❌ ${err.message}`;
    showToast(err.message, 'err');
  }
});

// --- Init ---
(async function init() {
  try {
    await Promise.all([loadDashboard(), loadContacts(), loadTemplates(), loadHistory(), loadScheduled()]);
    runAnalyze();
  } catch (err) {
    showToast(`Error iniciando panel: ${err.message}`, 'err');
  }
})();
