import React from 'react';
import { Root as FormSelect } from '@radix-ui/react-select';
import {
  Select, SelectTrigger, SelectContent, SelectValue, SelectItem, SelectLabel, SelectGroup, SelectPortal,
} from '@soundworkbench/workbench-kit/patterns';

type Value = string | number;
type Option = { value: Value; label: React.ReactNode; disabled?: boolean };
type Group = { group: string; options: readonly Option[] };
type Props = Pick<React.ButtonHTMLAttributes<HTMLButtonElement>,
  'className' | 'style' | 'id' | 'disabled' | 'name' | 'form' | 'aria-label' | 'aria-describedby' | 'aria-labelledby'> & {
  value?: Value;
  defaultValue?: Value;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  required?: boolean;
  options: readonly (Option | Group)[];
  onValueChange?: (value: string) => void;
};

// The host provides Radix. Keep its form association, validation, reset and focus handling.
export function RdSelect({
  value, defaultValue, defaultOpen, onOpenChange, options, onValueChange, form, name, disabled, required, ...trigger
}: Props) {
  const id = React.useId();
  const button = React.useRef<HTMLButtonElement>(null);
  const pending = React.useRef<string | null>(null);
  const [dialog, setDialog] = React.useState<HTMLElement | null>(null);
  const [inForm, setInForm] = React.useState(false);
  const [local, setLocal] = React.useState(defaultValue);
  const [open, setOpen] = React.useState(defaultOpen ?? false);
  const items = options.flatMap(option => 'group' in option ? option.options : [option]);
  const requested = value ?? local;
  const current = items.find(item => String(item.value) === String(requested))
    ?? items.find(item => !item.disabled);
  const selected = String(current?.value ?? '');

  React.useLayoutEffect(() => {
    setInForm(Boolean(button.current?.form));
    setDialog(button.current?.closest<HTMLElement>('[role="dialog"], dialog[open]') ?? null);
  }, [form]);

  React.useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // Outside a form Radix has no change-bubbling control. Notify the drawer
  // only after a user choice has actually been accepted by the parent.
  React.useLayoutEffect(() => {
    const node = button.current;
    if (node && !node.form && pending.current === selected) {
      node.dispatchEvent(new Event('input', { bubbles: true }));
    }
    pending.current = null;
  });

  // Radix reserves the empty string for clearing. Only the menu item needs a
  // distinct key. The root and the form always receive the original value.
  let clearKey = id;
  while (items.some(item => String(item.value) === clearKey)) clearKey += '-';
  function choose(key: string) {
    const next = key === clearKey ? '' : key;
    if (disabled || next === selected) return;
    pending.current = next;
    if (value === undefined) setLocal(next);
    onValueChange?.(next);
  }
  // Forms need Radix's validation, reset and change event integration.
  const Root = inForm || required ? FormSelect : Select;
  function renderItem(option: Option) {
    const raw = String(option.value);
    return (
      <SelectItem key={raw} value={raw || clearKey} disabled={option.disabled} data-value={raw}
        aria-selected={selected === raw}>
        {option.label}
      </SelectItem>
    );
  }

  // Mount outside the scrolling panel, but inside the nearest dialog's
  // theme, transformed containing block and focus scope.
  const content = (
    <SelectContent data-slot="select-content" data-rd-select-content="" position="popper"
      align="start" sideOffset={4} aria-labelledby={trigger.id ?? id}
      avoidCollisions collisionBoundary={dialog ?? undefined} collisionPadding={8} sticky="always"
      onCloseAutoFocus={event => {
        // A pointer or a linked action may have already moved focus elsewhere.
        const doc = button.current?.ownerDocument;
        if (doc?.activeElement && doc.activeElement !== doc.body) event.preventDefault();
      }}
      style={{
        minWidth: 'min(var(--radix-select-trigger-width), var(--radix-select-content-available-width))',
        maxHeight: 'min(320px, var(--radix-select-content-available-height))',
      }}>
        {options.map(option => 'group' in option ? (
          <SelectGroup key={option.group}>
            <SelectLabel>{option.group}</SelectLabel>
            {option.options.map(renderItem)}
          </SelectGroup>
        ) : renderItem(option))}
    </SelectContent>
  );

  return (
    <span className="sw-select" data-rd-select=""
      onInvalidCapture={() => button.current?.focus()}>
      <Root value={selected} onValueChange={choose} form={form} name={name}
        disabled={disabled} required={required} open={open && !disabled} onOpenChange={next => { setOpen(next); onOpenChange?.(next); }}>
        <SelectTrigger {...trigger} id={trigger.id ?? id} ref={button}
          data-slot="select-trigger" data-rd-select-trigger="" data-value={selected} aria-haspopup="listbox">
          <SelectValue placeholder={current?.label}>{current?.label}</SelectValue>
        </SelectTrigger>
        {dialog ? (
          <SelectPortal container={dialog}>
            <span className="sw-select" data-rd-select-portal="" data-rd-select="">
              {content}
            </span>
          </SelectPortal>
        ) : content}
      </Root>
    </span>
  );
}
