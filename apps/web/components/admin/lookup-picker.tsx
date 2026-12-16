'use client';

import * as React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';
import { AdminField } from '@iconicedu/web/components/admin/admin-form';
import type { LookupOption } from '@iconicedu/web/components/admin/lookup-select';

/** Shorter lists are quicker to read than to search. */
const SEARCH_FROM = 8;

const matchesName = (_value: string, search: string, names?: string[]) =>
  (names ?? []).join(' ').toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;

/**
 * Picks a record by name from a list that can be typed into once it is long. For
 * forms that react to each choice; forms that submit `FormData` use `LookupSelect`.
 */
export function LookupPicker({
  id,
  label,
  options,
  value,
  onChange,
  required,
  disabled,
  placeholder = 'Choose…',
  emptyOption,
  className,
}: {
  id: string;
  label: React.ReactNode;
  options: LookupOption[];
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  /** Offers "no choice" by this name, e.g. "Any tutor". */
  emptyOption?: string;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const items = emptyOption ? [{ value: '', label: emptyOption }, ...options] : options;
  const selected = items.find((option) => option.value === value);
  return (
    <AdminField id={id} label={label} required={required} className={className}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-required={required || undefined}
            disabled={disabled}
            className="w-full min-w-0 justify-between font-normal"
          >
            <span className={cn('truncate', !selected && 'text-muted-foreground')}>
              {selected?.label ?? placeholder}
            </span>
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-(--radix-popover-trigger-width) min-w-60 p-0"
        >
          <Command filter={matchesName} defaultValue={value || undefined}>
            {items.length >= SEARCH_FROM && <CommandInput placeholder="Search…" />}
            <CommandList>
              <CommandEmpty>Nothing matches.</CommandEmpty>
              <CommandGroup>
                {items.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={option.value || 'none'}
                    keywords={[option.label]}
                    onSelect={() => {
                      setOpen(false);
                      if (option.value !== value) onChange(option.value);
                    }}
                  >
                    <Check
                      aria-hidden="true"
                      className={cn(
                        'size-4',
                        option.value === value ? 'opacity-100' : 'opacity-0',
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </AdminField>
  );
}
