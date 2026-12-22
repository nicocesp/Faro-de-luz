# Frontend — Angular (portal SSR + CMS CSR)

Organizado por funcionalidades. Las reglas de dependencia y las decisiones están en
[docs/arquitectura](../docs/arquitectura/README.md).

## Árbol

```
frontend/src/
├── app/
│   ├── core/                 Servicios únicos de la aplicación
│   │   ├── api/              URL base, salud y mensajes de error de la API
│   │   └── auth/             Sesión en memoria, interceptor CSRF y guards
│   ├── shared/forms/         Validadores reutilizados por varias pantallas
│   ├── layouts/              Estructuras: portal, CMS y CMS sin sesión
│   ├── features/
│   │   ├── public/           Portal (SSR): home/ y not-found/
│   │   └── cms/              CMS (CSR, carga diferida): auth/, account/, dashboard/
│   ├── app.routes.ts         Rutas del navegador
│   └── app.routes.server.ts  Modo de renderizado por ruta
├── environments/
├── server.ts                 Servidor SSR (Express)
├── static-cache-policy.ts    Cache-Control de los archivos estáticos
└── styles.scss               Estilos globales
frontend/public/              Recursos estáticos
frontend/test-http/           Servidor SSR compilado (npm run test:http)
frontend/test-browser/        Recorrido manual en Chrome
```

## Convenciones

- Componentes standalone, `OnPush`, señales y TypeScript estricto.
- Páginas: `nombre.page.ts`; estructuras: `nombre-layout.ts`; servicios:
  `nombre.service.ts`.
- Los modelos viven junto al servicio o componente que los usa.
- Una carpeta se crea cuando tiene contenido, no antes.
- Pruebas unitarias `*.spec.ts` junto al código (`npm test`).
