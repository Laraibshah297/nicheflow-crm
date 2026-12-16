"use client";

import { Loader2, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useNiche } from "@/components/providers/niche-provider";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { searchEntitiesAction } from "@/server/actions/deal.actions";

type Option = { id: string; name: string; phone: string | null };

/** ARIA combobox for choosing a record (entity). Searches by name or phone as you type. */
export function EntityPicker({
  id,
  value,
  label,
  onChange,
  invalid,
}: {
  id: string;
  value: string;
  label: string;
  onChange: (id: string, name: string) => void;
  invalid?: boolean;
}) {
  const { t, workspace } = useNiche();
  const listId = useId();
  const [text, setText] = useState(label);
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Option[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  useEffect(() => setText(label), [label]);

  useEffect(() => {
    if (!open) return;
    const n = ++seq.current;
    setLoading(true);
    const h = setTimeout(async () => {
      const res = await searchEntitiesAction(workspace.slug, text === label ? "" : text);
      if (n !== seq.current) return; // a newer search started
      setOptions(res.ok ? res.data : []);
      setActive(0);
      setLoading(false);
    }, 200);
    return () => clearTimeout(h);
  }, [open, text, label, workspace.slug]);

  function choose(o: Option) {
    onChange(o.id, o.name);
    setText(o.name);
    setOpen(false);
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
        aria-invalid={invalid}
        autoComplete="off"
        className="pl-9"
        placeholder={`Search ${t("entity.plural", { case: "lower" })}…`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          if (value) onChange("", "");
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, options.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
          else if (e.key === "Enter" && open && options[active]) { e.preventDefault(); choose(options[active]); }
          else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        }}
      />
      {loading && open && <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden />}
      {open && (
        <ul id={listId} role="listbox" className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-popover p-1 shadow-lg">
          {options.map((o, i) => (
            <li
              key={o.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.id === value}
              onMouseDown={(e) => { e.preventDefault(); choose(o); }}
              onMouseEnter={() => setActive(i)}
              className={cn("flex cursor-pointer justify-between gap-2 rounded px-2 py-1.5 text-sm", i === active && "bg-secondary")}
            >
              <span className="truncate">{o.name}</span>
              {o.phone && <span className="text-xs text-muted-foreground">{o.phone}</span>}
            </li>
          ))}
          {!loading && options.length === 0 && <li className="px-2 py-1.5 text-sm text-muted-foreground">No matches.</li>}
        </ul>
      )}
    </div>
  );
}
