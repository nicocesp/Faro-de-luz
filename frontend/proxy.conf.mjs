// Proxy de `ng serve`: reproduce en desarrollo el mismo origen que tendrá
// producción (portal, CMS y /api/v1 bajo un único dominio).
export default {
  '/api': {
    target: process.env.BACKEND_URL ?? 'http://localhost:3000',
    secure: false,
  },
};
