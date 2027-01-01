import { externalKey, type WorkforcePersona } from "@/domain/workforce";
import type { WriteTx } from "../storage/transaction";
export const workforceUserId = (p: WorkforcePersona) =>
  p === "BUSINESS_OWNER"
    ? "demo-business-owner"
    : p === "ACCOUNTANT"
      ? "demo-accountant"
      : `demo-${p.toLowerCase().replaceAll("_", "-")}`;
/** Add business records only; existing identities, mappings and decisions stay untouched. */
export function appendWorkforceDemo(tx: WriteTx): void {
  for (const role of ["WORKFORCE_MANAGER", "WORKFORCE_EMPLOYEE"] as const) {
    const id = workforceUserId(role);
    if (!tx.get("users", id))
      tx.add("users", {
        id,
        role,
        name:
          role === "WORKFORCE_MANAGER"
            ? "Workforce Manager · Harish Bhat"
            : "Employee · Priya Sharma",
        roleLabel: role,
        tenantIds: ["tenant-sunrise", "tenant-coastal"],
        delegation: null,
      });
  }
  for (const tenant of tx.all("tenants")) {
    const members = tx.all("teamMembers").filter((m) => m.tenantId === tenant.id);
    const sources = tx
      .all("sourceInstances")
      .filter((i) => i.tenantId === tenant.id && i.provider === "ESSL");
    for (const m of members) {
      const id = `wf-employment-${m.id}`;
      if (!tx.get("workforceEmployment", id))
        tx.add("workforceEmployment", {
          id,
          tenantId: tenant.id,
          memberId: m.membershipId,
          managerId: m.reportsTo,
          validFrom: "2026-04-01T00:00:00+05:30",
          validUntil: m.status === "Resigned" ? "2026-12-01T00:00:00+05:30" : null,
        });
    }
    const managerId = tenant.id === "tenant-sunrise" ? "TM-272" : "TM-102";
    const selfId = tenant.id === "tenant-sunrise" ? "TM-288" : "TM-101";
    const managerMembers = members
      .filter((m) => m.reportsTo === managerId && m.membershipId !== "TM-293")
      .map((m) => m.membershipId);
    for (const persona of [
      "BUSINESS_OWNER",
      "WORKFORCE_MANAGER",
      "WORKFORCE_EMPLOYEE",
      "ACCOUNTANT",
    ] as const) {
      const userId = workforceUserId(persona),
        id = `wf-grant-${tenant.id}-${userId}`;
      const memberIds =
        persona === "BUSINESS_OWNER"
          ? null
          : persona === "WORKFORCE_MANAGER"
            ? managerMembers
            : persona === "WORKFORCE_EMPLOYEE"
              ? [selfId]
              : [];
      const externalKeys =
        memberIds === null
          ? null
          : tx
              .all("esslEmployees")
              .filter(
                (e) =>
                  e.tenantId === tenant.id &&
                  e.hrReference !== null &&
                  memberIds.includes(e.hrReference),
              )
              .flatMap((e) => {
                const i = sources.find((s) => s.id === e.sourceInstanceId);
                return i ? [externalKey(i.id, i.companyOrNamespace, e.employeeCode)] : [];
              });
      if (!tx.get("workforceGrants", id))
        tx.add("workforceGrants", {
          id,
          tenantId: tenant.id,
          userId,
          memberIds,
          externalKeys,
          managerId: persona === "WORKFORCE_MANAGER" ? managerId : null,
          validFrom: "2026-04-01T00:00:00+05:30",
          validUntil: null,
        });
    }
    const main = sources[0],
      annexe = sources[1] ?? main;
    if (!main || !annexe) continue;
    const sunrise = tenant.id === "tenant-sunrise";
    const selected = sunrise
      ? [
          "TM-287",
          "TM-288",
          "TM-289",
          "TM-290",
          "TM-291",
          "TM-274",
          "TM-299",
          "TM-298",
          "TM-300",
          "TM-294",
          "TM-295",
        ]
      : members.map((m) => m.membershipId);
    for (const memberId of selected) {
      const id = `wf-shift-${tenant.id}-${memberId}`;
      const late = memberId === "TM-299",
        off = memberId === "TM-300";
      const sourceInstanceIds = [
        sunrise && ["TM-274", "TM-299", "TM-298", "TM-300", "TM-294", "TM-295"].includes(memberId)
          ? annexe.id
          : main.id,
      ];
      if (!tx.get("workforceSchedules", id))
        tx.add("workforceSchedules", {
          id,
          tenantId: tenant.id,
          memberId,
          date: "2026-12-30",
          start: `2026-12-30T${late ? "14" : "09"}:00:00+05:30`,
          end: `2026-12-30T${late ? "22" : "17"}:00:00+05:30`,
          graceMinutes: 15,
          working: !off,
          onSite: true,
          sourceInstanceIds,
        });
    }
    const leaveMember = sunrise ? "TM-274" : "TM-103",
      exceptionMember = sunrise ? "TM-295" : "TM-106";
    const leaveId = `wf-leave-${tenant.id}`;
    if (!tx.get("workforceLeaves", leaveId))
      tx.add("workforceLeaves", {
        id: leaveId,
        tenantId: tenant.id,
        memberId: leaveMember,
        fromDate: "2026-12-30",
        untilDate: "2026-12-31",
        approved: true,
        confidentialReason: "Confidential medical information — never returned by indicator API",
      });
    const exceptionId = `wf-exception-${tenant.id}`;
    if (!tx.get("workforceExceptions", exceptionId))
      tx.add("workforceExceptions", {
        id: exceptionId,
        tenantId: tenant.id,
        memberId: exceptionMember,
        from: "2026-12-30T08:00:00+05:30",
        until: "2026-12-30T18:00:00+05:30",
        approved: true,
        kind: "OFF_SITE",
      });
    const taskId = `wf-task-${tenant.id}`;
    if (!tx.get("workforceTasks", taskId))
      tx.add("workforceTasks", {
        id: taskId,
        tenantId: tenant.id,
        memberId: leaveMember,
        title: "Approve kitchen safety checklist",
        dueDate: "2026-12-30",
        priority: "CRITICAL",
        completed: false,
      });
    for (const source of sources) {
      const id = `wf-coverage-${source.id}`;
      if (!tx.get("attendanceCoverage", id))
        tx.add("attendanceCoverage", {
          id,
          tenantId: tenant.id,
          sourceInstanceId: source.id,
          namespace: source.companyOrNamespace,
          from: "2026-12-30T00:00:00+05:30",
          through: "2026-12-30T10:00:00+05:30",
          available: true,
        });
    }
    const codes = sunrise
      ? [
          [main, "00873", "09:05"],
          [main, "00873", "09:20"],
          [main, "00872", "09:02"],
          [main, "00874", "09:04"],
          [main, "00875", "09:06"],
          [annexe, "01003", "09:10"],
          [annexe, "01008", "09:11"],
          [annexe, "01002", "14:05"],
        ]
      : [
          [main, "00872", "09:05"],
          [main, "00874", "09:10"],
        ];
    codes.forEach(([s, code, time], n) => {
      if (typeof s === "string" || !s || typeof code !== "string" || typeof time !== "string")
        return;
      const id = `wf-punch-${tenant.id}-${n}`;
      if (!tx.get("attendancePunches", id))
        tx.add("attendancePunches", {
          id,
          tenantId: tenant.id,
          sourceInstanceId: s.id,
          namespace: s.companyOrNamespace,
          sourceObjectType: "EMPLOYEE",
          sourceRecordId: code,
          at: `2026-12-30T${time}:00+05:30`,
          kind: "IN",
        });
    });
  }
}
