import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: ConfigService) {
    super({ adapter: new PrismaPg({
      connectionString: config.getOrThrow<string>('DATABASE_URL'),
      connectionTimeoutMillis: 3000, max: 10,
    }) });
  }
  async onModuleInit(): Promise<void> {
    await this.$connect();
    const roles = await this.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    if (!roles[0] || roles[0].rolsuper || roles[0].rolbypassrls) {
      await this.$disconnect();
      throw new Error('Database runtime role must be NOSUPERUSER NOBYPASSRLS');
    }
  }
  async onModuleDestroy(): Promise<void> { await this.$disconnect(); }
}
