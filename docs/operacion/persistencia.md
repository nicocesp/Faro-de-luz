# Persistencia — PostgreSQL 17 y Prisma 7.10.1 (Fase 02)

Fuente única: `docs/vigente/03_datos/paquete-bd-v0.3/` (MER físico v0.3, diccionario
v0.4, seed v0.4). Los archivos operativos de `backend/prisma/` son **copias exactas**
de ese paquete; `npm run test:contract` compara sus SHA-256 y falla si alguien los
modifica.

| Archivo operativo                                             | Original en el paquete               |
| ------------------------------------------------------------- | ------------------------------------ |
| `backend/prisma/schema.prisma`                                | `prisma/schema.prisma`               |
| `backend/prisma/migrations/20261217000100_init/migration.sql` | ídem                                 |
| `backend/prisma/migrations/migration_lock.toml`               | ídem                                 |
| `backend/prisma/seed.sql`                                     | `prisma/seed.sql`                    |
| `backend/src/common/temporal/civil-time.ts`                   | `src/common/temporal/civil-time.ts`¹ |

¹ Solo se aplicó el formato Prettier del repositorio; la lógica es idéntica. Sus seis
pruebas originales están en `civil-time.spec.ts`.

`backend/prisma.config.ts` no es copia: carga `backend/.env` igual que el resto de
scripts (sin `dotenv`) y lee `DATABASE_URL` con `process.env` para que
`prisma generate` funcione sin base de datos (CI, `npm ci`).

## Arquitectura en el backend

```
backend/
├── prisma.config.ts                   Configuración de Prisma CLI (schema, migraciones, seed)
├── prisma/                            Copias exactas del paquete BD v0.3
├── generated/prisma/                  Cliente generado (npm ci / db:generate); no se versiona
├── scripts/db-seed.mjs                Ejecuta seed.sql tal cual, en una transacción
└── src/
    ├── config/                        DATABASE_URL y DATABASE_POOL_MAX validadas (zod)
    ├── common/temporal/civil-time.ts  Fechas civiles (date) y horas (time) sin zona del proceso
    └── infrastructure/persistence/
        ├── prisma-client.factory.ts   Construye PrismaClient con el adaptador PrismaPg
        ├── prisma-lifecycle.ts        Cierra el pool al apagar Nest
        └── persistence.module.ts      Exporta un único PrismaClient inyectable
```

- **Un cliente por aplicación.** `PersistenceModule` registra `PrismaClient` como
  provider (alcance singleton de Nest). Los módulos de negocio importan
  `PersistenceModule` e inyectan `@Inject(PrismaClient)`. No hay `GenericRepository`
  ni envoltorios de los métodos CRUD de Prisma.
- **Pool acotado.** node-postgres con `max = DATABASE_POOL_MAX` (5 por defecto, 1-20),
  `connectionTimeoutMillis` 5 s, `idleTimeoutMillis` 30 s y
  `application_name = faro-de-luz-backend` (visible en `pg_stat_activity`).
- **Conexión diferida.** Crear la aplicación no conecta; la primera consulta abre el
  pool. `GET /api/v1/health` conserva su contrato v0.3 (`{"status":"ok"}`) y no
  consulta la base. La disponibilidad de PostgreSQL se verifica con las pruebas de
  integración, no con un endpoint nuevo.
- **Cierre.** `app.close()` (que el apagado ordenado llama con SIGTERM/SIGINT) ejecuta
  `PrismaLifecycle.onApplicationShutdown()` → `$disconnect()`, que cierra el pool.
- **Transacciones.** Cuando una operación futura necesite atomicidad (publicar,
  aprobar, consumir un token), usará `prisma.$transaction(...)`. No hay una capa
  genérica de unidad de trabajo.
- **Nada automático al arrancar.** El servidor nunca ejecuta migraciones ni seeds.

## Comandos (desde `backend/`)

| Comando                     | Qué hace                                                                      |
| --------------------------- | ----------------------------------------------------------------------------- |
| `npm run db:generate`       | Genera el cliente en `generated/prisma` (también en `npm ci`, `postinstall`)  |
| `npm run db:validate`       | Valida `schema.prisma`                                                        |
| `npm run db:migrate`        | `prisma migrate deploy`: aplica las migraciones pendientes                    |
| `npm run db:status`         | `prisma migrate status`                                                       |
| `npm run db:drift`          | `prisma migrate diff` entre la base y `schema.prisma`; sale con 2 si difieren |
| `npm run db:seed`           | Seed v0.4 (3 roles, 27 permisos, 45 asignaciones); idempotente                |
| `npm run db:test:provision` | Crea (una vez) el rol y la base desechables de `TEST_DATABASE_URL`            |
| `npm run test:integration`  | Pruebas sobre PostgreSQL real en `TEST_DATABASE_URL`                          |

