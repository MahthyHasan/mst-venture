import { describe, expect, it } from 'vitest';
import { assertResettable, databaseNameFrom, withDatabaseName } from './uri.js';

const local = 'mongodb://localhost:27027/mstventure?replicaSet=rs0';

describe('database address', () => {
  it('reads and replaces the database name', () => {
    expect(databaseNameFrom(local)).toBe('mstventure');
    expect(withDatabaseName(local, 'mstventure_test')).toBe(
      'mongodb://localhost:27027/mstventure_test?replicaSet=rs0',
    );
  });

  it('requires a database name', () => {
    expect(() => databaseNameFrom('mongodb://localhost:27027')).toThrow(
      /database name/,
    );
  });
});

describe('assertResettable', () => {
  it('allows a local project database', () => {
    expect(() => assertResettable(local, 'development')).not.toThrow();
  });

  it.each([
    ['production mode', local, 'production'],
    ['a remote server', 'mongodb://db.example.com/mstventure', 'development'],
    [
      'a mix of local and remote servers',
      'mongodb://localhost:27027,db.example.com/mstventure',
      'development',
    ],
    [
      'a hosted cluster',
      'mongodb+srv://user:pass@cluster.example.net/mstventure',
      'development',
    ],
    [
      'a local address hidden in the user name',
      'mongodb://localhost@db.example.com/mstventure',
      'development',
    ],
    ['another project', 'mongodb://localhost:27018/otherapp', 'development'],
  ])('refuses %s', (_label, uri, nodeEnv) => {
    expect(() => assertResettable(uri, nodeEnv)).toThrow(/Refusing/);
  });
});
