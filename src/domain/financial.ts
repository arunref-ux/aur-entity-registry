import type { BusinessContact, IsoTimestamp } from "./models";

export type BusinessPersona = "BUSINESS_OWNER" | "ACCOUNTANT" | "SALES_MANAGER";
export type FinancialQuestionId = "FI-01" | "FI-02" | "FI-03" | "FI-04" | "FI-05";
export type PlaygroundCondition =
  "NORMAL" | "TALLY" | "SHOPTALK" | "DEALS" | "ENTITY_REGISTRY" | "ACCESS_CONTROL";
export const FINANCIAL_QUESTIONS: {
  id: FinancialQuestionId;
  version: string;
  text: string;
  contacts: boolean;
  deals: boolean;
  interactions: boolean;
}[] = [
  {
    id: "FI-01",
    version: "1.0",
    text: "Which customers have invoices overdue by more than 90 days?",
    contacts: false,
    deals: false,
    interactions: false,
  },
  {
    id: "FI-02",
    version: "1.0",
    text: "When did we last interact with customers who have invoices overdue by more than 90 days?",
    contacts: false,
    deals: false,
    interactions: true,
  },
  {
    id: "FI-03",
    version: "1.0",
    text: "Which customers with invoices overdue by more than 90 days have open deals?",
    contacts: false,
    deals: true,
    interactions: false,
  },
  {
    id: "FI-04",
    version: "1.0",
    text: "Which customers with invoices overdue by more than 90 days have not been contacted in the last 30 days?",
    contacts: false,
    deals: false,
    interactions: true,
  },
  {
    id: "FI-05",
    version: "1.0",
    text: "Show customers with invoices overdue by more than 90 days, their outstanding amounts, contact details, last interactions and open deals.",
    contacts: true,
    deals: true,
    interactions: true,
  },
];
export interface TallyLedger {
  id: string;
  tenantId: string;
  sourceRecordId: string;
  sourceInstanceId: string;
  companyId: string;
  ledgerId: string;
  name: string;
  classification: "CUSTOMER";
  gstin: string | null;
  email: string;
  mobile: string;
  active: boolean;
  lastSyncedAt: IsoTimestamp;
}
export interface Allocation {
  amountMinor: number;
  effectiveDate: string;
}
export interface Invoice {
  id: string;
  tenantId: string;
  companyId: string;
  ledgerId: string;
  number: string;
  invoiceDate: string;
  dueDate: string;
  originalMinor: number;
  payments: Allocation[];
  credits: Allocation[];
  currency: "INR";
  cancelled: boolean;
}
export interface InvoiceEvidence extends Invoice {
  outstandingMinor: number;
  daysOverdue: number;
}
export interface Receivable {
  ledger: TallyLedger;
  invoices: InvoiceEvidence[];
  outstandingMinor: number;
  oldestDaysOverdue: number;
}
export interface Deal {
  id: string;
  tenantId: string;
  organisationId: string;
  name: string;
  valueMinor: number;
  status: "OPEN" | "WON" | "LOST" | "CANCELLED";
  openedAt: IsoTimestamp;
  closedAt: IsoTimestamp | null;
  team: string;
}
export interface Interaction {
  id: string;
  tenantId: string;
  organisationId: string;
  contactPersonId: string | null;
  type: string;
  at: IsoTimestamp;
  userId: string;
  summary: string;
  visibility: "BUSINESS" | "PRIVATE";
  team: string;
}
export interface ContactRelationship {
  id: string;
  tenantId: string;
  organisationId: string;
  personId: string;
  role: string;
  accounting: boolean;
}
export interface AccountAssignment {
  id: string;
  tenantId: string;
  userId: string;
  sourceInstanceId: string;
  companyId: string;
  ledgerIds: string[];
  organisationIds: string[];
  team: string;
}
export interface BusinessScope {
  ledgerIds: string[] | null;
  organisationIds: string[] | null;
  team: string | null;
}
export interface ScopedInformation<T> {
  records: T[];
  completeness: "COMPLETE" | "LIMITED";
}
export interface OrganisationContext {
  organisation: BusinessContact;
  contacts: { person: BusinessContact; role: string }[];
}
export type InformationState =
  | "AVAILABLE"
  | "UNRESOLVED"
  | "NO_NATIVE_REFERENCE"
  | "RESTRICTED"
  | "UNAVAILABLE"
  | "NOT_REQUIRED";
export interface Enrichment<T> {
  state: InformationState;
  value: T | null;
  completeness?: "COMPLETE" | "LIMITED";
}
export interface IntelligenceRow {
  key: string;
  name: string;
  entityInternalId: string | null;
  entityDisplayId: string | null;
  organisationId: string | null;
  identityStatus: string;
  ledgers: TallyLedger[];
  invoices: InvoiceEvidence[];
  outstandingMinor: number;
  oldestDaysOverdue: number;
  contacts: Enrichment<OrganisationContext>;
  deals: Enrichment<Deal[]>;
  interactions: Enrichment<Interaction[]>;
  assessment: "MATCH" | "NOT_MATCHED" | "UNASSESSED";
}
export interface ExecutionStep {
  service: string;
  operation: string;
  status: "SUCCESS" | "RESTRICTED" | "UNAVAILABLE";
  sourceCount: number;
  resultCount: number;
  durationMs: number;
  correlationId: string;
  request: Record<string, string | number | string[]>;
  summary: string;
}
export interface IntelligenceInput {
  tenantId: string;
  persona: BusinessPersona;
  companyId: string;
  asOf: IsoTimestamp;
  questionId: FinancialQuestionId;
  mode: "ACCOUNTING_ONLY" | "ENRICHED";
  condition: PlaygroundCondition;
}
export interface IntelligenceResult {
  input: IntelligenceInput;
  status: "COMPLETE" | "PARTIAL" | "UNAVAILABLE";
  summary: string;
  totalOutstandingMinor: number | null;
  questionOutstandingMinor: number | null;
  rows: IntelligenceRow[];
  sourceLedgerCount: number;
  resolvedOrganisationCount: number;
  unresolvedSourceCount: number;
  unassessedCount: number;
  qualifications: string[];
  trace: ExecutionStep[];
  correlationId: string;
  freshness: IsoTimestamp | null;
}
export interface PlaygroundScenario {
  tenantId: string;
  tenantName: string;
  companyId: string;
  companyName: string;
  sourceInstanceId: string;
}
const DAY = 86_400_000;
export function calendarDate(at: IsoTimestamp): string {
  return new Date(Date.parse(at) + 330 * 60_000).toISOString().slice(0, 10);
}
export function daysBetween(later: string, earlier: string): number {
  return Math.floor((Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / DAY);
}
/** Accounting owns these calculations. A due-date boundary is strictly greater than 90. */
export function eligibleInvoice(invoice: Invoice, asOf: IsoTimestamp): InvoiceEvidence | null {
  const date = calendarDate(asOf);
  if (invoice.cancelled || invoice.invoiceDate > date) return null;
  const allocated = (rows: Allocation[]) =>
    rows.filter((a) => a.effectiveDate <= date).reduce((s, a) => s + a.amountMinor, 0);
  const outstandingMinor =
    invoice.originalMinor - allocated(invoice.payments) - allocated(invoice.credits);
  const daysOverdue = daysBetween(date, invoice.dueDate);
  return outstandingMinor > 0 && daysOverdue > 90
    ? { ...invoice, outstandingMinor, daysOverdue }
    : null;
}
export const formatINR = (minor: number): string =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(minor / 100);
