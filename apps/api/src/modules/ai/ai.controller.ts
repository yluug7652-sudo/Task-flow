import { All, Controller, NotFoundException, Req, Res } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  aiApplySchema,
  aiAssistantRequestSchema,
  aiBreakdownRequestSchema,
  aiDailyPlanRequestSchema,
  aiInsightsQuerySchema,
  aiInsightsSummaryRequestSchema,
  aiParseTaskRequestSchema,
  aiPrioritiesRequestSchema,
  aiScheduleRequestSchema,
  aiSettingsUpdateSchema,
  aiSuggestionListQuerySchema,
} from "@taskflow/shared";
import { TeamHttp, parseInput, type TeamContext } from "../organizations/team-http";
import { AiService } from "./ai.service";
import { AiApplyService } from "./ai-apply.service";

/**
 * PHASE9 HTTP boundary (thin): shared TeamHttp gives no-store, request id, exact Origin + CSRF for
 * mutations, Redis IP/user limits and the sanitized error envelope. Generation endpoints get an extra
 * per-user AI rate limit; plan/member quotas and the budget cap are enforced in AiUsageService.
 */
@Controller()
export class AiController {
  constructor(
    private readonly http: TeamHttp,
    private readonly ai: AiService,
    private readonly applier: AiApplyService,
    private readonly config: ConfigService,
  ) {}
  @All(["organizations/:organizationId/ai", "organizations/:organizationId/ai/{*path}"])
  handle(@Req() req: Request, @Res() res: Response) {
    return this.http.handle(req, res, "ai", async (ctx: TeamContext) => {
      const user = ctx.principal.user.id;
      const [, org, , a, b, c, ...rest] = req.path.split("/").filter(Boolean);
      if (rest.length) throw new NotFoundException();
      parseInput(z.uuid(), org);
      const o = org!;
      const generate = async () =>
        ctx.limiter.hit("ai-generate", user, this.config.getOrThrow<number>("AI_USER_RATE_LIMIT"), 60);
      const m = req.method;
      if (m === "GET" && a === "status" && !b) return { body: await this.ai.status(user, o) };
      if (m === "PATCH" && a === "settings" && !b) {
        await ctx.limiter.hit("ai-settings", user, 20, 3600);
        return { status: 200, body: await this.ai.updateSettings(user, o, parseInput(aiSettingsUpdateSchema, req.body)) };
      }
      if (m === "GET" && a === "usage" && !b) return { body: await this.ai.usageReport(user, o) };
      if (m === "GET" && a === "options" && !b) return { body: await this.ai.options(user, o) };
      if (m === "GET" && a === "insights" && !b)
        return { body: await this.ai.insights(user, o, parseInput(aiInsightsQuerySchema, req.query)) };
      if (m === "GET" && a === "suggestions" && !b)
        return { body: await this.ai.list(user, o, parseInput(aiSuggestionListQuerySchema, req.query)) };
      if (a === "suggestions" && b) {
        parseInput(z.uuid(), b);
        if (m === "GET" && !c) return { body: await this.ai.detail(user, o, b) };
        if (m === "POST" && c === "apply") {
          await ctx.limiter.hit("ai-apply", user, 30, 60);
          return { status: 200, body: await this.applier.apply(user, o, b, parseInput(aiApplySchema, req.body)) };
        }
        if (m === "POST" && c === "dismiss") return { status: 200, body: await this.ai.dismiss(user, o, b) };
        throw new NotFoundException();
      }
      if (m !== "POST" || c) throw new NotFoundException();
      if (a === "insights" && b === "summary") {
        const input = parseInput(aiInsightsSummaryRequestSchema, req.body);
        await generate();
        return { body: await this.ai.insightsSummary(user, o, input) };
      }
      if (b) throw new NotFoundException();
      switch (a) {
        case "breakdown": {
          const input = parseInput(aiBreakdownRequestSchema, req.body);
          await generate();
          return { body: await this.ai.breakdown(user, o, input) };
        }
        case "parse": {
          const input = parseInput(aiParseTaskRequestSchema, req.body);
          await generate();
          return { body: await this.ai.parse(user, o, input) };
        }
        case "assistant": {
          const input = parseInput(aiAssistantRequestSchema, req.body);
          await generate();
          return { body: await this.ai.assistant(user, o, input) };
        }
        case "priorities": {
          const input = parseInput(aiPrioritiesRequestSchema, req.body);
          await generate();
          return { body: await this.ai.priorities(user, o, input) };
        }
        case "schedule": {
          const input = parseInput(aiScheduleRequestSchema, req.body);
          await generate();
          return { body: await this.ai.plan(user, o, "SMART_SCHEDULING", input) };
        }
        case "daily-plan": {
          const input = parseInput(aiDailyPlanRequestSchema, req.body);
          await generate();
          return { body: await this.ai.plan(user, o, "DAILY_PLANNING", input) };
        }
      }
      throw new NotFoundException();
    });
  }
}
