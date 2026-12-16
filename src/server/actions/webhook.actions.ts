"use server";

import type { WebhookEndpointInput } from "@/lib/validation/settings";
import { WebhookService } from "@/server/services/webhook.service";
import { kickWebhookDispatcher } from "./_dispatch";
import { settingsAction } from "./_settings";

/** The signing secret is returned once here; later only via revealWebhookSecretAction. */
export async function createWebhookAction(slug: string, input: WebhookEndpointInput) {
  return settingsAction(slug, "settings.webhooks", (ctx) => WebhookService.create(ctx, input));
}

export async function updateWebhookAction(slug: string, id: string, input: WebhookEndpointInput) {
  return settingsAction(slug, "settings.webhooks", async (ctx) => {
    await WebhookService.update(ctx, String(id), input);
    return null;
  });
}

export async function setWebhookEnabledAction(slug: string, id: string, enabled: boolean) {
  return settingsAction(slug, "settings.webhooks", async (ctx) => {
    await WebhookService.setEnabled(ctx, String(id), Boolean(enabled));
    return null;
  });
}

export async function deleteWebhookAction(slug: string, id: string) {
  return settingsAction(slug, "settings.webhooks", async (ctx) => {
    await WebhookService.remove(ctx, String(id));
    return null;
  });
}

export async function revealWebhookSecretAction(slug: string, id: string) {
  return settingsAction(slug, "settings.webhooks", (ctx) => WebhookService.revealSecret(ctx, String(id)));
}

export async function rotateWebhookSecretAction(slug: string, id: string) {
  return settingsAction(slug, "settings.webhooks", (ctx) => WebhookService.rotateSecret(ctx, String(id)));
}

export async function sendTestWebhookAction(slug: string, input: { endpointId: string; event: string }) {
  return settingsAction(slug, "settings.webhooks", (ctx) => WebhookService.sendTest(ctx, String(input.endpointId), String(input.event)));
}

export async function redeliverWebhookAction(slug: string, deliveryId: string) {
  return settingsAction(slug, "settings.webhooks", async (ctx) => {
    const r = await WebhookService.redeliver(ctx, String(deliveryId));
    kickWebhookDispatcher();
    return r;
  });
}
