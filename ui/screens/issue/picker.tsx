import { Check, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { memberLabel } from "../../../document-models/shared/handles.js";
import { PersonPicture } from "../../components/person-picture.js";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../components/ui/command.js";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.js";
import { matchWords } from "../../lib/match-words.js";
import { cn } from "../../lib/utils.js";
import type { IssueDocument, MemberProfile } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";

export type PickerItem = {
  value: string;
  label: string;
  icon?: ReactNode;
  group?: string;
  /** Extra words the search matches, such as a key. */
  keywords?: string[];
  disabled?: boolean;
};

const rowValue = (item: PickerItem) => `${item.label} ${item.value}`;

/**
 * A searchable list in a popover (05 "Editing"): opens on click, closes on
 * Escape. Single-select pickers close on a pick; multi-select ones stay open
 * and toggle.
 */
export function Picker(props: {
  label: string;
  trigger: ReactNode;
  items: PickerItem[];
  selected: readonly string[];
  multiple?: boolean;
  disabled?: boolean;
  onPick: (value: string) => void;
  /** Shown when there is nothing to pick, with the search text. */
  onEmpty?: (search: string) => ReactNode;
  /** Offers what was typed as a new item, unless one has that name. */
  create?: {
    label: (name: string) => string;
    onCreate: (name: string) => void;
  };
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const groups = [...new Set(props.items.map((i) => i.group ?? ""))];
  const typed = search.trim();
  // The menu opens on what is chosen, so that Enter changes nothing. Where
  // picking takes away, it opens on the first entry.
  const current = props.multiple
    ? undefined
    : props.items.find((i) => props.selected.includes(i.value));
  const create =
    typed &&
    !props.items.some((i) => i.label.toLowerCase() === typed.toLowerCase())
      ? props.create
      : undefined;
  if (props.disabled) return <>{props.trigger}</>;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>{props.trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command
          label={props.label}
          filter={matchWords}
          defaultValue={current && rowValue(current)}
        >
          <CommandInput
            placeholder={t("issue.picker.search")}
            aria-label={props.label}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            {!create && (
              <CommandEmpty>
                {props.onEmpty?.(search) ?? t("issue.picker.empty")}
              </CommandEmpty>
            )}
            {groups.map((group) => (
              <CommandGroup key={group} heading={group || undefined}>
                {props.items
                  .filter((i) => (i.group ?? "") === group)
                  .map((item) => {
                    const on = props.selected.includes(item.value);
                    return (
                      <CommandItem
                        key={item.value}
                        value={rowValue(item)}
                        keywords={[item.label, ...(item.keywords ?? [])]}
                        disabled={item.disabled}
                        aria-selected={undefined}
                        data-checked={on || undefined}
                        onSelect={() => {
                          props.onPick(item.value);
                          if (!props.multiple) setOpen(false);
                        }}
                      >
                        {item.icon}
                        <span className="flex-1 truncate">{item.label}</span>
                        <Check
                          aria-hidden
                          className={cn(
                            "size-3.5",
                            on ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
              </CommandGroup>
            ))}
            {create && (
              <CommandGroup forceMount>
                <CommandItem
                  forceMount
                  value={`create ${typed}`}
                  onSelect={() => {
                    create.onCreate(typed);
                    setSearch("");
                    if (!props.multiple) setOpen(false);
                  }}
                >
                  <Plus aria-hidden />
                  <span className="flex-1 truncate">{create.label(typed)}</span>
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
          {props.footer}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Items for a picker of members, by name and with their picture; `me` first. */
export function memberItems(
  members: readonly MemberProfile[],
  me: string | null | undefined,
): PickerItem[] {
  const items = members.map((member) => {
    const value = member.address.toLowerCase();
    const name = memberLabel(member);
    return {
      value,
      label: value === me ? t("issue.assignee.you", { name }) : name,
      icon: <PersonPicture seed={value} size={18} picture={member.avatarUrl} />,
      keywords: [member.handle],
    };
  });
  return items.sort((a, b) => Number(b.value === me) - Number(a.value === me));
}

/** Items for an issue picker: key and title, searchable by both. */
export function issueItems(
  issues: readonly IssueDocument[],
  keyOf: (t: IssueDocument) => string,
): PickerItem[] {
  return issues.map((issue) => {
    const key = keyOf(issue);
    return {
      value: issue.header.id,
      label: `${key} ${issue.state.global.title}`,
      keywords: [key, key.toLowerCase()],
    };
  });
}
