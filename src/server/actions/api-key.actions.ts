"use server";

import { ApiKeyService } from "@/server/services/api-key.service";
import { settingsAction } from "./_settings";

/** The secret is in this response only. */
export async function createApiKeyAction(slug: string, input: { name: string }) {
  return settingsAction(slug, "settings.api", (ctx) => ApiKeyService.create(ctx, input));
}

export async function revokeApiKeyAction(slug: string, id: string) {
  return settingsAction(slug, "settings.api", async (ctx) => {
    await ApiKeyService.revoke(ctx, String(id));
    return null;
  });
}
