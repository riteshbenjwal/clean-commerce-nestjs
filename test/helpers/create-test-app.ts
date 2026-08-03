import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { App } from 'supertest/types';
import { AppModule } from '../../src/app.module';
import { ApplicationExceptionFilter } from '../../src/shared/infrastructure/filters/application-exception.filter';
import { DomainExceptionFilter } from '../../src/shared/infrastructure/filters/domain-exception.filter';

/**
 * Boots the real AppModule the same way main.ts does (validation + filters),
 * so e2e HTTP tests exercise production request handling.
 */
export async function createTestApp(): Promise<INestApplication<App>> {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication({
    rawBody: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
    }),
  );
  app.useGlobalFilters(
    new ApplicationExceptionFilter(),
    new DomainExceptionFilter(),
  );

  await app.init();
  return app;
}
