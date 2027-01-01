import { createWorkforceTeam, createWorkforceEssl } from "./workforce-applications";
import { createFinancialContacts } from "./financial-applications";
import { ApiError, type CallContext, type RequestOptions } from "@/contracts/api";
import type {
  AccessControlService,
  BusinessContactsService,
  ESSLConnectorService,
  NativeDetails,
  TeamManagementService,
} from "@/contracts/services";
import { inScope } from "@/domain/access";
import type {
  BusinessContact,
  EsslEmployee,
  SourceAttributes,
  SourceProvider,
  SourceRecord,
  TeamMember,
} from "@/domain/models";
import type { SimulationRuntime } from "../runtime";
import { authorise } from "./access-control";

const attributes = (values: Record<string, string | null>): SourceAttributes =>
  Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => Boolean(e[1])));
const details = (values: [string, string | null][]) =>
  values.flatMap(([label, value]) => (value ? [{ label, value }] : []));

export const teamMemberAttributes = (m: TeamMember): SourceAttributes =>
  attributes({
    hrReference: m.membershipId,
    mobile: m.mobile,
    email: m.email,
    department: m.department,
    organisation: m.affiliatedOrganisation,
  });
export const contactAttributes = (c: BusinessContact, organisation: string | null) =>
  attributes({
    contactCode: c.contactCode,
    gstin: c.gstin,
    mobile: c.mobile,
    email: c.email,
    city: c.city,
    organisation,
  });
export const esslAttributes = (e: EsslEmployee): SourceAttributes =>
  attributes({ hrReference: e.hrReference, mobile: e.mobile, department: e.department });

type Reader = (ctx: CallContext, downstream: RequestOptions) => Promise<Map<string, NativeDetails>>;

/** Shared provider behaviour: load the owner's records once, then pick the requested ones. */
function sourceProvider(
  provider: SourceProvider,
  runtime: SimulationRuntime,
  access: AccessControlService,
  readAll: Reader,
) {
  const guard = async (records: SourceRecord[], downstream: RequestOptions) => {
    const scope = await authorise(access, "source.view", downstream);
    if (records.some((r) => !inScope(scope, r.sourceInstanceId)))
      throw new ApiError("ACCESS_DENIED", "The source instance is outside your permitted scope.");
    const ctx = downstream.upstream;
    if (!ctx) throw new ApiError("ACCESS_DENIED", "A valid request context is required.");
    await runtime.read(ctx, ["sourceRecords", "sourceInstances"], (tx) => {
      for (const record of records) {
        const stored = tx.get("sourceRecords", record.id);
        const instance = tx.get("sourceInstances", record.sourceInstanceId);
        const supported =
          provider === "TEAM_MANAGEMENT"
            ? ["TEAM_MEMBER"]
            : provider === "BUSINESS_CONTACTS"
              ? ["CONTACT_PERSON", "BUSINESS_ORGANISATION"]
              : ["EMPLOYEE"];
        if (
          !stored ||
          !instance ||
          instance.provider !== provider ||
          instance.tenantId !== ctx.tenantId ||
          record.tenantId !== ctx.tenantId ||
          stored.tenantId !== record.tenantId ||
          stored.sourceInstanceId !== record.sourceInstanceId ||
          stored.namespace !== record.namespace ||
          stored.sourceObjectType !== record.sourceObjectType ||
          stored.sourceRecordId !== record.sourceRecordId ||
          record.namespace !== instance.companyOrNamespace ||
          !supported.includes(record.sourceObjectType)
        )
          throw new ApiError(
            "VALIDATION_FAILED",
            "The provider does not support this complete source identity (tenant, instance, namespace, object type and record ID).",
          );
      }
    });
  };
  const keyOf = (r: SourceRecord) =>
    `${r.sourceInstanceId}/${r.sourceObjectType}/${r.sourceRecordId}`;
  return {
    provider,
    readLive: (record: SourceRecord, options: RequestOptions) =>
      runtime.call(options, async (ctx, downstream) => {
        await guard([record], downstream);
        const found = (await readAll(ctx, downstream)).get(keyOf(record));
        if (!found) throw new ApiError("NOT_FOUND", "The source record no longer exists.");
        return found;
      }),
    readLiveMany: (records: SourceRecord[], options: RequestOptions) =>
      runtime.call(options, async (ctx, downstream) => {
        await guard(records, downstream);
        const all = await readAll(ctx, downstream);
        const result = new Map<string, NativeDetails>();
        for (const record of records) {
          const found = all.get(keyOf(record));
          if (found) result.set(record.id, found);
        }
        return result;
      }),
  };
}

/** The native application's own instance identifier for the active tenant. */
const nativeInstance = (runtime: SimulationRuntime, ctx: CallContext, provider: SourceProvider) =>
  runtime.read(ctx, ["sourceInstances"], (tx) => {
    const found = tx
      .all("sourceInstances")
      .find((i) => i.tenantId === ctx.tenantId && i.provider === provider);
    if (!found) throw new ApiError("NOT_FOUND", "The application is not connected.");
    return found.id;
  });

