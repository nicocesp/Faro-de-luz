import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PermissionEffect, RoleCode } from '../../../generated/prisma/client.js';
import { ApiException } from '../../common/errors/api-error.js';
import { type AccessState, type Actor, AccessPolicy } from './access-policy.js';
import type { PermissionCatalog } from './access-repository.js';

/**
 * El catálogo de estas pruebas se lee del seed versionado (prisma/seed.sql), no
 * de una matriz escrita a mano: si el seed cambia, las pruebas lo siguen.
 */
function catalogFromSeed(): PermissionCatalog {
  const sql = readFileSync(join(import.meta.dirname, '../../../prisma/seed.sql'), 'utf8');
  const permissions = new Map(
    [...sql.matchAll(/\('([a-z]+\.[a-z]+)','([^']*)',(true|false)\)/g)].map(
      ([, code, description, d]) => [
        code ?? '',
        {
          id: `id-${code ?? ''}`,
          code: code ?? '',
          description: description ?? '',
          delegable: d === 'true',
        },
      ],
    ),
  );
  const roles = new Map(
    [...sql.matchAll(/r\.code='(OWNER|ADMIN|EDITOR)' AND p\.code IN \(([^)]*)\)/g)].map(
      ([, role, list]) => [
        role as RoleCode,
        {
          id: `role-${role ?? ''}`,
          permissions: new Set([...(list ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1] ?? '')),
        },
      ],
    ),
  );
  return { permissions, roles };
}

const catalog = catalogFromSeed();
const policy = new AccessPolicy(catalog);
const o = (entries: [string, PermissionEffect][] = []) => new Map(entries);
const state = (role: RoleCode, entries: [string, PermissionEffect][] = []): AccessState => ({
  role,
  overrides: o(entries),
});
const actor = (id: string, s: AccessState): Actor => ({
  id,
  role: s.role,
  effective: policy.effectiveOf(s),
});

const owner = actor('owner', state('OWNER'));
const admin = actor('admin', state('ADMIN'));

function statusOf(action: () => void): number | 'ok' {
  try {
    action();
    return 'ok';
  } catch (error) {
    if (error instanceof ApiException) return error.getStatus();
    throw error;
  }
}

describe('catálogo leído del seed v0.4', () => {
  it('27 permisos; OWNER 27, ADMIN 14, EDITOR 4; seis approve no delegables', () => {
    expect(catalog.permissions.size).toBe(27);
    expect(catalog.roles.get('OWNER')?.permissions.size).toBe(27);
    expect(catalog.roles.get('ADMIN')?.permissions.size).toBe(14);
    expect([...(catalog.roles.get('EDITOR')?.permissions ?? [])].sort()).toEqual([
      'events.edit',
      'media.use',
      'news.edit',
      'sermons.edit',
    ]);
    const approve = [...catalog.permissions.values()].filter((p) => p.code.endsWith('.approve'));
    expect(approve).toHaveLength(6);
    expect(approve.every((p) => !p.delegable)).toBe(true);
  });
});

describe('AccessPolicy: permisos efectivos = rol + ALLOW − DENY', () => {
  it('aplica ALLOW y DENY sobre el rol', () => {
    const effective = policy.effectiveOf(
      state('EDITOR', [
        ['news.publish', 'ALLOW'],
        ['media.use', 'DENY'],
      ]),
    );
    expect([...effective].sort()).toEqual([
      'events.edit',
      'news.edit',
      'news.publish',
      'sermons.edit',
    ]);
  });
});

describe('AccessPolicy: protección de cuentas', () => {
  it.each([
    ['nadie se gestiona a sí mismo (OWNER)', owner, 'owner', 'OWNER'],
    ['nadie se gestiona a sí mismo (ADMIN)', admin, 'admin', 'ADMIN'],
    ['ADMIN no gestiona al OWNER', admin, 'x', 'OWNER'],
    ['ADMIN no gestiona a otro ADMIN', admin, 'x', 'ADMIN'],
    ['OWNER tampoco puede tocar a un OWNER', owner, 'x', 'OWNER'],
    ['EDITOR sin users.manage no gestiona a nadie', actor('ed', state('EDITOR')), 'x', 'EDITOR'],
  ] as const)('%s → 403', (_case, who, targetId, targetRole) => {
    expect(
      statusOf(() => {
        policy.assertCanManage(who, targetId, targetRole);
      }),
    ).toBe(403);
  });

  it('ADMIN sin users.manage efectivo (DENY) pierde la gestión', () => {
    const limited = actor('admin', state('ADMIN', [['users.manage', 'DENY']]));
    expect(
      statusOf(() => {
        policy.assertCanManage(limited, 'x', 'EDITOR');
      }),
    ).toBe(403);
  });

  it('nunca se asigna el rol OWNER', () => {
    const toOwner = { role: 'OWNER' as RoleCode, overrides: o() };
    expect(
      statusOf(() => {
        policy.assertCanChange(owner, 'x', state('ADMIN'), toOwner);
      }),
    ).toBe(403);
  });
});

