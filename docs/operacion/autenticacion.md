# Autenticación, sesiones y accesos (Fase 03)

Cómo funcionan el ingreso al CMS, las sesiones, el CSRF, los permisos, las
invitaciones, la recuperación de acceso, el correo, el límite de intentos y la
auditoría. Las reglas vienen de DOC-15/OpenAPI v0.3 y de la Adenda v0.3; este
documento describe la implementación, no las sustituye.

## Operaciones implementadas (16 del contrato)

| Operación (operationId) | Ruta (`/api/v1`)                       | Protección            |
| ----------------------- | -------------------------------------- | --------------------- |
| login                   | `POST /auth/login`                     | Origin + JSON         |
| getMe                   | `GET /auth/me`                         | Sesión                |
| getCsrf                 | `GET /auth/csrf`                       | Sesión                |
| logout                  | `POST /auth/logout`                    | Sesión + CSRF         |
| requestRecovery         | `POST /auth/recovery`                  | Origin + JSON         |
| completeRecovery        | `POST /auth/recovery/complete`         | Origin + JSON         |
| acceptInvitation        | `POST /auth/invitations/accept`        | Origin + JSON         |
| changeOwnPassword       | `POST /auth/password`                  | Sesión + CSRF         |
| listUsers               | `GET /cms/users`                       | `users.manage`        |
| getPermissionCatalog    | `GET /cms/permissions`                 | `users.manage`        |
| inviteUser              | `POST /cms/users/invitations`          | `users.manage` + CSRF |
| getUser                 | `GET /cms/users/{userId}`              | `users.manage`        |
| updateUser              | `PATCH /cms/users/{userId}`            | `users.manage` + CSRF |
| replaceUserAccess       | `PUT /cms/users/{userId}/access`       | `users.manage` + CSRF |
| resendInvitation        | `POST /cms/users/{userId}/invitations` | `users.manage` + CSRF |
| listAudit               | `GET /cms/audit`                       | `audit.read`          |

`npm run test:e2e` (archivo `test/routes.e2e-spec.ts`) comprueba que Fastify
registra exactamente estas 16 rutas más `/health`, que todas existen en el contrato
y que su protección coincide con `x-permissions`.

## Cadena de seguridad de cada solicitud

Guards globales, en este orden:

1. **Límite general** por IP (`RATE_LIMIT_*`, Fase 01).
2. **Origin** exacto en mutaciones (`ALLOWED_ORIGINS`), `403 CSRF_INVALID` si falta o no coincide.
3. **Sesión** (denegación por defecto): toda ruta exige sesión salvo las marcadas `@Public()`.
4. **CSRF**: mutaciones anónimas solo con `Content-Type: application/json` (`415`);
   mutaciones con sesión exigen `X-CSRF-Token` válido (`403 CSRF_INVALID`).
5. **Permisos** (`@RequirePermissions` = todos, `@RequireAnyPermission` = alguno).

Una solicitud rechazada en cualquiera de estos pasos no toca la base de datos
(probado en `auth.integration-spec.ts` comparando instantáneas de la base).

## Sesiones

- Cookie `__Host-faro_session`: `Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`,
  sin `Domain`, `Max-Age` de 8 horas. La duración es fija: no se renueva con el uso.
- El valor son 32 bytes aleatorios (base64url). En `sessions` solo se guarda su
  SHA-256; el valor nunca aparece en JSON, registros ni auditoría.
- Sin JWT ni tokens de refresco. El frontend no guarda nada en `localStorage` ni
  `sessionStorage`.
- Se revocan todas las sesiones de una cuenta al cambiar su contraseña, completar
  una recuperación, desactivarla o cambiar su rol o permisos.
- **Navegadores y `localhost`.** Chrome y Firefox aceptan cookies `Secure` en
  `http://localhost`, así que el desarrollo funciona sin HTTPS. Safari no las
  acepta en `http://`: para probar con Safari hay que servir el sitio por HTTPS
  local. No se debilitan los atributos de la cookie para facilitar el desarrollo.
- Las filas vencidas o revocadas de `sessions` y `access_tokens` no se borran
  solas (ver «Pendientes»).

