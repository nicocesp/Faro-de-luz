import type { MailMessage } from './mail-sender.js';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);
}

function layout(
  title: string,
  paragraphs: readonly string[],
  link: string,
  action: string,
): string {
  const body = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n');
  return `<!doctype html><html lang="es"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#1f2933">
<h1 style="font-size:20px">${escapeHtml(title)}</h1>
${body}
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(action)}</a></p>
<p style="font-size:13px;color:#52606d">Si el botón no funciona, copia y pega este enlace en tu navegador:<br>${escapeHtml(link)}</p>
</body></html>`;
}

/**
 * Enlaces con el token en el fragmento (#token=...): el navegador no lo envía
 * al servidor ni queda en registros de acceso; el CMS lo lee, lo borra de la
 * barra de direcciones y lo manda en el cuerpo del POST (DOC-15 §4).
 */
export function tokenLink(publicAppUrl: string, path: string, token: string): string {
  return `${publicAppUrl}${path}#token=${token}`;
}

export function invitationMail(input: {
  to: string;
  displayName: string;
  link: string;
  tokenId: string;
}): MailMessage {
  const paragraphs = [
    `Hola, ${input.displayName}.`,
    'Te invitaron a colaborar en el sitio web de la Iglesia Faro de Luz.',
    'Para activar tu cuenta, abre el enlace y elige una contraseña de al menos 12 caracteres. El enlace vence en 48 horas y solo se puede usar una vez.',
    'Si no esperabas esta invitación, ignora este mensaje.',
  ];
  return {
    to: input.to,
    subject: 'Invitación para colaborar en Faro de Luz',
    text: `${paragraphs.join('\n\n')}\n\n${input.link}\n`,
    html: layout('Invitación a Faro de Luz', paragraphs, input.link, 'Activar mi cuenta'),
    idempotencyKey: `invitation/${input.tokenId}`,
  };
}

export function recoveryMail(input: {
  to: string;
  displayName: string;
  link: string;
  tokenId: string;
}): MailMessage {
  const paragraphs = [
    `Hola, ${input.displayName}.`,
    'Recibimos una solicitud para restablecer la contraseña de tu cuenta en Faro de Luz.',
    'Abre el enlace para elegir una contraseña nueva. Vence en 30 minutos y solo se puede usar una vez. Al cambiarla se cerrarán tus sesiones abiertas.',
    'Si no la pediste, ignora este mensaje: tu contraseña actual seguirá funcionando.',
  ];
  return {
    to: input.to,
    subject: 'Restablecer tu contraseña de Faro de Luz',
    text: `${paragraphs.join('\n\n')}\n\n${input.link}\n`,
    html: layout('Restablecer contraseña', paragraphs, input.link, 'Elegir una contraseña nueva'),
    idempotencyKey: `recovery/${input.tokenId}`,
  };
}
