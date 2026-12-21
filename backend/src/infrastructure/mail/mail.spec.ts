import { MailDeliveryError } from './mail-sender.js';
import { ResendMailSender } from './resend-mail-sender.js';
import { invitationMail, recoveryMail, tokenLink } from './templates.js';

const message = invitationMail({
  to: 'nuevo@example.invalid',
  displayName: 'Ana <script>',
  link: tokenLink('https://farodeluz.example', '/cms/invitacion', 'TOKEN123'),
  tokenId: 'tok-1',
});

describe('plantillas de correo', () => {
  it('el token viaja en el fragmento, no en la consulta', () => {
    expect(tokenLink('https://f.example', '/cms/invitacion', 'abc')).toBe(
      'https://f.example/cms/invitacion#token=abc',
    );
  });

  it('invitación en español, con texto y HTML escapado', () => {
    expect(message.subject).toContain('Invitación');
    expect(message.text).toContain('48 horas');
    expect(message.text).toContain('https://farodeluz.example/cms/invitacion#token=TOKEN123');
    expect(message.html).not.toContain('<script>');
    expect(message.html).toContain('Ana &#60;script&#62;');
    expect(message.idempotencyKey).toBe('invitation/tok-1');
  });

  it('recuperación indica 30 minutos', () => {
    const mail = recoveryMail({
      to: 'a@x.co',
      displayName: 'A',
      link: 'https://x/y#token=t',
      tokenId: 'r1',
    });
    expect(mail.text).toContain('30 minutos');
    expect(mail.idempotencyKey).toBe('recovery/r1');
  });
});

describe('ResendMailSender (adaptador, sin red)', () => {
  it('envía POST /emails con Bearer, JSON e Idempotency-Key', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response('{"id":"x"}', { status: 200 }));
    await new ResendMailSender({
      apiKey: 're_prueba',
      from: 'Faro <n@f.example>',
      timeoutMs: 1000,
      fetch,
    }).send(message);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer re_prueba',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'invitation/tok-1',
    });
    expect(JSON.parse(init?.body as string)).toMatchObject({
      from: 'Faro <n@f.example>',
      to: ['nuevo@example.invalid'],
      subject: message.subject,
    });
  });

  it.each([
    [
      'respuesta 422',
      () => Promise.resolve(new Response('{"message":"re_prueba inválida"}', { status: 422 })),
    ],
    ['error de red', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'tiempo agotado',
      () => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })),
    ],
  ])('convierte %s en MailDeliveryError sin exponer la clave', async (_case, impl) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(impl);
    const sender = new ResendMailSender({
      apiKey: 're_prueba',
      from: 'f@x.co',
      timeoutMs: 1000,
      fetch,
    });
    const error = await sender.send(message).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MailDeliveryError);
    expect((error as Error).message).not.toContain('re_prueba');
  });
});
