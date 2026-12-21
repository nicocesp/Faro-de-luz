import { Argon2PasswordHasher } from '../common/security/password-hasher.js';
import {
  BootstrapPreconditionError,
  OwnerAlreadyExistsError,
} from '../modules/users/owner-bootstrap.service.js';
import { type Prompter, runOwnerBootstrap } from './bootstrap-owner-command.js';

const PASSWORD = 'clave-sintetica-de-prueba-123';

function io(answers: string[], hidden: string[]) {
  const lines: string[] = [];
  const prompter: Prompter = {
    ask: () => Promise.resolve(answers.shift() ?? ''),
    askHidden: () => Promise.resolve(hidden.shift() ?? ''),
  };
  return { io: { prompter, print: (line: string) => lines.push(line) }, lines };
}

const hasher = new Argon2PasswordHasher();

describe('comando bootstrap:owner', () => {
  it('normaliza el correo, hashea con Argon2id y no imprime la contraseña ni el hash', async () => {
    const run = vi.fn().mockResolvedValue({ ownerId: 'id-1', contentIds: [] });
    const { io: terminal, lines } = io(
      ['Pastor de Prueba', '  Pastor@Example.Invalid '],
      [PASSWORD, PASSWORD],
    );
    await expect(runOwnerBootstrap(terminal, hasher, { run })).resolves.toBe(0);
    const input = run.mock.calls[0]?.[0] as { email: string; passwordHash: string };
    expect(input.email).toBe('pastor@example.invalid');
    expect(input.passwordHash).toMatch(/^\$argon2id\$/);
    const output = lines.join('\n');
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain(input.passwordHash);
  });

  it.each([
    ['contraseñas distintas', ['N', 'a@x.co'], [PASSWORD, `${PASSWORD}x`]],
    ['contraseña corta', ['N', 'a@x.co'], ['corta', 'corta']],
    ['correo inválido', ['N', 'no-es-correo'], [PASSWORD, PASSWORD]],
    ['nombre vacío', ['  ', 'a@x.co'], [PASSWORD, PASSWORD]],
  ])('%s: no crea nada y sale con 1', async (_case, answers, hidden) => {
    const run = vi.fn();
    const { io: terminal } = io([...answers], [...hidden]);
    await expect(runOwnerBootstrap(terminal, hasher, { run })).resolves.toBe(1);
    expect(run).not.toHaveBeenCalled();
  });

  it('propietario existente: sale con 2', async () => {
    const run = vi.fn().mockRejectedValue(new OwnerAlreadyExistsError());
    const { io: terminal } = io(['N', 'a@x.co'], [PASSWORD, PASSWORD]);
    await expect(runOwnerBootstrap(terminal, hasher, { run })).resolves.toBe(2);
  });

  it('precondición o error de base: sale con 1 sin detalles internos', async () => {
    for (const error of [
      new BootstrapPreconditionError('Falta el seed'),
      new Error('connect ECONNREFUSED clave=xyz'),
    ]) {
      const { io: terminal, lines } = io(['N', 'a@x.co'], [PASSWORD, PASSWORD]);
      await expect(
        runOwnerBootstrap(terminal, hasher, { run: vi.fn().mockRejectedValue(error) }),
      ).resolves.toBe(1);
      expect(lines.join('\n')).not.toContain('clave=xyz');
    }
  });
});
