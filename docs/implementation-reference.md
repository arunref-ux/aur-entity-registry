# Entity Registry v1.0 — Phase 2B.1

Internal implementation reference for Aurumi developers, testers and documentation writers. This is not published product documentation; Doc Studio owns that.

## 1. Application Purpose

Entity Registry primarily associates independently maintained external identities with canonical identities. Native applications already sharing immutable master IDs do not need an additional registry lookup. It owns canonical identities, cross-system mappings, verification status, mapping history and identity reconciliation. It does not own the source records.

## 2. Phase 1 Scope

Included: dashboard, entities, source records, entity mapping, mapping history, entity types, this reference and simulation settings.

Phase 2A adds Financial Intelligence; Phase 2B extends that same internal Integration Playground with Workforce Intelligence.

Excluded: an advanced reconciliation engine, a full attendance management engine, AI matching, a graph database or visual graph, an ontology editor, live integrations, LLM calls and production authentication.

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

### Entity Registry v1.0 — Phase 2B.1

- B01: issued workforce grants hold frozen copies; `getWorkforceScope` returns a detached copy, so changing a response never changes permissions.
- B02: business delegation cannot call `listMappings`, `getMapping`, `compare` or the source record lists. Scoped `resolve` and `getEntity`, and ordinary administrator operations, are unchanged.
- B03: a missing check-in also requires the caller's authorised keys to cover every association of that employee during the reporting day. Otherwise the result is a neutral UNASSESSED, identical with or without hidden activity.
- B04: coverage must match tenant, source instance and namespace, from local midnight through the reporting instant.
- B05: WI-01 is PARTIAL and qualified when coverage is short or missing, with or without punches. Verified check-ins remain.
- B06: unresolved or failed identity evidence is tracked per source instance, so it blocks only employees who use that source.
- No stored-record, migration, seed or dependency change.

### Entity Registry v1.0 — Phase 2B

- Added WI-01–WI-05 to the existing Integration Playground with independent workforce scope, effective external resolution, native leave/task interoperability and authorised evidence coverage.
- Added schema v4 / IndexedDB structure v3 without resetting earlier identities, mappings or audit history. See sections 15–16 for contracts, scenarios and limitations.
- Preserved financial intelligence and earlier acceptance coverage. No deployment or subsequent phase.

### Entity Registry v1.0 — Phase 2A.1

- K01: application contracts return an explicit COMPLETE/LIMITED applicable information scope based on entitlements, never on hidden-record existence. FI-03/FI-04 retain unassessed groups and exclude them from confirmed-match subtotals. Interaction dates and partial contact/deal results are accurately qualified.
- K02: delegated registry lists filter permitted identities before search/count/sort/pagination; batch resolution removes restricted identifiers before composition. Restricted ledger enrichment remains neutral, separately ledger-grouped and absent from serialised identity fields and trace parameters. General registry mapping/native-detail/dashboard operations are denied under business delegation; operational administration is unchanged.
- K03: historical open opportunities use inclusive opening and exclusive recorded closing instants, rather than current status alone. Closed opportunities without a known closing instant are not revived.
- Preserve baseline seed, financial calculations, saved mappings, migration history and all five questions. No new dependencies, cloud services or deployment.

### Entity Registry v1.0 — Phase 2A

- Correct temporary contextual review-origin lifecycle on close and ordinary record opening without changing manual linking target context.
- Add the Financial Intelligence Integration Playground, Tally source provider, typed financial consumers and actual authorised service traces.
- Add accounting rules, explicit financial assignments, read-only business delegation and failure conditions.
- Schema v3 / IndexedDB structure v2 extends synthetic data once, preserves Phase 1 data and decisions, and never reseeds on navigation.
- Preserve existing workflows and protected documentation. No live APIs, cloud backend, LLM or deployment.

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

## 14. Phase 2A — Financial Intelligence Integration Playground

### Purpose and participating applications

The internal-only Integration Playground demonstrates how a deterministic simulated AI Studio Runtime consumes Tally receivables, verified Entity Registry mappings, Business Contacts, Deals and ShopTalk. It is not a CRM, accounting manager, question-management product or actual AI runtime. Only five versioned predefined questions (FI-01 through FI-05) are supported; no LLM or external API is called.

### Contracts and ownership

