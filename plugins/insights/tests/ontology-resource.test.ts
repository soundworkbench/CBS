import { expect, it, vi } from 'vitest';
import type { ActionContext } from '../src/server/actions';
import { ontologyResource, type NativeOperation } from '../src/server/ontology-resource';

const confirmation = Buffer.alloc(32, 7).toString('base64url');
const duplicate = 'An existing record already uses this identity';
const invalid = 'Confirmation is missing, expired, changed or already used';
const operation: NativeOperation = {
  operation: 'registerCrosswalk',
  payload: {
    urn: 'urn:default:ins:products:fixture-17', entity_id: '6caf9f97-bbbd-458e-a68f-651eaa54bee3',
    entity_type: 'product_model', source_system: 'insights_workbench', native_id: 'fixture-17',
  },
};
const id = '28eb45f0-3e81-4163-8b2e-17568b071bd9';
const matching = { ...operation.payload, id, is_primary: false };

function fixture(status: number, message: string, items = [matching]) {
  const registerCrosswalk = vi.fn(async () => { throw Object.assign(new Error(message), { status }); });
  const listCrosswalk = vi.fn(async (ctx: ActionContext) => { ctx.body = { data: { items } }; });
  const getAction = vi.fn((_: string, key: 'registerCrosswalk' | 'listCrosswalk') => ({
    clone: () => ({
      setContext() {}, mergeParams() {},
      execute: key === 'registerCrosswalk' ? registerCrosswalk : listCrosswalk,
    }),
  }));
  const manager = { isDefined: () => true, getAction };
  const ctx: ActionContext = {
    state: { currentUser: { id: 11 }, currentRole: 'root' }, request: { method: 'POST' }, body: null,
    set() {}, throw: (status, message) => { throw Object.assign(new Error(message), { status }); },
  };
  return { native: ontologyResource(manager, ctx)!, getAction, listCrosswalk };
}

it.each([[400, 'Invalid input: confirmation'], [401, invalid], [403, invalid], [409, invalid]])(
  'preserves native confirmation rejection %s without looking up an existing alias',
  async (status, message) => {
    const { native, getAction, listCrosswalk } = fixture(status, message);
    await expect(native.apply(operation, confirmation)).rejects.toMatchObject({ status, message });
    expect(getAction.mock.calls).toEqual([['ontologyWorkbench', 'registerCrosswalk']]);
    expect(listCrosswalk).not.toHaveBeenCalled();
  },
);

it('recovers only the unique matching non-primary alias after an explicit duplicate error', async () => {
  const exact = fixture(409, duplicate);
  await expect(exact.native.apply(operation, '')).rejects.toMatchObject({ status: 400, message: 'ontology_confirmation_required' });
  expect(exact.getAction).not.toHaveBeenCalled();
  await expect(exact.native.apply(operation, confirmation)).resolves.toBe(id);
  expect(exact.listCrosswalk).toHaveBeenCalledOnce();

  const different = fixture(409, duplicate, [{ ...matching, is_primary: true }]);
  await expect(different.native.apply(operation, confirmation)).rejects.toMatchObject({ status: 409 });

  const unrelatedConflict = fixture(409, 'Unexpected shared write conflict');
  await expect(unrelatedConflict.native.apply(operation, confirmation)).rejects.toMatchObject({ status: 409 });
  expect(unrelatedConflict.listCrosswalk).not.toHaveBeenCalled();
});
