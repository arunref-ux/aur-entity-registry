# Entity Registry v1.0 — Phase 1

Internal implementation reference for Aurumi developers, testers and documentation writers. This is not published product documentation; Doc Studio owns that.

## 1. Application Purpose

Entity Registry primarily associates independently maintained external identities with canonical identities. Native applications already sharing immutable master IDs do not need an additional registry lookup. It owns canonical identities, cross-system mappings, verification status, mapping history and identity reconciliation. It does not own the source records.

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

Confirmation compares current source and target owner names and authoritative identifiers with the `reviewedFingerprint` from `entityMapping.compare`. For older callers without that field, the stored suggestion fingerprint is the baseline. Material changes return `STALE_REVISION` (409), refresh the review screen, and require another explicit decision. A refused operation writes no mapping or successful audit event. Manual decisions carry current evidence and a required reason; the interface also sends the reviewed fingerprint. Source or target owner data must be available for verification. Missing data is never substituted from another namespace or labelled LIVE. Existing verified mappings are never automatically reassigned when source information changes.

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

| Rule         | Enforcement                                                                        |
| ------------ | ---------------------------------------------------------------------------------- |
| BR-01, BR-02 | One tenant per entity; records of other tenants are never found                    |
| BR-03        | Any number of source records may link to one entity                                |
| BR-04        | Overlapping verified windows for one source record are refused                     |
| BR-05        | Corrections and deactivations close a window; nothing is deleted                   |
| BR-06        | Attribute changes never alter an existing mapping                                  |
| BR-07, BR-08 | Name-only, unsupported and conflicting evidence need a person and a written reason |
| BR-09        | Resolution returns verified targets only                                           |
| BR-10, BR-11 | Mapping and registration write to Entity Registry only                             |
| BR-12        | Source identity is scoped by its full key                                          |
| BR-13        | A stale revision returns 409 with a refresh message                                |
| BR-14        | `effectiveFrom` is inclusive, `effectiveUntil` exclusive                           |
| BR-15        | Types must be compatible                                                           |
| BR-16        | Source records are read-only here                                                  |
| BR-17        | Membership IDs identify members; email alone never does                            |
| BR-18        | A mapping change and its event share one storage transaction                       |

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

## 8. Native References and External Identity Resolution

### Native master ownership

A Native Master Reference is identified by the actual authoritative master association, not by whichever entity is currently being compared. It remains viewable but cannot be rejected, reassigned, deactivated or given competing replacement suggestions through ordinary mapping operations. Not every native application record is a foundational master: only an associated owner record receives this protection. Native master references are optional for canonical entities.

Team Management owns team memberships and reporting relationships. Business Contacts owns contacts and organisations. DevHarmony defines application specifications and permission conventions; its enforcement is a separate future activity. Access Control evaluates effective entitlements. AI Studio owns capability and intelligence configuration. Doc Studio owns published documentation. Entity Registry does not create or edit any of those records.

### Which identifiers to use

- Native application to native application: use existing shared immutable master identifiers directly.
- External connector to native application: use Entity Registry when independently maintained identity needs resolution.
- External connector to external connector: associate both identities through the same canonical ENT identifier where resolution is needed.

Canonical ENT identifiers remain stable registry identities, independent of connector codes and optional native master references. They do not replace native membership identifiers or mandate registry resolution for native-to-native work.

### Worked example 1: external eSSL identity

```text
eSSL 00872 → Entity Registry ENT-001 → Team Management TM-287
```

Initially `00872` is suggested, not verified. After an explicit authorised confirmation, call `entityRegistry.resolve({ sourceInstanceId: "ESSL-001", namespace: "MAIN-OFFICE", sourceObjectType: "EMPLOYEE", sourceRecordIds: ["00872"] })`. The resolved result supplies readable `entityId` ENT-001 and `entityInternalId`. Call `entityRegistry.getEntity(entityInternalId)` to obtain its optional `masterSourceReference`, then `teamManagement.getTeamMember("TM-287")` for owner-held membership data. Before verification, resolution stays UNRESOLVED. An `asOf` timestamp selects the historical effective window.

### Worked example 2: shared native identity

```text
Leave application TM-287 → Team Management TM-287 → Tasks assigned to TM-287
```

All participating native applications already reference the same immutable Team Management membership ID. Use that shared identifier directly; no additional Entity Registry lookup is required. Entity Registry does not implement or modify Leave, Tasks or Team Management.

### Provisional reconciliation

From an unmapped source, search existing entities or register a provisional identity with its originating source and reason. Registration is audited and remains PROVISIONAL / UNVERIFIED; it creates no membership, contact, employee, account, entitlement or reporting relationship. Linking is a separate explicit decision using the existing mapping interface. Entity Details offers Review Mapping, View Mapping and Link Source Record where permitted. There is no unrestricted standalone creation or master editing.

### Complete source identity and decision history

