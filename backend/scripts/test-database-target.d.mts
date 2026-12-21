import type { Client, ClientConfig } from 'pg';

export declare const TEST_DATABASE_MARKER: string;
export declare const TEST_ROLE_MARKER: string;

export declare class UnsafeTestDatabaseError extends Error {}

export interface DatabaseTarget {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  readonly url: string;
}
/** Compatibilidad con el nombre usado en las pruebas. */
export type TestDatabaseTarget = DatabaseTarget;

type Env = Readonly<Record<string, string | undefined>>;

export declare function resolveAdminDatabaseTarget(env: Env): DatabaseTarget;
export declare function resolveTestDatabaseTarget(env: Env): DatabaseTarget;
export declare function pgClientConfig(
  target: DatabaseTarget,
  applicationName: string,
  database?: string,
): ClientConfig;
export declare function clusterIdentity(client: Client, databaseName: string): Promise<string>;
