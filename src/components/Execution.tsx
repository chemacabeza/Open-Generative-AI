import { useCallback, useEffect, useState } from "react";
import type { ExecutionView, Mode } from "../../desktop/remote";

const ABOUT: Record<Mode, string> = {
  local: "Pictures are made on this Mac with Metal. LoRA training needs an NVIDIA card.",
  remote: "This window shows the studio of your Ubuntu computer, with its models, LoRAs, queue and progress. Pictures are made and kept there. Download the ones you want here.",
  demo: "Only drawn sample pictures. No model runs.",
};
const FIELD = "min-h-10 w-full rounded-tile border border-edge bg-card px-3";

/** The Mac app's choice of where pictures are made. Other versions don't answer the question, so nothing shows there. */
export function Execution() {
  const [view, setView] = useState<ExecutionView | null>(null);
  const [form, setForm] = useState({ host: "", user: "", port: "22", studio: "4311" });
  const [found, setFound] = useState<string | null>(null);
  const [said, setSaid] = useState<{ problem: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const show = useCallback((next: ExecutionView) => {
    setView(next);
    if (next.address) setForm({ host: next.address.host, user: next.address.user, port: String(next.address.port), studio: String(next.address.studio) });
  }, []);
  useEffect(() => {
    let stopped = false;
    void fetch("/desktop/execution", { cache: "no-store" }).then(async (response) => {
      if (response.ok && !stopped) show((await response.json()) as ExecutionView);
    }, () => undefined);
    return () => void (stopped = true);
  }, [show]);
  if (!view) return null;

  const ask = async (doing: string, method: string, url: string, body?: object) => {
    setBusy(doing);
    setSaid(null);
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
      if (response.status === 204) return null;
      const answer = (await response.json()) as ExecutionView & { error?: string; fingerprint?: string; message?: string };
      if (!response.ok) {
        setSaid({ problem: true, text: answer.error ?? "That didn’t work. Try again." });
        return null;
      }
      if (answer.modes) show(answer);
      return answer;
    } catch {
      setSaid({ problem: true, text: "That didn’t work. Try again." });
      return null;
    } finally {
      setBusy(null);
    }
  };
  const ready = view.trusted !== null;

  return (
    <section aria-labelledby="execution" className="mt-6">
      <h3 id="execution" className="font-display text-lg font-semibold">Where pictures are made</h3>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {(Object.keys(view.modes) as Mode[]).map((mode) => (
          <label key={mode} className="choice">
            <input type="radio" name="execution" className="sr-only" checked={view.mode === mode} disabled={busy !== null || (mode === "remote" && !ready)} onChange={() => void ask("mode", "PUT", "/desktop/execution", { mode })} />
            {view.modes[mode]}
          </label>
        ))}
      </div>
      <p className="mt-2 leading-relaxed text-soft">{ABOUT[view.mode]}{!ready && " Set up the remote computer below to use it."}</p>
      {said && <p role={said.problem ? "alert" : "status"} className={`mt-3 rounded-tile border px-4 py-3 leading-relaxed break-words ${said.problem ? "border-clay bg-clay-wash" : "border-edge"}`}>{said.text}</p>}

      <details className="mt-4">
        <summary className="w-fit cursor-pointer font-semibold text-cobalt">Remote computer: {view.address ? `${view.address.user} at ${view.address.host}${ready ? "" : ", not confirmed yet"}` : "off, not set up"}</summary>
        <p className="mt-2 leading-relaxed text-soft">The connection is an SSH tunnel: encrypted, and only for this Mac’s own key. The studio there isn’t opened to the network. Its SSH server has to run, and nothing here changes its firewall.</p>
        <form
          className="mt-3 grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            setFound(null);
            void ask("save", "PUT", "/desktop/remote", { host: form.host.trim(), user: form.user.trim(), port: Number(form.port), studio: Number(form.studio) });
          }}
        >
          {([["host", "Name or address"], ["user", "Your user name there"], ["port", "SSH port"], ["studio", "Studio port"]] as const).map(([name, label]) => (
            <label key={name} className="block text-sm font-semibold">
              {label}
              <input required className={`${FIELD} mt-1 font-normal`} autoComplete="off" autoCapitalize="off" spellCheck={false} inputMode={name === "port" || name === "studio" ? "numeric" : undefined} value={form[name]} onChange={({ target }) => setForm({ ...form, [name]: target.value })} />
            </label>
          ))}
          <button className="btn w-fit" disabled={busy !== null}>{busy === "save" ? "Saving…" : "1. Save address"}</button>
        </form>
        {view.address && view.authorize && (
          <>
            <p className="mt-4 leading-relaxed"><span className="font-semibold">2. Allow this Mac.</span> On the Ubuntu computer, add this line to <code>~/.ssh/authorized_keys</code>. It allows this key to reach the studio, and nothing else.</p>
            <textarea readOnly rows={4} aria-label="Line for the Ubuntu computer" className="mt-1 w-full rounded-tile border border-edge bg-card p-3 font-mono text-sm break-all" value={view.authorize} onFocus={({ target }) => target.select()} />
            <button type="button" className="btn mt-1" onClick={() => void navigator.clipboard.writeText(view.authorize!).then(() => setSaid({ problem: false, text: "The line was copied." }), () => setSaid({ problem: true, text: "Select the line and copy it yourself." }))}>Copy line</button>
            <p className="mt-4 leading-relaxed"><span className="font-semibold">3. Confirm the computer.</span> {view.trusted ? <>Confirmed: <span className="font-mono text-sm break-all">{view.trusted}</span></> : "Its fingerprint proves that it is yours."}</p>
            {!view.trusted && !found && <button type="button" className="btn mt-1" disabled={busy !== null} onClick={() => void ask("look", "POST", "/desktop/remote-look").then((answer) => setFound(answer?.fingerprint ?? null))}>{busy === "look" ? "Looking…" : "Show its fingerprint"}</button>}
            {!view.trusted && found && (
              <>
                <p className="mt-1 font-mono text-sm break-all">{found}</p>
                <p className="mt-1 text-sm text-soft">On the Ubuntu computer, compare it with: <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code></p>
                <button type="button" className="btn mt-1" disabled={busy !== null} onClick={() => void ask("trust", "POST", "/desktop/remote-trust", { fingerprint: found })}>They are the same</button>
              </>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={busy !== null || !ready} onClick={() => void ask("test", "POST", "/desktop/remote-test").then((answer) => answer?.message && setSaid({ problem: false, text: answer.message }))}>{busy === "test" ? "Connecting…" : "4. Test connection"}</button>
              <button type="button" className="btn" disabled={busy !== null} onClick={() => { setFound(null); void ask("forget", "DELETE", "/desktop/remote").then((answer) => answer && setForm({ host: "", user: "", port: "22", studio: "4311" })); }}>Forget this computer</button>
            </div>
          </>
        )}
      </details>

      <p className="mt-4 leading-relaxed break-words"><span className="font-semibold">Storage folder:</span> {view.storage}</p>
      <button type="button" className="btn mt-1" disabled={busy !== null} onClick={() => void ask("storage", "POST", "/desktop/storage")}>Choose another folder…</button>
      <p className="mt-1 text-sm text-soft">It can be on an external drive.{view.web && <> In a browser on this Mac, the studio is at {view.web}.</>}</p>
    </section>
  );
}
