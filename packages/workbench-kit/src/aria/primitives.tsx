import * as React from 'react'
import {
  Button,
  Dialog,
  DialogTrigger,
  Heading,
  Label,
  ListBox,
  ListBoxItem,
  Menu,
  MenuItem,
  MenuTrigger,
  Modal,
  ModalOverlay,
  Popover,
  Select,
  SelectValue,
  Separator,
  type ButtonProps,
  type Key,
  type PopoverProps,
} from 'react-aria-components'
import { Check, ChevronDown, MoreHorizontal, X } from 'lucide-react'
import { cn } from '../utils'

/* -------------------------------------------------------------------------- */
/* AriaButton                                                                 */
/* -------------------------------------------------------------------------- */

export type AriaButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'
export type AriaButtonSize = 'sm' | 'md'

export interface AriaButtonProps extends Omit<ButtonProps, 'className'> {
  variant?: AriaButtonVariant
  size?: AriaButtonSize
  className?: string
}

export const AriaButton = React.forwardRef<HTMLButtonElement, AriaButtonProps>(
  function AriaButton(
    { variant = 'secondary', size = 'md', className, children, ...props },
    ref,
  ) {
    return (
      <Button
        ref={ref}
        data-slot="aria-button"
        data-variant={variant}
        data-size={size}
        className={cn('sw-aria-button', className)}
        {...props}
      >
        {children}
      </Button>
    )
  },
)

/* -------------------------------------------------------------------------- */
/* AriaSelect                                                                 */
/* -------------------------------------------------------------------------- */

export interface AriaSelectOption {
  id: string
  label: string
  description?: string
  disabled?: boolean
}

export interface AriaSelectProps {
  label?: React.ReactNode
  'aria-label'?: string
  placeholder?: string
  options: ReadonlyArray<AriaSelectOption>
  selectedKey?: Key | null
  defaultSelectedKey?: Key
  onSelectionChange?: (key: Key | null) => void
  isDisabled?: boolean
  isRequired?: boolean
  isInvalid?: boolean
  name?: string
  className?: string
  triggerClassName?: string
  popoverClassName?: string
  placement?: PopoverProps['placement']
  offset?: number
}

