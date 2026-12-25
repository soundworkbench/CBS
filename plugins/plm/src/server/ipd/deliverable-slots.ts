import { currentReviewText } from '../../shared/ipd/reviewRenames';
import { normalizeSlotName } from '../../shared/ipd/retiredSlots';

export { retiredSlots } from '../../shared/ipd/retiredSlots';

// Former decision titles share the slot of the current one, so pending rounds still archive in place.
export function slotName(name: string) {
  return currentReviewText(normalizeSlotName(name));
}
