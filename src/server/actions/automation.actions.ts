"use server";

import type { AutomationInput } from "@/lib/validation/settings";
import { AutomationService } from "@/server/services/automation.service";
import { settingsAction } from "./_settings";

export async function upsertAutomationAction(slug: string, input: AutomationInput) {
  return settingsAction(slug, "settings.automations", (ctx) => AutomationService.upsert(ctx, input));
}

export async function setAutomationEnabledAction(slug: string, id: string, enabled: boolean) {
  return settingsAction(slug, "settings.automations", async (ctx) => {
    await AutomationService.setEnabled(ctx, String(id), Boolean(enabled));
    return null;
  });
}

export async function deleteAutomationAction(slug: string, id: string) {
  return settingsAction(slug, "settings.automations", async (ctx) => {
    await AutomationService.remove(ctx, String(id));
    return null;
  });
}