`src/contracts/financial.ts` adds TallyConnectorService, DealsService, ShopTalkService and SimulatedIntelligenceService. Business Contacts adds a batch organisation-context endpoint; Access Control adds an explicit business-scope endpoint. Existing `entityRegistry.resolve`, `getEntity`, mapping commands, connector projections, history and simulation remain authoritative.

- Tally owns customer ledgers, invoices, dated allocated payments/credits and all monetary calculations. INR is calculated in integer minor units. Invoice eligibility uses contractual due date, strictly **more than 90 calendar days**, not invoice age. Cancelled, settled, non-positive and future-issued invoices are excluded; allocations after the as-of IST date are not deducted.
- The simulated AI Studio Runtime calls application service interfaces, never their fixtures or tables. It aggregates ledger balances before one-to-many contact, deal and interaction enrichment. Verified internal canonical IDs consolidate ledger rows; unresolved ledgers remain financially visible. Native business details are never guessed from names, emails or mobile numbers.
- Entity Registry owns verified effective identity resolution and its normal audit-backed mapping decisions; it does not calculate financial facts.
- Deals and ShopTalk own their records and retrieve by shared Business Contacts organisation IDs directly. Explicit contact relationships carry organisation context, so a shared person does not join interactions to every organisation.

### End-to-end example

```text
Tally / TALLY-001 / SUNRISE-BOOK / CUSTOMER_LEDGER / LED-342 + LED-343
                       |
          entityRegistry.resolve (verified and effective as of execution)
                       |
                internal canonical identity
                       |
          entityRegistry.getEntity -> native master ORG-001
                       |
          Business Contacts -> associated permitted contact persons
                       |
          Deals and ShopTalk -> ORG-001 directly, no redundant registry mapping
                       |
          authorised deterministic FI-05 response
```

Registry calls are needed only at the external-to-native identity boundary. Native Deals and ShopTalk never use Tally ledger IDs, display ENT numbers or names as join keys. Accounting Only mode bypasses registry and enrichment calls for independently authorised ledger scopes.

### Synthetic data and persistence

At 30 December 2026, LED-342 has ₹8,00,000 eligible outstanding and LED-343 ₹4,50,000. Both initially resolve to ABC Industries (₹12,50,000). Suggested LED-401/Sunrise Enterprises has ₹8,75,000, while unmapped LED-502/Delta Engineering has ₹4,20,000. The calculated baseline is ₹25,45,000 across four ledgers. ABC has two open deals totalling ₹45,00,000, Sunrise none, and Delta ₹18,00,000. Latest permitted interactions are 27 December, 18 November and 29 December respectively. Control invoices exercise exactly 90 days, recent/future due dates, future issuance, settlement, cancellation, partial payments and credits.

Sunrise reuses existing native organisations and persons. Coastal has a separate corresponding synthetic scenario, scoped company and native references. Contact-role relationship records add accounting roles without changing existing contact attributes. Private and future interactions, closed/lost/cancelled deals and a shared contact provide filtering controls.

Data schema v3 and IndexedDB structure v2 add the owning collections and apply a one-time idempotent extension. Existing Phase 1 entities, mappings, user decisions and immutable history are not overwritten. Loading or returning to the playground never seeds mappings again; only the explicit Reset Demo Data facility resets decisions. localStorage fallback remains available. Old tabs close their IndexedDB connection on version change; refresh those tabs after an upgrade.

### Permissions and controlled execution

Only Internal Developer receives `playground.view`, a platform permission; it receives no ordinary tenant entity, source or mapping access. Scenario execution first checks playground access, then issues an opaque, epoch-bound read-only synthetic business context. No user-supplied upstream context is trusted. Each application checks the effective business permissions itself.

- Business Owner: organisation-wide permitted receivables, business contacts, open opportunities and permitted non-private interactions.
- Accountant: receivables and accounting-role contact persons; Deals and ShopTalk capabilities are denied before protected records are retrieved.
- Sales Manager: explicit tenant/company/ledger assignment to ABC's two ledgers, native organisation and sales-west team. Neither customer management nor name matching implies accounting access. An assigned ledger remapped to an unassigned organisation cannot reveal that organisation's native context.

The context is a functional browser simulation, not authentication or a production security boundary. Business personas are not offered as ordinary global session choices. Protected responses and traces contain only the permitted values; all result state is discarded on scenario/persona/tenant changes, Clear Results and context remount. Pending responses are invalidated by execution generation and simulation epoch.

### Missing information, outages and trace

