# Arquitectura interna

Describe el código tal como está. Los árboles de carpetas están en
[backend/README.md](../../backend/README.md) y [frontend/README.md](../../frontend/README.md).

## Reglas de dependencia

Las verifica `npm run lint` (regla `no-restricted-imports` de ESLint).

**Backend**

```
common, config  ◄── infrastructure ◄── modules
authorization, access-tokens, audit  ◄── auth, users
```

| Capa o módulo                      | No puede importar                           |
| ---------------------------------- | ------------------------------------------- |
| `common/`, `config/`               | `modules/`, `infrastructure/`, `bootstrap/` |
| `infrastructure/`                  | `modules/`, `bootstrap/`, `cli/`            |
| `authorization`                    | `auth`, `users`, `audit`, `access-tokens`   |
| `access-tokens`, `audit`, `health` | `auth`, `users`                             |
| `users`                            | `auth`                                      |

`app.module.ts`, `bootstrap/` y `cli/` son la raíz de composición: pueden importar
cualquier módulo.

**Frontend**

| Carpeta            | No puede importar                  |
| ------------------ | ---------------------------------- |
| `core/`            | `features/`, `layouts/`, `shared/` |
| `shared/`          | `core/`, `features/`, `layouts/`   |
| `layouts/`         | `features/`                        |
| `features/public/` | `features/cms/`                    |
| `features/cms/`    | `features/public/`                 |

## Nombres

- Archivos en `kebab-case` y en inglés; textos y comentarios en español.
- Backend: `x.controller.ts`, `x.service.ts`, `x.module.ts`, `x.dto.ts`,
  `x.errors.ts`, `x-repository.ts`, `x-policy.ts`.
- Los imports relativos del backend terminan en `.js` (ESM).

## Cómo añadir una funcionalidad

Ejemplo ilustrativo (todavía no existe): cultos habituales.

1. Backend: `modules/services/` con `services.module.ts`, `services.controller.ts`
   (solo traduce HTTP), `services.dto.ts`, y `services.service.ts` (casos de uso).
2. Permisos: `@RequirePermissions(...)` en el controlador. Si la operación cambia
   datos según quién la pide, llamar a `lockUsers` y `revalidateActor` dentro de la
   transacción, y registrar en `AuditLog` con la misma transacción.
3. Importar el módulo en `app.module.ts`. No crear una interfaz ni un repositorio
   hasta que haya una segunda implementación o consultas compartidas.
4. Frontend: `features/cms/services/` con sus páginas, su servicio y sus modelos;
   añadir la ruta diferida en `cms.routes.ts`.
5. Pruebas unitarias junto al código e integración en `backend/test/integration/`.

## Decisiones y patrones

| Decisión o patrón                      | Por qué se mantiene                                                            |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| Monolito modular                       | Un equipo pequeño y un solo despliegue                                         |
| Inyección de dependencias de Nest      | Sustituir reloj, correo y configuración en pruebas                             |
| Policy Object (`AccessPolicy`)         | Las reglas de delegación se usan en varias operaciones y se prueban sin base   |
| Puerto y adaptador (`MailSender`)      | Hay dos implementaciones reales: Resend y buzón local                          |
| Guards, filtro y pipe globales         | Seguridad por defecto: una ruta nueva nace protegida                           |
| `AccessRepository`                     | Consultas y bloqueos compartidos; no es un repositorio genérico sobre Prisma   |
| Servicios con Prisma directo           | Envolver Prisma en repositorios no añadiría nada hoy                           |
| `replacePassword`                      | La revocación al cambiar contraseña es una regla de seguridad en un solo lugar |
| Sin capas de dominio/aplicación aparte | El tamaño actual no lo justifica; se revisará con el núcleo editorial          |

**Frontera transaccional.** El orden de bloqueos es `users` → `sessions` o
`access_tokens`, en todas las operaciones, incluido el logout. Ver
[operacion/autenticacion.md](../operacion/autenticacion.md).

**WARCES CMS Core.** `common/`, `infrastructure/`, `authorization`, `access-tokens`,
`audit` y `auth` no contienen nada propio de la iglesia salvo textos (plantillas de
correo y mensajes) y el catálogo de permisos del seed. No se ha extraído ningún
paquete ni hay multitenancy.
