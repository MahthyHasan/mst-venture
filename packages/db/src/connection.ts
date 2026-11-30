import mongoose, { type ConnectOptions, type Connection } from 'mongoose';

export const connectionOptions: ConnectOptions = {
  autoIndex: false,
  autoCreate: false,
  serverSelectionTimeoutMS: 5_000,
};

export async function connectDatabase(uri: string): Promise<Connection> {
  return mongoose.createConnection(uri, connectionOptions).asPromise();
}
