import * as React from 'react'
import * as Tick from '@radix-ui/react-checkbox'
import * as Toggle from '@radix-ui/react-switch'
import * as Choice from '@radix-ui/react-select'
import { cva, type VariantProps } from 'class-variance-authority'
import { Check, ChevronDown, ChevronUp, Minus } from 'lucide-react'
import { cn } from './utils'

export const Input = React.forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<'input'>>(
  (props, ref) => <input ref={ref} data-slot="input" {...props} />
)
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentPropsWithoutRef<'textarea'>>(
  (props, ref) => <textarea ref={ref} data-slot="textarea" {...props} />
)

// Keep the input ref, form events and checked property used by existing callers.
// The visible trigger owns focus, label activation and keyboard interaction.
type CheckboxProps = Omit<React.ComponentPropsWithoutRef<'input'>, 'type' | 'checked' | 'defaultChecked'>
  & Pick<Tick.CheckboxProps, 'checked' | 'defaultChecked' | 'onCheckedChange'>
export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(({
  checked, defaultChecked, disabled, name, required, form, value, onCheckedChange,
  id, className, style, tabIndex, autoFocus, title, 'aria-label': label,
  'aria-labelledby': labelledBy, 'aria-describedby': describedBy, 'aria-invalid': invalid, ...input
}, ref) => (
  <Tick.unstable_Provider {...{ checked, defaultChecked, disabled, name, required, form, value, onCheckedChange }}>
    <Tick.unstable_Trigger id={id} className={className} style={style} tabIndex={tabIndex}
      autoFocus={autoFocus} title={title} aria-label={label} aria-labelledby={labelledBy}
      aria-describedby={describedBy} aria-invalid={invalid} data-slot="checkbox-trigger">
      <Tick.Indicator><Check size={14} aria-hidden /><Minus size={14} aria-hidden /></Tick.Indicator>
    </Tick.unstable_Trigger>
    <Tick.unstable_BubbleInput ref={ref} data-slot="checkbox" {...input} />
  </Tick.unstable_Provider>
))

export const Switch = React.forwardRef<HTMLButtonElement, Toggle.SwitchProps>(
  (props, ref) => <Toggle.Root ref={ref} data-slot="switch" {...props}>
    <Toggle.Thumb data-slot="switch-thumb" />
  </Toggle.Root>
)
export function Label(props: React.ComponentPropsWithoutRef<'label'>) {
  return <label data-slot="label" {...props} />
}

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-[13px] leading-[18px] font-medium disabled:pointer-events-none',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary/90',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        outline: 'border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        destructive: 'bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-8 px-3 py-1.5',
        sm: 'h-7 rounded-md px-2.5 text-xs',
        lg: 'h-9 rounded-md px-5 text-[13px] leading-[18px]',
        icon: 'size-8 h-8 w-8 p-0',
        'icon-sm': 'size-7 h-7 w-7 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>['variant']>
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>['size']>

export interface ButtonProps extends React.ComponentPropsWithoutRef<'button'> {
  variant?: ButtonVariant
  size?: ButtonSize
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'default', size = 'default', type = 'button', className, ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
)

export const badgeVariants = cva(
  'inline-flex items-center h-5 px-2 rounded-md border border-transparent text-xs font-medium whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground',
        secondary: 'bg-secondary text-secondary-foreground',
        outline: 'border-border text-foreground',
        destructive: 'bg-destructive text-destructive-foreground',
      },
    },
    defaultVariants: {
      variant: 'secondary',
    },
  },
)

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>

export interface BadgeProps extends React.ComponentPropsWithoutRef<'span'> {
  variant?: BadgeVariant
}

