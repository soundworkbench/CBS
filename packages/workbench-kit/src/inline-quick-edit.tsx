import * as React from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown } from 'lucide-react'
import { StatusPill, type StatusPillProps } from './status-pill'

export interface InlineStatusSelectProps<Value extends string> {
  label?: string
  value: Value
  options: readonly { value: Value; label: string; tone?: StatusPillProps['tone'] }[]
  onValueChange?(value: Value): void
  readOnly?: boolean
  disabled?: boolean
}

export function InlineStatusSelect<Value extends string>({
  label = '修改状态', value, options, onValueChange, readOnly, disabled,
}: InlineStatusSelectProps<Value>) {
  const description = React.useId()
  const current = options.find(option => option.value === value)
  const pill = <StatusPill tone={current?.tone}>{current?.label ?? value}</StatusPill>
  if (readOnly || disabled || !onValueChange || !options.length) return pill

  return <Menu.Root modal={false}>
    <Menu.Trigger className="sw-rc-status-trigger" aria-label={label} aria-describedby={description}
      onClick={event => event.stopPropagation()}>
      <span id={description}>{pill}</span><ChevronDown size={13} aria-hidden />
    </Menu.Trigger>
    <Menu.Content className="sw-rc-status-menu" align="start" sideOffset={4} collisionPadding={8}
      aria-label={label} onClick={event => event.stopPropagation()}>
      <Menu.RadioGroup value={value} onValueChange={next => {
        const option = options.find(item => item.value === next)
        if (option && option.value !== value) onValueChange(option.value)
      }}>
        {options.map(option => <Menu.RadioItem key={option.value} value={option.value} textValue={option.label}>
          <StatusPill tone={option.tone}>{option.label}</StatusPill>
          <Menu.ItemIndicator><Check size={15} aria-hidden /></Menu.ItemIndicator>
        </Menu.RadioItem>)}
      </Menu.RadioGroup>
    </Menu.Content>
  </Menu.Root>
}

export interface RelativeAgeIndicatorProps {
  /** Elapsed days, or days remaining in due mode (negative when overdue). */
  days: number
  mode?: 'elapsed' | 'due'
  tone?: 'neutral' | 'warn' | 'danger'
}

export function RelativeAgeIndicator({ days, mode = 'elapsed', tone }: RelativeAgeIndicatorProps) {
  const due = mode === 'due'
  const severity = tone ?? (due && days < 0 ? 'danger' : due && days <= 3 ? 'warn' : 'neutral')
  const text = !due ? `已停留 ${days} 天` : days < 0 ? `逾期 ${-days} 天`
    : days === 0 ? '今天到期' : `剩余 ${days} 天`
  return <span className="sw-rc-age" data-slot="relative-age" data-tone={severity}>{text}</span>
}
