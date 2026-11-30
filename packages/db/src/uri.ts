const URI_PATTERN =
  /^(?<scheme>mongodb(?:\+srv)?):\/\/(?:[^@/]*@)?(?<hosts>[^/?]+)(?:\/(?<database>[^?]*))?(?<query>\?.*)?$/;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function parse(uri: string) {
  const groups = URI_PATTERN.exec(uri)?.groups;
  if (!groups) throw new Error('MONGODB_URI is not a valid MongoDB address.');
  return groups;
}

export function databaseNameFrom(uri: string): string {
  const { database } = parse(uri);
  if (!database) {
    throw new Error('MONGODB_URI must include a database name.');
  }
  return database;
}

export function withDatabaseName(uri: string, name: string): string {
  const { scheme, query = '' } = parse(uri);
  const authority = uri.slice(`${scheme}://`.length).split(/[/?]/)[0];
  return `${scheme}://${authority}/${name}${query}`;
}

/**
 * Throws unless the database is safe to erase: a project database on this
 * machine, outside production.
 */
export function assertResettable(uri: string, nodeEnv: string): void {
  const { scheme, hosts = '' } = parse(uri);
  const names = hosts.split(',').map((host) => host.replace(/:\d+$/, ''));
  const refuse = (reason: string) => {
    throw new Error(`Refusing to erase the database: ${reason}.`);
  };

  if (nodeEnv === 'production') refuse('NODE_ENV is production');
  if (scheme !== 'mongodb') refuse('the address is not a local address');
  if (!names.every((name) => LOCAL_HOSTS.has(name))) {
    refuse('the server is not on this machine');
  }
  if (!databaseNameFrom(uri).startsWith('mstventure')) {
    refuse('the database name does not start with "mstventure"');
  }
}