Question-specific capability execution avoids unnecessary lookups. Tally and Access Control failures produce an unavailable financial answer, not a zero balance. Registry failure retains independently authorised source-level accounting without guessed native enrichment. Deals or ShopTalk failure preserves valid accounting and contact data with a qualification; unavailable/restricted values are never interpreted as zero deals or no recorded interaction. Suggested, conflicting, inactive, expired, unknown and unmapped identities do not authorise native enrichment. Verified identities without a native organisation can consolidate financial information but never fabricate CRM data.

FI-03 returns assessed verified customers with visible open deals and retains unassessed groups where evidence cannot support an organisation-wide conclusion. FI-04 uses the as-of instant minus 30 days and only classifies no-contact when identity and permitted available interaction evidence are sufficient; otherwise groups are explicitly unassessed. Financial scope totals are labelled separately from question-match totals.

Trace entries wrap actual asynchronous service execution with service/operation, outcome, source/result counts, measured duration and shared correlation ID. Expand entries for sanitised requests and authorised outcome summaries. Restricted records are not retrieved to hide them afterwards. Private interactions never appear in result rows, details, raw response or trace.

### Permission scope and information completeness (Phase 2A.1)

Permission to read some records is not proof of complete applicable history. Deals and ShopTalk return COMPLETE for the full permitted business scope or LIMITED for team visibility. Business Contacts marks accounting-role-only contact information LIMITED. These indicators depend only on entitlements, not on whether any hidden records exist; no hidden counts, teams, dates, values or user identities are exposed.

A recent permitted interaction disproves a no-contact match, including exactly 30 days before the as-of instant. Without recent contact, FI-04 requires complete applicable business history to confirm a match; limited, unavailable, denied or unresolved evidence is UNASSESSED and excluded from the confirmed-match subtotal. The independently authorised accounting total remains visible separately. FI-02/FI-05 show the latest visible interaction, not an unsupported organisation-wide last contact. Limited empty contacts or open deals are qualified as visible-scope absence, not organisation-wide absence. FI-03 visible team deals are explicitly scoped; limited empty deals remain unassessed, whereas complete empty deals are a valid non-match.

Registry identity entitlement is independent of financial ledger assignment. If an administrator remaps an assigned ledger to an unassigned organisation, the financial ledger and amount remain authorised but canonical IDs, native references, identity grouping keys, native names and enrichment do not enter the response or trace. Delegated lists/search/details and batch resolution enforce the same permitted native identity scope. Restricted ledgers remain separate source-ledger groups. Business demonstrations remain read-only and epoch-bound.

Historical Deals includes a known interval only when openedAt <= asOf < closedAt. With no closing instant, only currently OPEN opportunities are eligible after opening; missing history for won/lost/cancelled opportunities is never invented. ABC's recorded ₹6,00,000 opportunity is included on 20 October 2026 and immediately before its 1 November close, but not at or after that instant. The 30 December reference open-deal value stays ₹45,00,000, and receivables stay ₹25,45,000.

### Demonstration walkthrough

1. In Simulation, choose Isha Nambiar / Aurumi Internal Developer; open Engineering → Integration Playground.
2. Select Sunrise Hospitality, Business Owner, Tally, 30 December 2026, FI-05 and Accounting + Verified Entity Mappings. Run Intelligence: four ledgers, one resolved organisation, two unresolved sources, ₹25,45,000.
3. Expand Sunrise's Details and choose Review LED-401 mapping. This explicitly changes to the existing Tenant Administrator context and aligns the simulation clock with the selected as-of instant. Confirm the normal suggestion. Return using **Return to Integration Playground as Internal Developer**; run again. Sunrise now has permitted contacts, its 18 November interaction and no open deals; the balance is unchanged.
4. Review LED-502 and use Search Existing Entities to select Delta Engineering, justify and establish the normal manual mapping. Return and rerun: Delta shows permitted contacts, 29 December interaction and ₹18,00,000 pipeline.
5. Deactivate an external mapping in the ordinary workflow. Run at/after its exclusive effective end; enrichment disappears while balances remain. Select an earlier as-of instant inside its effective window to verify historical identity resolution.
6. Compare Accounting Only, Accountant and Sales Manager; inspect authorised invoice evidence and traces. Expand Simulation Conditions and run each failure mode. Clear Results removes prior output without changing mappings.

### Production replacement boundaries

