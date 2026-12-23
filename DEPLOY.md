# Guía paso a paso para subir tu app a internet (Nivel principiante)

La forma más fácil y sin administrar servidores Linux es usar **GitHub + Railway**. El proyecto ya tiene todo configurado (`Dockerfile`, `railway.json`, protección con contraseña y carpeta de datos `/app/data`).

---

## Paso 1: Sube tu proyecto a un repositorio PRIVADO en GitHub

1. Crea una cuenta en [github.com](https://github.com) (si no tienes) y haz clic en **New repository**.
2. Ponle nombre (ej. `sms-colombia-app`), marca **Private** (muy importante) y haz clic en **Create repository**.
3. Abre una terminal (PowerShell) dentro de la carpeta `sms-colombia-app` y ejecuta:

```powershell
git init
git add .
git commit -m "Version lista para produccion"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/sms-colombia-app.git
git push -u origin main
```

> **Seguridad:** tu archivo `.env` (con tus claves de Vonage) y la carpeta `data/` están en `.gitignore`, así que **NO** se suben a GitHub. Las claves las pondrás directo en Railway en el Paso 3.

---

## Paso 2: Crea el servicio en Railway

1. Entra a [railway.com](https://railway.com) e inicia sesión con tu cuenta de **GitHub**.
2. Haz clic en **New Project** → **Deploy from GitHub repo**.
3. Selecciona tu repositorio `sms-colombia-app`.
4. Railway detectará automáticamente el `Dockerfile` y `railway.json` y empezará a construir la app.

---

## Paso 3: Agrega tus variables de entorno (claves + contraseña)

En tu servicio dentro de Railway, ve a la pestaña **Variables** → **New Variable** (o **RAW Editor**) y pega esto con tus datos reales:

```env
APP_USER=admin
APP_PASSWORD=PON_UNA_CONTRASENA_SEGURA_AQUI
API_KEY=OPCIONAL_CLAVE_LARGA_PARA_API
SMS_PROVIDER=vonage
BRAND_NAME=MiEmpresa
SHORT_CODE_DISPLAY=89024
COST_PER_SMS_COP=20
VONAGE_API_KEY=TU_API_KEY_DE_VONAGE
VONAGE_API_SECRET=TU_API_SECRET_DE_VONAGE
VONAGE_FROM=MiEmpresa
```

> **Muy importante:** nunca dejes `APP_PASSWORD` vacío en un servidor público. Con `APP_PASSWORD` configurado, el navegador te pedirá usuario (`admin`) y esa contraseña antes de dejar entrar a nadie al panel.

---

## Paso 4: Agrega un Volumen para que no se borren tus contactos ni historial

1. En Railway, haz clic derecho en el lienzo de tu proyecto (o botón **+ Create** → **Volume**) y conéctalo a tu servicio `sms-colombia-app`.
2. Como **Mount Path** escribe exactamente:
   ```
   /app/data
   ```
3. Haz clic en **Deploy** (si Railway pide aplicar cambios).

Con esto, tu archivo `/app/data/store.json` (contactos, plantillas, envíos programados e historial) sobrevivirá a cualquier reinicio o actualización.

---

## Paso 5: Genera tu URL pública con HTTPS

1. En tu servicio de Railway, entra a la pestaña **Settings** → sección **Networking**.
2. Haz clic en **Generate Domain**.
3. Railway te dará una dirección como `https://sms-colombia-app-production.up.railway.app` (con candado HTTPS automático).
4. Abre esa URL en tu navegador:
   - Te pedirá usuario (`admin`) y tu `APP_PASSWORD`.
   - Una vez adentro, haz clic en **Consultar saldo** arriba a la derecha para confirmar que Vonage responde en vivo.

---

## Alternativa: Render (también muy fácil)

Si prefieres **Render** ([render.com](https://render.com)):
1. Sube el proyecto a GitHub (Paso 1).
2. En Render haz clic en **New +** → **Blueprint** y selecciona tu repositorio.
3. Render leerá automáticamente `render.yaml`, creará el disco persistente en `/app/data`, generará una contraseña `APP_PASSWORD` y solo te pedirá ingresar `VONAGE_API_KEY` y `VONAGE_API_SECRET`.