The full external identity key is tenant + instance + namespace + object type + external ID, or a validated immutable internal key. Provider single and batch reads validate the supported namespace and object type; leading zeros are significant. Resolution refuses namespace ambiguity. Cached evidence is explicitly labelled and cannot support verification when current owner data is unavailable.

New successful decisions store actual evidence, justification and effective dates in the mapping and append-only audit snapshot. Earlier immutable history is not rewritten. Verified periods are inclusive at the start and exclusive at the end; corrections preserve historical resolution and revision checks.

The Dashboard's principal External Mapping Coverage is effective verified eligible active external records divided by all eligible active external records in the permitted scope. Native records, inactive external records and incompatible objects are excluded; expired mappings do not count as verified. With no eligible external records there is no percentage. Overall counts and individual source statistics remain available.

## 9. Integration Dependencies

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

## 10. Simulated vs Production Functionality

| Area                             | Phase 1                                                    | Production                                 |
| -------------------------------- | ---------------------------------------------------------- | ------------------------------------------ |
| Persistence                      | IndexedDB in one browser, localStorage fallback            | PostgreSQL                                 |
| APIs                             | In-browser asynchronous adapters                           | FastAPI services                           |
| Sign-in                          | Persona switcher                                           | Aurumi authentication                      |
| Tenant isolation and permissions | Functional checks in browser code; not a security boundary | Enforced on the server and in the database |
| Concurrency                      | Revision checks and browser storage transactions           | Database constraints and row versions      |
| Matching                         | Fixed, explainable rules                                   | To be defined                              |

PostgreSQL should enforce non-overlapping verified windows with an exclusion constraint, and write mapping changes and audit events in one transaction.

## 11. Known Limitations

- Data stays in one browser. Clearing site data removes it.
- Anyone with browser developer tools can read or change the simulated data.
- The simulation clock does not advance by itself. Change it in Simulation Settings.
- A deactivation or replacement at the exact start time of a mapping leaves an empty window, so that mapping never resolves. Its history remains.
- Source records are read-only and there is no synchronisation job.
- The history entity filter lists the first 100 entities; search covers all of them.
- Entity Registry holds no merge or split operation for canonical entities.

## 12. Release Changes

### Entity Registry v1.0 — Phase 1.1 Final Corrections

- D04: Entity Details review preserves its originating canonical candidate, separately from manual linking; unavailable origins require refresh or explicit selection.
- D04: Clear Filters retains the proposed linking target and its permitted compatible entity type. Navigation remains read-only.

### Entity Registry v1.0 — Phase 1.1

- F01: current reviewed evidence validation, fresh decisions, justified weak/unsupported matches, evidence history.
- F02: full provider identity validation in single and batch reads; no unrelated LIVE fallback.
- F03–F04: unique authoritative suggestions survive unrelated reused mobile numbers; split authoritative identifiers remain conflicts.
- F05: combined Pending review queue matches the notification count, including zero pending.
- D01–D03: protected native masters, scoped external coverage and shared native ID independence.
- D04–D05: contextual Entity Details linking and direct unmapped provisional registration.
- D06: reference ownership, worked examples and adapter replacement documentation.
- Schema version 2 permits evidence on new audit snapshots. Migration preserves every existing record and immutable historical event.
- No cloud backend, real authentication, other application changes or Phase 2 features. No deployment.

### Entity Registry v1.0 — Phase 1

- First release: identities, mapping workflow, history, access simulation, entity resolution and this reference.
- Storage schema version 1.

Later phases add a new entry above this one and keep the earlier entries.

## 13. Local Verification and Preview

Use the existing commands: `bun install --frozen-lockfile`, `bun run lint`, `bun run test --maxWorkers=2`, and `bun run build`. In this Lovable environment the supported type-check is `oj typecheck -b --noEmit` (or `tsgo -b --noEmit`), not a separate `tsc` invocation.

The interactive development preview is the existing Vite server (`bun run dev`; the Lovable preview uses port 8080). The generated Nitro output targets Cloudflare Workers and emits `dist/server/index.mjs`, `dist/server/wrangler.json` and `dist/nitro.json`.

`bun run preview` (`vite preview`) was checked and returns HTTP 500 because the TanStack preview plugin looks for `dist/server/server.js`, which the Worker build does not emit. Do not rename the Worker entry or run it as a Node server. The supported Worker-specific local procedure was validated with Wrangler 4.177.0:

```bash
bun run build
WRANGLER_SEND_METRICS=false bunx wrangler@4.177.0 dev --config dist/server/wrangler.json --local --port 8082
```

Open `http://localhost:8082`. Chromium verified that the Dashboard and Entity Details hydrate without HTTP or runtime errors against this generated Worker output. This is local preview only, not deployment. No dependency, framework or deployment-infrastructure changes were made to work around the Vite preview mismatch.

Production FastAPI/PostgreSQL replacement remains confined to typed HTTP service adapters in the composition root. Production must enforce tenant scope, permissions, complete identity keys, evidence freshness, non-overlapping periods and atomic audit writes server-side; browser simulation checks are not a security boundary.