export function Badge({ variant = 'secondary', className, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export const SelectGroup = Choice.Group
export const SelectValue = Choice.Value
export const SelectLabel = Choice.Label
export const SelectSeparator = Choice.Separator
export const SelectPortal = Choice.Portal
export const SelectTrigger = React.forwardRef<HTMLButtonElement, Choice.SelectTriggerProps>(
  ({ children, ...props }, ref) => <Choice.Trigger ref={ref} data-slot="select-trigger" {...props}>
    {children}<Choice.Icon asChild><ChevronDown size={16} aria-hidden /></Choice.Icon>
  </Choice.Trigger>
)
export function SelectScrollUpButton(props: Choice.SelectScrollUpButtonProps) {
  return <Choice.ScrollUpButton {...props}><ChevronUp size={16} aria-hidden /></Choice.ScrollUpButton>
}
export function SelectScrollDownButton(props: Choice.SelectScrollDownButtonProps) {
  return <Choice.ScrollDownButton {...props}><ChevronDown size={16} aria-hidden /></Choice.ScrollDownButton>
}
export const SelectContent = React.forwardRef<HTMLDivElement, Choice.SelectContentProps>(
  ({ children, ...props }, ref) => <Choice.Content ref={ref} data-slot="select-content"
    position="popper" align="start" sideOffset={4} collisionPadding={8} {...props}>
    <SelectScrollUpButton />
    <Choice.Viewport>{children}</Choice.Viewport>
    <SelectScrollDownButton />
  </Choice.Content>
)
export const SelectItem = React.forwardRef<HTMLDivElement, Choice.SelectItemProps>(
  ({ children, ...props }, ref) => <Choice.Item ref={ref} data-slot="select-item" data-value={props.value} {...props}>
    <Choice.ItemText>{children}</Choice.ItemText>
    <Choice.ItemIndicator><Check size={16} aria-hidden /></Choice.ItemIndicator>
  </Choice.Item>
)

export type ChoiceOption<Value extends string> = { value: Value; label: string; disabled?: boolean }
export interface SelectProps<Value extends string> extends Pick<Choice.SelectTriggerProps, 'aria-invalid' | 'aria-describedby'> {
  label: string
  value: Value
  options: readonly ChoiceOption<Value>[]
  onValueChange(value: Value): void
  disabled?: boolean
  name?: string
  id?: string
}

function CompoundSelect({ name, value, defaultValue, onValueChange, ...props }: Choice.SelectProps) {
  const [selected, setSelected] = React.useState(defaultValue)
  return <Choice.unstable_Provider {...props} value={value} defaultValue={defaultValue}
    onValueChange={next => { setSelected(next); onValueChange?.(next) }}>
    {props.children}
    {name && <input type="hidden" name={name} form={props.form} value={value ?? selected ?? ''} disabled={props.disabled} />}
  </Choice.unstable_Provider>
}

export function Select<Value extends string>(props: SelectProps<Value>): React.ReactElement
export function Select(props: Choice.SelectProps): React.ReactElement
export function Select(props: SelectProps<string> | Choice.SelectProps) {
  const generatedId = React.useId()
  // The provider omits Radix's native form select, including during SSR.
  if (!('options' in props)) return <CompoundSelect {...props} />
  const { id = generatedId, name, disabled, value, options, onValueChange, label } = props
  const current = options.find(option => option.value === value)
  // Radix reserves the empty string for placeholders. Prefix every option so
  // an actual empty filter remains selectable without a sentinel collision.
  return <div className="sw-select">
    {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
    <Choice.unstable_Provider disabled={disabled} value={':' + value}
      onValueChange={next => onValueChange(next.slice(1))}>
      <SelectTrigger id={id} aria-label={label} aria-invalid={props['aria-invalid']} aria-describedby={props['aria-describedby']}>
        <SelectValue>{current?.label ?? label}</SelectValue>
      </SelectTrigger>
      <SelectContent aria-labelledby={id}>
        {options.map(option => <SelectItem key={option.value} value={':' + option.value}
          data-value={option.value} disabled={option.disabled} textValue={option.label}>{option.label}</SelectItem>)}
      </SelectContent>
    </Choice.unstable_Provider>
  </div>
}
