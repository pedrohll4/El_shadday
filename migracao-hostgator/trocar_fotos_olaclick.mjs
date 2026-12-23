// As fotos dos produtos eram só links para a OlaClick, que parou de entregá-las.
// Troca esses links pelas fotos guardadas no próprio site (fotos_produtos.json).
// Texto vazio = produto ainda sem foto própria (a loja mostra o produto sem imagem).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const map = JSON.parse(fs.readFileSync(path.join(here, 'fotos_produtos.json'), 'utf8'));
const LINK = /https:\/\/assets\.olaclick\.app\/companies\/[a-z0-9/]+\/([0-9a-f]{8})-[0-9a-f-]+\.[a-z]+/g;

export function trocarFotosOlaclick(text) {
  return text.replace(LINK, (url, id) => {
    if (!(id in map)) throw new Error('Foto da OlaClick sem destino em fotos_produtos.json: ' + url);
    return map[id];
  });
}
