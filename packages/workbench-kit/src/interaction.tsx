import * as React from 'react'
import * as Tab from '@radix-ui/react-tabs'
import * as Floating from '@radix-ui/react-popover'
import * as Scroll from '@radix-ui/react-scroll-area'
import * as Rule from '@radix-ui/react-separator'
import { Check, ChevronsUpDown } from 'lucide-react'
import { Command as Cmd } from 'cmdk'
import { Button, type ChoiceOption } from './controls'
import { cn } from './primitives'

export { Root as Collapsible, Trigger as CollapsibleTrigger, Content as CollapsibleContent }
  from '@radix-ui/react-collapsible'

export const Tabs = Tab.Root
export const TabsContent = Tab.Content
export const TabsList = React.forwardRef<HTMLDivElement, Tab.TabsListProps>(
  ({ className, ...props }, ref) => <Tab.List ref={ref} data-slot="tabs-list" className={cn('sw-tabs', className)} {...props} />
)
export const TabsTrigger = React.forwardRef<HTMLButtonElement, Tab.TabsTriggerProps>(
  (props, ref) => <Tab.Trigger ref={ref} data-slot="tabs-trigger" data-value={props.value} {...props} />
)

export const Separator = React.forwardRef<HTMLDivElement, Rule.SeparatorProps>(
  (props, ref) => <Rule.Root ref={ref} data-slot="separator" decorative {...props} />
)
export const ScrollBar = React.forwardRef<HTMLDivElement, Scroll.ScrollAreaScrollbarProps>(
  (props, ref) => <Scroll.Scrollbar ref={ref} data-slot="scroll-area-scrollbar" {...props}>
    <Scroll.Thumb data-slot="scroll-area-thumb" />
  </Scroll.Scrollbar>
)
export const ScrollArea = React.forwardRef<HTMLDivElement, Scroll.ScrollAreaProps>(
  ({ children, ...props }, ref) => <Scroll.Root ref={ref} data-slot="scroll-area" {...props}>
    <Scroll.Viewport data-slot="scroll-area-viewport">{children}</Scroll.Viewport>
    <ScrollBar /><Scroll.Corner />
  </Scroll.Root>
)

export const Popover = Floating.Root
export const PopoverTrigger = Floating.Trigger
export const PopoverPortal = Floating.Portal
export const PopoverTitle = Floating.Title
export const PopoverDescription = Floating.Description
export const PopoverAnchor = Floating.Anchor
export const PopoverClose = Floating.Close
export const PopoverContent = React.forwardRef<HTMLDivElement, Floating.PopoverContentProps>(
  (props, ref) => <Floating.Content ref={ref} data-slot="popover-content" sideOffset={4} collisionPadding={8} {...props} />
)

export function Combobox<Value extends string>({ label, value, options, onValueChange, disabled,
  placeholder = '请选择', searchPlaceholder = '搜索…', empty = '没有匹配项', id, name }: {
  label: string; value?: Value; options: readonly ChoiceOption<Value>[]
  onValueChange(value: Value): void; disabled?: boolean; placeholder?: string
  searchPlaceholder?: string; empty?: string; id?: string; name?: string
}) {
  const [open, setOpen] = React.useState(false)
  const selected = options.find(item => item.value === value)
  return <Popover open={open && !disabled} onOpenChange={setOpen}>
    {name && <input type="hidden" name={name} value={value ?? ''} disabled={disabled} />}
    <PopoverTrigger asChild>
      <Button id={id} variant="outline" role="combobox" aria-label={label} disabled={disabled}>
        {selected?.label ?? placeholder}<ChevronsUpDown size={16} aria-hidden />
      </Button>
    </PopoverTrigger>
    <PopoverContent className="sw-combobox" align="start" aria-label={label}>
      <Cmd label={label} loop>
        <Cmd.Input placeholder={searchPlaceholder} aria-label={searchPlaceholder} data-slot="input" />
        <Cmd.List label={label}>
          <Cmd.Empty>{empty}</Cmd.Empty>
          {options.map(item => <Cmd.Item key={item.value} value={':' + item.value}
            keywords={[item.label]} disabled={item.disabled} onSelect={() => {
              if (item.disabled || disabled) return
              setOpen(false)
              if (value !== item.value) onValueChange(item.value)
            }}>
            {item.label}{value === item.value && <Check size={16} aria-label="已选择" />}
          </Cmd.Item>)}
        </Cmd.List>
      </Cmd>
    </PopoverContent>
  </Popover>
}
