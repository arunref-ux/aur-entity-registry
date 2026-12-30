# Entity Registry v1.0 — Phase 1

Internal implementation reference for Aurumi developers, testers and documentation writers. This is not published product documentation; Doc Studio owns that.

## 1. Application Purpose

Entity Registry gives one consistent identity to a business entity that is known by different identifiers in different applications. It owns canonical identities, cross-system mappings, verification status, mapping history and identity reconciliation. It does not own the source records.

## 2. Phase 1 Scope

Included: dashboard, entities, source records, entity mapping, mapping history, entity types, this reference and simulation settings.

Excluded: an advanced reconciliation engine, financial or attendance intelligence, AI matching, a graph database or visual graph, an ontology editor, live integrations, LLM calls and production authentication.

## 3. Architecture

| Layer             | Location                       | Responsibility                                               |
| ----------------- | ------------------------------ | ------------------------------------------------------------ |
| Interface         | `src/routes`, `src/components` | Screens. Calls services only.                                |
| Application hooks | `src/hooks`                    | Request state, simulated session, stale-result protection    |
| Contracts         | `src/contracts`                | Typed services, responses and errors                         |
| Domain            | `src/domain`                   | Models and pure rules for matching, mapping, access and time |
| Composition root  | `src/services`                 | Chooses the service implementations                          |
| Mock adapters     | `src/simulation/adapters`      | Simulated services and audit                                 |
| Mock stores       | `src/simulation/storage`       | IndexedDB, localStorage fallback, migrations                 |
| Seed              | `src/simulation/seed`          | Deterministic synthetic data                                 |

To connect production APIs, implement the interfaces in `src/contracts/services.ts` with HTTP clients and return them from `src/services/index.ts`. Screens do not change.

Every response carries `requestId`, `correlationId`, `status` and `data`. Failures are `ApiError` values with a stable `code` and an HTTP-equivalent `status`.

## 4. Data Models

| Model                        | Owner              | Notes                                                           |
| ---------------------------- | ------------------ | --------------------------------------------------------------- |
| EntityType                   | Entity Registry    | Data driven; `supportedSourceTypes` controls compatibility      |
| CanonicalEntity              | Entity Registry    | Immutable `id`, readable `displayId`, optional master reference |
| EntityMapping                | Entity Registry    | Status, method, evidence, effective window, revision            |
| MappingEvent                 | Entity Registry    | Append-only, with before and after snapshots                    |
| SourceInstance, SourceRecord | Connector Registry | Discovered index with last synchronisation time                 |
| TeamMember                   | Team Management    | Employment and reporting information                            |
| BusinessContact              | Business Contacts  | Organisations and contact persons                               |
| EsslEmployee                 | eSSL connector     | Device records                                                  |

A source record is unique by tenant, source instance, namespace, object type and source record ID. External IDs are strings, so `00872` keeps its zeros.

Timestamps are ISO 8601 with an explicit offset. The operational status of a source record is derived from its mappings and is never stored.

## 5. API Contracts

| Proposed operation                                      | Simulated method                                  |
| ------------------------------------------------------- | ------------------------------------------------- |
| `GET /entity-types`                                     | `entityRegistry.listEntityTypes`                  |
| `GET /entities`                                         | `entityRegistry.listEntities`                     |
| `GET /entities/{id}`                                    | `entityRegistry.getEntity`                        |
| `GET /entities/{id}/mappings`                           | `entityRegistry.getEntityMappings`                |
| `GET /source-instances`                                 | `connectorRegistry.listSourceInstances`           |
| `GET /source-records`                                   | `connectorRegistry.listSourceRecords`             |
| `GET /source-records/{id}`                              | `connectorRegistry.getSourceRecord`               |
| `GET /mappings`                                         | `entityMapping.listMappings`                      |
| `GET /mappings/{id}`                                    | `entityMapping.getMapping`                        |
| `POST /mappings/confirm`                                | `entityMapping.confirm`                           |
| `POST /mappings/reject`                                 | `entityMapping.reject`                            |
| `POST /mappings/manual`                                 | `entityMapping.establishManual`                   |
| `POST /mappings/deactivate`                             | `entityMapping.deactivate`                        |
| `POST /entities/register-provisional`                   | `entityRegistry.registerProvisional`              |
| `POST /entities/resolve`                                | `entityRegistry.resolve`                          |
| `GET /mapping-history`                                  | `audit.listHistory`, `audit.getEvent`             |
| `GET /dashboard/summary`                                | `entityRegistry.getDashboardSummary`              |
| `GET /team-members`, `GET /team-members/{id}`           | `teamManagement.listTeamMembers`, `getTeamMember` |
| `GET /business-contacts`, `GET /business-contacts/{id}` | `businessContacts.listContacts`, `getContact`     |
| `POST /access-control/evaluate`                         | `accessControl.evaluate`                          |

Three methods support the screens and are additions to the proposed list: `entityMapping.compare`, `entityMapping.searchTargets` and `entityMapping.refreshSuggestions`. The last one re-runs the fixed matching rules for unmapped records.

### Entity resolution

```json
{
  "sourceInstanceId": "ESSL-001",
  "sourceObjectType": "EMPLOYEE",
  "sourceRecordIds": ["00872", "00873"],
  "asOf": "2026-12-30T10:00:00+05:30"
}
```

