# Propietario inicial (OWNER) — preparación (Fase 02)

> En la Fase 02 **no se crea ninguna cuenta**. El seed institucional y la creación
> de cuentas están separados: `npm run db:seed` solo inserta roles, permisos y
> asignaciones. El comando de alta se implementará y probará en la Fase 03 junto con
> Argon2id, sesiones e inicio de sesión.

## Precondiciones

1. Migración `20261217000100_init` aplicada y `npm run db:status` al día.
2. Seed v0.4 aplicado: 3 roles, 27 permisos, 45 asignaciones.
3. Confirmación del pastor sobre roles y capacidades (pendiente) y del correo e
   identidad de la persona que será OWNER.
4. No existe ningún usuario con rol OWNER (el comando debe negarse si existe).
5. Acceso local o por consola del servidor: no habrá endpoint público de alta
   (DOC-15 v0.3: «Bootstrap inicial local y seguro», «No alta pública de usuarios,
   contraseña seed…»).

## Qué impone ya la base de datos (probado en `persistence.integration-spec.ts`)

| Regla                                                | Garantía en PostgreSQL                 |
| ---------------------------------------------------- | -------------------------------------- |
| Una cuenta `ACTIVE` necesita `password_hash`         | CHECK `users_active_password_ck`       |
| Email normalizado (minúsculas, sin espacios) y único | CHECK + índice único `users_email_key` |
| Una `INVITATION` necesita un emisor (`issued_by`)    | CHECK `access_tokens_issuer_ck`        |
| Auditoría `SYSTEM` sin actor; `USER` con actor       | CHECK `audit_logs_actor_ck`            |
| No se borra un rol en uso ni un usuario con autoría  | FK `RESTRICT`                          |
| **Conservar un propietario activo**                  | **No**: regla de servicio (Fase 03)    |

Consecuencia: el primer OWNER **no puede** darse de alta mediante una invitación,
porque no hay emisor previo. El alta tiene que fijar la contraseña directamente.

## Mecanismo propuesto para la Fase 03

Comando local del backend (por ejemplo `npm run bootstrap:owner`), ejecutado por
WARCES en el servidor:

1. Comprueba las precondiciones 1, 2 y 4 dentro de una transacción.
2. Pide el correo y el nombre visible; normaliza el correo.
3. Pide la contraseña de forma interactiva y oculta (nunca por argumento, variable de
   entorno ni archivo) y la confirma; aplica la política de contraseñas de la Fase 03.
4. Calcula el hash con Argon2id.
5. En una sola transacción: crea el usuario OWNER `ACTIVE` con ese hash, crea las
   identidades `PROFILE`, `THEME` y las páginas `home`, `church` y `new` con su
   borrador (DOC-15 v0.3, API-T28), y registra un evento de auditoría `SYSTEM`
   (`bootstrap.owner`) sin datos sensibles.
6. No imprime la contraseña ni el hash; termina con código distinto de 0 si algo falla
   (sin cambios parciales).

Alternativa descartada por ahora: OWNER `INVITED` + token de recuperación. Mezcla la
semántica de recuperación con el alta y obliga a transmitir un enlace.

Las pruebas usan solo usuarios sintéticos (`*@example.invalid`) en la base `*_test`,
dentro de transacciones que se revierten.
