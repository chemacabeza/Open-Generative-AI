import { useId, useRef, useState } from "react";
import { FIELD } from "../../library/shared";

export interface ComboOption {
  key: string;
  label: string;
  hint?: string;
  flag?: string;
}

interface Props {
  label: string;
  /** What is chosen now, as text. */
  value: string;
  placeholder: string;
  /** What fits what was typed. */
  search: (text: string) => ComboOption[];
  onChoose: (key: string) => void;
  /** The user's own words, when nothing in the list was meant. Without it only the list counts. */
  onOwn?: (text: string) => void;
  onClear?: () => void;
  /** Empties the field after each choice, for lists with several. */
  several?: boolean;
}

/** A list that is searched while typing. Arrow keys, Enter and Escape work as in any other list. */
export function Combo({ label, value, placeholder, search, onChoose, onOwn, onClear, several }: Props) {
  const [text, setText] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  /** Settled by a choice or by Escape, so leaving the field has nothing left to decide. */
  const settled = useRef(false);
  const open = text !== null;
  const found = open ? search(text) : [];
  const own = open && onOwn && text.trim() && !found.some((each) => each.label.toLowerCase() === text.trim().toLowerCase()) ? text.trim() : null;
  const count = found.length + (own ? 1 : 0);
  const take = (index: number) => {
    if (index < found.length) onChoose(found[index].key);
    else if (own) onOwn!(own);
    setText(several ? "" : null);
    setAt(0);
    if (!several) leave();
  };
  const leave = () => {
    settled.current = true;
    input.current?.blur();
  };
  const move = (to: number) => {
    const next = (to + count) % Math.max(1, count);
    setAt(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  return (
    <div className="relative">
      <input
        ref={input} role="combobox" aria-label={label} aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && count > 0 ? `${id}-${at}` : undefined} autoComplete="off"
        className={`${FIELD} min-h-12 rounded-xl pr-10`} placeholder={value || placeholder} value={text ?? value}
        onFocus={() => { settled.current = false; setText(""); setAt(0); }}
        onChange={({ target }) => (setText(target.value), setAt(0))}
        onBlur={() => {
          // Leaving with a name, or the beginning of one, chooses it. Words that fit nothing here are kept as they are.
          const exact = found.find((each) => each.label.toLowerCase() === text?.trim().toLowerCase());
          if (settled.current || !text?.trim()) settled.current = false;
          else if (exact) onChoose(exact.key);
          else if (found.length > 0) onChoose(found[Math.min(at, found.length - 1)].key);
          else if (own) onOwn!(own);
          setText(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); if (!open) setText(""); else move(at + (event.key === "ArrowDown" ? 1 : -1)); }
          else if (event.key === "Enter" && open) { event.preventDefault(); if (count > 0) take(at); }
          else if (event.key === "Escape" && open) { event.preventDefault(); setText(null); leave(); }
        }}
      />
      {value && !open && onClear ? <button type="button" aria-label={`Clear ${label}`} className="absolute top-1.5 right-1.5 flex size-9 items-center justify-center rounded-lg text-soft hover:bg-wash hover:text-cobalt" onClick={onClear}>×</button> : <span aria-hidden className="pointer-events-none absolute top-3.5 right-4 text-soft">⌄</span>}
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label={label} className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-edge bg-card p-1 shadow-xl" onMouseDown={(event) => event.preventDefault()}>
          {found.map((each, index) => (
            <li key={each.key} id={`${id}-${index}`} role="option" aria-selected={index === at} className={`flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-3 ${index === at ? "bg-wash text-cobalt-deep" : "hover:bg-wash"}`} onClick={() => take(index)}>
              {each.flag !== undefined && <span aria-hidden className="w-6 text-xl leading-none">{each.flag}</span>}
              <span className="min-w-0 truncate">{each.label}</span>
              {each.hint && <span className="ml-auto truncate pl-2 text-sm text-soft">{each.hint}</span>}
            </li>
          ))}
          {own && <li id={`${id}-${found.length}`} role="option" aria-selected={at === found.length} className={`flex min-h-10 cursor-pointer items-center rounded-lg px-3 ${at === found.length ? "bg-wash text-cobalt-deep" : "hover:bg-wash"}`} onClick={() => take(found.length)}>Use “{own}”</li>}
          {count === 0 && <li className="px-3 py-2 text-sm text-soft">{text?.trim() ? "Nothing has that name." : "Type to search."}</li>}
        </ul>
      )}
    </div>
  );
}
