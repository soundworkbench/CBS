import * as React from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown } from 'lucide-react'

export const Input = React.forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<'input'>>(
  (props, ref) => <input ref={ref} data-slot="input" {...props} />
)
export const Checkbox = React.forwardRef<HTMLInputElement, Omit<React.ComponentPropsWithoutRef<'input'>, 'type'>>(
  (props, ref) => <span className="sw-checkbox">
    <input ref={ref} data-slot="checkbox" type="checkbox" {...props} />
    <Check size={14} aria-hidden />
  </span>
)
export function Label(props: React.ComponentPropsWithoutRef<'label'>) {
  return <label data-slot="label" {...props} />
}

export const Button = React.forwardRef<HTMLButtonElement, React.ComponentPropsWithoutRef<'button'> & {
  variant?: 'default' | 'outline' | 'ghost'
}>(({ variant = 'default', type = 'button', ...props }, ref) =>
  <button ref={ref} type={type} data-slot="button" data-variant={variant} {...props} />
)
export function Badge({ variant = 'secondary', ...props }: React.ComponentPropsWithoutRef<'span'> & {
  variant?: 'default' | 'secondary' | 'outline'
}) {
  return <span data-slot="badge" data-variant={variant} {...props} />
}

// Keep the popper inside the host theme and any enclosing Sheet focus scope.
// Radix supplies dismissal, collision handling, typeahead and roving focus.
export function Select<Value extends string>({ label, value, options, onValueChange, disabled, name, id }: {
  label: string; value: Value; options: readonly { value: Value; label: string; disabled?: boolean }[]
  onValueChange(value: Value): void; disabled?: boolean; name?: string; id?: string
}) {
  const generatedId = React.useId()
  const triggerId = id ?? generatedId
  const current = options.find(option => option.value === value)
  return <div className="sw-select">
    {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
    <Menu.Root modal={false}>
      <Menu.Trigger asChild disabled={disabled}>
        <button id={triggerId} type="button" role="combobox" aria-label={label} aria-haspopup="listbox"
          data-slot="select-trigger">
          <span>{current?.label ?? label}</span><ChevronDown size={16} aria-hidden />
        </button>
      </Menu.Trigger>
      <Menu.Content align="start" sideOffset={4} collisionPadding={8} loop role="listbox"
        aria-labelledby={triggerId} data-slot="select-content">
        {options.map(option => <Menu.Item key={option.value} role="option" aria-selected={value === option.value}
          data-value={option.value} disabled={disabled || option.disabled} textValue={option.label}
          onSelect={() => { if (option.value !== value) onValueChange(option.value) }}>
          {option.label}{value === option.value && <Check size={16} aria-hidden />}
        </Menu.Item>)}
      </Menu.Content>
    </Menu.Root>
  </div>
}
