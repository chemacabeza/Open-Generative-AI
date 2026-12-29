import { useEffect, useId, useRef } from "react";

export interface Confirmation {
  title: string;
  body: string;
  action: string;
  risky?: boolean;
  onConfirm: () => void;
}

export function ConfirmDialog({ request, onClose }: { request: Confirmation; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-tile border border-edge bg-card p-5 text-ink backdrop:bg-shade/45"
    >
      <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
        {request.title}
      </h2>
      <p id={`${id}-body`} className="mt-2 leading-relaxed text-soft">
        {request.body}
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>
          Cancel
        </button>
        <button
          type="button"
          className={`btn ${request.risky ? "btn-risk" : "btn-main"}`}
          onClick={() => {
            dialog.current?.close();
            request.onConfirm();
          }}
        >
          {request.action}
        </button>
      </div>
    </dialog>
  );
}
