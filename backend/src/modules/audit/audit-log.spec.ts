import { AuditAction, AuditLog } from './audit-log.js';

function fakeDb() {
  const create = vi.fn().mockResolvedValue({});
  return { db: { auditLog: { create } } as never, create };
}

describe('AuditLog', () => {
  it('deriva el origen: sin actor SYSTEM, con actor USER', async () => {
    const { db, create } = fakeDb();
    const log = new AuditLog();
    const occurredAt = new Date('2026-12-21T00:00:00Z');
    await log.record(db, {
      actorId: null,
      action: AuditAction.OWNER_BOOTSTRAP,
      targetType: 'user',
      targetId: 'u',
      occurredAt,
    });
    await log.record(db, {
      actorId: 'a',
      action: AuditAction.LOGIN,
      targetType: 'session',
      targetId: 's',
      occurredAt,
    });
    expect(
      create.mock.calls.map(([arg]) => (arg as { data: { origin: string } }).data.origin),
    ).toEqual(['SYSTEM', 'USER']);
  });

  it.each(['password', 'passwordHash', 'token', 'csrf', 'email', 'apiKey', 'cookie'])(
    'rechaza un detalle con clave sensible "%s" sin escribir',
    async (key) => {
      const { db, create } = fakeDb();
      await expect(
        new AuditLog().record(db, {
          actorId: 'a',
          action: AuditAction.USER_UPDATED,
          targetType: 'user',
          targetId: 'u',
          details: { nested: { [key]: 'x' } },
          occurredAt: new Date(),
        }),
      ).rejects.toThrow('Detalle de auditoría no permitido');
      expect(create).not.toHaveBeenCalled();
    },
  );
});
