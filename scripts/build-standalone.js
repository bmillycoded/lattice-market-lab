import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = name => readFileSync(resolve(root, name), 'utf8');
const styles = source('styles.css');
const core = source('src/core.js').replace(/^export\s+/gm, '');
const app = source('src/app.js').replace(/^import[^\n]*\n/, '');
const html = source('index.html')
  .replace('<link rel="stylesheet" href="styles.css" />', () => `<style>\n${styles}\n</style>`)
  .replace('<script type="module" src="src/app.js"></script>', () => `<script type="module">\n${core}\n${app}\n</script>`);
const destination = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'standalone.html');
writeFileSync(destination, html, 'utf8');
console.log(`Built standalone HTML: ${destination}`);