Keep HTTP implementations behind the same typed contracts and swap them at the composition root. Production engineering independently implements FastAPI/PostgreSQL, authoritative provider reads, authenticated business context forwarding, explicit entitlements, exact complete source keys, as-of allocations and effective mappings. Doc Studio remains the authoritative guide/help publication platform. The existing protected Markdown download remains the internal reference mechanism. This is a synthetic engineering reference, not production-ready software, and was not deployed.

## 15. Phase 2B Release Changes

- Added Workforce Intelligence as a URL-backed tab in the existing Integration Playground; no new navigation module.
- Reused Access Control, SimulationRuntime, Team Management, eSSL and Entity Registry. Added only Attendance & Leave, Tasks & Calendar and the targeted workforce composition adapter.
- Added schema v4 (IndexedDB structure v3): independently owned employment validity, scope grants, schedules, leave, exceptions, tasks, punches and coverage. Migration and fresh seed append business records without replacing canonical identities, external source records, mappings or audit history. Reset Demo Data includes these records.
- Added workforce permissions and two controlled personas. Business Owner and Accountant reuse the financial personas. Ordinary operational access is not granted to the internal developer.
- Questions read actual service responses. No hardcoded answers, runtime name matching, production integrations or model calls.
- Existing Phase 1/2A/2A.1 rules, financial baselines and regression tests remain in place. No deployment or subsequent phase.

## 16. Workforce Intelligence Reference

### Application ownership and contracts

| Owner                          | Contract / operation                                | Data                                                                                                 |
| ------------------------------ | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Access Control                 | `getWorkforceScope`                                 | Effective authorised member IDs, external keys and manager context                                   |
| Team Management                | `getWorkforceMembers`                               | Names, departments, effective employment and permitted reporting relationships                       |
| eSSL                           | `getPunches`                                        | Day-to-reporting-instant punches, external identity roster and synchronisation coverage windows      |
| Attendance & Leave             | `getSchedules`, `getApprovedLeave`, `getExceptions` | Working shifts/grace, approved indicator only, approved off-site intervals                           |
| Tasks & Calendar               | `getTasks`                                          | Incomplete critical tasks due on the tenant-local reporting date                                     |
| Entity Registry                | Existing `resolve`, `getEntity`                     | Verified effective external association and immutable native Team Member reference                   |
| Entity Registry                | `getWorkforceAssociationCoverage`                   | Per permitted member: whether authorised keys cover all associations that day, and permitted sources |
| Simulated intelligence adapter | `workforceIntelligence.run`                         | Targeted WI-01–WI-05 composition and sanitised actual-service execution trace                        |

Workforce contracts are in `src/contracts/workforce.ts`; business models and pure interval helpers in `src/domain/workforce.ts`. Production adapters remain independently replaceable through the existing composition root. The UI never imports simulation code.

### Controlled personas

- Business Owner: organisation-wide workforce permissions and applicable employee scope.
- Workforce Manager: Harish Bhat (TM-272) at Sunrise, Thomas Mathew (TM-102) at Coastal. A static Access Control grant bounds member visibility independently of the effective reporting relationship. Karthika Nair (TM-293) is intentionally excluded even though she reports to the Sunrise manager. WI-05 filters current direct reports inside Team Management after authorisation.
- Workforce Employee: Priya Sharma (TM-288) at Sunrise, Lakshmi Menon (TM-101) at Coastal, self-only grant.
- Accountant: no workforce permissions; protected result withheld.

Each participating service obtains its own permission and scope before reading records. Synthetic grants are read-only and epoch-bound; callers cannot forge a runtime context. Access Control failure fails closed before protected reads. General Team Management / Business Contacts reads are refused under workforce delegation to prevent bypassing the scoped operations.

External visibility is separately granted using the full instance/namespace/object-type/record key. No hidden punch is counted or traced. A restricted native identity is never returned as a display name, identifier or group. Limited-scope unresolved evidence is neutral; it does not expose hidden mapping candidates. Approved leave indicators are independent of confidential leave details; the reason field is never returned by this contract.

### Reporting and evidence rules

The reporting instant is forwarded unchanged through each application; Entity Registry explicitly resolves each punch at that punch's timestamp. Timezone is Asia/Kolkata for both existing tenants. Employment, reporting-grant and exception intervals include their start and exclude their end. Leave is a date-only interval `[fromDate, untilDate)`; task due dates and schedules use the local date. Punches later than the reporting instant are excluded. Daily work shifts are intentionally simple: shift start plus configured grace determines missing-check-in eligibility, including elapsed shifts on that reporting date; weekly offs and shifts not yet started are excluded.

