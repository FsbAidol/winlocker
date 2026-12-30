import fs from 'node:fs';
import parser from 'php-parser';

const engine = new parser.Engine({ parser: { extractDoc: true }, ast: { withPositions: true } });
for (const file of ['api.php', 'index.php']) {
  engine.parseCode(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), file);
  console.log(`${file}: PHP parse OK`);
}
