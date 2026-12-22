# Faro de Luz — Plataforma web

Plataforma web de la iglesia Faro de Luz (Circasia, Quindío, Colombia), desarrollada
por WARCES. Tiene dos partes:

- **Portal público**: inicio, información institucional, noticias, eventos, horarios
  de cultos, prédicas en YouTube, «Soy nuevo» y contacto.
- **CMS propio**: panel para que el equipo de la iglesia publique y apruebe contenido
  sin tocar código ni hacer nuevos despliegues.

> **Estado: Fase 04A — organización interna (en auditoría).** Fases 01, 02 y 03
> aprobadas. El CMS tiene ingreso, sesiones, CSRF, permisos efectivos,
> colaboradores por invitación, recuperación de acceso, auditoría y alta local del
> propietario. Todavía no hay módulos editoriales (ver [Pendiente](#pendiente)).

## Arquitectura

Monolito modular con un solo backend y una sola aplicación Angular, servidos bajo
el mismo origen:

```
Navegador ──► Angular (SSR para el portal, CSR para /cms)
                 │  /api/v1  (mismo origen: proxy en desarrollo y en producción)
                 ▼
              NestJS + Fastify ──► Prisma 7 (adaptador pg) ──► PostgreSQL 17
```

- Backend organizado como `Controller → Servicio de aplicación → Dominio → Persistencia`,
  con la complejidad ajustada a cada módulo.
- Seguridad prevista por DOC-15: sesiones opacas en cookie HttpOnly, token CSRF,
  validación de Origin y Argon2id. Sin JWT ni tokens en `localStorage`.
- Sin microservicios, colas, Redis ni multitenancy.

## Tecnologías y versiones

Las versiones están fijadas (sin `^` ni `~`) en cada `package.json` y en los lockfiles.

| Tecnología                                               | Versión                                             |
| -------------------------------------------------------- | --------------------------------------------------- |
| Node.js                                                  | 22.x (probado con 22.23.5; Angular exige ≥ 22.22.3) |
| npm                                                      | 10.9.x                                              |
| TypeScript                                               | 6.0.3                                               |
| NestJS (`common`, `core`, `platform-fastify`, `testing`) | 12.7.3                                              |
| Fastify                                                  | 5.12.10                                             |
| @nestjs/throttler                                        | 6.8.0                                               |
| @fastify/helmet                                          | 13.2.1                                              |
| zod (validación de configuración)                        | 4.6.7                                               |
| class-validator / class-transformer                      | 0.15.1 / 0.5.1                                      |
| Angular (`core`, `router`, `platform-server`…)           | 22.3.4                                              |
| Angular CLI / build / SSR                                | 22.3.2                                              |
| Express (servidor SSR)                                   | 5.3.0                                               |
| Vitest                                                   | 5.1.2                                               |
| ESLint / typescript-eslint / angular-eslint              | 10.17.0 / 8.76.0 / 22.8.0                           |
| Prettier                                                 | 3.10.3                                              |
| PostgreSQL (imagen Docker)                               | 17.12-alpine                                        |
| Prisma CLI / @prisma/client / @prisma/adapter-pg         | 7.10.1                                              |
| pg (node-postgres)                                       | 8.23.1                                              |
| yaml (lectura del contrato en pruebas de backend)        | 2.9.1                                               |
| argon2 (hash de contraseñas Argon2id)                    | 0.45.3                                              |
| @angular/forms (formularios del CMS)                     | 22.3.4                                              |

> **Documentos internos.** El repositorio público no incluye los documentos de la
> iglesia (`docs/vigente/`, `docs/historico/`, `docs/auditorias/` y `docs/README.md`):
> se conservan solo en la carpeta de trabajo, fuera de Git, y las referencias a esas
> rutas no resuelven en el clon público. La validación pública no los necesita; ver
> [Dos niveles de validación](#dos-niveles-de-validación).

## Estructura del repositorio

```
faro-de-luz/
├── backend/            API NestJS + Fastify (ver backend/README.md)
├── frontend/           Angular: portal SSR y CMS CSR (ver frontend/README.md)
├── docs/
│   ├── arquitectura/   Reglas de dependencia, convenciones y decisiones
│   ├── operacion/      Persistencia, autenticación y propietario inicial
│   ├── auditorias/     Informes de auditoría por fase (fuera de Git)
│   ├── vigente/        Documentos de referencia aprobados (no se editan)
│   └── historico/      Versiones anteriores, no usar para implementar
├── scripts/            Comprobación de puertos y de Compose, y validación completa
├── entregables/        ZIP, bundles, SHA256SUMS y evidencias por fase (fuera de Git)
├── .github/            Integración continua
├── docker-compose.yml  PostgreSQL 17 para desarrollo
└── .env.example        Variables de Docker Compose
```

Detalle de la persistencia: [docs/operacion/persistencia.md](docs/operacion/persistencia.md).

### Módulos previstos del backend

Siguiendo DOC-15, el backend crecerá por agrupaciones funcionales, no una tabla por
módulo.

| Módulo                           | Alcance                                                                        | Fase        |
| -------------------------------- | ------------------------------------------------------------------------------ | ----------- |
| `health`                         | Estado mínimo del servicio                                                     | 01 ✔        |
| `auth`, `users`, `authorization` | Sesión, colaboradores, roles OWNER/ADMIN/EDITOR, 27 permisos y 45 asignaciones | 03 ✔        |
| `content`                        | Núcleo editorial `/cms/content`: noticias, eventos, prédicas, páginas, tema    | posteriores |
| `services`                       | Cultos habituales, especiales y excepciones                                    | posteriores |
| `media`                          | Biblioteca de imágenes y almacenamiento                                        | posteriores |
| `youtube`                        | Canales oficiales y comprobación oEmbed                                        | posteriores |
| `audit`                          | Registro de auditoría (lectura `GET /cms/audit`)                               | 03 ✔        |
| `public`                         | Lectura pública para el portal                                                 | posteriores |

## Requisitos

- Node.js 22 (≥ 22.22.3) y npm 10.
- Docker con Docker Compose v2 (solo para PostgreSQL).
- Git.

## Variables de entorno

Cada parte tiene su `.env.example`. Copia el archivo a `.env` en la misma carpeta y
cambia los valores. Los `.env` están excluidos de Git.

| Archivo                          | Variables                                                                                                                                                                                                                                                                                                                  | Para qué                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `.env.example` (raíz)            | `POSTGRES_USER`, `POSTGRES_PASSWORD` (obligatoria), `POSTGRES_DB`, `POSTGRES_PORT` (5433)                                                                                                                                                                                                                                  | Docker Compose                     |
| `backend/.env.example`           | `NODE_ENV`, `HOST`, `PORT`, `LOG_LEVEL`, `ALLOWED_ORIGINS` (obligatoria), `TRUST_PROXY`, `BODY_LIMIT_BYTES`, `REQUEST_TIMEOUT_MS`, `RATE_LIMIT_TTL_MS`, `RATE_LIMIT_MAX`, `DATABASE_URL` (obligatoria), `DATABASE_POOL_MAX`, `TEST_DATABASE_URL` (solo pruebas de integración)                                             | API                                |
| `backend/.env.example` (Fase 03) | `CSRF_SECRET`, `PUBLIC_APP_URL`, `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`, `AUTH_RATE_LIMIT_MAX_ENTRIES`, `MAIL_TRANSPORT`, `MAIL_FROM`, `MAIL_FILE_DIR`, `MAIL_TIMEOUT_MS`, `RESEND_API_KEY`. Detalle en [docs/operacion/autenticacion.md](docs/operacion/autenticacion.md#variables-de-entorno-nuevas-backend) | Sesiones, CSRF, correo y límites   |
| `frontend/.env.example`          | `HOST`, `PORT`, `NG_ALLOWED_HOSTS`, `BACKEND_URL`                                                                                                                                                                                                                                                                          | Servidor SSR y proxy de desarrollo |

Cómo se cargan:

- **Backend.** `npm run start:dev`, `npm start` y `npm run start:prod` cargan
  `backend/.env` si existe (`node --env-file-if-exists=.env`). Las variables ya
  exportadas en el entorno tienen prioridad sobre el archivo. En el hosting no hace
  falta `.env`: basta con definir las variables en el servicio.
- **Servidor SSR.** `npm run serve:ssr` carga `frontend/.env` de la misma forma.
- **`ng serve`** no lee `.env`. Si necesitas otro backend, exporta `BACKEND_URL` antes
  de ejecutarlo.
- **Docker Compose** lee el `.env` de la raíz.

`DATABASE_URL` debe usar el mismo usuario y contraseña que `POSTGRES_USER` y
`POSTGRES_PASSWORD` del `.env` de la raíz. Prisma CLI (`npm run db:*`) también lee
`backend/.env`.

El backend valida sus variables al arrancar, sin excepciones. Si falta alguna o es
incorrecta, se detiene con código 1 y un mensaje que nombra la variable (nunca su
valor). En producción solo acepta orígenes `https` y exige `CSRF_SECRET`,
`PUBLIC_APP_URL` (https) y `MAIL_TRANSPORT=resend`. `TRUST_PROXY=true` se rechaza:
usa `false`, un número de proxies (1 en Render) o una lista de IP/CIDR.

## Puesta en marcha

Desde la raíz del repositorio, en tres terminales:

```bash
# Terminal 1 — comprobar puertos (3000, 4200, 5433) y arrancar PostgreSQL
node scripts/check-ports.mjs
cp .env.example .env            # y cambia POSTGRES_PASSWORD
node scripts/check-compose.mjs  # otra copia no está usando este proyecto de Docker
docker compose up -d --wait     # espera a que el healthcheck esté en "healthy"

# Terminal 2 — base de datos y backend en http://localhost:3000/api/v1/health
cd backend
cp .env.example .env            # misma contraseña que POSTGRES_PASSWORD
npm ci                          # también genera el cliente Prisma
npm run db:migrate              # migración inicial (solo la primera vez)
npm run db:seed                 # roles y permisos; se puede repetir
npm run db:test:provision       # rol y base desechables de pruebas (para test:integration)
npm run build && npm run bootstrap:owner   # una sola vez: propietario inicial (interactivo)
npm run start:dev

# Terminal 3 — frontend en http://localhost:4200
cd frontend
npm ci
npm start
```

En Windows (cmd o PowerShell), usa `copy` en lugar de `cp`.

- `http://localhost:4200/` — portal, renderizado en el servidor.
- `http://localhost:4200/cms` — CMS, renderizado en el navegador. Pide iniciar
  sesión; con sesión muestra el estado de la API, la cuenta y sus permisos.
- En desarrollo los correos (invitación, recuperación) se guardan como JSON en
  `backend/.mail-outbox/` (`MAIL_TRANSPORT=file`); no se envía nada.

Alta del propietario inicial: [docs/operacion/propietario-inicial.md](docs/operacion/propietario-inicial.md).

El servidor nunca migra ni ejecuta el seed por sí mismo. Para borrar los datos
locales: `docker compose down -v` (después repite `db:migrate` y `db:seed`).
`down -v` borra el volumen del proyecto activo: comprueba antes cuál es con
`docker compose config --volumes` y `node scripts/check-compose.mjs`.

### Dos copias del repositorio en la misma máquina

El contenedor, el volumen y la red se nombran según el proyecto de Compose
(`faro-de-luz` si no se indica otro). La segunda copia debe definir, antes de su
primer `docker compose up`:

```bash
# .env de la raíz de la segunda copia
COMPOSE_PROJECT_NAME=faro-de-luz-copia
POSTGRES_PORT=5434
# backend/.env de la segunda copia: el puerto 5434 en DATABASE_URL y TEST_DATABASE_URL,
# y otro PORT si ambos backends van a correr a la vez.
```

Quedan así `faro-de-luz-copia-postgres-data` y la red `faro-de-luz-copia`. Si no lo hace, las
dos copias comparten datos; `scripts/check-compose.mjs` lo detecta mientras exista
el contenedor de la otra copia (también detenido), pero no después de un
`docker compose down`.

**Datos existentes.** La copia principal no necesita cambiar nada: con el nombre
por defecto el contenedor, el volumen (`faro-de-luz-postgres-data`) y la red
(`faro-de-luz`) se llaman igual que antes. Nada se borra automáticamente.

## Pruebas y validación

| Comando                                  | Dónde    | Qué hace                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm test`                               | backend  | Pruebas unitarias (Vitest)                                                                                                                                                                                                                                                                                                                 |
| `npm run test:e2e`                       | backend  | Pruebas e2e sobre la app real con Fastify `inject`, incluida la matriz de rutas frente al extracto del contrato (16 operaciones de la Fase 03 + `/health`)                                                                                                                                                                                 |
| `npm run test:contract`                  | backend  | **Privada.** Coherencia de los documentos originales (cifras, seed y contrato de la Fase 01) y fidelidad de `test/fixtures/` a ellos                                                                                                                                                                                                       |
| `npm run test:integration:private`       | backend  | **Privada.** Ejecuta `tests/integrity.sql` original sobre PostgreSQL. Falla si faltan los documentos                                                                                                                                                                                                                                       |
| `npm run test:smoke`                     | backend  | Arranque compilado con y sin `.env`, y `bootstrap:owner` sin terminal (tras el build)                                                                                                                                                                                                                                                      |
| `npm run test:integration`               | backend  | PostgreSQL real (`TEST_DATABASE_URL`): migración, catálogo físico, seed, integridad, transacciones, ciclo de vida, fechas y aislamiento; autenticación, sesiones, CSRF, colaboradores, invitaciones, recuperación, auditoría, concurrencia, alta del propietario y HTTPS local. Requiere `docker compose up` y `npm run db:test:provision` |
| `npm test`                               | frontend | Pruebas unitarias (Vitest vía Angular CLI)                                                                                                                                                                                                                                                                                                 |
| `npm run test:http`                      | frontend | Pruebas HTTP del servidor SSR compilado: SSR, CSR, 404, Cache-Control y que el CMS no lleve datos privados (tras el build)                                                                                                                                                                                                                 |
| `node test-browser/cms-auth.browser.mjs` | frontend | Recorrido manual en Chrome sin interfaz (ver [autenticacion.md](docs/operacion/autenticacion.md#recorrido-en-navegador-manual))                                                                                                                                                                                                            |
| `npm run lint`                           | ambos    | ESLint                                                                                                                                                                                                                                                                                                                                     |
| `npm run typecheck`                      | ambos    | Comprobación de tipos de TypeScript                                                                                                                                                                                                                                                                                                        |
| `npm run format:check`                   | ambos    | Prettier                                                                                                                                                                                                                                                                                                                                   |
| `npm run verify`                         | ambos    | Formato, lint, tipos, pruebas, build y pruebas posteriores al build (sin los documentos originales)                                                                                                                                                                                                                                        |
| `node scripts/verify.mjs`                | raíz     | Validación pública completa: backend, integración con PostgreSQL, frontend y validación de Docker Compose                                                                                                                                                                                                                                  |
| `node scripts/verify.mjs --private`      | raíz     | Lo anterior más `test:contract`. Falla si faltan los documentos originales                                                                                                                                                                                                                                                                 |

### Dos niveles de validación

- **Pública** (`node scripts/verify.mjs`, y la CI de GitHub): backend y frontend
  completos, sin documentos internos. Las expectativas que proceden de ellos están en
  `backend/test/fixtures/` (extracto del contrato, catálogo físico y permisos) y en
  `backend/test/integration/support/integrity-cases.ts` (restricciones esperadas).
- **Privada** (`node scripts/verify.mjs --private`): añade las comprobaciones
  documentales, la comparación de lo anterior con los originales y las pruebas SQL
  de integridad originales. Requiere `docs/vigente/` completo.

Las expectativas se derivan de los originales, nunca del código evaluado. Si cambia
un original, la validación privada falla hasta actualizarlas.

## Compilación

```bash
# Backend: dist/src/main.js, con backend/.env (o las variables exportadas)
cd backend
npm run build
npm run start:prod

# Frontend: dist/frontend/{browser,server}, con frontend/.env si existe
cd frontend
npm run build
npm run serve:ssr       # http://127.0.0.1:4000
```

Caché del servidor SSR (`frontend/src/static-cache-policy.ts`):

| Respuesta                                                                         | Cache-Control                         |
| --------------------------------------------------------------------------------- | ------------------------------------- |
| HTML del portal (SSR), del CMS (CSR) y `index.csr.html`                           | `no-store`                            |
| Bundles con hash de Angular (`main-*.js`, `chunk-*.js`, `styles-*.css`, `media/`) | `public, max-age=31536000, immutable` |
| Otros archivos de `public/` (por ejemplo, `favicon.ico`)                          | `no-cache` (se revalidan con ETag)    |

> **Observación R01 (abierta).** Hoy cualquier archivo bajo `media/` recibe caché de un
> año aunque no tenga hash. No hay archivos así todavía; debe corregirse antes de
> añadir fotografías, recursos sin hash o la identidad visual definitiva.

## Convenciones de desarrollo

- **Ramas**: `main` (estable), `develop` (integración), `feature/<descripción>`.
  Se integra en `develop` mediante pull request con la CI en verde.
- **Commits**: [Conventional Commits](https://www.conventionalcommits.org/es/) en
  español (`feat:`, `fix:`, `chore:`, `docs:`, `test:`).
- **Código**: TypeScript estricto, sin `any`, ESLint y Prettier sin errores.
  EditorConfig define codificación UTF-8, LF y sangría de 2 espacios.
- **API**: el contrato `docs/vigente/05_api/Faro_de_Luz_OpenAPI_v0.3.yaml` es la fuente
  de verdad, junto con la Adenda de coherencia v0.3, que prevalece. Errores con
  el formato `{status, code, message, requestId, fieldErrors?}` y códigos del
  catálogo de DOC-15 §7.
- **Diseño**: aplicar SOLID y patrones solo cuando resuelven un problema real; no
  crear módulos, interfaces ni endpoints vacíos por adelantado.
- **Secretos**: nunca en el repositorio; la CI ejecuta gitleaks.

## Qué hay implementado (Fases 01, 02 y 03)

**Backend**

- NestJS 12 sobre Fastify 5 con prefijo `/api/v1`.
- `GET /api/v1/health` → `{"status":"ok"}` con `Cache-Control: no-store`, sin
  datos de base de datos ni de infraestructura (como pide el contrato). Durante el
  apagado responde 503.
- Configuración validada al arrancar (zod) e inyectable.
- Errores centralizados con el formato del contrato; nunca expone trazas.
- `ValidationPipe` global: lista blanca y rechazo de propiedades desconocidas.
- Registro JSON estructurado (pino) con `requestId` en cada línea, propagado en la
  cabecera `X-Request-Id`; cookies y cabeceras sensibles ocultas.
- Política HTTP inicial: Helmet, sin CORS, Origin exacto obligatorio en mutaciones
  (`403 CSRF_INVALID`), solo JSON (`415` para otros tipos), límite de cuerpo
  (`413`), tiempo máximo de solicitud y límite de solicitudes por IP (`429` con
  `Retry-After`).
- Apagado ordenado con SIGTERM y SIGINT.
- Persistencia (Fase 02): Prisma 7.10.1 con el adaptador oficial de PostgreSQL, un
  único `PrismaClient` inyectable con pool acotado y cerrado al apagar, migración
  inicial y seed v0.4 del paquete BD v0.3 sin cambios, utilidad de fechas civiles y
  pruebas de integración sobre PostgreSQL real.
- Autenticación y accesos (Fase 03): 16 operaciones del contrato (8 `/auth`, 7
  `/cms/users` y `/cms/permissions`, 1 `/cms/audit`). Sesión opaca en cookie
  `__Host-faro_session` de 8 horas (solo su SHA-256 en la base), CSRF ligado a la
  sesión, Argon2id, permisos efectivos (rol + ALLOW − DENY) con reglas de
  delegación para ADMIN, invitaciones de 48 h, recuperación de 30 min con respuesta
  neutra, límite de intentos en memoria, correo por Resend (sin contratar) o buzón
  local, y auditoría sin secretos. Ver [docs/operacion/autenticacion.md](docs/operacion/autenticacion.md).
- `npm run bootstrap:owner`: alta local, única y transaccional del propietario.

**Frontend**

- Angular 22 con componentes standalone, TypeScript estricto y plantillas estrictas.
- Portal con SSR por solicitud (sin prerender ni caché del HTML).
- CMS con CSR y carga diferida.
- Cliente HTTP que consulta `/api/v1/health`.
- CMS (Fase 03): iniciar sesión, recuperar acceso, crear contraseña desde el enlace,
  aceptar invitación, cambiar contraseña y cerrar sesión, con rutas protegidas.
  Sesión y token CSRF solo en memoria. No es el diseño definitivo del CMS.

## Pendiente

- **Confirmaciones del pastor**: alcance de ADMIN, canales reales de YouTube y
  política de revisión (ver `docs/README.md`).
- **Auditoría de la Fase 04A** por Codex. No se inicia la Fase 04B sin aprobación.
- **Pantallas de gestión de colaboradores y de auditoría** en el CMS (la API ya
  existe; las pantallas llegan con el diseño del CMS).
- **Limpieza periódica** de sesiones y tokens vencidos.
- **Resend**: contratación y clave real (fuera del repositorio).
- **Observación R01** de la Fase 01 (caché de `media/` sin hash).
- **Fases posteriores**: contenido editorial, cultos, multimedia, YouTube,
  portal real, diseño visual, Swagger generado desde NestJS y
  comparación con el contrato, despliegue en Render.
