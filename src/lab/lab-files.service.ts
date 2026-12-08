import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';
import { decryptBuffer, encryptBuffer, resolveKey } from '../common/file-crypto';

/** Stores uploaded lab reports encrypted on disk (NFR-1.2). */
@Injectable()
export class LabFilesService {
  private readonly dir: string;
  private readonly key: Buffer;

  constructor(config: ConfigService) {
    this.dir = path.resolve(config.get<string>('uploads.dir')!, 'lab');
    this.key = resolveKey(config.get<string>('security.fileEncryptionKey')!, config.get<string>('jwt.accessSecret')!);
  }

  async save(content: Buffer): Promise<string> {
    await fs.mkdir(this.dir, { recursive: true });
    const storageKey = `${randomUUID()}.enc`;
    await fs.writeFile(path.join(this.dir, storageKey), encryptBuffer(content, this.key));
    return storageKey;
  }

  async read(storageKey: string): Promise<Buffer> {
    const safe = path.basename(storageKey);
    return decryptBuffer(await fs.readFile(path.join(this.dir, safe)), this.key);
  }
}
