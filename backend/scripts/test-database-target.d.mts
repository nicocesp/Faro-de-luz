import type { ClientConfig } from 'pg';

export declare const TEST_DATABASE_MARKER: string;

export declare class UnsafeTestDatabaseError extends Error {}

export interface TestDatabaseTarget {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  readonly url: string;
}

export declare function resolveTestDatabaseTarget(
  env: Readonly<Record<string, string | undefined>>,
): TestDatabaseTarget;

export declare function assertLocalAdminUrl(raw: string | undefined): void;

export declare function pgClientConfig(
  target: TestDatabaseTarget,
  applicationName: string,
): ClientConfig;