## CSRF

`GET /auth/csrf` devuelve `HMAC-SHA256(CSRF_SECRET, "csrf:v1:" + id de sesión)`.
El token queda ligado a la sesión: no sirve con otra ni tras cerrar sesión. El CMS
lo guarda en memoria y lo envía en `X-CSRF-Token` en cada mutación.

`CSRF_SECRET` es obligatorio en producción. Fuera de producción, si falta, se
genera uno al azar en cada arranque. Cambiarlo invalida los tokens CSRF emitidos
(las sesiones siguen; el CMS vuelve a pedir el token al recargar).

## Contraseñas

- Argon2id (`argon2` 0.45.3) con m = 19 456 KiB, t = 2, p = 1 (mínimo de OWASP).
- Nueva contraseña: 12 a 128 caracteres (puntos de código). Al ingresar: 1 a 128.
  No se recortan espacios ni se transforma el texto.
- Credenciales incorrectas, cuenta inexistente, invitada o desactivada responden
  igual (`401 INVALID_CREDENTIALS`), con un hash ficticio para igualar el tiempo.
- Contraseña actual incorrecta al cambiarla: `422 VALIDATION_FAILED` en el campo
  `currentPassword`. No es `401`, porque la sesión sí es válida.

## Permisos efectivos y delegación

Permisos efectivos = permisos del rol + `ALLOW` − `DENY`, leídos del catálogo de la
base (OWNER 27, ADMIN 14, EDITOR 4). `GET /auth/me` los devuelve y el CMS los usa
solo para mostrar u ocultar; la decisión siempre la toma la API.

`AccessPolicy` aplica estas reglas al invitar y al cambiar accesos:

- Nadie se gestiona a sí mismo ni gestiona a un OWNER. Nadie asigna el rol OWNER.
- Un ADMIN solo gestiona cuentas EDITOR. No toca OWNER ni a otros ADMIN.
- Un ADMIN solo concede o quita permisos delegables que él mismo tiene. Quitar un
  `DENY` cuenta como conceder, así que no sirve para escalar privilegios.
- Ningún ADMIN concede los 6 permisos `*.approve`. El OWNER sí puede.
- Nadie concede `users.manage`, `audit.read` ni `youtube.manage` como excepción.
- Excepciones redundantes o repetidas: `422`. Permiso desconocido: `400`.

Como ninguna operación modifica a un OWNER, la API no puede dejar al sitio sin un
propietario activo. La base de datos no lo impide por sí misma (prueba
«PENDIENTE Fase 03» de la Fase 02); la regla vive en el servicio.

## Invitaciones

- `POST /cms/users/invitations` crea la cuenta `INVITED` (sin contraseña) y un
  token `INVITATION` de 48 horas, guardado como SHA-256 y con su emisor.
- El enlace llega por correo: `PUBLIC_APP_URL/cms/invitacion#token=…`. El token va
  en el fragmento, que el navegador no envía al servidor. El CMS lo lee, lo borra
  de la barra de direcciones y lo envía a `POST /auth/invitations/accept`.
- Reenviar (`POST /cms/users/{id}/invitations`) revoca el token anterior.
- Al aceptar se vuelve a comprobar que el emisor sigue activo y conserva
  `users.manage`. Si no, el token no sirve.
- Si el correo no se puede enviar, el token recién creado se revoca y la API
  responde `503`. Se puede reenviar después.
- No hay invitaciones para OWNER ni activación por `PATCH`.

## Recuperación de acceso

- **Regla de seguridad (F03-H01).** Cambiar la contraseña o completar una
  recuperación invalida, en la misma transacción, todos los enlaces de
  recuperación pendientes de la cuenta (también los vencidos sin cerrar). El
  contrato solo exige revocar sesiones; esto es un endurecimiento.

- `POST /auth/recovery` responde siempre `202`, exista o no la cuenta. El trabajo
  (buscar la cuenta, crear el token de 30 minutos y enviar el correo) ocurre
  después de responder, para que el tiempo tampoco revele nada.
