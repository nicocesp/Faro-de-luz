import { loadConfig } from '../../config/app-config.js';
import { CsrfService } from './csrf.service.js';
import {
  clearedSessionCookie,
  readSessionToken,
  SESSION_COOKIE,
  sessionCookie,
} from './session-cookie.js';

const TOKEN = 'A'.repeat(43);

describe('cookie de sesión __Host-faro_session', () => {
  it('lleva Secure, HttpOnly, SameSite=Lax, Path=/, 8 h y ningún Domain', () => {
    const cookie = sessionCookie(TOKEN);
    expect(cookie.startsWith(`${SESSION_COOKIE}=${TOKEN};`)).toBe(true);
    for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=28800']) {
      expect(cookie).toContain(attribute);
    }
    expect(cookie.toLowerCase()).not.toContain('domain');
  });

  it('el borrado conserva los mismos atributos con Max-Age=0', () => {
    expect(clearedSessionCookie()).toBe(
      `${SESSION_COOKIE}=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax`,
    );
  });

  it('lee solo su cookie y descarta valores con otro formato', () => {
    expect(readSessionToken(`otra=1; ${SESSION_COOKIE}=${TOKEN}; x=2`)).toBe(TOKEN);
    expect(readSessionToken(`faro_session=${TOKEN}`)).toBeUndefined();
    expect(readSessionToken(`${SESSION_COOKIE}=${TOKEN}'--`)).toBeUndefined();
    expect(readSessionToken(`${SESSION_COOKIE}=`)).toBeUndefined();
    expect(readSessionToken(undefined)).toBeUndefined();
  });
});

describe('CsrfService (HMAC ligado a la sesión)', () => {
  const config = (secret: string) =>
    loadConfig({
      ALLOWED_ORIGINS: 'http://localhost:4200',
      DATABASE_URL: 'postgresql://faro:x@127.0.0.1:1/x',
      CSRF_SECRET: secret,
    });
  const csrf = new CsrfService(config('s'.repeat(40)));

  it('acepta el token de su sesión y rechaza el de otra', () => {
    const token = csrf.tokenFor('sesion-1');
    expect(csrf.isValid('sesion-1', token)).toBe(true);
    expect(csrf.isValid('sesion-2', token)).toBe(false);
  });

  it('rechaza ausente, alterado, demasiado largo o de otro secreto', () => {
    const token = csrf.tokenFor('sesion-1');
    expect(csrf.isValid('sesion-1', undefined)).toBe(false);
    expect(csrf.isValid('sesion-1', ['a', 'b'])).toBe(false);
    expect(csrf.isValid('sesion-1', `${token.slice(0, -1)}x`)).toBe(false);
    expect(csrf.isValid('sesion-1', 'x'.repeat(300))).toBe(false);
    expect(new CsrfService(config('t'.repeat(40))).isValid('sesion-1', token)).toBe(false);
  });
});
