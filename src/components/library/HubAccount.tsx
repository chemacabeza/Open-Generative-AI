import { useState } from "react";
import { HubNote, useHubLinks } from "./HubLinks";
import type { ViewProps } from "./ModelLibrary";
import { useSend } from "./shared";

/** Connecting is optional. The token is typed in its own dialog, and never comes back to this page. */
export function HubAccount({ local, askForToken, tokenNote, recheck, onConfirm }: ViewProps) {
  const links = useHubLinks();
  const { send, problem, working } = useSend();
  const [note, setNote] = useState<string | null>(null);
  const validate = async () => {
    setNote(null);
    const account = await send<{ name: string }>("/api/hub/account", "POST");
    if (account) setNote(`The connection works. Connected as ${account.name}.`);
  };
  const disconnect = () =>
    onConfirm({
      title: "Disconnect Hugging Face?",
      body: "The token is removed from this computer. Installed models stay. Models that need access can’t be downloaded until you connect again.",
      action: "Disconnect",
      risky: true,
      onConfirm: () =>
        void send("/desktop/hugging-face-key", "DELETE").then(async (done) => {
          if (!done) return;
          await recheck();
          setNote("Disconnected.");
        }),
    });
  return (
    <section aria-label="Hugging Face account" className="mt-5 rounded-tile border border-line bg-paper p-4">
      <p className="text-sm">
        <span className="font-semibold">{local.hubToken ? "Hugging Face is connected." : "Hugging Face isn’t connected."}</span>{" "}
        <span className="text-soft">Public models work without an account. Models that need access are left out until Hugging Face grants it to your account.</span>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {local.hubToken ? (
          <>
            <button type="button" className="btn" disabled={working} onClick={() => void validate()}>
              {working ? "Checking…" : "Validate connection"}
            </button>
            <button type="button" className="btn btn-risk" disabled={working} onClick={disconnect}>
              Disconnect account
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={askForToken}>
            Connect to Hugging Face
          </button>
        )}
        <a className="btn" {...links.to("account", { action: "tokens" })}>
          Create access token
        </a>
        <HubNote at="account" links={links} />
      </div>
      <p role="status" className={`mt-2 text-sm empty:hidden ${problem ? "font-medium text-clay" : "text-soft"}`}>
        {problem ?? note ?? tokenNote}
      </p>
    </section>
  );
}
