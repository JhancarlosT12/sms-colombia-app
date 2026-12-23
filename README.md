# SMS Empresarial Colombia (Vonage, Código Corto 5 Dígitos & Ley 2300)

Sistema completo en **Node.js (sin dependencias externas)** para enviar, programar y auditar SMS corporativos a clientes en Colombia con soporte real para **Vonage SMS API**, **Onurix**, **Háblame Colombia (API v6)** y **Simulador local**, validación de celulares colombianos y cumplimiento avanzado de la **Ley 2300 de 2023**.

## Características principales

- **Proveedores listos para producción y pruebas:**
  - **Vonage SMS API** (`https://rest.nexmo.com/sms/json`): detección exacta GSM-7 vs Unicode, registro automático de costo real en EUR y saldo restante, consulta de saldo en vivo (`GET /account/get-balance`) y alertas claras para cuentas Trial.
  - **Onurix API v1** (`POST https://www.onurix.com/api/v1/sms/send`) con soporte para `is-transactional` y consulta de saldo.
  - **Háblame Colombia API v6** (`POST https://developers.hablame.co/api/v6/sms`) con autenticación `Bearer`.
  - **Simulador local gratuito ($0 COP):** prueba envíos, plantillas, variables y vista previa móvil antes de consumir saldo.
- **Motor avanzado de cumplimiento Ley 2300 de 2023:**
  - Hora oficial `America/Bogota` y festivos oficiales de Colombia (Ley Emiliani y Semana Santa).
  - SMS **transaccionales** (OTP, pedidos, citas) permitidos 24/7.
  - Bloqueo automático de SMS **comerciales y de cobranza** fuera de horario (Lun–Vie 7:00 a. m. – 7:00 p. m., Sáb 8:00 a. m. – 3:00 p. m., prohibido domingos y festivos).
  - **Cola de envíos programados:** calcula automáticamente la próxima ventana comercial válida y despacha los lotes pendientes cuando llega el horario permitido.
  - **Control de frecuencia configurable:** límite diario y semanal por contacto para mensajes comerciales/cobranza (Art. 3 Ley 2300).
  - Respeto estricto de **Opt-in (Habeas Data)**, **exclusiones RNE** y deduplicación dentro de un mismo lote.
- **Analizador GSM-7 inteligente y confianza anti-spam:**
  - Diferencia `GSM-7` (160 chars) vs `UCS-2` (70 chars) y optimiza el texto preservando caracteres del español válidos en GSM-7 (`ñ`, `Ñ`, `é`, `É`, `¿`, `¡`) mientras normaliza `á/í/ó/ú`.
  - Detecta acortadores públicos bloqueados en Colombia (`bit.ly`, `tinyurl.com`, etc.) y valida presencia de marca.
- **Panel web completo:**
  - Selector individual de contactos con búsqueda y cálculo de costo total por lote.
  - Edición de contactos y plantillas, importación desde archivo `.csv`/`.txt` o texto pegado, filtros avanzados y exportación CSV compatible con Excel (UTF-8 BOM).
  - Reportes visuales de estados y tipos de envío, vista previa móvil adaptada al proveedor activo y notificaciones toast.

## Cómo ejecutar

Requiere Node.js 20 o superior (sin `npm install`).

```bash
cd sms-colombia-app
npm start
```

Abre en tu navegador: `http://localhost:3030`

## Ejecutar pruebas automáticas

```bash
npm test
```

## Configuración (.env o panel web)

Copia `.env.example` a `.env` (o edita las credenciales desde la pestaña **Configuración y API**):

- **Vonage:** configura `SMS_PROVIDER=vonage`, `VONAGE_API_KEY`, `VONAGE_API_SECRET` y `VONAGE_FROM`. Usa el botón **Probar conexión y ver saldo** para verificar tus credenciales y saldo en EUR.
- **Onurix / Háblame Colombia:** ingresa tus credenciales de API y selecciona el proveedor para enviar mediante código corto de 5 dígitos.
