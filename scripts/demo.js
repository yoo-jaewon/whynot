/**
 * Puts the web page together in _site and serves it.
 *
 *   npm run demo              http://localhost:8642
 *   npm run demo -- --build   only build, used for publishing
 */
import { cpSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SITE = join(ROOT, '_site');
const PORT = Number(process.env.PORT ?? 8642);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

rmSync(SITE, { recursive: true, force: true });
cpSync(join(ROOT, 'web'), SITE, { recursive: true });
cpSync(join(ROOT, 'src'), join(SITE, 'src'), { recursive: true });

if (!process.argv.includes('--build')) {
  createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const path = join(SITE, normalize(pathname === '/' ? '/index.html' : pathname));
    const isInSite = path.startsWith(SITE) && existsSync(path) && statSync(path).isFile();
    response.writeHead(isInSite ? 200 : 404, { 'content-type': TYPES[extname(path)] ?? 'text/plain' });
    response.end(isInSite ? readFileSync(path) : 'Not found');
  }).listen(PORT, 'localhost', () => console.log(`WhyNot is at http://localhost:${PORT}`));
}