Positive evidence: earliest verified qualifying IN punch per effective authorised member; multiple punches count once. A later deactivation or reassignment preserves earlier punch attribution through the existing effective-dated mapping service.

Negative evidence requires a working eligible schedule, a verified external roster association on each scheduled source, authorised keys covering every association of that employee during the reporting day, complete coverage of each associated source (tenant, instance and namespace) from local midnight through the reporting instant, and no potentially relevant unresolved punch. Verified associations effective for any part of the day and pending suggestions or conflicts naming the employee both count. Entity Registry answers only complete or incomplete per permitted member, from associations and never from punches. The answer never says why evidence is insufficient. Unresolved punches conservatively prevent negatives for schedules using the same source, without attributing the punch to a candidate. Restricted/unavailable identity evidence remains unassessed. WI-03 additionally requires available authorised leave and exception evidence; approved explanations are shown separately, not counted as unexplained missing check-ins. No row labels an employee absent solely because no punch exists.

Trace steps are actual outer participating-service calls with measured durations, authorised result counts and neutral summaries. Failed/restricted calls contain no raw service response. Context changes, Clear Results and tab/persona/tenant/reporting changes discard completed or late responses.

### Seeded demonstration: 30 December 2026, 10:00 am IST, Sunrise

The data below describes records, not hardcoded result constants. Existing saved mapping decisions can change applicable outcomes.

| Question | Fresh demonstration result                                                                                                                                                                                                                                                          |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WI-01    | Priya Sharma at 09:05 and Lata Pillai at 09:10; three unresolved punches shown separately (suggested 00872, conflicting 00874, unmapped 00875). Multiple Priya punches count once. Inactive Deepak and Imran's future punch are not counted.                                        |
| WI-02    | Mohammed Irfan and Farah Khan have missing check-ins with complete annexe/verified roster evidence. Main-office missing checks are unassessed while relevant identities remain unresolved. Imran's 14:00 shift and Sunita's weekly off are excluded. This is not confirmed absence. |
| WI-03    | Mohammed's approved leave and Farah's approved off-site explanation are displayed separately; unresolved main-office cases stay unassessed. No unsupported unexplained absence.                                                                                                     |
| WI-04    | Mohammed Irfan: approved leave and incomplete critical kitchen safety task due today. Works with both eSSL and Registry unavailable, and calls neither.                                                                                                                             |
| WI-05    | Only permitted direct reports; annexe missing check-ins can be assessed, main-office incomplete evidence stays unassessed. No Karthika or employees reporting to other managers.                                                                                                    |

Other simulated records include different reporting managers, inactive employment, a future shift, a weekly off and timestamp coverage windows. Coastal reuses its existing identities and eSSL instance, with corresponding minimal native records. Coverage is deliberately limited to midnight–10:00 am on 30 December; another date/time or stale/unavailable conditions may yield partial/unassessed results rather than fabricated data.

### Mapping impact walkthrough

1. Open Engineering → Integration Playground → Workforce Intelligence. Select Sunrise, Business Owner, 30 December 2026 at 10:00 am, WI-01, Normal operation; Run Question.
2. In Unresolved External Evidence, choose Review 00872 mapping. The existing operational workflow switches to Tenant Administrator, not a privileged developer context.
3. Compare Ramesh Kumar / TM-287; review evidence, provide a reason and set Effective from to 30 December 2026 at 09:00 am (before the 09:02 punch). Confirm Mapping.
4. Return to Integration Playground as Internal Developer, select Workforce Intelligence / WI-01 and run again. Ramesh now has a verified 09:02 check-in. A mapping beginning after the punch does not retroactively establish that check-in.
5. Historical verification can be inspected with the existing mapping/history workflow; questions themselves write no mappings or successful audit events.

### MVP limitations

Browser-only synthetic persistence and simulated permissions, not a production security boundary. No cross-device/multi-user synchronisation. No full shifts, punch pairing, payroll, corrections, leave workflows, scoring, predictive models, notifications or configurable rules engine. Source-level unresolved evidence is intentionally conservative; no inference of which employee owns an unverified punch. Source coverage and permission grants are fixed synthetic business records, not live eSSL synchronisation. No real APIs, LLM or cloud services.
