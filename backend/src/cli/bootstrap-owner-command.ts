import { isValidNormalizedEmail, normalizeEmail } from '../common/security/email.js';
import type { PasswordHasher } from '../common/security/password-hasher.js';
import { isAcceptableNewPassword, PASSWORD_LIMITS } from '../common/security/password-policy.js';
import {
  BootstrapPreconditionError,
  type OwnerBootstrapService,
  OwnerAlreadyExistsError,
} from '../modules/users/owner-bootstrap.service.js';

/** Entrada interactiva: `hidden` no debe mostrar lo que se escribe. */
export interface Prompter {
  ask(question: string): Promise<string>;
  askHidden(question: string): Promise<string>;
}

export interface CommandIo {
  readonly prompter: Prompter;
  readonly print: (line: string) => void;
}

export class CommandInputError extends Error {}

/**
 * Flujo del comando `npm run bootstrap:owner`, separado de la terminal para
 * poder probarlo. Nunca imprime la contraseña ni el hash. Devuelve el código de
 * salida: 0 creado, 1 error o datos inválidos, 2 ya existía un propietario.
 */
export async function runOwnerBootstrap(
  io: CommandIo,
  hasher: PasswordHasher,
  service: Pick<OwnerBootstrapService, 'run'>,
): Promise<number> {
  try {
    io.print('Alta del propietario inicial de Faro de Luz (solo una vez).');
    const displayName = (await io.prompter.ask('Nombre visible: ')).trim();
    if (displayName.length === 0 || displayName.length > 120) {
      throw new CommandInputError('El nombre debe tener entre 1 y 120 caracteres.');
    }
    const email = normalizeEmail(await io.prompter.ask('Correo: '));
    if (!isValidNormalizedEmail(email)) throw new CommandInputError('El correo no es válido.');
    const password = await io.prompter.askHidden(
      `Contraseña (${String(PASSWORD_LIMITS.newMin)}-${String(PASSWORD_LIMITS.max)} caracteres, no se muestra): `,
    );
    if (!isAcceptableNewPassword(password)) {
      throw new CommandInputError(
        `La contraseña debe tener entre ${String(PASSWORD_LIMITS.newMin)} y ${String(PASSWORD_LIMITS.max)} caracteres.`,
      );
    }
    const confirmation = await io.prompter.askHidden('Repite la contraseña: ');
    if (confirmation !== password) throw new CommandInputError('Las contraseñas no coinciden.');

    const passwordHash = await hasher.hash(password);
    const result = await service.run({ email, displayName, passwordHash });
    io.print(
      `Propietario creado (id ${result.ownerId}) con perfil, tema y páginas home, church y new en borrador.`,
    );
    return 0;
  } catch (error) {
    if (error instanceof OwnerAlreadyExistsError) {
      io.print(error.message);
      return 2;
    }
    if (error instanceof CommandInputError || error instanceof BootstrapPreconditionError) {
      io.print(`No se creó nada: ${error.message}`);
      return 1;
    }
    io.print('No se creó nada: error inesperado al acceder a la base de datos.');
    return 1;
  }
}
