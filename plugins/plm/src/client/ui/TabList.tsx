import React, { forwardRef, type ComponentPropsWithoutRef } from 'react';
import { Tabs, TabsList, TabsTrigger } from '@soundworkbench/workbench-kit/patterns';

type TriggerProps = Omit<ComponentPropsWithoutRef<'button'>, 'onClick' | 'value'> & { onClick?: () => void };

export const TabList = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>(function TabList(
  { children, ...props }, ref,
) {
  const items = React.Children.toArray(children);
  const isTab = (child: React.ReactNode): child is React.ReactElement<TriggerProps> =>
    React.isValidElement<TriggerProps>(child) && child.type === 'button' && child.props.role === 'tab';
  const active = items.findIndex(item => isTab(item) && item.props['aria-selected'] === true);
  function select(value: string) {
    const item = items[Number(value)];
    if (isTab(item) && !item.props.disabled) item.props.onClick?.();
  }
  return (
    <Tabs value={String(active)} onValueChange={select} className="rd-tabs-root">
      <TabsList {...props} ref={ref}>
        {items.map((item, index) => {
          if (!isTab(item)) return item;
          const { onClick, ...trigger } = item.props;
          return <TabsTrigger key={item.key ?? index} value={String(index)} aria-controls={undefined}
            {...trigger} onClick={event => {
              // Assistive activation may send only a click, without mousedown.
              if (!event.detail) onClick?.();
            }} />;
        })}
      </TabsList>
    </Tabs>
  );
});
