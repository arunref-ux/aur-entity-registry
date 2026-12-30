import { createFileRoute } from "@tanstack/react-router";
import { Download, ExternalLink } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { PageHeader, Panel, RequirePermission } from "@/components/common/page";
import { ErrorState, LoadingState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { useApi } from "@/hooks/use-api";
import { downloadText } from "@/lib/download";
import { pageHead } from "@/lib/search-params";

export const Route = createFileRoute("/implementation-reference")({
  head: () => pageHead("Implementation Reference", "Internal reference for Entity Registry."),
  component: () => (
    <RequirePermission permission="reference.view">
      <ReferencePage />
    </RequirePermission>
  ),
});

const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-");

function ReferencePage() {
  const query = useApi(["reference"], (s) => s.implementationReference.getReference());
  const data = query.data;
  const sections = data ? [...data.markdown.matchAll(/^## (.+)$/gm)].map((m) => m[1] ?? "") : [];
  return (
    <>
      <PageHeader
        section="Internal"
        title="Implementation Reference"
        {...(data ? { description: data.version } : {})}
        actions={
          data && (
            <>
              {data.docStudioUrl ? (
                <Button asChild variant="outline" size="sm">
                  <a href={data.docStudioUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink aria-hidden /> Open Doc Studio
                  </a>
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">Doc Studio link pending</span>
              )}
              <Button
                size="sm"
                onClick={() =>
                  downloadText(data.markdown, "entity-registry-v1.0-implementation-reference.md")
                }
              >
                <Download aria-hidden /> Download Markdown
              </Button>
            </>
          )
        }
      />
      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : !data ? (
        <LoadingState />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <nav
            aria-label="Reference sections"
            className="rounded-md border border-border bg-card p-3 lg:sticky lg:top-[4.75rem]"
          >
            <ul className="space-y-1 text-[13px]">
              {sections.map((title) => (
                <li key={title}>
                  <a
                    href={`#${slug(title)}`}
                    className="block rounded-sm px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <Panel>
            <article className="reference p-5 md:p-7">
              <Markdown
                remarkPlugins={[remarkGfm]}
                components={{
                  h2: ({ children }) => <h2 id={slug(String(children))}>{children}</h2>,
                  table: ({ children }) => (
                    <div className="overflow-x-auto">
                      <table>{children}</table>
                    </div>
                  ),
                }}
              >
                {data.markdown}
              </Markdown>
            </article>
          </Panel>
        </div>
      )}
    </>
  );
}
