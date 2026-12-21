# Propietario inicial (OWNER): `npm run bootstrap:owner` (Fase 03)

El primer propietario no puede llegar por invitación, porque una invitación exige
un emisor (CHECK `access_tokens_issuer_ck`) y todavía no hay nadie. Tampoco existe
un endpoint HTTP de alta. Se crea **una sola vez** con un comando local del backend,
ejecutado por WARCES en la consola del servidor o en su equipo contra la base
correcta.

> No se ha creado la cuenta real del pastor. El correo y la identidad de la persona
> que será OWNER, así como el alcance de los roles, siguen pendientes de
> confirmación del pastor. Las pruebas usan solo cuentas sintéticas
> (`*@example.invalid`) en la base desechable `*_test`.

## Precondiciones (el comando las comprueba)

1. Migración `20261217000100_init` aplicada (`npm run db:migrate`).
2. Seed v0.4 aplicado: 3 roles, 27 permisos y 45 asignaciones (`npm run db:seed`).
3. No existe ningún usuario con rol OWNER.
4. No existe una cuenta con ese correo.
5. Terminal interactiva: la contraseña nunca se acepta por tubería, argumento,
   variable de entorno ni archivo.

## Uso

```bash
cd backend
npm run build              # el comando usa el código compilado
npm run bootstrap:owner    # lee backend/.env (DATABASE_URL) si existe
```

El comando pide, en este orden:

1. **Nombre visible** (1 a 120 caracteres).
2. **Correo**. Se normaliza (minúsculas, sin espacios alrededor).
3. **Contraseña**, sin mostrarla en pantalla, de 12 a 128 caracteres. No se recorta
   ni se transforma.
4. **Repetición** de la contraseña.

Después calcula el hash con Argon2id y, **en una sola transacción**:

- bloquea la fila del rol OWNER (`SELECT … FOR UPDATE`), así que dos ejecuciones
  simultáneas producen exactamente un propietario;
- vuelve a comprobar las precondiciones 1 a 4;
- crea el usuario OWNER `ACTIVE` con ese hash;
- crea las identidades institucionales `PROFILE`, `THEME` y las páginas `home`,
  `church` y `new`, cada una con su borrador vacío y su extensión (API-T28). No se
  crea página `contact` (Contacto usa el perfil, Adenda v0.3) ni se inventa contenido;
- registra el evento de auditoría `SYSTEM` `owner.bootstrap`, sin datos sensibles.

Si algo falla, no queda ningún cambio.

## Resultado

| Código | Significado                                                                |
| ------ | -------------------------------------------------------------------------- |
| 0      | Propietario creado. Imprime solo su id.                                    |
| 1      | No se creó nada: datos inválidos, precondición incumplida o error de base. |
| 2      | No se creó nada: ya existe un propietario.                                 |

Nunca imprime la contraseña ni el hash, ni los escribe en registros.

## Windows

Funciona en PowerShell y en `cmd`, que son terminales interactivas. En Git Bash
(mintty) Node puede no detectar una terminal y el comando se negará: usa
`winpty npm run bootstrap:owner` o PowerShell. **No se ha probado en Windows**
(BLOCKED en el informe de la Fase 03: no hay equipo Windows en el entorno de
desarrollo).

## Después del alta

1. Ingresa en `/cms/ingresar` con ese correo y contraseña.
2. Invita al resto del equipo desde la API (`POST /cms/users/invitations`). Las
   pantallas de gestión de colaboradores llegan en una fase posterior.
3. Si el propietario pierde la contraseña, usa «¿Olvidaste tu contraseña?». La
   recuperación necesita el correo configurado (Resend en producción).

## Qué impone la base y qué el servicio

| Regla                                            | Dónde se garantiza                                        |
| ------------------------------------------------ | --------------------------------------------------------- |
| Una cuenta `ACTIVE` necesita `password_hash`     | CHECK `users_active_password_ck`                          |
| Email normalizado y único                        | CHECK + índice único `users_email_key`                    |
| Una `INVITATION` necesita un emisor              | CHECK `access_tokens_issuer_ck`                           |
| Auditoría `SYSTEM` sin actor; `USER` con actor   | CHECK `audit_logs_actor_ck`                               |
| Un solo alta de propietario, también en paralelo | Comando: bloqueo de la fila del rol OWNER                 |
| Conservar un propietario activo                  | Servicio: ninguna operación de la API modifica a un OWNER |

Detalle de sesiones, permisos e invitaciones: [autenticacion.md](autenticacion.md).
