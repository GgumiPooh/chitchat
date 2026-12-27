import { apiError } from "@/shared/api";
import { getSessionContext, withEncryptedRoute } from "@/shared/auth";
import { A_MINUTE } from "@/shared/lib";
import { NextResponse } from "next/server";
import { z } from "zod";

const diagnosticSchema = z.object({
  step: z.string().min(1).max(64),
  errorName: z.string().max(128).optional(),
  errorMessage: z.string().max(500).optional(),
  permissionBefore: z.string().max(32).optional(),
  permissionAfter: z.string().max(32).optional(),
  requestResult: z.string().max(32).optional(),
  swState: z.string().max(64).optional(),
  swScriptUrl: z.string().max(256).optional(),
  hasController: z.boolean().optional(),
  standalone: z.boolean().optional(),
  hasWindowPushManager: z.boolean().optional(),
  hasExistingSubscription: z.boolean().optional(),
  vapidLength: z.number().int().min(0).max(256).optional(),
  isDormant: z.boolean().optional(),
  elapsedMs: z
    .number()
    .int()
    .min(0)
    .max(2 * A_MINUTE)
    .optional(),
});

/** Records client-side Web Push subscribe failures in server logs for iOS PWA diagnostics (never stores secrets or endpoints). */
export const POST = withEncryptedRoute(async (request: Request) => {
  const context = await getSessionContext();

  if (!context) {
    return apiError("unauthorized");
  }

  const body = diagnosticSchema.safeParse(await request.json().catch(() => null));

  if (!body.success) {
    return apiError("invalid_request");
  }

  console.warn(
    "[push-diagnostic]",
    JSON.stringify({
      userId: context.user.id,
      sessionId: context.session.id,
      ua: request.headers.get("user-agent") ?? "",
      ...body.data,
    }),
  );

  return new NextResponse(null, { status: 204 });
});
