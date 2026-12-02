import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  HttpException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createClient } from "redis";
import { digest } from "./auth.security";
@Injectable()
export class AuthLimiter implements OnModuleInit, OnModuleDestroy {
  private readonly redis;
  constructor(private readonly config: ConfigService) {
    this.redis = createClient({
      url: config.getOrThrow<string>("REDIS_URL"),
      socket: { connectTimeout: 3000, reconnectStrategy: false },
    });
    this.redis.on("error", () => {
      /* fail closed below; never log payloads */
    });
  }
  async onModuleInit() {
    await this.redis.connect();
  }
  async onModuleDestroy() {
    if (this.redis.isOpen) await this.redis.quit();
  }
  async hit(
    bucket: string,
    key: string,
    max: number,
    seconds: number,
  ): Promise<number> {
    try {
      if (!this.redis.isReady) throw new Error("Redis not ready");
      const result = (await this.redis.eval(
        "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return {n,redis.call('TTL',KEYS[1])}",
        {
          keys: [this.config.getOrThrow<string>("AUTH_RATE_NAMESPACE") + ":" + bucket + ":" + digest(key)],
          arguments: [String(seconds)],
        },
      )) as [number, number];
      if (result[0] > max)
        throw new HttpException(
          {
            statusCode: 429,
            message: "Too many requests",
            retryAfter: Math.max(1, result[1]),
          },
          429,
        );
      return result[0];
    } catch (e) {
      if (e instanceof HttpException) throw e;
      throw new ServiceUnavailableException(
        "Authentication temporarily unavailable",
      );
    }
  }
}
