import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { healthResponseSchema, type HealthResponse } from '@taskflow/shared';
import { PrismaService } from './prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async health(): Promise<HealthResponse> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return healthResponseSchema.parse({ status: 'ok', database: 'up' });
    } catch {
      // Never leak connection strings or database error details.
      throw new ServiceUnavailableException('Database unavailable');
    }
  }
}
