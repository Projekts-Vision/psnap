import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(siteRoot, '..');
const srcDir = path.join(siteRoot, 'src');
const distDir = path.join(siteRoot, 'dist');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyDir(from, to) {
  if (!fs.existsSync(from)) return 0;
  ensureDir(to);
  let count = 0;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const srcPath = path.join(from, entry.name);
    const dstPath = path.join(to, entry.name);
    if (entry.isDirectory()) {
      count += copyDir(srcPath, dstPath);
    } else {
      fs.copyFileSync(srcPath, dstPath);
      count += 1;
    }
  }
  return count;
}

function copyIfExists(from, to) {
  if (!fs.existsSync(from)) return false;
  ensureDir(path.dirname(to));
  fs.copyFileSync(from, to);
  return true;
}

function collectHtmlFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectHtmlFiles(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function verifyDist(root) {
  const htmlFiles = collectHtmlFiles(root);
  const errors = [];
  const warnings = [];
  const forbiddenJsonLdKeys =
    /"(aggregateRating|reviewCount|ratingValue|ratingCount|downloadCount|reviews)"\s*:/i;
  const externalAssetPattern = /<(?:script|link|img)[^>]+(?:src|href)=["']https?:\/\//gi;

  for (const file of htmlFiles) {
    const relFile = path.relative(root, file);
    const html = fs.readFileSync(file, 'utf8');

    // Allow canonical / og:url links pointing to proposed domain; block external scripts/stylesheets/images.
    let match;
    while ((match = externalAssetPattern.exec(html)) !== null) {
      const tag = match[0];
      if (!/rel=["']canonical["']/i.test(tag)) {
        errors.push(`${relFile}: external runtime asset forbidden: ${tag}`);
      }
    }

    const ldMatches =
      html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi) || [];
    for (const block of ldMatches) {
      const body = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '');
      if (forbiddenJsonLdKeys.test(body)) {
        errors.push(`${relFile}: JSON-LD contains forbidden rating/review/download metric`);
      }
      try {
        JSON.parse(body);
      } catch (err) {
        errors.push(`${relFile}: invalid JSON-LD (${err.message})`);
      }
    }

    // Validate relative href/src links exist inside dist/ (ignore mailto:, #, http(s):)
    const refPattern = /\b(?:href|src)=["']([^"']+)["']/gi;
    while ((match = refPattern.exec(html)) !== null) {
      const ref = match[1];
      if (
        ref.startsWith('#') ||
        ref.startsWith('http://') ||
        ref.startsWith('https://') ||
        ref.startsWith('mailto:') ||
        ref.startsWith('data:')
      ) {
        continue;
      }
      const cleanRef = ref.split('#')[0].split('?')[0];
      if (!cleanRef) continue;
      const target = path.resolve(path.dirname(file), cleanRef);
      const exists =
        fs.existsSync(target) ||
        (cleanRef.endsWith('/') && fs.existsSync(path.join(target, 'index.html')));
      if (!exists) {
        if (
          cleanRef.includes('media/backdrops/') ||
          cleanRef.includes('fonts/') ||
          cleanRef.includes('icons/')
        ) {
          warnings.push(`${relFile}: optional pending asset not yet synced: ${cleanRef}`);
        } else {
          errors.push(`${relFile}: broken internal reference: ${ref}`);
        }
      }
    }
  }

  return { htmlCount: htmlFiles.length, errors, warnings };
}

fs.rmSync(distDir, { recursive: true, force: true });
ensureDir(distDir);

const srcCount = copyDir(srcDir, distDir);
const fontCopied = copyIfExists(
  path.join(repoRoot, 'public', 'fonts', 'outfit-latin.woff2'),
  path.join(distDir, 'fonts', 'outfit-latin.woff2'),
);
const markCopied = copyIfExists(
  path.join(repoRoot, 'public', 'icons', 'p-snap-mark.svg'),
  path.join(distDir, 'icons', 'p-snap-mark.svg'),
);
copyIfExists(
  path.join(repoRoot, 'public', 'icons', 'icon-128.png'),
  path.join(distDir, 'icons', 'icon-128.png'),
);
copyIfExists(
  path.join(repoRoot, 'public', 'icons', 'icon-512.png'),
  path.join(distDir, 'icons', 'icon-512.png'),
);
const backdropCount = copyDir(
  path.join(repoRoot, 'docs', 'release', 'backdrops'),
  path.join(distDir, 'media', 'backdrops'),
);
const mediaCount = copyDir(path.join(siteRoot, 'public', 'media'), path.join(distDir, 'media'));

const check = verifyDist(distDir);
console.log(
  `[site:build] Copied ${srcCount} src files, ${backdropCount} backdrops, ${mediaCount} media files ` +
    `(font: ${fontCopied ? 'ok' : 'pending'}, mark: ${markCopied ? 'ok' : 'pending'}).`,
);
console.log(`[site:build] Verified ${check.htmlCount} HTML pages.`);
for (const warning of check.warnings) {
  console.warn(`[site:warn] ${warning}`);
}
if (check.errors.length > 0) {
  for (const error of check.errors) {
    console.error(`[site:error] ${error}`);
  }
  process.exit(1);
}
