// Official shadcn/ui Command primitive (MIT, github.com/shadcn-ui/ui).
import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Command as CommandPrimitive } from 'cmdk'
import { cn } from '../utils'
import { SheetContent } from './sheet'

export function Command({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn('sw-command-root', className)}
      {...props}
    />
  )
}

export const CommandInput = CommandPrimitive.Input
export const CommandList = CommandPrimitive.List
export const CommandItem = CommandPrimitive.Item
export const CommandEmpty = CommandPrimitive.Empty
export const CommandGroup = CommandPrimitive.Group
export const CommandSeparator = CommandPrimitive.Separator

export function CommandDialog({
  title,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & { title: string }) {
  return (
    <DialogPrimitive.Root {...props}>
      <SheetContent side="center" title={title}>
        {children}
      </SheetContent>
    </DialogPrimitive.Root>
  )
}
