export async function runMockTransaction<T>(
  run: (transaction: object) => Promise<T>,
  ...tables: object[][]
): Promise<T> {
  const snapshots = tables.map((table) => [...table]);
  try {
    return await run({});
  } catch (err) {
    tables.forEach((table, index) => table.splice(0, table.length, ...snapshots[index]));
    throw err;
  }
}
