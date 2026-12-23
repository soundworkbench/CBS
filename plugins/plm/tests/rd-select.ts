import { act } from '@testing-library/react/pure';
import { fireEvent, within } from '@testing-library/dom';

// jsdom has no scrolling layout. Leave Radix's focus and event handling intact.
if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};

export async function openSelect(trigger: HTMLElement) {
  if (!trigger.matches('[role="combobox"]:enabled')) throw new Error('Expected an enabled combobox');
  await act(async () => { fireEvent.click(trigger); });
  const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
  if (!list?.matches('[role="listbox"]')) throw new Error('The combobox did not open');
  return within(list).getAllByRole('option');
}

export async function inspectOptions(trigger: HTMLElement) {
  const items = await openSelect(trigger);
  const options = items.map(item => ({
    value: item.dataset.value, label: item.textContent, disabled: item.getAttribute('aria-disabled') === 'true',
  }));
  const current = items.find(item => item.getAttribute('aria-selected') === 'true');
  if (!current) throw new Error('Missing selected item');
  await act(async () => { fireEvent.click(current); });
  if (trigger.getAttribute('aria-expanded') !== 'false') throw new Error('Selection did not close the listbox');
  return options;
}

export async function chooseOption(trigger: HTMLElement, value: string) {
  const items = await openSelect(trigger);
  const item = items.find(option => option.dataset.value === value);
  if (!item || item.hasAttribute('data-disabled')) throw new Error('Unavailable option ' + value);
  await act(async () => { fireEvent.click(item); });
}
