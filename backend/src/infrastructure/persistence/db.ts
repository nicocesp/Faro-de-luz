import type { Prisma, PrismaClient } from '../../../generated/prisma/client.js';

/** Cliente Prisma o transacción interactiva: las consultas de seguridad aceptan ambos. */
export type Db = PrismaClient | Prisma.TransactionClient;
export type Tx = Prisma.TransactionClient;
