import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from './api-base-url';
import { HealthService } from './health.service';

describe('HealthService', () => {
  let service: HealthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(HealthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  it('usa /api/v1 como URL base por defecto', () => {
    expect(TestBed.inject(API_BASE_URL)).toBe('/api/v1');
  });

  it('consulta GET /api/v1/health y devuelve la respuesta del contrato', async () => {
    const result = firstValueFrom(service.check());
    const request = http.expectOne('/api/v1/health');
    expect(request.request.method).toBe('GET');
    request.flush({ status: 'ok' });
    await expect(result).resolves.toEqual({ status: 'ok' });
  });
});
