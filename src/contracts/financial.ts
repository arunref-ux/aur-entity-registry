import type { ApiResponse, RequestOptions } from "./api";
import type { SourceRecordProvider } from "./services";
import type {
  BusinessScope,
  ScopedInformation,
  Deal,
  IntelligenceInput,
  IntelligenceResult,
  Interaction,
  OrganisationContext,
  PlaygroundScenario,
  Receivable,
} from "@/domain/financial";
type Reply<T> = Promise<ApiResponse<T>>;
export interface FinancialQuery {
  companyId: string;
  asOf: string;
}
export interface NativeQuery {
  organisationIds: string[];
  asOf: string;
}
export interface TallyConnectorService extends SourceRecordProvider {
  getCompanies(options?: RequestOptions): Reply<PlaygroundScenario[]>;
  getReceivables(input: FinancialQuery, options?: RequestOptions): Reply<Receivable[]>;
}
export interface DealsService {
  getOpenDeals(input: NativeQuery, options?: RequestOptions): Reply<ScopedInformation<Deal>>;
}
export interface ShopTalkService {
  getInteractions(
    input: NativeQuery,
    options?: RequestOptions,
  ): Reply<ScopedInformation<Interaction>>;
}
export interface SimulatedIntelligenceService {
  getScenarios(options?: RequestOptions): Reply<PlaygroundScenario[]>;
  run(input: IntelligenceInput, options?: RequestOptions): Reply<IntelligenceResult>;
}
export interface FinancialAccessControl {
  getBusinessScope(
    input: { companyId: string; sourceInstanceId: string },
    options?: RequestOptions,
  ): Reply<BusinessScope>;
}
export interface FinancialBusinessContacts {
  getOrganisationContexts(
    input: NativeQuery,
    options?: RequestOptions,
  ): Reply<ScopedInformation<OrganisationContext>>;
}
