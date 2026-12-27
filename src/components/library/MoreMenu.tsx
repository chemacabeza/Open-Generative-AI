import { useId, useRef, useState, type ReactNode } from "react";

/** The main action, and less common ones behind a button next to it. They open below, so nothing moves away from the pointer. */
export function MoreMenu({ about, main, children }: { about: string; main: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <div
      className="flex flex-col items-end gap-2"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault(); // it would also close the library
        setOpen(false);
        button.current?.focus();
      }}
    >
      <div className="flex flex-wrap justify-end gap-2">
        {main}
        <button ref={button} type="button" className="btn" aria-expanded={open} aria-controls={id} aria-label={`More for ${about}`} onClick={() => setOpen(!open)}>
          More
        </button>
      </div>
      <div id={id} hidden={!open} className={open ? "flex flex-wrap justify-end gap-2" : ""}>
        {children}
      </div>
    </div>
  );
}
