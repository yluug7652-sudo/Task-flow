import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { TenantDatabaseService } from './tenant-database.service';

@Module({ providers: [PrismaService, TenantDatabaseService], exports: [TenantDatabaseService] })
export class DatabaseModule {}
