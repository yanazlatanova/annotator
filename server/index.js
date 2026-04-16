import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';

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

const defaultCsvDir = path.join(rootDir, 'csv');
const csvDir = path.resolve(process.env.CSV_DIR ?? defaultCsvDir);
const defaultCsvFile = process.env.CSV_FILE ?? 'new_all_yolo_annotations.csv';
const csvImageColumn = process.env.CSV_IMAGE_COLUMN ?? 'image_name';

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

async function collectCsvFiles(dir, baseDir, found = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      await collectCsvFiles(fullPath, baseDir, found);
      continue;
    }

    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.csv') {
      continue;
    }

    const stats = await fs.stat(fullPath);
    const relativePath = path.relative(baseDir, fullPath).split(path.sep).join('/');

    found.push({
      name: entry.name,
      relativePath,
      mtime: stats.mtime.toISOString(),
      size: stats.size,
    });
  }

  return found;
}

const app = express();
const port = Number(process.env.PORT ?? 3001);

// Middleware
app.use(express.json());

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

app.get('/api/csv-files', async (_req, res) => {
  try {
    const stats = await fs.stat(csvDir);
    if (!stats.isDirectory()) {
      res.status(400).json({ error: `Configured CSV_DIR is not a directory: ${csvDir}` });
      return;
    }

    const csvFiles = await collectCsvFiles(csvDir, csvDir);
    csvFiles.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }));

    res.json({
      folder: csvDir,
      defaultFile: defaultCsvFile,
      files: csvFiles,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to read CSV folder.';
    res.status(500).json({ error: message, folder: csvDir });
  }
});

app.get('/api/csv', async (req, res) => {
  try {
    const requested = String(req.query.file ?? defaultCsvFile).trim();
    if (!requested) {
      res.status(400).json({ error: 'A CSV file name is required.' });
      return;
    }

    const normalizedRequest = requested.replaceAll('\\', '/');
    const csvPath = path.resolve(csvDir, normalizedRequest);
    const relativePath = path.relative(csvDir, csvPath);

    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      res.status(400).json({ error: 'Invalid CSV file path.' });
      return;
    }

    const stats = await fs.stat(csvPath);
    if (!stats.isFile()) {
      res.status(400).json({ error: `Configured CSV file is not a file: ${csvPath}` });
      return;
    }

    const csvContent = await fs.readFile(csvPath, 'utf8');
    res.json({
      path: csvPath,
      relativePath: relativePath.split(path.sep).join('/'),
      column: csvImageColumn,
      content: csvContent,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to read CSV file.';
    res.status(500).json({ error: message, column: csvImageColumn });
  }
});

app.post('/api/delete-annotation', async (req, res) => {
  try {
    const { csvFile, rowData } = req.body;

    if (!csvFile || !rowData) {
      res.status(400).json({ error: 'CSV file path and row data are required.' });
      return;
    }

    const normalizedRequest = String(csvFile).replaceAll('\\', '/');
    const csvPath = path.resolve(csvDir, normalizedRequest);
    const relativePath = path.relative(csvDir, csvPath);

    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      res.status(400).json({ error: 'Invalid CSV file path.' });
      return;
    }

    const stats = await fs.stat(csvPath);
    if (!stats.isFile()) {
      res.status(400).json({ error: `CSV file is not found: ${csvPath}` });
      return;
    }

    // Read the CSV file
    const csvContent = await fs.readFile(csvPath, 'utf8');
    
    // Parse the CSV
    const parsed = Papa.parse(csvContent, {
      header: true,
      skipEmptyLines: true,
    });

    if (!Array.isArray(parsed.data) || !Array.isArray(parsed.meta?.fields)) {
      res.status(400).json({ error: 'Failed to parse CSV file.' });
      return;
    }

    // Filter out the row that matches rowData
    const headers = parsed.meta.fields;
    const filteredRows = parsed.data.filter((row) => {
      // Check if all fields match
      for (const header of headers) {
        if (String(row[header] ?? '') !== String(rowData[header] ?? '')) {
          return true; // Keep this row
        }
      }
      return false; // Remove this row
    });

    // Convert back to CSV
    const output = Papa.unparse({
      fields: headers,
      data: filteredRows,
    });

    // Write back to file
    await fs.writeFile(csvPath, output, 'utf8');

    res.json({
      success: true,
      message: 'Annotation deleted successfully.',
      removedCount: parsed.data.length - filteredRows.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to delete annotation.';
    res.status(500).json({ error: message });
  }
});

app.use('/images', express.static(imageDir));

app.listen(port, () => {
  console.log(`Image server running on http://localhost:${port}`);
  console.log(`Serving image folder: ${imageDir}`);
  console.log(`Serving CSV folder: ${csvDir}`);
  console.log(`Default CSV file: ${defaultCsvFile} (column: ${csvImageColumn})`);
});
