/**
 * Datos sintéticos y casos de rechazo de las pruebas de integridad de la base.
 * Los códigos SQLSTATE y las restricciones esperadas proceden del diseño
 * aprobado; la validación privada comprueba que coinciden con el original.
 */
const uuid = (n: number): string => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ids = {
  owner: uuid(1),
  editor: uuid(2),
  revokedInvitation: uuid(11),
  news: uuid(21),
  service: uuid(22),
  exception: uuid(23),
  secondException: uuid(24),
  event: uuid(25),
  theme: uuid(26),
  sermon: uuid(27),
  newsDraft: uuid(31),
  newsPublished: uuid(32),
  serviceDraft: uuid(33),
  exceptionDraft: uuid(34),
  eventDraft: uuid(35),
  themeDraft: uuid(36),
  sermonDraft: uuid(37),
  image: uuid(41),
} as const;

export const richText = (text: string): string =>
  JSON.stringify({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });

export const invitationSql = (id: string, hashDigit: string): string =>
  `INSERT INTO access_tokens (id, user_id, issued_by, kind, token_hash, expires_at)
   VALUES ('${id}', '${ids.editor}', '${ids.owner}', 'INVITATION', repeat('${hashDigit}', 64),
           now() + interval '2 hours')`;

const draftEdition = (edition: string, content: string): string =>
  `INSERT INTO content_editions (id, content_id, created_by, updated_by)
   VALUES ('${edition}', '${content}', '${ids.owner}', '${ids.owner}')`;

const contentItem = (id: string, kind: string, routeKey: string | null): string =>
  `INSERT INTO content_items (id, kind, route_key)
   VALUES ('${id}', '${kind}', ${routeKey === null ? 'NULL' : `'${routeKey}'`})`;

/** Filas válidas sobre las que actúan los casos. Requiere roles sembrados. */
export const setupSql: readonly string[] = [
  `INSERT INTO users (id, role_id, email, display_name, password_hash, status)
   VALUES ('${ids.owner}', (SELECT id FROM roles WHERE code = 'OWNER'),
           'integridad-propietario@example.invalid', 'Propietario sintético',
           'hash-sintetico', 'ACTIVE')`,
  `INSERT INTO users (id, role_id, email, display_name, status)
   VALUES ('${ids.editor}', (SELECT id FROM roles WHERE code = 'EDITOR'),
           'integridad-editor@example.invalid', 'Editor sintético', 'INVITED')`,
  invitationSql(ids.revokedInvitation, '1'),
  // Revocada la primera, se admite una nueva invitación abierta.
  `UPDATE access_tokens SET revoked_at = now() WHERE id = '${ids.revokedInvitation}'`,
  invitationSql(uuid(12), '2'),

  contentItem(ids.news, 'NEWS', 'integridad-noticia'),
  contentItem(uuid(51), 'PROFILE', 'profile'),
  contentItem(ids.service, 'RECURRING_SERVICE', null),
  contentItem(ids.exception, 'SERVICE_EXCEPTION', null),
  contentItem(ids.secondException, 'SERVICE_EXCEPTION', null),
  contentItem(ids.event, 'EVENT', 'integridad-evento'),
  contentItem(ids.theme, 'THEME', 'theme'),
  contentItem(ids.sermon, 'SERMON', 'integridad-predica'),
  contentItem(uuid(52), 'PAGE', 'home'),
  contentItem(uuid(53), 'PAGE', 'church'),
  contentItem(uuid(54), 'PAGE', 'new'),

  draftEdition(ids.newsDraft, ids.news),
  draftEdition(ids.serviceDraft, ids.service),
  draftEdition(ids.exceptionDraft, ids.exception),
  draftEdition(ids.eventDraft, ids.event),
  draftEdition(ids.themeDraft, ids.theme),
  draftEdition(ids.sermonDraft, ids.sermon),
  // La misma noticia admite además una edición publicada.
  `INSERT INTO content_editions (id, content_id, stage, review_state, created_by, updated_by,
                                 published_at, published_by)
   VALUES ('${ids.newsPublished}', '${ids.news}', 'PUBLISHED', NULL, '${ids.owner}',
           '${ids.owner}', now(), '${ids.owner}')`,
  `INSERT INTO news_editions (edition_id, title, body, news_date)
   VALUES ('${ids.newsPublished}', 'Noticia publicada', '${richText('Publicada')}', '2026-11-02')`,
  `INSERT INTO news_editions (edition_id) VALUES ('${ids.newsDraft}')`,

  // Una imagen compartida por dos ediciones.
  `INSERT INTO media_assets (id, uploaded_by, storage_key, original_name, mime_type, size_bytes,
                             width_px, height_px)
   VALUES ('${ids.image}', '${ids.owner}', 'integridad/imagen', 'imagen.png', 'image/png', 2048,
           64, 48)`,
  `INSERT INTO edition_images (edition_id, asset_id, slot, position, alt_text)
   VALUES ('${ids.newsDraft}', '${ids.image}', 'cover', 0, 'Portada del borrador'),
          ('${ids.newsPublished}', '${ids.image}', 'cover', 0, 'Portada publicada')`,

  `INSERT INTO recurring_service_editions (edition_id, name, weekday, start_time, valid_from)
   VALUES ('${ids.serviceDraft}', 'Reunión sintética', 3, '19:30', '2026-11-01')`,
  `INSERT INTO service_exception_keys (content_id, series_id, original_date)
   VALUES ('${ids.exception}', '${ids.service}', '2026-11-11')`,
  `INSERT INTO service_exception_editions (edition_id, operation, new_starts_at)
   VALUES ('${ids.exceptionDraft}', 'RESCHEDULE', '2026-11-12 19:30-05')`,
  `INSERT INTO event_editions (edition_id, title, starts_at, description)
   VALUES ('${ids.eventDraft}', 'Evento sintético', '2026-11-20 16:00-05', '${richText('Evento')}')`,
  `INSERT INTO theme_editions (edition_id, accent_color) VALUES ('${ids.themeDraft}', '#336699')`,
  `INSERT INTO sermon_editions (edition_id) VALUES ('${ids.sermonDraft}')`,
];

