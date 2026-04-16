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

app.post('/api/save-annotation', async (req, res) => {
  try {
    const {
      csvFile,
      mode,
      targetRowData,
      annotation,
      imageName,
      imageRelativePath,
      imageWidth,
      imageHeight,
      preferredHeaders,
      imageColumn,
    } = req.body ?? {};

    if (!csvFile || !annotation || !imageName) {
      res.status(400).json({ error: 'CSV file, image name, and annotation payload are required.' });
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

    const csvContent = await fs.readFile(csvPath, 'utf8');
    const parsed = Papa.parse(csvContent, {
      header: true,
      skipEmptyLines: true,
    });

    if (!Array.isArray(parsed.data) || !Array.isArray(parsed.meta?.fields) || !parsed.meta.fields.length) {
      res.status(400).json({ error: 'Failed to parse CSV file.' });
      return;
    }

    const headers = [...parsed.meta.fields];
    const normalizedHeaders = new Map(headers.map((header) => [String(header).trim().toLowerCase(), header]));

    const pickHeader = (candidates, fallback = '') => {
      for (const candidate of candidates ?? []) {
        const key = String(candidate ?? '').trim().toLowerCase();
        if (key && normalizedHeaders.has(key)) {
          return normalizedHeaders.get(key);
        }
      }

      if (fallback) {
        const fallbackKey = String(fallback).trim().toLowerCase();
        if (fallbackKey && normalizedHeaders.has(fallbackKey)) {
          return normalizedHeaders.get(fallbackKey);
        }
      }

      return '';
    };

    const resolvedImageHeader = pickHeader(
      [imageColumn, preferredHeaders?.image, 'image_name', 'image', 'filename', 'file_name', 'name'],
      csvImageColumn,
    );
    const resolvedLabelHeader = pickHeader([preferredHeaders?.label, 'label_name', 'label', 'class', 'category']);
    const resolvedXHeader = pickHeader([preferredHeaders?.x, 'bbox_x', 'x', 'xmin', 'left']);
    const resolvedYHeader = pickHeader([preferredHeaders?.y, 'bbox_y', 'y', 'ymin', 'top']);
    const resolvedWidthHeader = pickHeader([preferredHeaders?.width, 'bbox_width', 'width', 'w']);
    const resolvedHeightHeader = pickHeader([preferredHeaders?.height, 'bbox_height', 'height', 'h']);
    const resolvedImageWidthHeader = pickHeader([preferredHeaders?.imageWidth, 'image_width', 'img_width', 'source_width']);
    const resolvedImageHeightHeader = pickHeader([preferredHeaders?.imageHeight, 'image_height', 'img_height', 'source_height']);

    if (!resolvedImageHeader || !resolvedXHeader || !resolvedYHeader || !resolvedWidthHeader || !resolvedHeightHeader) {
      res.status(400).json({
        error: 'The selected CSV does not contain required annotation headers (image, x, y, width, height).',
      });
      return;
    }

    const toNumber = (value) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    };

    const nextX = toNumber(annotation.x);
    const nextY = toNumber(annotation.y);
    const nextWidth = toNumber(annotation.width);
    const nextHeight = toNumber(annotation.height);

    if ([nextX, nextY, nextWidth, nextHeight].some((value) => value === null)) {
      res.status(400).json({ error: 'Annotation coordinates must be valid numbers.' });
      return;
    }

    if (nextWidth <= 0 || nextHeight <= 0) {
      res.status(400).json({ error: 'Annotation width and height must be greater than 0.' });
      return;
    }

    const buildMatcher = (candidateRow) => {
      const headersToMatch = headers;
      return (row) => {
        for (const header of headersToMatch) {
          if (String(row?.[header] ?? '') !== String(candidateRow?.[header] ?? '')) {
            return false;
          }
        }
        return true;
      };
    };

    const rows = parsed.data.map((row) => ({ ...row }));
    let targetIndex = -1;

    if (mode === 'update' && targetRowData) {
      const matcher = buildMatcher(targetRowData);
      targetIndex = rows.findIndex((row) => matcher(row));
      if (targetIndex < 0) {
        res.status(404).json({ error: 'The original annotation row could not be found in the CSV file.' });
        return;
      }
    }

    const destinationRow = targetIndex >= 0 ? { ...rows[targetIndex] } : Object.fromEntries(headers.map((header) => [header, '']));

    destinationRow[resolvedImageHeader] = String(imageRelativePath || imageName);
    destinationRow[resolvedXHeader] = String(nextX);
    destinationRow[resolvedYHeader] = String(nextY);
    destinationRow[resolvedWidthHeader] = String(nextWidth);
    destinationRow[resolvedHeightHeader] = String(nextHeight);

    if (resolvedLabelHeader) {
      destinationRow[resolvedLabelHeader] = String(annotation.labelName ?? '').trim();
    }

    if (resolvedImageWidthHeader && Number.isFinite(Number(imageWidth)) && Number(imageWidth) > 0) {
      destinationRow[resolvedImageWidthHeader] = String(Number(imageWidth));
    }

    if (resolvedImageHeightHeader && Number.isFinite(Number(imageHeight)) && Number(imageHeight) > 0) {
      destinationRow[resolvedImageHeightHeader] = String(Number(imageHeight));
    }

    if (targetIndex >= 0) {
      rows[targetIndex] = destinationRow;
    } else {
      rows.push(destinationRow);
      targetIndex = rows.length - 1;
    }

    const output = Papa.unparse({
      fields: headers,
      data: rows,
    });

    await fs.writeFile(csvPath, output, 'utf8');

    res.json({
      success: true,
      mode: targetRowData ? 'update' : 'create',
      rowIndex: targetIndex,
      rowData: destinationRow,
      message: targetRowData ? 'Annotation updated successfully.' : 'Annotation created successfully.',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save annotation.';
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