`entityId` is the readable ID and `entityInternalId` the immutable one. A suggestion returns `UNRESOLVED` with a null entity. An unknown record returns `NOT_FOUND`. The tenant always comes from the session, never from the request.

## 6. Business Rules

| Rule         | Enforcement                                                           |
| ------------ | --------------------------------------------------------------------- |
| BR-01, BR-02 | One tenant per entity; records of other tenants are never found       |
| BR-03        | Any number of source records may link to one entity                   |
| BR-04        | Overlapping verified windows for one source record are refused        |
| BR-05        | Corrections and deactivations close a window; nothing is deleted      |
| BR-06        | Attribute changes never alter an existing mapping                     |
| BR-07, BR-08 | Name-only and conflicting evidence need a person and a written reason |
| BR-09        | Resolution returns verified targets only                              |
| BR-10, BR-11 | Mapping and registration write to Entity Registry only                |
| BR-12        | Source identity is scoped by its full key                             |
| BR-13        | A stale revision returns 409 with a refresh message                   |
| BR-14        | `effectiveFrom` is inclusive, `effectiveUntil` exclusive              |
| BR-15        | Types must be compatible                                              |
| BR-16        | Source records are read-only here                                     |
| BR-17        | Membership IDs identify members; email alone never does               |
| BR-18        | A mapping change and its event share one storage transaction          |

A manual mapping always needs a reason. Replacing a verified mapping also needs an explicit confirmation and the `mapping.correct` permission. When one of two conflicting candidates is rejected, the other becomes an ordinary suggestion.

## 7. Roles and Permissions

| Persona                          | Access                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| Tenant Administrator             | Views everything in the tenant; reviews, maps, corrects, deactivates, registers       |
| Mapping Reviewer                 | Views; confirms, rejects and creates first-time manual mappings                       |
| Viewer                           | Views only                                                                            |
| C.I.A. Implementation Specialist | Confirm and reject for Sunrise, `ESSL-001` and `TEAM-001` only, until 1 February 2027 |
| C.I.A. Specialist (expired)      | Same grant, ended 1 December 2026; no access                                          |
| Aurumi Internal Developer        | This reference, entity types and simulation settings; no tenant records               |

Access is denied by default and evaluated in every service call. If Access Control is unavailable, protected operations fail closed.

## 8. Integration Dependencies

| Framework           | Existing responsibility                 | Proposed integration requirement                         | Phase 1 state                | Production considerations                 |
| ------------------- | --------------------------------------- | -------------------------------------------------------- | ---------------------------- | ----------------------------------------- |
| DevHarmony          | Features, roles, permissions and scopes | Register the Entity Registry permissions                 | Simulated as a fixed list    | Agree permission names and scopes         |
| Team Management     | Team members, employment, reporting     | Read API and change notifications keyed by membership ID | Simulated service            | Immutable IDs; no copied employment data  |
| Business Contacts   | Organisations and contact persons       | Read API for organisations and persons                   | Simulated service            | Handling of merged or deleted contacts    |
| Connector Registry  | Connector instances and synchronisation | Source instance and record discovery                     | Simulated service            | Pagination, freshness and removed records |
| AI Manifest         | Declared AI capabilities                | Declare entity resolution as a lookup                    | Not implemented              | Expose verified identities only           |
| Capability Platform | Capability execution                    | Call resolution before cross-application work            | Not implemented              | Handle unresolved and as-of results       |
| Access Control      | Effective entitlements                  | Evaluate each operation, tenant and instance scope       | Simulated service            | Fail closed; define caching limits        |
| Central Audit Log   | Cross-application audit                 | Forward mapping events                                   | Local simulated history only | Transactional outbox and retention        |
| Doc Studio          | Published documentation                 | Link from this reference                                 | Configurable link only       | Publishing ownership                      |

No change has been made to any other Aurumi application.

## 9. Simulated vs Production Functionality

| Area                             | Phase 1                                                    | Production                                 |
| -------------------------------- | ---------------------------------------------------------- | ------------------------------------------ |
| Persistence                      | IndexedDB in one browser, localStorage fallback            | PostgreSQL                                 |
| APIs                             | In-browser asynchronous adapters                           | FastAPI services                           |
| Sign-in                          | Persona switcher                                           | Aurumi authentication                      |
| Tenant isolation and permissions | Functional checks in browser code; not a security boundary | Enforced on the server and in the database |
| Concurrency                      | Revision checks and browser storage transactions           | Database constraints and row versions      |
| Matching                         | Fixed, explainable rules                                   | To be defined                              |

PostgreSQL should enforce non-overlapping verified windows with an exclusion constraint, and write mapping changes and audit events in one transaction.

## 10. Known Limitations

- Data stays in one browser. Clearing site data removes it.
- Anyone with browser developer tools can read or change the simulated data.
- The simulation clock does not advance by itself. Change it in Simulation Settings.
- A deactivation or replacement at the exact start time of a mapping leaves an empty window, so that mapping never resolves. Its history remains.
- Source records are read-only and there is no synchronisation job.
- The history entity filter lists the first 100 entities; search covers all of them.
- Entity Registry holds no merge or split operation for canonical entities.

## 11. Release Changes

### Entity Registry v1.0 — Phase 1

- First release: identities, mapping workflow, history, access simulation, entity resolution and this reference.
- Storage schema version 1.

Later phases add a new entry above this one and keep the earlier entries.
