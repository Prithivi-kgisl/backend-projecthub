import path from 'path';
import { fileURLToPath } from 'url';
import { MongoMemoryServer } from 'mongodb-memory-server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.MONGOMS_DOWNLOAD_DIR = path.resolve(__dirname, '../../.cache/mongodb-binaries');

console.log('Ensuring mongodb-memory-server binary is cached in:', process.env.MONGOMS_DOWNLOAD_DIR);
const mongod = await MongoMemoryServer.create({
  instance: { dbName: 'projecthub_test' },
});
console.log('MongoMemoryServer started at:', mongod.getUri('projecthub_test'));
await mongod.stop();
console.log('Cache warmup complete.');
