import type { Config } from '../config';
import { LocalStorage } from './local';
import { S3Storage } from './s3';
import type { Storage } from './types';

export * from './types';
export { LocalStorage, S3Storage };

export function createStorage(cfg: Config['storage']): Storage {
  return cfg.driver === 's3' ? new S3Storage(cfg) : new LocalStorage(cfg.dir, cfg.urlSecret);
}