export function createTeamManagement(
  runtime: SimulationRuntime,
  access: AccessControlService,
): TeamManagementService {
  const load = async (ctx: CallContext) => {
    await runtime.assertAvailable("TEAM_MANAGEMENT");
    return runtime.read(ctx, ["teamMembers"], (tx) =>
      tx.all("teamMembers").filter((m) => m.tenantId === ctx.tenantId),
    );
  };
  const loadPermitted = async (ctx: CallContext, downstream: RequestOptions) => {
    const scope = await authorise(access, "entity.view", downstream);
    if (ctx.demonstration?.workforce)
      throw new ApiError("ACCESS_DENIED", "Use the scoped workforce employment operation.");
    const instanceId = await nativeInstance(runtime, ctx, "TEAM_MANAGEMENT");
    if (!inScope(scope, instanceId))
      throw new ApiError("ACCESS_DENIED", "Team Management is outside your permitted scope.");
    return load(ctx);
  };
  return {
    ...createWorkforceTeam(runtime, access),
    ...sourceProvider("TEAM_MANAGEMENT", runtime, access, async (ctx) => {
      const members = await load(ctx);
      const names = new Map(members.map((m) => [m.membershipId, m.name]));
      const instanceId = await nativeInstance(runtime, ctx, "TEAM_MANAGEMENT");
      return new Map(
        members.map((m) => [
          `${instanceId}/TEAM_MEMBER/${m.membershipId}`,
          {
            owningApplication: "Aurumi Team Management",
            nativeId: m.membershipId,
            name: m.name,
            attributes: teamMemberAttributes(m),
            details: details([
              ["Engagement", m.engagementType],
              ["Employment status", m.status],
              ["Department", m.department],
              ["Job profile", m.jobProfile],
              ["Reports to", m.reportsTo && `${names.get(m.reportsTo) ?? ""} (${m.reportsTo})`],
              ["Affiliated organisation", m.affiliatedOrganisation],
              ["Email", m.email],
              ["Mobile", m.mobile],
            ]),
          },
        ]),
      );
    }),
    listTeamMembers: (options) => runtime.call(options, loadPermitted),
    getTeamMember: (membershipId, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const members = await loadPermitted(ctx, downstream);
        const found = members.find((m) => m.membershipId === membershipId);
        if (!found) throw new ApiError("NOT_FOUND", "No such team member in this tenant.");
        return found;
      }),
  };
}

export function createBusinessContacts(
  runtime: SimulationRuntime,
  access: AccessControlService,
): BusinessContactsService {
  const load = (ctx: CallContext) =>
    runtime.read(ctx, ["businessContacts"], (tx) =>
      tx.all("businessContacts").filter((c) => c.tenantId === ctx.tenantId),
    );
  const loadPermitted = async (ctx: CallContext, downstream: RequestOptions) => {
    const scope = await authorise(access, "entity.view", downstream);
    if (ctx.demonstration?.workforce)
      throw new ApiError("ACCESS_DENIED", "Business Contacts is outside workforce scope.");
    if (!inScope(scope, await nativeInstance(runtime, ctx, "BUSINESS_CONTACTS")))
      throw new ApiError("ACCESS_DENIED", "Business Contacts is outside your permitted scope.");
    return load(ctx);
  };
  return {
    getOrganisationContexts: createFinancialContacts(runtime, access),
    ...sourceProvider("BUSINESS_CONTACTS", runtime, access, async (ctx) => {
      const contacts = await load(ctx);
      const names = new Map(contacts.map((c) => [c.contactCode, c.name]));
      const instanceId = await nativeInstance(runtime, ctx, "BUSINESS_CONTACTS");
      return new Map(
        contacts.map((c) => {
          const organisation = c.organisationCode ? (names.get(c.organisationCode) ?? null) : null;
          return [
            `${instanceId}/${c.kind === "PERSON" ? "CONTACT_PERSON" : "BUSINESS_ORGANISATION"}/${c.contactCode}`,
            {
              owningApplication: "Aurumi Business Contacts",
              nativeId: c.contactCode,
              name: c.name,
              attributes: contactAttributes(c, organisation),
              details: details([
                ["Role", c.roleTitle],
                ["Organisation", organisation],
                ["City", c.city],
                ["GSTIN", c.gstin],
                ["Email", c.email],
                ["Mobile", c.mobile],
              ]),
            },
          ];
        }),
      );
    }),
    listContacts: (options) => runtime.call(options, loadPermitted),
    getContact: (contactCode, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const contacts = await loadPermitted(ctx, downstream);
        const found = contacts.find((c) => c.contactCode === contactCode);
        if (!found) throw new ApiError("NOT_FOUND", "No such business contact in this tenant.");
        return found;
      }),
  };
}

export function createEsslConnector(
  runtime: SimulationRuntime,
  access: AccessControlService,
): ESSLConnectorService {
  const load = async (ctx: CallContext) => {
    await runtime.assertAvailable("ESSL");
    return runtime.read(ctx, ["esslEmployees"], (tx) =>
      tx.all("esslEmployees").filter((e) => e.tenantId === ctx.tenantId),
    );
  };
  return {
    ...createWorkforceEssl(runtime, access),
    ...sourceProvider(
      "ESSL",
      runtime,
      access,
      async (ctx) =>
        new Map(
          (await load(ctx)).map((e) => [
            `${e.sourceInstanceId}/EMPLOYEE/${e.employeeCode}`,
            {
              owningApplication: "eSSL Attendance",
              nativeId: e.employeeCode,
              name: e.deviceName,
              attributes: esslAttributes(e),
              details: details([
                ["Department on device", e.department],
                ["Mobile", e.mobile],
                ["Team Management reference", e.hrReference],
              ]),
            },
          ]),
        ),
    ),
    listEmployees: (sourceInstanceId, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "source.view", downstream);
        if (!inScope(scope, sourceInstanceId))
          throw new ApiError(
            "ACCESS_DENIED",
            "The source instance is outside your permitted scope.",
          );
        return (await load(ctx)).filter((e) => e.sourceInstanceId === sourceInstanceId);
      }),
  };
}
