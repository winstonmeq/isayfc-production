"use client";

import { useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { productionProductMatches } from "@/lib/production-product-search";

type Option = { id: string; type: string; name: string; unit: string };

export function IngredientPicker({ options, value, onChange, label, finished = false }: {
  options: Option[]; value: string; onChange: (value: string) => void; label: string; finished?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find(item => `${item.type}:${item.id}` === value);
  const matches = options.filter(item => productionProductMatches(item, query));
  return <Popover open={open} onOpenChange={next => { setOpen(next); setQuery(""); }}>
    <PopoverTrigger asChild>
      <Button type="button" variant="outline" role="combobox" aria-label={label} aria-expanded={open} className="h-10 w-full min-w-48 justify-between font-normal">
        <span className="truncate">{selected ? `${selected.name} — ${selected.type}${finished ? ` / ${selected.unit}` : ""}` : finished ? "Select finished product" : "Select ingredient"}</span>
        <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" side="bottom" collisionPadding={12} className="z-[100] w-[var(--radix-popover-trigger-width)] min-w-72 max-w-[calc(100vw-2rem)] max-h-[var(--radix-popover-content-available-height)] gap-0 overflow-hidden bg-white p-0">
      <Command shouldFilter={false} className="h-auto! min-h-0 w-full p-0 [&_[data-slot=command-input-wrapper]]:shrink-0 [&_[data-slot=command-input-wrapper]]:border-b [&_[data-slot=command-input-wrapper]]:bg-white [&_[data-slot=command-input-wrapper]]:p-2">
        <CommandInput value={query} onValueChange={setQuery} aria-label={`Search ${label.toLowerCase()}`} placeholder={finished ? "Search finished product, source or unit..." : "Search ingredient or source..."} />
        <CommandList className="min-h-0 max-h-[min(18rem,45dvh)] overflow-y-auto overscroll-contain p-1">
          <CommandEmpty>{finished ? "No finished products found." : "No ingredients found."}</CommandEmpty>
          <CommandGroup>
            {matches.map(item => {
              const key = `${item.type}:${item.id}`;
              return <CommandItem key={key} value={key} className="min-h-12 items-start px-3 py-2" onSelect={() => { onChange(key); setOpen(false); setQuery(""); }}>
                <span className="min-w-0 whitespace-normal break-words leading-5">{item.name}<span className="mt-1 block text-xs leading-4 text-muted-foreground">{item.type} / {item.unit}</span></span>
              </CommandItem>;
            })}
          </CommandGroup>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>;
}
