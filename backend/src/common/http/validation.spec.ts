import 'reflect-metadata';
import { Type } from 'class-transformer';
import { IsInt, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { ApiException } from '../errors/api-error.js';
import { createValidationPipe } from './validation.js';

class AddressDto {
  @IsString()
  city!: string;
}

class SampleDto {
  @IsString()
  @MaxLength(5)
  name!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @ValidateNested()
  @Type(() => AddressDto)
  address!: AddressDto;
}

const pipe = createValidationPipe();
const metadata = { type: 'body' as const, metatype: SampleDto };

async function rejectionOf(value: unknown): Promise<ApiException> {
  try {
    await pipe.transform(value, metadata);
  } catch (error) {
    if (error instanceof ApiException) return error;
    throw error;
  }
  throw new Error('Se esperaba ApiException');
}

describe('createValidationPipe', () => {
  it('acepta y transforma un cuerpo válido', async () => {
    const result: unknown = await pipe.transform(
      { name: 'Ana', quantity: 2, address: { city: 'Circasia' } },
      metadata,
    );
    expect(result).toBeInstanceOf(SampleDto);
  });

  it('rechaza propiedades desconocidas con 400 INVALID_REQUEST', async () => {
    const error = await rejectionOf({
      name: 'Ana',
      quantity: 2,
      address: { city: 'Circasia' },
      role: 'OWNER',
    });
    expect(error.getStatus()).toBe(400);
    expect(error.code).toBe('INVALID_REQUEST');
    expect(error.fieldErrors).toEqual([
      expect.objectContaining({ field: 'role', code: 'WHITELIST_VALIDATION' }),
    ]);
  });

  it('informa cada campo inválido, incluidos los anidados', async () => {
    const error = await rejectionOf({ name: 'Demasiado largo', quantity: 0, address: {} });
    const fields = (error.fieldErrors ?? []).map(({ field, code }) => `${field}:${code}`);
    expect(fields).toEqual(
      expect.arrayContaining(['name:MAX_LENGTH', 'quantity:MIN', 'address.city:IS_STRING']),
    );
  });
});
