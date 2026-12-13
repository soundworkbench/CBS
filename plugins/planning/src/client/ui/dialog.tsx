import React from 'react';
import {
  Button, Dialog as Modal, DialogClose as Close, DialogContent, DialogDescription,
  DialogHeader, DialogPortal, DialogTitle, Sheet, SheetContent,
} from '@soundworkbench/workbench-kit';

export function DialogClose(props: React.ComponentProps<typeof Button>) {
  return <Close asChild><Button variant="outline" {...props} /></Close>;
}

export function Dialog({ container, title, description, onClose, children, drawer, dismissible = true }: React.PropsWithChildren<{
  container: HTMLElement; title: string; description?: string; onClose(): void; drawer?: boolean; dismissible?: boolean;
}>) {
  const Root = drawer ? Sheet : Modal;
  const Content = drawer ? SheetContent : DialogContent;
  const opener = React.useRef(document.activeElement);
  return <Root open onOpenChange={open => { if (!open && dismissible) onClose(); }}>
    <DialogPortal container={container}>
      <div className="plan-modal-layer">
        <Content className={drawer ? 'plan-dialog plan-row-drawer' : 'plan-dialog'} showCloseButton={!drawer && dismissible}
          {...(!description && { 'aria-describedby': undefined })}
          onCloseAutoFocus={event => {
            if (opener.current instanceof HTMLElement && opener.current.isConnected) {
              event.preventDefault();
              opener.current.focus();
            }
          }}>
          <DialogHeader className="plan-dialog-heading">
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <div className="plan-dialog-content">{children}</div>
        </Content>
      </div>
    </DialogPortal>
  </Root>;
}
