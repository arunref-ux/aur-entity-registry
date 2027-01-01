import { ApiError, type RequestOptions, type CallContext } from "@/contracts/api";
import type {
  AccessControlService,
  ConnectorRegistryService,
  Freshness,
  NativeDetails,
  SourceRecordPage,
  SourceRecordProvider,
  SourceRecordQuery,
} from "@/contracts/services";
import type { Permission } from "@/domain/access";
import type { SourceAttributes, SourceProvider, SourceRecord } from "@/domain/models";
import type { SimulationRuntime } from "../runtime";
import { authorise, denyGeneralDelegatedRead } from "./access-control";
import { matches, paginate } from "./paging";
import {
  countStatuses,
  filterSources,
  projectRegistry,
  REGISTRY_STORES,
  SOURCE_SORTERS,
} from "./projections";

export type ProviderMap = Record<SourceProvider, SourceRecordProvider>;

export interface SourceReading {
  attributes: SourceAttributes;
  freshness: Freshness;
  native: NativeDetails | null;
}

/** Reads from the owning application, or returns the last synchronised copy labelled as cached. */
export async function readSource(
  providers: ProviderMap,
  provider: SourceProvider,
  record: SourceRecord,
  ctx: CallContext,
  downstream: RequestOptions,
): Promise<SourceReading> {
  try {
    const { data } = await providers[provider].readLive(record, downstream);
    return {
      attributes: data.attributes,
      native: data,
      freshness: { mode: "LIVE", asOf: ctx.now, message: null },
    };
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "SOURCE_UNAVAILABLE") throw error;
    return {
      attributes: record.sourceAttributes,
      native: null,
      freshness: { mode: "CACHED", asOf: record.lastSyncedAt, message: error.message },
    };
  }
}

export const listSourceViews = (
  runtime: SimulationRuntime,
  access: AccessControlService,
  permission: Permission,
  query: SourceRecordQuery,
  options: RequestOptions | undefined,
) =>
  runtime.call(options, async (ctx, downstream): Promise<SourceRecordPage> => {
    const scope = await authorise(access, permission, downstream);
    denyGeneralDelegatedRead(ctx);
    return runtime.read(ctx, REGISTRY_STORES, (tx) => {
      const rows = filterSources(projectRegistry(tx, ctx, scope).sources.values(), query);
      const shown = rows.filter((v) =>
        query.mappingStatus === "PENDING"
          ? v.mappingStatus === "SUGGESTED" || v.mappingStatus === "CONFLICT"
          : matches(query.mappingStatus, v.mappingStatus),
      );
      return { ...paginate(shown, query, SOURCE_SORTERS), counts: countStatuses(rows) };
    });
  });

export function createConnectorRegistry(
  runtime: SimulationRuntime,
  access: AccessControlService,
  providers: ProviderMap,
): ConnectorRegistryService {
  return {
    listSourceInstances: (options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "source.view", downstream);
        return runtime.read(ctx, REGISTRY_STORES, (tx) => {
          const seen = new Map(
            [...projectRegistry(tx, ctx, scope).sources.values()].map((v) => [
              v.instance.id,
              v.instance,
            ]),
          );
          return [...seen.values()];
        });
      }),
    listSourceRecords: (query, options) =>
      listSourceViews(runtime, access, "source.view", query, options),
    getSourceRecord: (id, options) =>
      runtime.call(options, async (ctx, downstream) => {
        const scope = await authorise(access, "source.view", downstream);
        const view = await runtime.read(ctx, REGISTRY_STORES, (tx) =>
          projectRegistry(tx, ctx, scope).sources.get(id),
        );
        if (!view) throw new ApiError("NOT_FOUND", "No such source record in this tenant.");
        const { attributes, freshness } = await readSource(
          providers,
          view.instance.provider,
          view.record,
          ctx,
          downstream,
        );
        return { view, attributes, freshness };
      }),
  };
}
