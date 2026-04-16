import express from 'express';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import sharp from 'sharp';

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
const defaultCropDir = path.join(rootDir, 'data', 'cropped');

const cropJobs = new Map();

function normalizeToken(value) {
  return String(value ?? '').trim().toLowerCase();
}

function toBaseName(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').split('/').pop() ?? '';
}

function withoutExtension(value) {
  const base = String(value ?? '').trim();
  const lastDot = base.lastIndexOf('.');
  return lastDot > 0 ? base.slice(0, lastDot) : base;
}

function getValueTokens(value) {
  const tokens = new Set();
  const candidates = [value, toBaseName(value), withoutExtension(value), withoutExtension(toBaseName(value))];

  for (const candidate of candidates) {
    const token = normalizeToken(candidate);
    if (token) {
      tokens.add(token);
    }
  }

  return tokens;
}

function resolvePathWithinBase(inputPath, baseDir, fallbackPath = '') {
  const requested = String(inputPath ?? '').trim();
  const target = requested || fallbackPath;
  if (!target) {
    throw new Error('A path is required.');
  }

  const resolved = path.resolve(baseDir, target.replaceAll('\\', '/'));
  const relativePath = path.relative(baseDir, resolved);

  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error(`Invalid path: ${target}`);
  }

  return resolved;
}

function getCropJobSnapshot(job) {
  if (!job) {
    return null;
  }

  return {
    id: job.id,
    status: job.status,
    sourceDir: job.sourceDir,
    destinationDir: job.destinationDir,
    csvFile: job.csvFile,
    total: job.total,
    processed: job.processed,
    created: job.created,
    skipped: job.skipped,
    failed: job.failed,
    currentFile: job.currentFile,
    message: job.message,
    error: job.error,
    startedAt: job.startedAt,
    updatedAt: job.updatedAt,
    finishedAt: job.finishedAt,
  };
}

function updateCropJob(job, patch) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
}

async function collectImageFiles(dir, baseDir, found = []) {
  const entries = await fs.readdir(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      await collectImageFiles(fullPath, baseDir, found);
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const extension = path.extname(entry.name).toLowerCase();
    if (!imageExtensions.has(extension)) {
      continue;
    }

    const relativePath = path.relative(baseDir, fullPath).split(path.sep).join('/');

    found.push({
      fullPath,
      name: entry.name,
      relativePath,
      extension: extension.slice(1),
    });
  }

  return found;
}

