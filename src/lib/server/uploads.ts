import path from 'node:path';

export function getUploadsDir(): string {
  const dbPath = process.env.DATABASE_PATH?.trim() || './data/matryo.db';
  return path.join(path.dirname(path.resolve(dbPath)), 'uploads');
}