export interface Rejection {
  readonly rule: string;
  readonly sqlstate: '23503' | '23505' | '23514';
  readonly constraint: string;
  readonly sql: string;
}

const reject = (
  rule: string,
  sqlstate: Rejection['sqlstate'],
  constraint: string,
  sql: string,
): Rejection => ({ rule, sqlstate, constraint, sql });

export const rejections: readonly Rejection[] = [
  reject(
    'una cuenta activa exige contraseña',
    '23514',
    'users_active_password_ck',
    `UPDATE users SET status = 'ACTIVE' WHERE id = '${ids.editor}'`,
  ),
  reject(
    'el correo se guarda normalizado',
    '23514',
    'users_email_normalized_ck',
    `UPDATE users SET email = 'Con.Mayusculas@Example.invalid' WHERE id = '${ids.editor}'`,
  ),
  reject(
    'el rol debe existir',
    '23503',
    'users_role_id_fkey',
    `UPDATE users SET role_id = '${uuid(999)}' WHERE id = '${ids.editor}'`,
  ),
  reject(
    'solo una invitación abierta por persona',
    '23505',
    'access_tokens_open_user_kind_key',
    invitationSql(uuid(13), '3'),
  ),
  reject(
    'una invitación exige emisor',
    '23514',
    'access_tokens_issuer_ck',
    `INSERT INTO access_tokens (user_id, kind, token_hash, expires_at)
     VALUES ('${ids.editor}', 'INVITATION', repeat('4', 64), now() + interval '2 hours')`,
  ),
  reject(
    'un token revocado no puede además consumirse',
    '23514',
    'access_tokens_terminal_ck',
    `UPDATE access_tokens SET consumed_at = now() WHERE id = '${ids.revokedInvitation}'`,
  ),
  reject(
    'contacto no es una página',
    '23514',
    'content_items_route_kind_ck',
    contentItem(uuid(61), 'PAGE', 'contact'),
  ),
  reject(
    'el perfil es único',
    '23505',
    'content_items_kind_route_key_key',
    contentItem(uuid(62), 'PROFILE', 'profile'),
  ),
  reject(
    'una noticia exige ruta',
    '23514',
    'content_items_route_kind_ck',
    contentItem(uuid(63), 'NEWS', null),
  ),
  reject(
    'no se admiten páginas arbitrarias',
    '23514',
    'content_items_route_kind_ck',
    contentItem(uuid(64), 'PAGE', 'otra-pagina'),
  ),
  reject(
    'un solo borrador por contenido',
    '23505',
    'content_editions_content_id_stage_key',
    draftEdition(uuid(65), ids.news),
  ),
  reject(
    'un borrador no tiene fecha de publicación',
    '23514',
    'content_editions_stage_metadata_ck',
    `UPDATE content_editions SET published_at = now() WHERE id = '${ids.newsDraft}'`,
  ),
  reject(
    'la aprobación corresponde a la revisión actual',
    '23514',
    'content_editions_approval_metadata_ck',
    `UPDATE content_editions SET review_state = 'APPROVED', approved_by = '${ids.owner}',
            approved_revision = 9, approved_at = now() WHERE id = '${ids.newsDraft}'`,
  ),
  reject(
    'el cuerpo de una noticia es un documento',
    '23514',
    'news_editions_body_json_ck',
    `UPDATE news_editions SET body = '{"type":"text"}' WHERE edition_id = '${ids.newsDraft}'`,
  ),
  reject(
    'una imagen en uso no se borra',
    '23503',
    'edition_images_asset_id_fkey',
    `DELETE FROM media_assets WHERE id = '${ids.image}'`,
  ),
  reject(
    'una imagen decorativa no lleva texto alternativo',
    '23514',
    'edition_images_decorative_alt_ck',
    `INSERT INTO edition_images (edition_id, asset_id, slot, position, is_decorative, alt_text)
     VALUES ('${ids.newsDraft}', '${ids.image}', 'gallery', 1, true, 'No debe existir')`,
  ),
  reject(
    'el día de la semana está entre 1 y 7',
    '23514',
    'recurring_service_editions_weekday_ck',
    `UPDATE recurring_service_editions SET weekday = 0 WHERE edition_id = '${ids.serviceDraft}'`,
  ),
  reject(
    'una sola excepción por serie y fecha',
    '23505',
    'service_exception_keys_series_id_original_date_key',
    `INSERT INTO service_exception_keys (content_id, series_id, original_date)
     VALUES ('${ids.secondException}', '${ids.service}', '2026-11-11')`,
  ),
  reject(
    'una cancelación no lleva fecha nueva',
    '23514',
    'service_exception_editions_cancel_dates_ck',
    `UPDATE service_exception_editions SET operation = 'CANCEL'
      WHERE edition_id = '${ids.exceptionDraft}'`,
  ),
  reject(
    'la descripción de un evento es un documento',
    '23514',
    'event_editions_description_json_ck',
    `UPDATE event_editions SET description = '[]' WHERE edition_id = '${ids.eventDraft}'`,
  ),
  reject(
    'un evento no termina antes de empezar',
    '23514',
    'event_editions_time_range_ck',
    `UPDATE event_editions SET ends_at = '2026-11-20 15:00-05'
      WHERE edition_id = '${ids.eventDraft}'`,
  ),
  reject(
    'el color de acento es hexadecimal',
    '23514',
    'theme_editions_accent_color_ck',
    `UPDATE theme_editions SET accent_color = '#GGGGGG' WHERE edition_id = '${ids.themeDraft}'`,
  ),
  reject(
    'el identificador de video tiene formato válido',
    '23514',
    'sermon_editions_video_key_ck',
    `UPDATE sermon_editions SET youtube_video_key = 'corto' WHERE edition_id = '${ids.sermonDraft}'`,
  ),
  reject(
    'una acción de usuario exige actor',
    '23514',
    'audit_logs_actor_ck',
    `INSERT INTO audit_logs (origin, action, target_type) VALUES ('USER', 'archive', 'event')`,
  ),
];
