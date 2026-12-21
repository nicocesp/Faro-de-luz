import { Module } from '@nestjs/common';
import { AccessRepository } from './access-repository.js';

@Module({ providers: [AccessRepository], exports: [AccessRepository] })
export class AuthorizationModule {}
