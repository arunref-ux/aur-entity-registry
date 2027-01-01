<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.

<!-- LOVABLE:END -->

# Entity Registry

- Read `PROJECT_RULES.md` before changing code: it holds the layer boundaries and service rules, so adapters stay replaceable by the external FastAPI backend.
- Persistence is browser-only (IndexedDB, localStorage fallback) behind `src/contracts`; add no cloud backend, because production is built separately.
- UI code never imports `src/simulation`; `src/services` is the composition root, so swapping adapters touches one file.

- Phase 2A financial consumers use application contracts, with accounting isolated in Tally and composition in the simulated intelligence adapter, so production adapters remain independently replaceable.
- Synthetic business delegation is issued by SimulationRuntime only after internal playground authorisation and is read-only and epoch-bound, so developer access never grants ordinary tenant operations.

- Phase 2B workforce composition consumes independently authorised application contracts; effective employment/reporting remain in Team Management, schedules/leave/exceptions in Attendance & Leave, tasks in Tasks & Calendar, and punches/coverage in eSSL, so the reference stays replaceable without a duplicate identity engine.
