import { useState } from "react";
import { hubUrl, parseRepoId } from "@/lib/hubLinks";
import { FAMILY_LABEL, isActive, type DownloadPlan, type Family, type HubPage, type HubRepo, type HubResult } from "@/lib/models";
import { DownloadReview } from "./DownloadReview";
import { NO_FILTERS } from "./catalogRows";
import { HubAccount } from "./HubAccount";
import { HubAccess, HubNote, useHubLinks } from "./HubLinks";
import { ModelCatalog } from "./ModelCatalog";
import type { ViewProps } from "./ModelLibrary";
import { MoreMenu } from "./MoreMenu";
import { Fact, Facts, FIELD, fileSize, PageLink } from "./shared";

const STATE = { ready: "Can run", untested: "Should run", unchecked: "Not checked", blocked: "Can’t run" } as const;
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const day = (text: string | null) => (text ? date.format(new Date(text)) : "unknown");
const address = (text: string) => /^(https?:\/\/)?(www\.)?(huggingface\.co|hf\.co)\/|^[\w.-]+\/[\w.-]+$/i.test(text.trim());

export function HuggingFace(props: ViewProps) {
  const { send, busy } = props;
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState<Family | "">("");
  const [sort, setSort] = useState("popular");
  const [likely, setLikely] = useState(true);
  const [results, setResults] = useState<HubResult[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [repo, setRepo] = useState<HubRepo | null>(null);
  /** A repository whose files couldn't be listed. Its page may still work in a browser. */
  const [failed, setFailed] = useState<string | null>(null);
  const [filters, setFilters] = useState(NO_FILTERS);
  const links = useHubLinks();

  const search = async (cursor?: string) => {
    const page = await send<HubPage>(`/api/hub/search?${new URLSearchParams({ q: query, family, sort, ...(cursor && { cursor }) })}`);
    if (!page) return;
    setFailed(null);
    setResults((now) => (cursor && now ? [...now, ...page.results.filter(({ id }) => !now.some((each) => each.id === id))] : page.results));
    setNext(page.next);
  };
  const open = async (id: string) => {
    const answer = await send<HubRepo>(`/api/hub/repo?id=${encodeURIComponent(id)}`);
    setFailed(answer ? null : parseRepoId(id));
    if (answer) setRepo(answer);
  };

  const check = async (repos: string[]) => {
    if (!(await send("/api/hub/catalog", "POST", { repos }))) return;
    setResults(null);
    setFilters(NO_FILTERS);
  };

  if (repo) return <Repository {...props} repo={repo} onBack={() => setRepo(null)} />;
  const shown = results?.filter((each) => !likely || each.likely);
  return (
    <>
      <form
        role="search"
        className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          void (address(query) ? open(query) : search());
        }}
      >
        <label className="text-sm font-semibold">
          Search Hugging Face
          <input type="search" className={`${FIELD} mt-1 font-normal`} placeholder="Name, author, author/name or address" value={query} onChange={({ target }) => setQuery(target.value)} />
        </label>
        <label className="text-sm font-semibold">
          Family
          <select className={`${FIELD} mt-1 font-normal`} value={family} onChange={({ target }) => setFamily(target.value as Family | "")}>
            <option value="">Any</option>
            {Object.entries(FAMILY_LABEL).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold">
          Sort by
          <select className={`${FIELD} mt-1 font-normal`} value={sort} onChange={({ target }) => setSort(target.value)}>
            <option value="popular">Downloads</option>
            <option value="updated">Last update</option>
          </select>
        </label>
        <button type="submit" className="btn btn-main" disabled={busy}>
          {busy ? "Looking…" : "Search"}
        </button>
      </form>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-cobalt" checked={likely} onChange={({ target }) => setLikely(target.checked)} />
        Only repositories with a file that could run here
      </label>

      {failed && (
        <section aria-label={failed} className="mt-5 rounded-tile border border-line bg-paper p-4">
          <h3 className="font-semibold break-all">{failed}</h3>
          <p className="mt-1 text-sm">Its files couldn’t be listed here. In your browser, you can sign in to Hugging Face, open the model’s page and request access if it needs that.</p>
          <HubAccess repo={failed} links={links} />
        </section>
      )}
      {!results && (
        <>
          <ModelCatalog {...props} filters={filters} onFilters={setFilters} onOpen={(id) => void open(id)} />
          <HubAccount {...props} />
        </>
      )}
      {shown && (
        <section aria-label="Results" className="mt-5">
          <div className="mb-4 flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => setResults(null)}>
              Back to models
            </button>
            {shown.some(({ likely }) => likely) && (
              <button type="button" className="btn" disabled={busy} onClick={() => void check(shown.filter(({ likely }) => likely).map(({ id }) => id))}>
                Check these for this computer
              </button>
            )}
          </div>
          {shown.length === 0 && <p>{results!.length === 0 ? "Nothing was found." : "None of these has a file that could run here. Clear the checkbox above to see them."}</p>}
          <ul className="divide-y divide-line border-y border-line empty:hidden">
            {shown.map((each) => (
              <li key={each.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="font-medium break-all">{each.id}</p>
                  <p className="text-sm text-soft">
                    By {each.author}. {each.downloads.toLocaleString("en")} downloads, updated {day(each.updatedAt)}
                    {each.gated && ". Needs access"}
                  </p>
                </div>
                <button type="button" className="btn" disabled={busy} aria-label={`Open ${each.id}`} onClick={() => void open(each.id)}>
                  Open
                </button>
              </li>
            ))}
          </ul>
          {next && (
            <button type="button" className="btn mt-3" disabled={busy} onClick={() => void search(next)}>
              Show more
            </button>
          )}
        </section>
      )}
    </>
  );
}

function Repository({ repo, onBack, ...props }: ViewProps & { repo: HubRepo; onBack: () => void }) {
  const { local, send, busy, onUse, onTab, close } = props;
  const [plan, setPlan] = useState<DownloadPlan | null>(null);
  const links = useHubLinks();
  const [reviewing, setReviewing] = useState<string | null>(null);
  const review = async (file: string) => {
    setReviewing(file);
    const next = await send<DownloadPlan>(`/api/hub/plan?${new URLSearchParams({ id: repo.id, file })}`);
    setReviewing(null);
    if (next) setPlan(next);
  };

  if (plan) return <DownloadReview {...props} plan={plan} onReview={() => review(plan.file.path)} onBack={() => setPlan(null)} />;
  return (
    <section aria-labelledby="repository-title">
      <button type="button" className="btn" onClick={onBack}>
        Back to search
      </button>
      <h3 id="repository-title" className="mt-4 font-display text-xl font-semibold break-all">
        {repo.id}
      </h3>
      <Facts>
        <Fact name="Author">{repo.author}</Fact>
        <Fact name="License">{repo.license}</Fact>
        <Fact name="Revision">{repo.revision}</Fact>
        <Fact name="Popularity">
          {repo.downloads.toLocaleString("en")} downloads, {repo.likes.toLocaleString("en")} likes
        </Fact>
        <Fact name="Updated">{day(repo.updatedAt)}</Fact>
        <Fact name="Access">{!repo.gated ? "Public" : repo.access ? "Needs access, which you have" : "Needs access"}</Fact>
        <Fact name="Model card">
          <PageLink href={repo.url}>{repo.url.replace("https://", "")}</PageLink>
        </Fact>
      </Facts>
      {repo.gated && (
        <section aria-label="Access" className="mt-4 rounded-tile border border-line bg-paper p-4">
          <p className="text-sm">
            Hugging Face asks you to sign in and accept this model’s terms. Both happen in your browser, and downloads there use your sign-in.
            {!repo.access && " To install a file in this app, also connect your account, under the list of models."}
          </p>
          <HubAccess repo={repo.id} links={links} />
        </section>
      )}
      <h4 className="mt-5 font-semibold">Files</h4>
      {repo.files.length === 0 && <p className="mt-1">This repository has no model files.</p>}
      <ul aria-label="Files" className="mt-2 divide-y divide-line border-y border-line empty:hidden">
        {repo.files.map((file) => {
          const at = `file ${file.path}`;
          const target = { repo: repo.id, revision: repo.revision, path: file.path };
          const model = file.sha256 ? local.models.find((each) => each.available && (each.sha256 === file.sha256 || each.source?.sha256 === file.sha256)) : undefined;
          const started = file.sha256 ? local.downloads.find((each) => each.status !== "done" && each.sha256 === file.sha256) : undefined;
          const elsewhere = (
            <>
              <button type="button" className="btn" aria-label={`Copy download link for ${file.path}`} onClick={() => void links.copy(at, hubUrl({ action: "download", ...target })!)}>
                Copy download link
              </button>
              <a className="btn" aria-label={`Download in browser: ${file.path}`} {...links.to(at, { action: "download", ...target })}>
                Download in browser
              </a>
            </>
          );
          return (
            <li key={file.path} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <p className="break-all">
                  <a className="font-medium text-cobalt underline underline-offset-4" {...links.to(at, { action: "page", ...target })}>
                    {file.path}
                  </a>
                </p>
                <p className="text-sm text-soft">
                  <span className={file.state === "blocked" ? "" : "font-medium text-cobalt-deep"}>{STATE[file.state]}</span>. {file.kind && `${file.kind}, `}
                  {fileSize(file.size)}
                  {file.memory && `, about ${fileSize(file.memory)} of graphics memory (estimate)`}
                </p>
                {file.note && <p className="text-sm">{file.note}</p>}
                {model && <p className="text-sm font-medium">Installed</p>}
                {started && !model && <p className="text-sm font-medium">{isActive(started) ? "Being installed" : "Its download is paused or stopped"}</p>}
                {reviewing === file.path && (
                  <p role="status" className="text-sm text-soft">
                    Checking whether you already have this file…
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {file.state === "blocked" ? (
                  elsewhere
                ) : (
                  <MoreMenu
                    about={file.path}
                    main={
                      model ? (
                        <button
                          type="button"
                          className="btn btn-main"
                          aria-label={`Use model ${file.path}`}
                          onClick={() => {
                            onUse(model);
                            close();
                          }}
                        >
                          Use model
                        </button>
                      ) : started ? (
                        <button type="button" className="btn btn-main" aria-label={`Show ${file.path} in Downloads`} onClick={() => onTab("downloads")}>
                          Show in Downloads
                        </button>
                      ) : (
                        <button type="button" className="btn btn-main" disabled={busy} aria-label={`Download to Local Models: ${file.path}`} onClick={() => void review(file.path)}>
                          Download to Local Models
                        </button>
                      )
                    }
                  >
                    {elsewhere}
                  </MoreMenu>
                )}
              </div>
              <HubNote at={at} links={links} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
