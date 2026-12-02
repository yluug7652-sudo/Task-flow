import { Module } from "@nestjs/common";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { AuthLimiter } from "./auth.limiter";
import { AuthMailer } from "./auth.mail";
import { PrismaService } from "../../prisma.service";
import { DatabaseModule } from "../../database/database.module";
@Module({
  imports: [DatabaseModule],
  controllers: [AuthController],
  exports: [AuthService, AuthLimiter],
  providers: [AuthService, AuthLimiter, AuthMailer, PrismaService],
})
export class AuthModule {}