- Si el envío falla, la respuesta sigue siendo `202` y el fallo queda registrado
  sin secretos ni correo.
- Completar (`POST /auth/recovery/complete`) fija la nueva contraseña, consume el
  token y revoca todas las sesiones. Un token usado o vencido responde `422 INVALID_TOKEN`.

## Concurrencia

Las transacciones bloquean filas siempre en el mismo orden: primero `users` (por
id), después `sessions` o `access_tokens`.

**Frontera de autorización (F03-H02).** El guard valida la sesión al recibir la
solicitud, pero las operaciones críticas (invitar, reenviar, modificar un
colaborador, cambiar permisos y cambiar la propia contraseña) repiten la
autorización dentro de su transacción, con `revalidateActor`: la sesión existe,
es del actor, no está revocada ni vencida y la cuenta sigue activa (si no,
`401`), y los permisos efectivos actuales bastan (si no, `403`). La fila de la
sesión queda bloqueada hasta el final, y el logout y las revocaciones bloquean
antes al usuario. Por eso, o gana la revocación y la operación se rechaza sin
efectos, o gana la operación y la revocación se aplica justo después. El correo
de una invitación se envía tras confirmar la transacción, así que una sesión que
se cierre después de ese punto ya no lo detiene. Las rutas anónimas siguen
validando el token, el emisor y el destinatario.

Las operaciones editoriales que lleguen en fases posteriores deben usar la misma
función.
El alta del propietario bloquea la fila del rol OWNER (`FOR UPDATE`), así que dos
altas simultáneas producen exactamente un propietario. Las pruebas de integración
lanzan operaciones en paralelo y fuerzan fallos a mitad de transacción (con un
disparador temporal) para comprobar que todo se revierte.

## Correo

- `MAIL_TRANSPORT=file` (solo desarrollo) escribe cada mensaje como JSON en
  `MAIL_FILE_DIR` (`.mail-outbox/`, ignorado por Git).
- `MAIL_TRANSPORT=resend` usa la API de Resend (`POST https://api.resend.com/emails`)
  con clave de idempotencia y tiempo máximo. **Resend no está contratado**: no hay
  claves reales en el repositorio ni se han enviado correos reales. En producción
  es obligatorio y exige `RESEND_API_KEY` y `MAIL_FROM`.
- Plantillas en español con texto plano y HTML. Sin cola ni outbox (MVP).

## Límite de intentos

En memoria del proceso (sin Redis). Ventana fija de `AUTH_RATE_LIMIT_WINDOW_MS`
(15 min) con `AUTH_RATE_LIMIT_MAX` (5) intentos por clave. Responde `429` con
`Retry-After`.

| Flujo                  | Claves                    |
| ---------------------- | ------------------------- |
| Ingreso                | IP y cuenta, por separado |
| Solicitar recuperación | IP y cuenta               |
| Usar un token          | IP                        |
| Cambiar contraseña     | usuario e IP              |

Un ingreso o cambio de contraseña correcto reinicia el contador de la cuenta.
Como máximo se recuerdan `AUTH_RATE_LIMIT_MAX_ENTRIES` claves: al llegar al tope se
descartan primero las vencidas y después las más antiguas. Los contadores se
pierden al reiniciar el proceso y no se comparten entre instancias (aceptado para
una sola instancia en el MVP).

### `TRUST_PROXY`

Define de dónde sale la IP del cliente:

- `false`: la IP de la conexión (desarrollo, o sin proxy delante).
- `1`…`10`: número exacto de proxies delante del backend. En Render, `1`.
- Lista de IP/CIDR: proxies conocidos.

`true` se rechaza al arrancar, porque confiaría en cualquier `X-Forwarded-For`
enviado por un cliente.

## Auditoría

`audit_logs` registra, sin contraseñas, hashes, tokens, cookies, claves ni correos:
alta del propietario, ingreso, salida, cambio y recuperación de contraseña,
invitaciones (envío, reenvío, fallo de entrega, aceptación, revocación) y cambios de
cuentas y accesos. `GET /cms/audit` (`audit.read`) lista con filtros y paginación.
No hay operaciones para editar ni borrar eventos.

