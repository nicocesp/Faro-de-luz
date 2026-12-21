import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Argon2PasswordHasher } from '../common/security/password-hasher.js';
import { ConfigValidationError, loadConfig } from '../config/app-config.js';
import { createPrismaClient } from '../infrastructure/persistence/prisma-client.factory.js';
import { AuditLog } from '../modules/audit/audit-log.js';
import {
  localMigrationNames,
  OwnerBootstrapService,
} from '../modules/users/owner-bootstrap.service.js';
import { type Prompter, runOwnerBootstrap } from './bootstrap-owner-command.js';

/**
 * Terminal real: la contraseña se lee sin eco. Se exige una terminal
 * interactiva para que nunca llegue por tubería, argumento, variable de
 * entorno ni archivo.
 */
function terminalPrompter(): Prompter & { close(): void } {
  let muted = false;
  const output = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      if (!muted) stdout.write(chunk);
      callback();
    },
  });
  const rl = createInterface({ input: stdin, output, terminal: true });
  return {
    ask: (question) => rl.question(question),
    async askHidden(question) {
      stdout.write(question);
      muted = true;
      try {
        return await rl.question('');
      } finally {
        muted = false;
        stdout.write('\n');
      }
    },
    close: () => {
      rl.close();
    },
  };
}

async function main(): Promise<number> {
  if (!stdin.isTTY || !stdout.isTTY) {
    stdout.write(
      'Este comando requiere una terminal interactiva (la contraseña no se acepta por tubería).\n',
    );
    return 1;
  }
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    stdout.write(
      `${error instanceof ConfigValidationError ? error.message : 'Configuración inválida.'}\n`,
    );
    return 1;
  }
  const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../../../prisma/migrations');
  const prisma = createPrismaClient(config.database);
  const prompter = terminalPrompter();
  try {
    const service = new OwnerBootstrapService(
      prisma,
      new AuditLog(),
      localMigrationNames(migrationsDir),
    );
    return await runOwnerBootstrap(
      { prompter, print: (line) => stdout.write(`${line}\n`) },
      new Argon2PasswordHasher(),
      service,
    );
  } finally {
    prompter.close();
    await prisma.$disconnect();
  }
}

process.exitCode = await main();
