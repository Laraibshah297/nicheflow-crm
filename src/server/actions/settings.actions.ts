"use server";

import type { FieldDefinitionInput, GeneralSettingsInput, StageInput, TerminologyInput } from "@/lib/validation/settings";
import { SettingsService } from "@/server/services/settings.service";
import type { FieldTarget } from "@/types/blueprint";
import { settingsAction } from "./_settings";

export async function updateGeneralSettingsAction(slug: string, input: GeneralSettingsInput) {
  return settingsAction(slug, "settings.general", (ctx) => SettingsService.updateGeneral(ctx, input));
}

export async function updateTerminologyAction(slug: string, input: TerminologyInput) {
  return settingsAction(slug, "settings.terminology", async (ctx) => {
    await SettingsService.updateTerminology(ctx, input);
    return null;
  });
}

export async function renamePipelineAction(slug: string, input: { pipelineId: string; name: string }) {
  return settingsAction(slug, "settings.pipelines", async (ctx) => {
    await SettingsService.renamePipeline(ctx, input);
    return null;
  });
}

export async function upsertStageAction(slug: string, input: StageInput) {
  return settingsAction(slug, "settings.pipelines", (ctx) => SettingsService.upsertStage(ctx, input));
}

export async function reorderStagesAction(slug: string, input: { pipelineId: string; ids: string[] }) {
  return settingsAction(slug, "settings.pipelines", async (ctx) => {
    await SettingsService.reorderStages(ctx, input);
    return null;
  });
}

export async function deleteStageAction(slug: string, input: { id: string; moveDealsToStageId?: string }) {
  return settingsAction(slug, "settings.pipelines", (ctx) => SettingsService.deleteStage(ctx, input));
}

export async function upsertCustomFieldAction(slug: string, input: FieldDefinitionInput) {
  return settingsAction(slug, "settings.fields", (ctx) => SettingsService.upsertField(ctx, input));
}

export async function archiveCustomFieldAction(slug: string, id: string, archived: boolean) {
  return settingsAction(slug, "settings.fields", async (ctx) => {
    await SettingsService.setFieldArchived(ctx, String(id), Boolean(archived));
    return null;
  });
}

export async function reorderCustomFieldsAction(slug: string, input: { target: FieldTarget; ids: string[] }) {
  return settingsAction(slug, "settings.fields", async (ctx) => {
    await SettingsService.reorderFields(ctx, input);
    return null;
  });
}
