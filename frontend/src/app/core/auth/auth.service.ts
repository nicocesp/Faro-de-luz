import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../api/api-base-url';

/** Respuesta de GET /auth/me y POST /auth/login (DOC-15, esquema Me). */
export interface SessionUser {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: 'OWNER' | 'ADMIN' | 'EDITOR';
  readonly permissions: readonly string[];
  readonly expiresAt: string;
}

/**
 * Estado de la sesión del CMS, solo en memoria.
 *
 * El secreto de sesión vive en la cookie HttpOnly `__Host-faro_session`, que el
 * navegador envía solo; este servicio nunca lo ve. El token CSRF se pide a
 * GET /auth/csrf y se guarda en un campo privado (no en localStorage ni
 * sessionStorage): al recargar la página se vuelve a pedir.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  private readonly current = signal<SessionUser | null>(null);
  /** Usuario autenticado, con los permisos efectivos que calcula la API. */
  readonly user = this.current.asReadonly();

  private csrf: string | null = null;
  private resolved = false;
  private pending: Promise<SessionUser | null> | null = null;

  csrfToken(): string | null {
    return this.csrf;
  }

  /** Los permisos vienen de la API; el cliente solo los usa para mostrar u ocultar. */
  hasPermission(code: string): boolean {
    return this.current()?.permissions.includes(code) ?? false;
  }

  /** Averigua una sola vez si la cookie del navegador corresponde a una sesión válida. */
  ensureSession(): Promise<SessionUser | null> {
    if (this.resolved) return Promise.resolve(this.current());
    this.pending ??= this.fetchSession().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  async login(email: string, password: string): Promise<SessionUser> {
    const me = await firstValueFrom(
      this.http.post<SessionUser>(`${this.baseUrl}/auth/login`, { email, password }),
    );
    await this.start(me);
    return me;
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post<null>(`${this.baseUrl}/auth/logout`, null));
    } finally {
      this.clear();
    }
  }

  /** Cambiar la contraseña revoca todas las sesiones, también la actual. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await firstValueFrom(
      this.http.post<null>(`${this.baseUrl}/auth/password`, { currentPassword, newPassword }),
    );
    this.clear();
  }

  async requestRecovery(email: string): Promise<void> {
    await firstValueFrom(this.http.post<null>(`${this.baseUrl}/auth/recovery`, { email }));
  }

  async completeRecovery(token: string, password: string): Promise<void> {
    await firstValueFrom(
      this.http.post<null>(`${this.baseUrl}/auth/recovery/complete`, { token, password }),
    );
  }

  async acceptInvitation(token: string, password: string): Promise<void> {
    await firstValueFrom(
      this.http.post<null>(`${this.baseUrl}/auth/invitations/accept`, { token, password }),
    );
  }

  /** Olvida la sesión en memoria (tras logout, 401 o cambio de contraseña). */
  clear(): void {
    this.current.set(null);
    this.csrf = null;
    this.resolved = true;
  }

  private async fetchSession(): Promise<SessionUser | null> {
    try {
      const me = await firstValueFrom(this.http.get<SessionUser>(`${this.baseUrl}/auth/me`));
      await this.start(me);
      return me;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        this.clear();
        return null;
      }
      // Servidor inaccesible u otro fallo: no se asume sesión y se reintenta en la próxima navegación.
      return null;
    }
  }

  private async start(me: SessionUser): Promise<void> {
    const { csrfToken } = await firstValueFrom(
      this.http.get<{ csrfToken: string }>(`${this.baseUrl}/auth/csrf`),
    );
    this.csrf = csrfToken;
    this.current.set(me);
    this.resolved = true;
  }
}
