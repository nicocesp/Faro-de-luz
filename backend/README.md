# Backend — API REST (NestJS + Fastify)

Monolito modular organizado por dominio. Las reglas de dependencia, las decisiones y
cómo añadir una funcionalidad están en [docs/arquitectura](../docs/arquitectura/README.md).

## Árbol

```
backend/
├── src/
│   ├── main.ts, app.module.ts   Arranque y raíz de composición (guards y filtro globales)
│   ├── bootstrap/               Creación de la app, prefijo /api/v1 y apagado ordenado
│   ├── cli/                     Comando local bootstrap:owner
│   ├── config/                  Esquema de variables de entorno y configuración inyectable
│   ├── common/                  Transversal, sin reglas de negocio
│   │   ├── errors/              ApiException, catálogo de códigos y filtro global
│   │   ├── http/                Validación, validadores e identificador de solicitud
│   │   ├── logging/             Adaptador de registro (pino)
│   │   ├── security/            Argon2id, secretos, límite de intentos, Origin, correo
│   │   └── temporal/            Fechas civiles (del paquete BD v0.3; aún sin consumidor)
│   ├── infrastructure/          Adaptadores externos
│   │   ├── mail/                Puerto MailSender, Resend, buzón local y plantillas
│   │   └── persistence/         PrismaClient único, ciclo de vida y tipos Db/Tx
│   └── modules/
│       ├── authorization/       AuthContext, decoradores, AccessPolicy, bloqueos,
│       │                        revalidación transaccional y permisos efectivos
│       ├── access-tokens/       Enlaces de un solo uso (invitación y recuperación)
│       ├── audit/               Escritura (AuditLog) y lectura GET /cms/audit
│       ├── auth/                Sesiones, CSRF, guards, login, contraseña,
│       │                        recuperación y aceptación de invitación
│       ├── users/               Colaboradores: consultas, invitaciones, accesos y
│       │                        alta del propietario
│       └── health/              GET /health
├── prisma/                      Schema, migración y seed (copias del paquete BD v0.3)
├── scripts/                     Seed y aprovisionamiento de la base de pruebas
├── test/                        e2e, contract/ (documentación) e integration/ (PostgreSQL)
└── test-smoke/                  Arranque compilado y CLI (tras el build)
```

`generated/` (cliente Prisma) y `dist/` no se versionan.

## Dónde va cada prueba

| Tipo                 | Ubicación                                | Comando                    |
| -------------------- | ---------------------------------------- | -------------------------- |
| Unitaria             | `*.spec.ts` junto al código que prueba   | `npm test`                 |
| E2E (sin base)       | `test/*.e2e-spec.ts`                     | `npm run test:e2e`         |
| Documentos (privada) | `test/contract/*.contract-spec.ts`       | `npm run test:contract`    |
| Integración          | `test/integration/*.integration-spec.ts` | `npm run test:integration` |
| Arranque compilado   | `test-smoke/*.test.mjs`                  | `npm run test:smoke`       |

`test/fixtures/` y `test/integration/support/integrity-cases.ts` contienen lo que las
pruebas públicas necesitan de los documentos internos (no se publican). `test/contract/` exige `docs/vigente/`, compara los
fixtures con los originales y forma parte de `npm run verify:private`.

Las pruebas de integración borran datos: solo usan la base desechable que crea
`npm run db:test:provision`.