## Variables de entorno nuevas (backend)

| Variable                      | Por defecto                | Producción                                 |
| ----------------------------- | -------------------------- | ------------------------------------------ |
| `CSRF_SECRET`                 | aleatorio por proceso      | obligatoria, 32-512 caracteres             |
| `PUBLIC_APP_URL`              | primer origen permitido    | obligatoria, `https`, en `ALLOWED_ORIGINS` |
| `AUTH_RATE_LIMIT_MAX`         | 5                          |                                            |
| `AUTH_RATE_LIMIT_WINDOW_MS`   | 900000                     |                                            |
| `AUTH_RATE_LIMIT_MAX_ENTRIES` | 10000                      |                                            |
| `MAIL_TRANSPORT`              | `file`                     | `resend` obligatorio                       |
| `MAIL_FROM`                   | remitente local de ejemplo | obligatoria con Resend                     |
| `MAIL_FILE_DIR`               | `.mail-outbox`             | no se usa                                  |
| `MAIL_TIMEOUT_MS`             | 10000                      |                                            |
| `RESEND_API_KEY`              | —                          | obligatoria con Resend (`re_…`)            |
| `TRUST_PROXY`                 | `false`                    | `1` en Render (ver arriba)                 |

## Pantallas del CMS

| Ruta                     | Para qué                                    | Sesión |
| ------------------------ | ------------------------------------------- | ------ |
| `/cms/ingresar`          | Iniciar sesión                              | No     |
| `/cms/recuperar`         | Pedir el enlace de recuperación             | No     |
| `/cms/recuperar/nueva`   | Crear la contraseña nueva desde el enlace   | No     |
| `/cms/invitacion`        | Aceptar la invitación y crear la contraseña | No     |
| `/cms`                   | Panel (estado de la API, cuenta y permisos) | Sí     |
| `/cms/cuenta/contrasena` | Cambiar la contraseña                       | Sí     |

Cerrar sesión es un botón en la cabecera del CMS. Sin sesión, cualquier ruta
protegida lleva a `/cms/ingresar?volver=…` (solo se vuelve a rutas de `/cms`).
Todo el CMS se renderiza en el navegador: el servidor SSR entrega la página base
vacía, con `no-store` y sin datos de sesión ni `TransferState`.

## Recorrido en navegador (manual)

`frontend/test-browser/cms-auth.browser.mjs` recorre en Chrome sin interfaz el
ingreso, el panel, una invitación, el cambio de contraseña, la recuperación y la
salida. No forma parte de `npm run verify` porque necesita servicios en marcha:

```bash
# 1. Base desechable de pruebas (nunca la de desarrollo real)
cd backend && npm run build
DATABASE_URL="$TEST_DATABASE_URL" npm run bootstrap:owner   # propietario sintético *@example.invalid
DATABASE_URL="$TEST_DATABASE_URL" MAIL_TRANSPORT=file MAIL_FILE_DIR=/tmp/buzon \
  node --env-file-if-exists=.env dist/src/main.js
# 2. Otra terminal
cd frontend && npm start
# 3. Otra terminal
cd frontend && MAIL_DIR=/tmp/buzon OWNER_EMAIL=… OWNER_PASSWORD=… \
  node test-browser/cms-auth.browser.mjs
```

Después, vacía la base de pruebas (`npm run test:integration` lo hace al empezar).

## Pendientes y decisiones abiertas

- **Limpieza de `sessions` y `access_tokens`.** Las filas vencidas se acumulan. Hace
  falta decidir una tarea periódica (fase posterior); no afecta la seguridad porque
  se comprueban vencimiento y revocación.
- **Resend** sin contratar: el adaptador está probado con un servidor simulado, no
  contra el servicio real.
- **Varias instancias**: el límite de intentos en memoria no se comparte. Si algún
  día hay más de una instancia, se revisará (sin Redis en el MVP).
- **Confirmaciones del pastor** (alcance de ADMIN, política de revisión) siguen
  pendientes. La implementación aplica el contrato v0.3 tal como está.
