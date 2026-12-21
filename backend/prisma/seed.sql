-- Catálogo v0.4 para DOC-15 v0.3 (27 permisos). Solo instalación nueva; no aplicar sobre seed v0.1.
BEGIN;
INSERT INTO roles(code,name) VALUES ('OWNER','Propietario'),('ADMIN','Administrador'),('EDITOR','Editor') ON CONFLICT (code) DO NOTHING;
INSERT INTO permissions(code,description,delegable) VALUES
('institutional.edit','Consultar, editar, previsualizar y solicitar revisión: Información institucional y páginas',true),
('institutional.publish','Publicar directamente o conjuntamente con aprobación: Información institucional y páginas',true),
('institutional.approve','Aprobar y publicar con permiso publish, o devolver una revisión: Información institucional y páginas',false),
('theme.edit','Consultar, editar, previsualizar y solicitar revisión: Apariencia',true),
('theme.publish','Publicar directamente o conjuntamente con aprobación: Apariencia',true),
('theme.approve','Aprobar y publicar con permiso publish, o devolver una revisión: Apariencia',false),
('news.edit','Consultar, editar, previsualizar y solicitar revisión: Noticias',true),
('news.publish','Publicar directamente o conjuntamente con aprobación: Noticias',true),
('news.approve','Aprobar y publicar con permiso publish, o devolver una revisión: Noticias',false),
('sermons.edit','Consultar, editar, previsualizar y solicitar revisión: Prédicas',true),
('sermons.publish','Publicar directamente o conjuntamente con aprobación: Prédicas',true),
('sermons.approve','Aprobar y publicar con permiso publish, o devolver una revisión: Prédicas',false),
('events.edit','Consultar, editar, previsualizar y solicitar revisión: Eventos',true),
('events.publish','Publicar directamente o conjuntamente con aprobación: Eventos',true),
('events.approve','Aprobar y publicar con permiso publish, o devolver una revisión: Eventos',false),
('services.edit','Consultar, editar, previsualizar y solicitar revisión: Cultos',true),
('services.publish','Publicar directamente o conjuntamente con aprobación: Cultos',true),
('services.approve','Aprobar y publicar con permiso publish, o devolver una revisión: Cultos',false),
('news.archive','Archivar Noticias respetando restricciones de negocio',true),
('sermons.archive','Archivar Prédicas respetando restricciones de negocio',true),
('events.archive','Archivar Eventos respetando restricciones de negocio',true),
('services.archive','Archivar Cultos respetando restricciones de negocio',true),
('media.use','Consultar biblioteca y cargar/seleccionar imágenes',true),
('media.delete','Eliminar imágenes sin referencias',true),
('users.manage','Gestionar cuentas según RL-04',false),
('audit.read','Consultar auditoría',false),
('youtube.manage','Gestionar canales oficiales; reservado a OWNER',false)
ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code='OWNER' AND p.code IN ('institutional.edit', 'institutional.publish', 'institutional.approve', 'theme.edit', 'theme.publish', 'theme.approve', 'news.edit', 'news.publish', 'news.approve', 'sermons.edit', 'sermons.publish', 'sermons.approve', 'events.edit', 'events.publish', 'events.approve', 'services.edit', 'services.publish', 'services.approve', 'news.archive', 'sermons.archive', 'events.archive', 'services.archive', 'media.use', 'media.delete', 'users.manage', 'audit.read', 'youtube.manage') ON CONFLICT (role_id,permission_id) DO NOTHING;
INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code='ADMIN' AND p.code IN ('news.edit', 'news.publish', 'sermons.edit', 'sermons.publish', 'events.edit', 'events.publish', 'services.edit', 'services.publish', 'media.use', 'users.manage', 'news.approve', 'sermons.approve', 'events.approve', 'services.approve') ON CONFLICT (role_id,permission_id) DO NOTHING;
INSERT INTO role_permissions (role_id,permission_id) SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE r.code='EDITOR' AND p.code IN ('news.edit', 'sermons.edit', 'events.edit', 'media.use') ON CONFLICT (role_id,permission_id) DO NOTHING;
COMMIT;