No se usa `prisma db push` ni `prisma migrate dev` para la migración inicial: omitirían
o regenerarían el SQL y se perderían las 42 restricciones CHECK. No ejecutar
`prisma migrate reset` salvo en una base desechable autorizada.

## Restricciones que Prisma no representa

`schema.prisma` describe tablas, columnas, tipos, PK, FK con sus acciones, índices
únicos y adicionales, y el índice único parcial de `access_tokens` (vista previa
`partialIndexes`). Lo que solo existe en `migration.sql`:

- **42 restricciones CHECK** (formato de email, hash hexadecimal de 64, coherencia de
  estado editorial y de aprobación, claves de página `home/church/new`, rangos de
  horas y fechas, JSON Tiptap con `type = doc`, etc.).
- `prisma migrate diff` no compara CHECK. Por eso las pruebas de integración también
  comparan la base real con `MER_fisico_catalogo.md` y con `migration.sql`.

## Qué garantiza la base y qué queda para los servicios

PostgreSQL garantiza las claves, las acciones referenciales (12 CASCADE de extensiones
e hijos de `content_editions`, 20 RESTRICT), la unicidad (una edición publicada y un
borrador por contenido) y los 42 CHECK. **No** garantiza, y queda para los servicios
NestJS de su fase (tabla «Fronteras» del README del paquete):

- conservar un propietario activo y proteger al OWNER de cuentas delegadas;
- permisos efectivos (rol + ALLOW − DENY) y reglas de delegación de ADMIN;
- exactamente una extensión compatible por edición y publicación atómica;
- consumo atómico de tokens y revocación de los anteriores;
- validación de imágenes, `alt`, canal de YouTube por oEmbed, agenda de cultos.

Las pruebas de integración marcan explícitamente como **pendiente** el caso del
último propietario activo, que la base acepta.

## Bases de desarrollo y de pruebas

| Variable            | Base (Docker Compose) | Rol           | Uso                                                       |
| ------------------- | --------------------- | ------------- | --------------------------------------------------------- |
| `DATABASE_URL`      | `faro_dev`            | `faro`        | Aplicación, `db:migrate`, `db:seed`, `db:test:provision`  |
| `TEST_DATABASE_URL` | `faro_test`           | `faro_tester` | Solo `test:integration`; las pruebas **vacían** esta base |

Las pruebas de integración ejecutan `DROP SCHEMA public CASCADE`. Protección por capas (F02-H01):

1. **Formato estricto** (`backend/scripts/test-database-target.mjs`):
   `postgresql://usuario:clave@localhost|127.0.0.1|[::1]:PUERTO/base_test`, con puerto
   explícito y sin parámetros (`?host=`, `?port=`, `?options=`…), fragmentos, sockets ni
   rutas. `pg-connection-string` debe interpretar exactamente lo mismo.
2. **Distinta de desarrollo**: nombre de base distinto del efectivo de `DATABASE_URL`
   (interpretada como lo haría node-postgres, sin fiarse de `localhost` frente a
   `127.0.0.1`) y usuario distinto. `NODE_ENV=production` se rechaza.
3. **Credenciales exclusivas**: `npm run db:test:provision` crea `faro_tester` sin
   superusuario, CREATEDB ni CREATEROLE, como propietario de `faro_test`, marca la base
   como desechable con un comentario y quita `CONNECT` a `PUBLIC` sobre `faro_dev` (su
   propio usuario lo conserva). El rol de pruebas no puede conectarse a la base de
   desarrollo (probado). Nunca toma una base existente sin la marca.
4. **Destino efectivo antes de borrar**: ya conectado, se comprueba que
   `current_database()` y `current_user` son los validados, que la base tiene la marca y
   que el rol no es superusuario. Si algo no coincide, no se modifica nada.
5. **Mismo destino para todos**: node-postgres recibe los campos sueltos validados (no
   una cadena) y Prisma CLI la url canónica reconstruida, sin variables `PG*`.

Una prueba crea una base desechable `faro_centinela_test` con una tabla centinela, lanza
contra ella los escenarios rechazados (alias, `?host=`, `?port=`, puerto omitido, URL mal
formada, producción y una URL correcta hacia una base no aprovisionada) y comprueba que
la tabla sigue intacta y que no se ejecutó ninguna migración.

## Seguridad

- Ninguna credencial real en Git: `.env` excluidos, `.env.example` con marcadores.
- Los mensajes de validación nombran la variable, nunca su valor. Los errores de
  conexión de Prisma no incluyen la contraseña (probado), aunque sí el usuario y el
  host.
- El seed no crea cuentas, contraseñas, canales ni contenidos, y se niega a ejecutarse
  con `NODE_ENV=production` (el alta productiva requiere autorización).
- El usuario de Docker Compose es superusuario del contenedor local. En producción
  conviene separar un rol de migración y un rol de ejecución con menos privilegios
  (recomendación del paquete; no se crea automáticamente).
