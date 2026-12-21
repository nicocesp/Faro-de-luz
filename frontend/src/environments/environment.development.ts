/**
 * Entorno de desarrollo. `ng serve` reenvía /api al backend local mediante
 * proxy.conf.mjs, así que la URL relativa se mantiene igual que en producción.
 */
export const environment = {
  production: false,
  apiBaseUrl: '/api/v1',
} as const;
