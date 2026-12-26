export type Row = Record<string, unknown>;
export type Query = <T extends Row = Row>(statement: string, bind?: unknown[]) => Promise<T[]>;
export interface Database {
  query: Query;
  transaction<T>(run: (query: Query, hostTransaction?: unknown) => Promise<T>): Promise<T>;
}
export interface HostSequelize {
  query<T extends Row>(sql: string, options: {
    type: 'SELECT';
    bind?: unknown[];
    transaction?: unknown;
    logging: false;
  }): Promise<T[]>;
  transaction<T>(run: (transaction: unknown) => Promise<T>): Promise<T>;
  getDialect(): string;
}

export function hostDatabase(sequelize: HostSequelize): Database {
  const query = (transaction?: unknown): Query => (sql, bind) =>
    sequelize.query(sql, { type: 'SELECT', bind, transaction, logging: false });
  return { query: query(), transaction: (run) => sequelize.transaction((tx) => run(query(tx), tx)) };
}
