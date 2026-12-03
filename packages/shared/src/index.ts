import { z } from "zod";
export const healthResponseSchema = z.object({
  status: z.literal("ok"),
  database: z.literal("up"),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export * from "./common";
export * from "./tasks";
export * from "./resources";
export * from "./realtime";
export * from "./auth";

export * from "./task-engine";
export * from "./projects-engine";

export * from "./calendar-engine";

export * from "./team";
export * from "./notifications";
export * from "./ai";
