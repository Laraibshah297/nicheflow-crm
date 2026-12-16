/** Phase 6 against a real DB: settings, members/invites, webhook dispatcher + HMAC, automations. Needs DATABASE_URL. */
import "dotenv/config";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptSecret, verifyWebhook } from "@/lib/crypto";
import { addDaysIso, todayIn } from "@/lib/kpi";
import { prisma } from "@/lib/prisma";
import { AutomationService } from "@/server/services/automation.service";
import { DealService } from "@/server/services/deal.service";
import { EntityService } from "@/server/services/entity.service";
import { MemberService } from "@/server/services/member.service";
import { SettingsService } from "@/server/services/settings.service";
import { TenantService } from "@/server/services/tenant.service";
import { MAX_ATTEMPTS, RETRY_DELAYS_MS, WebhookDispatcher } from "@/server/services/webhook-dispatcher";
import { WebhookService } from "@/server/services/webhook.service";
import type { ServiceContext } from "@/types/context";

const run = process.env.DATABASE_URL ? describe : describe.skip;
const suffix = `s${Date.now().toString(36)}`;

type Hit = { headers: http.IncomingHttpHeaders; body: string; path: string };

run("Phase 6 settings, members, webhooks, automations (db)", () => {
  let owner: ServiceContext;
  let admin: ServiceContext;
  let ownerUserId: string;
  const stage: Record<string, { id: string; isWon: boolean }> = {};
  let pipelineId: string;
  let entityId: string;
  let server: http.Server;
  let base: string;
  const hits: Hit[] = [];
  let failNext = 0;

  beforeAll(async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE_URLS = "true"; // receiver runs on 127.0.0.1
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        hits.push({ headers: req.headers, body, path: req.url ?? "" });
        if (req.url?.startsWith("/fail") || failNext-- > 0) {
          res.writeHead(500).end("nope");
        } else res.writeHead(200, { "content-type": "text/plain" }).end("ok");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const u = await prisma.user.create({ data: { email: `o@${suffix}.test` } });
    ownerUserId = u.id;
    const a = await prisma.user.create({ data: { email: `a@${suffix}.test` } });
    const { tenant, membership } = await TenantService.createWorkspace(u.id, { name: `Phase6 ${suffix}`, nicheKey: "dental", demoData: false, timezone: "Asia/Karachi" });
    owner = { tenantId: tenant.id, slug: tenant.slug, niche: "dental", terminology: tenant.terminology as ServiceContext["terminology"], membershipId: membership.id, role: "OWNER", timezone: "Asia/Karachi" };
    const am = await prisma.membership.create({ data: { tenantId: tenant.id, userId: a.id, role: "ADMIN" } });
    admin = { ...owner, membershipId: am.id, role: "ADMIN" };
    const p = await prisma.pipeline.findFirstOrThrow({ where: { tenantId: tenant.id, key: "treatment" }, include: { stages: true } });
    pipelineId = p.id;
    for (const s of p.stages) stage[s.key] = { id: s.id, isWon: s.isWon };
    entityId = (await EntityService.create(owner, { name: "Hook Patient", phone: "+92 300 0000001", customData: {} })).id;
  });

  afterAll(async () => {
    server?.close();
    if (owner) await prisma.tenant.deleteMany({ where: { id: owner.tenantId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${suffix}.test` } } });
    await prisma.$disconnect();
  });

  // ── Settings ──────────────────────────────────────────────────────────────
  it("updates general settings and terminology, with audit rows", async () => {
    await SettingsService.updateGeneral(admin, { name: "Renamed Clinic", timezone: "Asia/Dubai", currency: "aed", staffSeesAllRecords: false });
    const t = await prisma.tenant.findUniqueOrThrow({ where: { id: owner.tenantId } });
    expect(t).toMatchObject({ name: "Renamed Clinic", timezone: "Asia/Dubai", currency: "AED", settings: expect.objectContaining({ staffSeesAllRecords: false, bookingResources: expect.any(Array) }) });
    await expect(SettingsService.updateGeneral(admin, { name: "X", timezone: "Nowhere/City", currency: "AED", staffSeesAllRecords: true })).rejects.toThrow();

    const terms = { ...owner.terminology, entity: { singular: "Client", plural: "Clients" } };
    await SettingsService.updateTerminology(admin, terms);
    expect(((await prisma.tenant.findUniqueOrThrow({ where: { id: owner.tenantId } })).terminology as typeof terms).entity.plural).toBe("Clients");
    const audits = await prisma.auditLog.findMany({ where: { tenantId: owner.tenantId, action: "update", resourceType: { in: ["Tenant", "Terminology"] } } });
    expect(audits.map((a) => a.resourceType).sort()).toEqual(["Tenant", "Terminology"]);
    expect(audits.find((a) => a.resourceType === "Tenant")?.changes).toMatchObject({ currency: ["PKR", "AED"] });
  });

  it("creates stages before the terminal columns, enforces one won stage, and reclassifies deals when flags change", async () => {
    const created = await SettingsService.upsertStage(admin, { pipelineId, name: "Second Opinion", color: "#0EA5E9", probability: 30 });
    expect(created.key).toBe("second_opinion");
    const dup = await SettingsService.upsertStage(admin, { pipelineId, name: "Second opinion!", color: "#0EA5E9", probability: 30 });
    expect(dup.key).toBe("second_opinion_2");
    const order = (await SettingsService.pipelines(admin)).find((p) => p.id === pipelineId)!.stages;
    const idx = (k: string) => order.findIndex((s) => s.key === k);
    expect(idx("second_opinion")).toBeLessThan(idx("completed"));
    expect(order.at(-1)?.isLost || order.at(-1)?.isWon).toBe(true);

    await expect(SettingsService.upsertStage(admin, { pipelineId, id: created.id, name: "Second Opinion", color: "#0EA5E9", probability: 30, isWon: true })).rejects.toThrow(/already the won stage/);

    // A deal on the won stage is reopened when the stage stops being "won".
    const deal = await DealService.create(owner, { title: "Crown", entityId, stageId: stage.completed.id, value: 500, customData: { treatment_type: "Crown" } });
    expect((await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })).status).toBe("WON");
    const completed = order.find((s) => s.key === "completed")!;
    const r = await SettingsService.upsertStage(admin, { pipelineId, id: completed.id, name: "Completed", color: completed.color, probability: 100, isWon: false });
    expect(r.reclassified).toBe(1);
    expect(await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })).toMatchObject({ status: "OPEN", closedAt: null });
    await SettingsService.upsertStage(admin, { pipelineId, id: completed.id, name: "Completed", color: completed.color, probability: 5, isWon: true });
    expect(await prisma.pipelineStage.findUniqueOrThrow({ where: { id: completed.id } })).toMatchObject({ isWon: true, probability: 100 });
    expect((await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } })).status).toBe("WON");

    // Reorder must name every stage exactly once.
    await expect(SettingsService.reorderStages(admin, { pipelineId, ids: order.slice(1).map((s) => s.id) })).rejects.toThrow(/reload/);
    const reversed = order.map((s) => s.id).reverse();
    await SettingsService.reorderStages(admin, { pipelineId, ids: reversed });
    expect((await prisma.pipelineStage.findMany({ where: { pipelineId }, orderBy: { position: "asc" } })).map((s) => s.id)).toEqual(reversed);
    await SettingsService.reorderStages(admin, { pipelineId, ids: order.map((s) => s.id) });

    // Delete with deals requires a destination; deals move to the end of it and take its status.
    const holder = await DealService.create(owner, { title: "Opinion deal", entityId, stageId: created.id, value: 10, customData: { treatment_type: "Filling" } });
    await DealService.remove(owner, holder.id); // soft-deleted rows must move too (FK is RESTRICT)
    await DealService.create(owner, { title: "Opinion deal 2", entityId, stageId: created.id, value: 10, customData: { treatment_type: "Filling" } });
    await expect(SettingsService.deleteStage(admin, { id: created.id })).rejects.toThrow(/Choose a stage/);
    const moved = await SettingsService.deleteStage(admin, { id: created.id, moveDealsToStageId: completed.id });
    expect(moved.movedDeals).toBe(2);
    const onCompleted = await prisma.deal.findMany({ where: { stageId: completed.id }, orderBy: { position: "asc" } });
    expect(onCompleted.map((d) => d.title)).toEqual(["Crown", "Opinion deal", "Opinion deal 2"]);
    expect(onCompleted.every((d) => d.status === "WON" && d.closedAt)).toBe(true);
    await SettingsService.deleteStage(admin, { id: dup.id });
    const left = await prisma.pipelineStage.findMany({ where: { pipelineId }, orderBy: { position: "asc" } });
    expect(left.map((s) => s.position)).toEqual(left.map((_, i) => i));
  });

  it("creates custom fields with stable unique keys, keeps type fixed, archives", async () => {
    const f = await SettingsService.upsertField(admin, { target: "ENTITY", label: "Preferred Dentist", type: "select", options: ["Dr A", "Dr B"], filterable: true });
    expect(f.key).toBe("preferred_dentist");
    const g = await SettingsService.upsertField(admin, { target: "ENTITY", label: "Preferred dentist", type: "text" });
    expect(g.key).toBe("preferred_dentist_2");
    await expect(SettingsService.upsertField(admin, { id: f.id, target: "ENTITY", label: "Preferred Dentist", type: "text" })).rejects.toThrow(/type/);
    await SettingsService.upsertField(admin, { id: f.id, target: "ENTITY", label: "Dentist", type: "select", options: ["Dr A", "Dr B", "Dr C"], min: 1 });
    const row = await prisma.customFieldDefinition.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ key: "preferred_dentist", label: "Dentist", options: ["Dr A", "Dr B", "Dr C"], validation: { min: 1 }, isSystem: false });
    await SettingsService.setFieldArchived(admin, g.id, true);
    expect((await SettingsService.fields(admin)).find((x) => x.id === g.id)?.archived).toBe(true);
    // Live forms only see non-archived defs: the record can now be saved with the select value.
    await EntityService.update(owner, entityId, { name: "Hook Patient", phone: "+92 300 0000001", customData: { preferred_dentist: "Dr C" } });
  });

  // ── Members ───────────────────────────────────────────────────────────────
  it("invites by link, binds the invite to its email, and protects owners", async () => {
    await expect(MemberService.invite(admin, { email: "boss@x.test", role: "OWNER" })).rejects.toThrow(/Only an Owner/);
    await expect(MemberService.invite(admin, { email: `o@${suffix}.test`, role: "STAFF" })).rejects.toThrow(/already a member/);
    const first = await MemberService.invite(admin, { email: `New@${suffix}.test`, role: "MANAGER" });
    const second = await MemberService.invite(admin, { email: `new@${suffix}.test`, role: "STAFF" });
    expect(await MemberService.preview(first.token)).toEqual({ status: "invalid" }); // re-invite replaced it
    expect(await MemberService.preview(second.token)).toMatchObject({ status: "pending", role: "STAFF", email: `new@${suffix}.test` });
    const listed = await MemberService.list(admin);
    expect(listed.invitations).toHaveLength(1);
    expect(listed.invitations[0].token).toBe(second.token); // admins can copy the link again
    const stored = await prisma.invitation.findUniqueOrThrow({ where: { id: second.id } });
    expect(stored.tokenHash).not.toContain(second.token);

    const stranger = await prisma.user.create({ data: { email: `other@${suffix}.test` } });
    await expect(MemberService.accept({ id: stranger.id, email: stranger.email! }, second.token)).rejects.toThrow(/Sign in with that email/);
    const invitee = await prisma.user.create({ data: { email: `NEW@${suffix}.test`.toLowerCase() } });
    expect(await MemberService.accept({ id: invitee.id, email: invitee.email! }, second.token)).toEqual({ slug: owner.slug });
    const m = await prisma.membership.findFirstOrThrow({ where: { tenantId: owner.tenantId, userId: invitee.id } });
    expect(m.role).toBe("STAFF");
    await expect(MemberService.accept({ id: invitee.id, email: invitee.email! }, second.token)).rejects.toThrow(/already used/);
    expect((await prisma.invitation.findUniqueOrThrow({ where: { id: second.id } })).tokenEnc).toBeNull();

    const expired = await MemberService.invite(admin, { email: `late@${suffix}.test`, role: "STAFF" }, new Date(Date.now() - 8 * 86_400_000));
    expect((await MemberService.preview(expired.token)).status).toBe("expired");

    // Roles: no self-change, admins can't touch owners, last owner stays.
    await expect(MemberService.changeRole(admin, { membershipId: admin.membershipId, role: "OWNER" })).rejects.toThrow(/own role/);
    await expect(MemberService.changeRole(admin, { membershipId: owner.membershipId, role: "STAFF" })).rejects.toThrow(/Only an Owner/);
    await expect(MemberService.remove(admin, owner.membershipId)).rejects.toThrow(/Only an Owner/);
    await MemberService.changeRole(admin, { membershipId: m.id, role: "MANAGER" });
    await MemberService.changeRole(owner, { membershipId: admin.membershipId, role: "OWNER" });
    // Contexts are rebuilt per request; the promoted admin is now an Owner and may demote the other Owner.
    await MemberService.changeRole({ ...admin, role: "OWNER" }, { membershipId: owner.membershipId, role: "ADMIN" });
    await expect(MemberService.changeRole({ ...owner, role: "ADMIN" }, { membershipId: admin.membershipId, role: "STAFF" })).rejects.toThrow(/Only an Owner/);
    await expect(MemberService.changeRole({ ...admin, role: "OWNER" }, { membershipId: admin.membershipId, role: "STAFF" })).rejects.toThrow(/own role/);
    // restore
    await prisma.membership.update({ where: { id: owner.membershipId }, data: { role: "OWNER" } });
    await prisma.membership.update({ where: { id: admin.membershipId }, data: { role: "ADMIN" } });
    // Removing a member keeps their records but clears ownership.
    await prisma.entity.update({ where: { id: entityId }, data: { ownerId: m.id } });
    await MemberService.remove(admin, m.id);
    expect((await prisma.entity.findUniqueOrThrow({ where: { id: entityId } })).ownerId).toBeNull();
    expect(ownerUserId).toBeTruthy();
  });

  // ── Webhooks ──────────────────────────────────────────────────────────────
  it("stores secrets encrypted, signs deliveries, retries on the documented schedule, and auto-disables", async () => {
    await expect(WebhookService.create(admin, { url: "ftp://nope", events: ["*"] })).rejects.toThrow();
    process.env.WEBHOOK_ALLOW_PRIVATE_URLS = "false";
    await expect(WebhookService.create(admin, { url: `${base}/ok`, events: ["*"] })).rejects.toThrow(/Private/);
    process.env.WEBHOOK_ALLOW_PRIVATE_URLS = "true";

    const ok = await WebhookService.create(admin, { url: `${base}/ok`, events: ["stage.changed", "deal.won"], description: "n8n" });
    expect(ok.secret).toMatch(/^whsec_/);
    const row = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: ok.id } });
    expect(row.secretEnc).not.toContain(ok.secret);
    expect(decryptSecret(row.secretEnc)).toBe(ok.secret);
    expect(await WebhookService.revealSecret(admin, ok.id)).toBe(ok.secret);

    // A real stage move → outbox row → dispatcher → signed POST.
    const deal = await DealService.create(owner, { title: "Hook deal", entityId, stageId: stage.new_enquiry.id, value: 900, customData: { treatment_type: "Filling" } });
    hits.length = 0;
    await DealService.move(owner, { dealId: deal.id, toStageId: stage.diagnosis_estimate.id, beforeId: null, afterId: null });
    const pending = await prisma.webhookDelivery.findFirstOrThrow({ where: { endpointId: ok.id, event: "stage.changed" } });
    expect(pending.status).toBe("PENDING");
    const stats = await WebhookDispatcher.run({ tenantId: owner.tenantId });
    expect(stats.succeeded).toBeGreaterThanOrEqual(1);
    const hit = hits.find((h) => h.headers["x-nicheflow-event"] === "stage.changed")!;
    expect(hit.headers["x-nicheflow-delivery"]).toBe(pending.id);
    expect(hit.headers["user-agent"]).toBe("NicheFlow-Webhooks/1.0");
    expect(verifyWebhook(ok.secret, hit.headers["x-nicheflow-timestamp"] as string, hit.body, hit.headers["x-nicheflow-signature"] as string)).toBe(true);
    expect(JSON.parse(hit.body)).toMatchObject({ type: "stage.changed", tenant: { slug: owner.slug }, data: { toStage: { key: "diagnosis_estimate" } } });
    expect(await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "SUCCEEDED", attempt: 1, responseStatus: 200 });
    expect((await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: ok.id } })).lastSuccessAt).not.toBeNull();

    // Failing endpoint: 6 attempts at +1m, +5m, +30m, +2h, +12h, then FAILED.
    const bad = await WebhookService.create(admin, { url: `${base}/fail`, events: ["deal.won"] });
    await DealService.move(owner, { dealId: deal.id, toStageId: stage.completed.id, beforeId: null, afterId: null });
    const d = await prisma.webhookDelivery.findFirstOrThrow({ where: { endpointId: bad.id } });
    let now = new Date();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const t = now;
      await WebhookDispatcher.run({ tenantId: owner.tenantId, now: () => t });
      const after = await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } });
      expect(after.attempt).toBe(attempt);
      if (attempt < MAX_ATTEMPTS) {
        expect(after.status).toBe("PENDING");
        expect(after.nextAttemptAt.getTime() - t.getTime()).toBe(RETRY_DELAYS_MS[attempt - 1]);
        // not due yet → nothing claimed
        expect((await WebhookDispatcher.run({ tenantId: owner.tenantId, now: () => t })).claimed).toBe(0);
        now = new Date(after.nextAttemptAt.getTime() + 1000);
      } else expect(after).toMatchObject({ status: "FAILED", responseStatus: 500, responseBody: "nope" });
    }
    expect((await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: bad.id } })).failureCount).toBe(MAX_ATTEMPTS);

    // 20 consecutive failures disable the endpoint.
    await prisma.webhookEndpoint.update({ where: { id: bad.id }, data: { failureCount: 19 } });
    const r = await WebhookService.redeliver(admin, d.id);
    await WebhookDispatcher.run({ tenantId: owner.tenantId });
    const disabled = await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: bad.id } });
    expect(disabled).toMatchObject({ enabled: false, failureCount: 20, disabledReason: expect.stringMatching(/20 consecutive/) });
    expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: r.id } })).eventId).toBe(d.eventId);
    await expect(WebhookService.redeliver(admin, d.id)).rejects.toThrow(/Enable the endpoint/);
    await WebhookService.setEnabled(admin, bad.id, true);
    expect(await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: bad.id } })).toMatchObject({ enabled: true, failureCount: 0, disabledReason: null });
  });

  it("sends a synchronous signed test event and logs it without retries", async () => {
    const ep = await WebhookService.create(admin, { url: `${base}/ok`, events: ["*"] });
    hits.length = 0;
    const res = await WebhookService.sendTest(admin, ep.id, "stage.changed");
    expect(res).toMatchObject({ ok: true, status: 200, body: "ok" });
    const body = JSON.parse(hits[0].body);
    expect(body).toMatchObject({ test: true, type: "stage.changed", meta: { terms: { entity: admin.terminology.entity.singular } }, data: { deal: { title: expect.any(String) } } });
    expect(verifyWebhook(ep.secret, hits[0].headers["x-nicheflow-timestamp"] as string, hits[0].body, hits[0].headers["x-nicheflow-signature"] as string)).toBe(true);
    expect(await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: res.deliveryId } })).toMatchObject({ status: "SUCCEEDED", attempt: 1 });

    failNext = 1;
    const fail = await WebhookService.sendTest(admin, ep.id, "deal.won");
    expect(fail).toMatchObject({ ok: false, status: 500 });
    expect((await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: fail.deliveryId } })).status).toBe("FAILED");
    expect((await prisma.webhookEndpoint.findUniqueOrThrow({ where: { id: ep.id } })).failureCount).toBe(0);

    const rotated = await WebhookService.rotateSecret(admin, ep.id);
    expect(rotated).not.toBe(ep.secret);
    expect(await WebhookService.revealSecret(admin, ep.id)).toBe(rotated);
    await WebhookService.remove(admin, ep.id);
    expect(await prisma.webhookDelivery.count({ where: { endpointId: ep.id } })).toBe(0);
  });

  // ── Automations ───────────────────────────────────────────────────────────
  it("runs event automations in the business transaction (stage + where filters)", async () => {
    // Dental blueprint: "Treatment completed → set next recall" creates a task.
    const deal = await DealService.create(owner, { title: "Scaling", entityId, stageId: stage.in_treatment.id, value: 100, customData: { treatment_type: "Scaling & Polishing" } });
    await DealService.move(owner, { dealId: deal.id, toStageId: stage.completed.id, beforeId: null, afterId: null });
    const task = await prisma.task.findFirstOrThrow({ where: { tenantId: owner.tenantId, dealId: deal.id } });
    expect(task).toMatchObject({ title: "Set next recall date", entityId, assigneeId: owner.membershipId });
    const runs = await prisma.auditLog.findMany({ where: { tenantId: owner.tenantId, resourceType: "Automation", action: "run" } });
    expect(runs.map((r) => r.changes)).toContainEqual(expect.objectContaining({ trigger: "stage.changed", result: { taskId: task.id } }));

    // Custom automation with a where-condition → custom webhook event.
    const ep = await WebhookService.create(admin, { url: `${base}/ok`, events: ["vip.created"] });
    await AutomationService.upsert(admin, {
      name: "VIP patient → webhook",
      trigger: { type: "event", event: "entity.created", where: [{ key: "preferred_dentist", op: "eq", value: "Dr C" }] },
      action: { type: "emit_webhook", event: "vip.created" },
    });
    await EntityService.create(owner, { name: "Not VIP", customData: { preferred_dentist: "Dr A" } });
    const vip = await EntityService.create(owner, { name: "VIP", customData: { preferred_dentist: "Dr C" } });
    const queued = await prisma.webhookDelivery.findMany({ where: { endpointId: ep.id } });
    expect(queued).toHaveLength(1);
    expect(queued[0].payload).toMatchObject({ type: "vip.created", data: { entity: { id: vip.id }, automation: { name: "VIP patient → webhook" } } });
    expect(await WebhookService.catalogue(admin)).toContain("vip.created");

    // Disabled automations don't fire.
    const list = await AutomationService.list(admin);
    const auto = list.find((a) => a.name === "VIP patient → webhook")!;
    expect(auto.runs30d).toBe(1);
    await AutomationService.setEnabled(admin, auto.id, false);
    await EntityService.create(owner, { name: "VIP 2", customData: { preferred_dentist: "Dr C" } });
    expect(await prisma.webhookDelivery.count({ where: { endpointId: ep.id } })).toBe(1);
  });

  it("runs date_field_due automations once per record per local day", async () => {
    const ep = await WebhookService.create(admin, { url: `${base}/ok`, events: ["recall.due"] });
    const tz = (await prisma.tenant.findUniqueOrThrow({ where: { id: owner.tenantId } })).timezone;
    const now = new Date();
    const today = todayIn(tz, now);
    const due = await EntityService.create(owner, { name: "Recall soon", customData: { next_recall_date: addDaysIso(today, 14) } });
    await EntityService.create(owner, { name: "Recall later", customData: { next_recall_date: addDaysIso(today, 15) } });
    const s1 = await AutomationService.runDaily(now, { tenantIds: [owner.tenantId] });
    expect(s1.errors).toBe(0);
    const rows = await prisma.webhookDelivery.findMany({ where: { endpointId: ep.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ type: "recall.due", data: { entity: { id: due.id }, dueDate: addDaysIso(today, 14), daysUntilDue: 14 } });
    await AutomationService.runDaily(now, { tenantIds: [owner.tenantId] });
    expect(await prisma.webhookDelivery.count({ where: { endpointId: ep.id } })).toBe(1);
    expect(await prisma.automationRun.count({ where: { tenantId: owner.tenantId } })).toBe(1);
  });
});
