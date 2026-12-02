import fs from 'node:fs';
import path from 'node:path';

const distDir = path.resolve('dist-electron');
if (fs.existsSync(distDir)) {
  for (const file of fs.readdirSync(distDir)) {
    if (file.endsWith('.js')) {
      const fullPath = path.join(distDir, file);
      let content = fs.readFileSync(fullPath, 'utf8');
      // Rewrite relative require('./foo') to require('./foo.cjs')
      content = content.replace(/require\((['"])(\.\/[^'"]+?)(?:\.js)?\1\)/g, "require($1$2.cjs$1)");
      const cjsPath = fullPath.replace(/\.js$/, '.cjs');
      fs.writeFileSync(cjsPath, content, 'utf8');
      fs.unlinkSync(fullPath);
    }
  }
}