export function AriaSelect({
  label,
  'aria-label': ariaLabel,
  placeholder = '请选择',
  options,
  selectedKey,
  defaultSelectedKey,
  onSelectionChange,
  isDisabled,
  isRequired,
  isInvalid,
  name,
  className,
  triggerClassName,
  popoverClassName,
  placement = 'bottom start',
  offset = 6,
}: AriaSelectProps) {
  const disabledKeys = React.useMemo(
    () => options.filter((opt) => opt.disabled).map((opt) => opt.id),
    [options],
  )

  return (
    <Select
      data-slot="aria-select"
      className={cn('sw-aria-select', className)}
      aria-label={!label ? (ariaLabel ?? placeholder) : ariaLabel}
      placeholder={placeholder}
      selectedKey={selectedKey}
      defaultSelectedKey={defaultSelectedKey}
      onSelectionChange={onSelectionChange}
      isDisabled={isDisabled}
      isRequired={isRequired}
      isInvalid={isInvalid}
      disabledKeys={disabledKeys}
      name={name}
    >
      {label ? (
        <Label data-slot="aria-label" className="sw-aria-label">
          {label}
        </Label>
      ) : null}
      <Button
        data-slot="aria-select-trigger"
        className={cn('sw-aria-select-trigger', triggerClassName)}
      >
        <SelectValue
          data-slot="aria-select-value"
          className="sw-aria-select-value"
        />
        <ChevronDown
          aria-hidden="true"
          className="sw-aria-select-chevron"
          size={14}
        />
      </Button>
      <Popover
        data-slot="aria-select-popover"
        className={cn('sw-aria-popover', 'sw-aria-select-popover', popoverClassName)}
        placement={placement}
        offset={offset}
      >
        <ListBox
          data-slot="aria-listbox"
          className="sw-aria-listbox"
          items={options}
        >
          {(option) => (
            <ListBoxItem
              id={option.id}
              textValue={option.label}
              isDisabled={option.disabled}
              data-slot="aria-select-option"
              className="sw-aria-option"
            >
              {({ isSelected }) => (
                <>
                  <span className="sw-aria-option-body">
                    <span className="sw-aria-option-label">{option.label}</span>
                    {option.description ? (
                      <span className="sw-aria-option-desc">
                        {option.description}
                      </span>
                    ) : null}
                  </span>
                  {isSelected ? (
                    <Check
                      aria-hidden="true"
                      className="sw-aria-option-check"
                      size={14}
                    />
                  ) : null}
                </>
              )}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </Select>
  )
}

/* -------------------------------------------------------------------------- */
/* AriaMenu                                                                   */
/* -------------------------------------------------------------------------- */

export interface AriaMenuActionItem {
  type?: 'item'
  id: string
  label: React.ReactNode
  textValue?: string
  icon?: React.ReactNode
  shortcut?: string
  tone?: 'default' | 'destructive'
  disabled?: boolean
  onAction?: () => void
}

export interface AriaMenuSeparatorItem {
  type: 'separator'
  id?: string
}

export type AriaMenuItemEntry = AriaMenuActionItem | AriaMenuSeparatorItem

export interface AriaMenuProps {
  items: ReadonlyArray<AriaMenuItemEntry>
  /** Custom trigger element (must be a React Aria pressable like `AriaButton`). Defaults to a `···` icon button. */
  trigger?: React.ReactNode
  /** Accessible label for the default `···` trigger button. */
  triggerLabel?: string
  /** Accessible label for the menu itself. */
  'aria-label'?: string
  onAction?: (key: Key) => void
  placement?: PopoverProps['placement']
  offset?: number
  isOpen?: boolean
  defaultOpen?: boolean
  onOpenChange?: (isOpen: boolean) => void
  className?: string
  popoverClassName?: string
}

export function AriaMenu({
  items,
  trigger,
  triggerLabel = '更多操作',
  'aria-label': ariaLabel,
  onAction,
  placement = 'bottom end',
  offset = 6,
  isOpen,
  defaultOpen,
  onOpenChange,
  className,
  popoverClassName,
}: AriaMenuProps) {
  const disabledKeys = React.useMemo(
    () =>
      items
        .filter(
          (entry): entry is AriaMenuActionItem =>
            entry.type !== 'separator' && Boolean(entry.disabled),
        )
        .map((entry) => entry.id),
    [items],
  )

  const itemActionMap = React.useMemo(() => {
    const map = new Map<Key, () => void>()
    for (const entry of items) {
      if (entry.type !== 'separator' && entry.onAction) {
        map.set(entry.id, entry.onAction)
      }
    }
    return map
  }, [items])

  const handleAction = React.useCallback(
    (key: Key) => {
      itemActionMap.get(key)?.()
      onAction?.(key)
    },
    [itemActionMap, onAction],
  )

  return (
    <MenuTrigger
      isOpen={isOpen}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    >
      {trigger ?? (
        <AriaButton
          variant="ghost"
          size="sm"
          aria-label={triggerLabel}
          className="sw-aria-menu-trigger-icon"
        >
          <MoreHorizontal aria-hidden="true" size={16} />
        </AriaButton>
      )}
      <Popover
        data-slot="aria-menu-popover"
        className={cn('sw-aria-popover', 'sw-aria-menu-popover', popoverClassName)}
        placement={placement}
        offset={offset}
      >
        <Menu
          aria-label={ariaLabel ?? triggerLabel}
          disabledKeys={disabledKeys}
          onAction={handleAction}
          data-slot="aria-menu"
          className={cn('sw-aria-menu', className)}
        >
          {items.map((entry, index) => {
            if (entry.type === 'separator') {
              return (
                <Separator
                  key={entry.id ?? `sep-${index}`}
                  data-slot="aria-menu-separator"
                  className="sw-aria-menu-separator"
                />
              )
            }
            const textValue =
              entry.textValue ??
              (typeof entry.label === 'string' ? entry.label : entry.id)
            return (
              <MenuItem
                key={entry.id}
                id={entry.id}
                textValue={textValue}
                isDisabled={entry.disabled}
                data-slot="aria-menu-item"
                data-tone={entry.tone ?? 'default'}
                className="sw-aria-menu-item"
              >
                {entry.icon ? (
                  <span aria-hidden="true" className="sw-aria-menu-item-icon">
                    {entry.icon}
                  </span>
                ) : null}
                <span className="sw-aria-menu-item-label">{entry.label}</span>
                {entry.shortcut ? (
                  <kbd className="sw-aria-menu-item-shortcut">
                    {entry.shortcut}
                  </kbd>
                ) : null}
              </MenuItem>
            )
          })}
        </Menu>
      </Popover>
    </MenuTrigger>
  )
}

/* -------------------------------------------------------------------------- */
/* AriaPopover                                                                */
/* -------------------------------------------------------------------------- */

export interface AriaPopoverProps {
  /** Trigger element (e.g. `AriaButton`). When provided, wraps in `DialogTrigger`. */
  trigger?: React.ReactNode
  /** External trigger ref when rendering a standalone controlled popover without `trigger`. */
  triggerRef?: React.RefObject<Element | null>
  isOpen?: boolean
  defaultOpen?: boolean
  onOpenChange?: (isOpen: boolean) => void
  placement?: PopoverProps['placement']
  offset?: number
  title?: React.ReactNode
  'aria-label'?: string
  className?: string
  dialogClassName?: string
  children: React.ReactNode | ((close: () => void) => React.ReactNode)
}

export function AriaPopover({
  trigger,
  triggerRef,
  isOpen,
  defaultOpen,
  onOpenChange,
  placement = 'bottom start',
  offset = 6,
  title,
  'aria-label': ariaLabel,
  className,
  dialogClassName,
  children,
}: AriaPopoverProps) {
  const popoverNode = (
    <Popover
      triggerRef={triggerRef}
      isOpen={trigger ? undefined : isOpen}
      onOpenChange={trigger ? undefined : onOpenChange}
      placement={placement}
      offset={offset}
      data-slot="aria-popover"
      className={cn('sw-aria-popover', 'sw-aria-popover-panel', className)}
    >
      <Dialog
        aria-label={!title ? ariaLabel : undefined}
        data-slot="aria-popover-dialog"
        className={cn('sw-aria-popover-dialog', dialogClassName)}
      >
        {({ close }) => (
          <>
            {title ? (
              <Heading slot="title" className="sw-aria-popover-title">
                {title}
              </Heading>
            ) : null}
            <div className="sw-aria-popover-body">
              {typeof children === 'function' ? children(close) : children}
            </div>
          </>
        )}
      </Dialog>
    </Popover>
  )

  if (!trigger) {
    return popoverNode
  }

  return (
    <DialogTrigger
      isOpen={isOpen}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    >
      {trigger}
      {popoverNode}
    </DialogTrigger>
  )
}

/* -------------------------------------------------------------------------- */
/* AriaDialog                                                                 */
/* -------------------------------------------------------------------------- */

export type AriaDialogSize = 'sm' | 'md' | 'lg'

export interface AriaDialogProps {
  /** Trigger element (e.g. `AriaButton`). When provided, wraps in `DialogTrigger`. */
  trigger?: React.ReactNode
  isOpen?: boolean
  defaultOpen?: boolean
  onOpenChange?: (isOpen: boolean) => void
  /** Clicking backdrop dismisses dialog. Defaults to `true`. */
  isDismissable?: boolean
  /** Disables Escape key dismissal. Defaults to `false`. */
  isKeyboardDismissDisabled?: boolean
  title?: React.ReactNode
  description?: React.ReactNode
  footer?: React.ReactNode | ((close: () => void) => React.ReactNode)
  role?: 'dialog' | 'alertdialog'
  'aria-label'?: string
  showCloseButton?: boolean
  closeLabel?: string
  size?: AriaDialogSize
  className?: string
  overlayClassName?: string
  children: React.ReactNode | ((close: () => void) => React.ReactNode)
}

export function AriaDialog({
  trigger,
  isOpen,
  defaultOpen,
  onOpenChange,
  isDismissable = true,
  isKeyboardDismissDisabled = false,
  title,
  description,
  footer,
  role = 'dialog',
  'aria-label': ariaLabel,
  showCloseButton = true,
  closeLabel = '关闭',
  size = 'md',
  className,
  overlayClassName,
  children,
}: AriaDialogProps) {
  const modalNode = (
    <ModalOverlay
      isOpen={trigger ? undefined : isOpen}
      defaultOpen={trigger ? undefined : defaultOpen}
      onOpenChange={trigger ? undefined : onOpenChange}
      isDismissable={isDismissable}
      isKeyboardDismissDisabled={isKeyboardDismissDisabled}
      data-slot="aria-modal-overlay"
      className={cn('sw-aria-modal-overlay', overlayClassName)}
    >
      <Modal
        data-slot="aria-modal"
        data-size={size}
        className={cn('sw-aria-modal', className)}
      >
        <Dialog
          role={role}
          aria-label={!title ? ariaLabel : undefined}
          data-slot="aria-dialog"
          className="sw-aria-dialog"
        >
          {({ close }) => (
            <>
              {title || showCloseButton ? (
                <div className="sw-aria-dialog-header">
                  <div className="sw-aria-dialog-heading-group">
                    {title ? (
                      <Heading slot="title" className="sw-aria-dialog-title">
                        {title}
                      </Heading>
                    ) : null}
                    {description ? (
                      <p className="sw-aria-dialog-description">{description}</p>
                    ) : null}
                  </div>
                  {showCloseButton ? (
                    <AriaButton
                      variant="ghost"
                      size="sm"
                      aria-label={closeLabel}
                      onPress={close}
                      className="sw-aria-dialog-close"
                    >
                      <X aria-hidden="true" size={14} />
                    </AriaButton>
                  ) : null}
                </div>
              ) : null}
              <div className="sw-aria-dialog-body">
                {typeof children === 'function' ? children(close) : children}
              </div>
              {footer ? (
                <div className="sw-aria-dialog-footer">
                  {typeof footer === 'function' ? footer(close) : footer}
                </div>
              ) : null}
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )

  if (!trigger) {
    return modalNode
  }

  return (
    <DialogTrigger
      isOpen={isOpen}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
    >
      {trigger}
      {modalNode}
    </DialogTrigger>
  )
}
