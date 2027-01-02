'use client';

import * as React from 'react';

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@iconicedu/ui-web/ui/command';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@iconicedu/ui-web/ui/dialog';

export type SidebarSearchItem = {
  id: string;
  label: string;
  description?: string;
  /** Extra words the search matches, such as a classroom's students. */
  keywords?: string[];
  icon?: React.ReactNode;
  onSelect: () => void;
};

export type SidebarSearchGroup = { label: string; items: SidebarSearchItem[] };

/** Every typed word must appear somewhere in the item, in any order. */
function matches(_value: string, search: string, keywords: string[] = []) {
  const text = keywords.join(' ').toLocaleLowerCase();
  return search
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
    ? 1
    : 0;
}

export function SidebarSearchDialog({
  open,
  onOpenChange,
  title,
  description,
  placeholder,
  groups,
  emptyMessage,
  disabled = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  placeholder: string;
  groups: SidebarSearchGroup[];
  emptyMessage: string;
  disabled?: boolean;
  /** Loading and error messages, above the results. */
  children?: React.ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-1/4 translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <Command filter={matches} label={title}>
          <CommandInput placeholder={placeholder} aria-label={placeholder} />
          {children}
          <CommandList className="max-h-96">
            <CommandEmpty>{emptyMessage}</CommandEmpty>
            {groups
              .filter((group) => group.items.length > 0)
              .map((group) => (
                <CommandGroup key={group.label} heading={group.label}>
                  {group.items.map((item) => (
                    <CommandItem
                      key={item.id}
                      value={item.id}
                      keywords={[
                        item.label,
                        item.description ?? '',
                        ...(item.keywords ?? []),
                      ]}
                      disabled={disabled}
                      onSelect={item.onSelect}
                    >
                      {item.icon}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{item.label}</span>
                        {item.description ? (
                          <span className="text-muted-foreground block truncate text-xs">
                            {item.description}
                          </span>
                        ) : null}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
