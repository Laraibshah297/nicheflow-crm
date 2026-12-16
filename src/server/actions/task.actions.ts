"use server";

import type { CreateTaskInput } from "@/lib/validation/records";
import { TaskService } from "@/server/services/task.service";
import { recordAction } from "./_records";

export async function updateTaskAction(slug: string, id: string, input: CreateTaskInput) {
  return recordAction(slug, async (ctx) => {
    const t = await TaskService.update(ctx, String(id), input);
    return { id: t.id };
  });
}

export async function deleteTaskAction(slug: string, id: string) {
  return recordAction(slug, async (ctx) => {
    await TaskService.remove(ctx, String(id));
    return null;
  });
}
