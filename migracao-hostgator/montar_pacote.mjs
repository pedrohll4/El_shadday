// Junta o build do site com a API PHP em dist-hostgator/ (pronto para subir).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist-hostgator');
for (const item of ['.htaccess', 'api', 'uploads']) {
  fs.cpSync(path.join(root, 'hostgator', item), path.join(out, item), { recursive: true });
}
console.log('Pacote pronto em dist-hostgator/');
