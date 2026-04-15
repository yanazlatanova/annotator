import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const defaultImageDir = path.join(
  rootDir,
  'data',
  'data_webapp_subsample',
  'with_doublication',
  'images',
);

const imageDir = path.resolve(process.env.IMAGE_DIR ?? defaultImageDir);
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff']);

async function collectImages(dir, baseDir, found = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      await collectImages(fullPath, baseDir, found);
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const extension = path.extname(entry.name).toLowerCase();
    if (!imageExtensions.has(extension)) {
      continue;
    }

    const stats = await fs.stat(fullPath);
    const relativePath = path.relative(baseDir, fullPath).split(path.sep).join('/');

    found.push({
      name: entry.name,
      relativePath,
      extension: extension.slice(1),
      mtime: stats.mtime.toISOString(),
      url: `/images/${encodeURI(relativePath)}`,
    });
  }

  return found;
}

const app = express();
const port = Number(process.env.PORT ?? 3001);

app.get('/api/images', async (_req, res) => {
  try {
    const stats = await fs.stat(imageDir);
    if (!stats.isDirectory()) {
      res.status(400).json({ error: `Configured IMAGE_DIR is not a directory: ${imageDir}` });
      return;
    }

    const images = await collectImages(imageDir, imageDir);
    images.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }));

    res.json({
      folder: imageDir,
      count: images.length,
      images,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to read image folder.';
    res.status(500).json({ error: message, folder: imageDir });
  }
});

app.use('/images', express.static(imageDir));

app.listen(port, () => {
  console.log(`Image server running on http://localhost:${port}`);
  console.log(`Serving image folder: ${imageDir}`);
});
