// migrate-mongo ships no type definitions. Only the parts used here are declared.
declare module 'migrate-mongo' {
  import type { Db, MongoClient } from 'mongodb';

  export const config: {
    set(content: {
      mongodb: { url: string; databaseName: string };
      migrationsDir: string;
      migrationFileExtension: string;
      changelogCollectionName: string;
      lockCollectionName: string;
      lockTtl: number;
    }): void;
  };
  export const database: {
    connect(): Promise<{ db: Db; client: MongoClient }>;
  };
  export function up(db: Db, client: MongoClient): Promise<string[]>;
}
