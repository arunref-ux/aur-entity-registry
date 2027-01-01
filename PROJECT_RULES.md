# Entity Registry project rules

Read this before starting any later phase.

## Scope

- Through Phase 2A.1 only. Add no placeholder pages for later phases.
- Entity Registry owns canonical identities, mappings, verification and mapping history. Employment, contacts, connector data, permissions and documentation stay with their own applications.
- The backend is simulated in the browser. Do not add a cloud backend, database or authentication service. Production uses FastAPI and PostgreSQL, built separately.

## Layers

1. `src/domain`: models and pure rules. No storage, React or adapter imports.
2. `src/contracts`: service interfaces, responses and errors.
3. `src/simulation`: mock adapters, stores and seed. Only `src/services` imports it at run time.
4. `src/services`: composition root. Replace adapters here.
5. `src/hooks`, `src/components`, `src/routes`: interface. Use services through `useApi` and `useCommand`; never import `src/simulation`.

## Service rules

- Every protected operation starts with `authorise`. Hiding a button is never enough.
- Tenant and user come from the session, never from input.
- Tenant and delegation scope are applied in `projections.ts`. Build lists, counts and details from it.
- Write a mapping and its event in the same `runtime.commit`.
- History is append-only.
- Take a revision or concurrency token for every change to an existing mapping.
- Treat external record IDs as strings.
- Timestamps carry an offset.

## Storage

- A change to a stored record needs a new step in `migrations.ts`. Never edit a released step and never reset saved data.
- A new object store also needs a higher `STRUCTURE_VERSION`.

## Quality

- Add a test for every rule change in `src/test`.
- Run `bun run lint`, `bunx tsgo -b --noEmit`, `bun run test` and `bun run build`.
- Update `docs/implementation-reference.md`, including Release Changes, in every phase.