function buildHeaderResolver(headers) {
  const normalizedHeaders = new Map(headers.map((header) => [String(header).trim().toLowerCase(), header]));

  return (candidates, fallback = '') => {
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
}

async function loadCropRows(csvPath) {
  const csvContent = await fs.readFile(csvPath, 'utf8');
  const parsed = Papa.parse(csvContent, {
    header: true,
    skipEmptyLines: true,
  });

  if (!Array.isArray(parsed.data) || !Array.isArray(parsed.meta?.fields) || !parsed.meta.fields.length) {
    throw new Error('Failed to parse CSV file.');
  }

  return {
    rows: parsed.data.map((row) => ({ ...row })),
    headers: [...parsed.meta.fields],
  };
}

function resolveSourceImage(imageValue, lookup) {
  for (const token of getValueTokens(imageValue)) {
    if (lookup.has(token)) {
      return lookup.get(token);
    }
  }

  return null;
}

function clampCropBox(box, metadata) {
  const imageWidth = Number(metadata?.width) || 0;
  const imageHeight = Number(metadata?.height) || 0;

  if (imageWidth <= 0 || imageHeight <= 0) {
    return null;
  }

  const left = Math.max(0, Math.min(Math.floor(box.left), imageWidth - 1));
  const top = Math.max(0, Math.min(Math.floor(box.top), imageHeight - 1));
  const width = Math.max(1, Math.min(Math.round(box.width), imageWidth - left));
  const height = Math.max(1, Math.min(Math.round(box.height), imageHeight - top));

  if (width <= 0 || height <= 0) {
    return null;
  }

  return { left, top, width, height };
}

async function runCropJob(jobId, options) {
  const job = cropJobs.get(jobId);
  if (!job) {
    return;
  }

  try {
    const sourceDir = resolvePathWithinBase(options.sourceDir, rootDir, imageDir);
    const destinationDir = resolvePathWithinBase(options.destinationDir, rootDir, defaultCropDir);
    const csvPath = resolvePathWithinBase(options.csvFile, csvDir, defaultCsvFile);

    updateCropJob(job, {
      status: 'running',
      sourceDir,
      destinationDir,
      csvFile: csvPath,
      message: 'Loading CSV and source images...',
    });

    const sourceStats = await fs.stat(sourceDir);
    if (!sourceStats.isDirectory()) {
      throw new Error(`Source folder is not a directory: ${sourceDir}`);
    }

    await fs.mkdir(destinationDir, { recursive: true });

    const { rows, headers } = await loadCropRows(csvPath);
    const headerResolver = buildHeaderResolver(headers);

    const resolvedImageHeader = headerResolver(
      [options.imageColumn, options.preferredHeaders?.image, 'image_name', 'image', 'filename', 'file_name', 'name'],
      csvImageColumn,
    );
    const resolvedXHeader = headerResolver([options.preferredHeaders?.x, 'bbox_x', 'x', 'xmin', 'left']);
    const resolvedYHeader = headerResolver([options.preferredHeaders?.y, 'bbox_y', 'y', 'ymin', 'top']);
    const resolvedWidthHeader = headerResolver([options.preferredHeaders?.width, 'bbox_width', 'width', 'w']);
    const resolvedHeightHeader = headerResolver([options.preferredHeaders?.height, 'bbox_height', 'height', 'h']);

    if (!resolvedImageHeader || !resolvedXHeader || !resolvedYHeader || !resolvedWidthHeader || !resolvedHeightHeader) {
      throw new Error('The selected CSV does not contain required annotation headers (image, x, y, width, height).');
    }

    const imageFiles = await collectImageFiles(sourceDir, sourceDir);
    const imageLookup = new Map();

    for (const file of imageFiles) {
      for (const token of getValueTokens(file.relativePath)) {
        if (!imageLookup.has(token)) {
          imageLookup.set(token, file);
        }
      }

      for (const token of getValueTokens(file.name)) {
        if (!imageLookup.has(token)) {
          imageLookup.set(token, file);
        }
      }
    }

    const metadataCache = new Map();

    const getMetadata = async (fullPath) => {
      if (!metadataCache.has(fullPath)) {
        metadataCache.set(fullPath, sharp(fullPath).metadata());
      }

      return metadataCache.get(fullPath);
    };

    updateCropJob(job, {
      total: rows.length,
      processed: 0,
      created: 0,
      skipped: 0,
      failed: 0,
      message: `Cropping ${rows.length} row${rows.length === 1 ? '' : 's'}...`,
    });

    if (!rows.length) {
      updateCropJob(job, {
        status: 'completed',
        message: 'No rows found in the selected CSV file.',
        finishedAt: new Date().toISOString(),
      });
      return;
    }

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const imageValue = row?.[resolvedImageHeader];

      updateCropJob(job, {
        processed: index + 1,
        currentFile: String(imageValue ?? '').trim(),
        message: `Cropping ${index + 1} / ${rows.length}...`,
      });

      const sourceImage = resolveSourceImage(imageValue, imageLookup);
      if (!sourceImage) {
        updateCropJob(job, {
          failed: job.failed + 1,
          skipped: job.skipped + 1,
          message: `Missing source image for ${String(imageValue ?? '').trim() || 'unknown row'}.`,
        });
        continue;
      }

      const x = Number(row?.[resolvedXHeader]);
      const y = Number(row?.[resolvedYHeader]);
      const width = Number(row?.[resolvedWidthHeader]);
      const height = Number(row?.[resolvedHeightHeader]);

      if (![x, y, width, height].every((value) => Number.isFinite(value)) || width <= 0 || height <= 0) {
        updateCropJob(job, {
          failed: job.failed + 1,
          skipped: job.skipped + 1,
          message: `Invalid crop coordinates for ${sourceImage.relativePath}.`,
        });
        continue;
      }

      try {
        const metadata = await getMetadata(sourceImage.fullPath);
        const cropBox = clampCropBox({ left: x, top: y, width, height }, metadata);

        if (!cropBox) {
          updateCropJob(job, {
            failed: job.failed + 1,
            skipped: job.skipped + 1,
            message: `Crop box is outside the image bounds for ${sourceImage.relativePath}.`,
          });
          continue;
        }

        const outputPath = path.join(destinationDir, path.basename(sourceImage.relativePath));

        await sharp(sourceImage.fullPath)
          .extract(cropBox)
          .toFile(outputPath);

        updateCropJob(job, {
          created: job.created + 1,
          message: `Saved ${path.basename(outputPath)} from ${sourceImage.relativePath}.`,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to crop image.';
        updateCropJob(job, {
          failed: job.failed + 1,
          message,
          error: message,
        });
      }
    }

    updateCropJob(job, {
      status: 'completed',
      processed: rows.length,
      currentFile: '',
      message: `Finished cropping ${job.created} image${job.created === 1 ? '' : 's'}.`,
      finishedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to crop images.';
    updateCropJob(job, {
      status: 'failed',
      error: message,
      message,
      finishedAt: new Date().toISOString(),
    });
  }
}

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

function toRelativeRootPath(absolutePath) {
  return path.relative(rootDir, absolutePath).split(path.sep).join('/');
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

app.get('/api/images', async (req, res) => {
  try {
    const requestedDir = String(req.query.dir ?? '').trim();
    const requestedImageDir = requestedDir
      ? resolvePathWithinBase(requestedDir, rootDir)
      : imageDir;

    const stats = await fs.stat(requestedImageDir);
    if (!stats.isDirectory()) {
      res.status(400).json({ error: `Configured IMAGE_DIR is not a directory: ${requestedImageDir}` });
      return;
    }

    const images = await collectImages(requestedImageDir, requestedImageDir);

    if (requestedDir) {
      const rootRelativeDir = toRelativeRootPath(requestedImageDir) || '.';
      for (const image of images) {
        image.url = `/api/image-file?dir=${encodeURIComponent(rootRelativeDir)}&path=${encodeURIComponent(image.relativePath)}`;
      }
    }

    images.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }));

    res.json({
      folder: requestedImageDir,
      count: images.length,
      images,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to read image folder.';
    res.status(500).json({ error: message, folder: imageDir });
  }
});

app.get('/api/image-file', async (req, res) => {
  try {
    const dir = String(req.query.dir ?? '').trim();
    const filePath = String(req.query.path ?? '').trim();

    if (!dir || !filePath) {
      res.status(400).json({ error: 'Both dir and path are required.' });
      return;
    }

    const resolvedDir = resolvePathWithinBase(dir, rootDir);
    const resolvedFile = resolvePathWithinBase(filePath, resolvedDir);
    const stats = await fs.stat(resolvedFile);

    if (!stats.isFile()) {
      res.status(404).json({ error: 'Image file not found.' });
      return;
    }

    const extension = path.extname(resolvedFile).toLowerCase();
    if (!imageExtensions.has(extension)) {
      res.status(400).json({ error: 'Unsupported image extension.' });
      return;
    }

    res.sendFile(resolvedFile);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to read image file.';
    res.status(500).json({ error: message });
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

app.post('/api/crops/generate', async (req, res) => {
  try {
    const jobId = randomUUID();
    const job = {
      id: jobId,
      status: 'queued',
      sourceDir: '',
      destinationDir: '',
      csvFile: '',
      total: 0,
      processed: 0,
      created: 0,
      skipped: 0,
      failed: 0,
      currentFile: '',
      message: 'Starting crop job...',
      error: '',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      finishedAt: '',
    };

    cropJobs.set(jobId, job);

    const { sourceDir, destinationDir, csvFile, imageColumn, preferredHeaders } = req.body ?? {};

    queueMicrotask(() => {
      runCropJob(jobId, {
        sourceDir,
        destinationDir,
        csvFile,
        imageColumn,
        preferredHeaders,
      });
    });

    res.status(202).json({
      success: true,
      jobId,
      job: getCropJobSnapshot(job),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start crop job.';
    res.status(500).json({ error: message });
  }
});

app.get('/api/crops/:jobId', async (req, res) => {
  const job = cropJobs.get(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: 'Crop job not found.' });
    return;
  }

  res.json({ success: true, job: getCropJobSnapshot(job) });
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