describe('AccessPolicy: delegación de OWNER', () => {
  it('puede asignar approve y capacidades delegables, y promover a ADMIN', () => {
    expect(
      statusOf(() => {
        policy.assertCanChange(
          owner,
          'x',
          state('EDITOR'),
          state('EDITOR', [
            ['news.approve', 'ALLOW'],
            ['theme.edit', 'ALLOW'],
          ]),
        );
      }),
    ).toBe('ok');
    expect(
      statusOf(() => {
        policy.assertCanChange(owner, 'x', state('EDITOR'), state('ADMIN'));
      }),
    ).toBe('ok');
  });

  it.each(['users.manage', 'audit.read', 'youtube.manage'])(
    'no puede conceder la capacidad reservada %s',
    (code) => {
      expect(
        statusOf(() => {
          policy.assertCanChange(owner, 'x', state('EDITOR'), state('EDITOR', [[code, 'ALLOW']]));
        }),
      ).toBe(403);
    },
  );

  it('puede restringir (DENY) users.manage de un ADMIN', () => {
    expect(
      statusOf(() => {
        policy.assertCanChange(
          owner,
          'x',
          state('ADMIN'),
          state('ADMIN', [['users.manage', 'DENY']]),
        );
      }),
    ).toBe('ok');
  });
});

describe('AccessPolicy: delegación de ADMIN (solo EDITOR y solo lo delegable que posee)', () => {
  it('puede conceder y quitar capacidades delegables que tiene', () => {
    expect(
      statusOf(() => {
        policy.assertCanChange(
          admin,
          'x',
          state('EDITOR'),
          state('EDITOR', [
            ['news.publish', 'ALLOW'],
            ['media.use', 'DENY'],
          ]),
        );
      }),
    ).toBe('ok');
  });

  it.each([
    ['una capacidad approve', 'news.approve'],
    ['users.manage', 'users.manage'],
    ['algo delegable que él no posee (theme.edit)', 'theme.edit'],
  ])('no puede conceder %s', (_case, code) => {
    expect(
      statusOf(() => {
        policy.assertCanChange(admin, 'x', state('EDITOR'), state('EDITOR', [[code, 'ALLOW']]));
      }),
    ).toBe(403);
  });

  it('no puede promover a ADMIN ni invitar ADMIN', () => {
    expect(
      statusOf(() => {
        policy.assertCanChange(admin, 'x', state('EDITOR'), state('ADMIN'));
      }),
    ).toBe(403);
    expect(
      statusOf(() => {
        policy.assertCanChange(admin, '', null, state('ADMIN'));
      }),
    ).toBe(403);
  });

  it('retirar un DENY que devolvería algo fuera de su alcance es escalamiento indirecto', () => {
    const adminWithoutMedia = actor('admin', state('ADMIN', [['media.use', 'DENY']]));
    const before = state('EDITOR', [['media.use', 'DENY']]);
    expect(
      statusOf(() => {
        policy.assertCanChange(adminWithoutMedia, 'x', before, state('EDITOR'));
      }),
    ).toBe(403);
    // El ADMIN completo sí puede retirarlo: media.use es delegable y lo posee.
    expect(
      statusOf(() => {
        policy.assertCanChange(admin, 'x', before, state('EDITOR'));
      }),
    ).toBe('ok');
  });

  it('no puede retirar una capacidad que solo OWNER asigna, aunque solo la quite', () => {
    const before = state('EDITOR', [['news.approve', 'ALLOW']]);
    expect(
      statusOf(() => {
        policy.assertCanChange(admin, 'x', before, state('EDITOR'));
      }),
    ).toBe(403);
  });

  it('puede conservar sin cambios una excepción de OWNER fuera de su alcance mientras cambia otra', () => {
    const before = state('EDITOR', [['news.approve', 'ALLOW']]);
    const after = state('EDITOR', [
      ['news.approve', 'ALLOW'],
      ['events.publish', 'ALLOW'],
    ]);
    expect(
      statusOf(() => {
        policy.assertCanChange(admin, 'x', before, after);
      }),
    ).toBe('ok');
  });

  it('en una invitación todo el acceso inicial debe estar a su alcance', () => {
    expect(
      statusOf(() => {
        policy.assertCanChange(admin, '', null, state('EDITOR'));
      }),
    ).toBe('ok');
    const adminWithoutMedia = actor('admin', state('ADMIN', [['media.use', 'DENY']]));
    expect(
      statusOf(() => {
        policy.assertCanChange(adminWithoutMedia, '', null, state('EDITOR'));
      }),
    ).toBe(403);
    expect(
      statusOf(() => {
        policy.assertCanChange(
          adminWithoutMedia,
          '',
          null,
          state('EDITOR', [['media.use', 'DENY']]),
        );
      }),
    ).toBe('ok');
  });
});

describe('AccessPolicy: validación de excepciones', () => {
  const validate = (role: RoleCode, entries: { permission: string; effect: PermissionEffect }[]) =>
    statusOf(() => {
      policy.validateOverrides(
        { role, overrides: o(entries.map((e) => [e.permission, e.effect])) },
        entries,
      );
    });

  it('rechaza duplicados y excepciones redundantes con 422', () => {
    expect(
      validate('EDITOR', [
        { permission: 'news.publish', effect: 'ALLOW' },
        { permission: 'news.publish', effect: 'DENY' },
      ]),
    ).toBe(422);
    expect(validate('EDITOR', [{ permission: 'news.edit', effect: 'ALLOW' }])).toBe(422);
    expect(validate('EDITOR', [{ permission: 'news.publish', effect: 'DENY' }])).toBe(422);
  });

  it('rechaza permisos fuera del catálogo con 400', () => {
    expect(validate('EDITOR', [{ permission: 'owner.become', effect: 'ALLOW' }])).toBe(400);
  });

  it('detecta cambios de privilegios (rol o permisos efectivos)', () => {
    expect(policy.privilegesChanged(state('EDITOR'), state('EDITOR'))).toBe(false);
    expect(policy.privilegesChanged(state('EDITOR'), state('ADMIN'))).toBe(true);
    expect(
      policy.privilegesChanged(state('EDITOR'), state('EDITOR', [['media.use', 'DENY']])),
    ).toBe(true);
  });
});
