export const ROLES = ["OWNER", "ADMIN", "MANAGER", "STAFF"] as const;
export type Role = (typeof ROLES)[number];

/** Higher rank = more privilege. */
export const ROLE_RANK: Record<Role, number> = { OWNER: 40, ADMIN: 30, MANAGER: 20, STAFF: 10 };

export function hasRole(actual: Role, required: Role): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

/** Capability matrix — mirrors docs/01-PRD.md §5. */
export const CAPABILITIES = {
  "records.read": "STAFF",
  "records.write": "STAFF",
  "records.delete": "MANAGER",
  "records.reassign": "MANAGER",
  "records.export": "MANAGER",
  "records.import": "MANAGER",
  "trash.purge": "ADMIN",
  "invoices.settle": "MANAGER",
  "settings.general": "ADMIN",
  "settings.pipelines": "ADMIN",
  "settings.fields": "ADMIN",
  "settings.terminology": "ADMIN",
  "settings.webhooks": "ADMIN",
  "settings.api": "ADMIN",
  "settings.automations": "ADMIN",
  "settings.payments": "ADMIN",
  "members.manage": "ADMIN",
  "workspace.billing": "OWNER",
  "workspace.delete": "OWNER",
  "workspace.export": "OWNER",
} as const satisfies Record<string, Role>;
export type Capability = keyof typeof CAPABILITIES;

export function can(role: Role, capability: Capability): boolean {
  return hasRole(role, CAPABILITIES[capability]);
}

/** Admins may manage members below Owner; only Owners may grant/modify Owner. */
export function canAssignRole(actor: Role, target: Role): boolean {
  if (target === "OWNER") return actor === "OWNER";
  return hasRole(actor, "ADMIN");
}

export class ForbiddenError extends Error {
  readonly code = "FORBIDDEN";
  constructor(message = "You don't have permission to do that.") {
    super(message);
  }
}
