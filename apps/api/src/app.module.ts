import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { z } from 'zod';
import { HealthController } from './health.controller';
import { PrismaService } from './prisma.service';

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().default('127.0.0.1'),
  WEB_ORIGIN: z.string().url(),
});
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: '../../.env', validate: (env) => environmentSchema.parse(env) })],
  controllers: [HealthController],
  providers: [PrismaService],
})
export class AppModule {}
