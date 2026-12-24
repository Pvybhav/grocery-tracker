export interface SqliteDatabase {
  execAsync(source: string): Promise<void>;
  getFirstAsync<T>(
    source: string,
    ...params: (string | number | null)[]
  ): Promise<T | null>;
  getAllAsync<T>(
    source: string,
    ...params: (string | number | null)[]
  ): Promise<T[]>;
  runAsync(
    source: string,
    ...params: (string | number | null)[]
  ): Promise<{ changes: number; lastInsertRowId: number }>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}
