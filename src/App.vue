<template>
  <div class="page">
    <header class="hero">
      <div>
        <p class="eyebrow">Local Vue gallery</p>
        <h1>Tick image browser</h1>
        <p class="subtitle">
          Visualize every image from the selected folder with fast lazy loading,
          search, CSV-backed selections, and bounding boxes drawn directly on the preview.
        </p>
      </div>

      <div class="stats-card">
        <div class="stats-row">
          <span class="stat-label">Folder</span>
          <span class="stat-value">{{ folderLabel }}</span>
        </div>
        <div class="stats-row">
          <span class="stat-label">Images</span>
          <span class="stat-value">{{ filteredImages.length }} / {{ images.length }}</span>
        </div>
        <div class="stats-row">
          <span class="stat-label">Selected</span>
          <span class="stat-value">{{ selectedCount }}</span>
        </div>
        <div class="stats-row">
          <span class="stat-label">Annotated</span>
          <span class="stat-value">{{ annotatedImagesCount }}</span>
        </div>
        <div class="stats-row">
          <span class="stat-label">Bad</span>
          <span class="stat-value">{{ badImagesCount }}</span>
        </div>
      </div>
    </header>

    <section class="toolbar">
      <label class="search-box">
        <span>Search</span>
        <input v-model.trim="query" type="search" placeholder="Filter by filename" />
      </label>

      <label class="search-box">
        <span>Sort</span>
        <select v-model="sortBy">
          <option value="name">Name</option>
          <option value="recent">Recent first</option>
        </select>
      </label>

      <button class="secondary" @click="reload" :disabled="loading">
        {{ loading ? 'Loading…' : 'Reload' }}
      </button>
    </section>

    <section class="tabs" v-if="!loading && images.length">
      <button class="tab" :class="{ active: activeTab === 'matched' }" @click="activeTab = 'matched'">
        In CSV <span>({{ matchedImages.length }})</span>
      </button>
      <button class="tab" :class="{ active: activeTab === 'missing' }" @click="activeTab = 'missing'">
        Not in CSV <span>({{ missingImages.length }})</span>
      </button>
      <button class="tab" :class="{ active: activeTab === 'bad' }" @click="activeTab = 'bad'">
        Bad annotation <span>({{ badImages.length }})</span>
      </button>
      <button class="tab" :class="{ active: activeTab === 'multi' }" @click="activeTab = 'multi'">
        Multiple annotations <span>({{ multiAnnotationImages.length }})</span>
      </button>
    </section>

    <section class="csv-panel">
      <label class="search-box">
        <span>CSV file from /csv</span>
        <select v-model="selectedCsvFile" @change="loadSelectedCsvFile" :disabled="!csvFiles.length || csvLoading">
          <option value="" disabled>Select a CSV file</option>
          <option v-for="file in csvFiles" :key="file.relativePath" :value="file.relativePath">
            {{ file.relativePath }}
          </option>
        </select>
      </label>

      <label class="search-box">
        <span>Image name column</span>
        <input
          v-model.trim="csvColumnName"
          type="text"
          list="csv-columns"
          placeholder="e.g. image_name"
        />
        <datalist id="csv-columns">
          <option v-for="header in csvHeaders" :key="header" :value="header" />
        </datalist>
      </label>

      <div class="csv-actions">
        <button class="secondary" @click="applyCsvSelection" :disabled="!csvRows.length || !csvColumnName || csvLoading">
          Apply CSV selection
        </button>
        <button class="secondary" @click="clearCsvSelection" :disabled="!selectedCount">
          Clear
        </button>
        <button class="secondary" @click="openCsvViewer" :disabled="!csvRows.length || csvLoading">
          View CSV
        </button>
      </div>

      <p v-if="csvError" class="notice error csv-notice">{{ csvError }}</p>
      <p v-else-if="csvInfo" class="notice csv-notice">{{ csvInfo }}</p>
    </section>

    <section v-if="error" class="notice error">
      {{ error }}
    </section>

    <section v-else-if="loading" class="notice">Loading images…</section>

    <section v-else-if="!images.length" class="notice">
      No images were found in {{ folderLabel }}.
    </section>

    <section v-else class="gallery">
      <p v-if="!visibleImages.length" class="notice empty-state">
        No images to show in the
        {{ activeTab === 'matched' ? 'CSV matched' : activeTab === 'missing' ? 'not in CSV' : activeTab === 'bad' ? 'bad annotation' : 'multiple annotations' }} tab.
      </p>
      <button
        v-for="image in visibleImages"
        :key="image.relativePath ?? image.name"
        class="card"
        :class="{ selected: isImageSelected(image) }"
        @click="open(image)"
      >
        <img :src="image.url" :alt="image.name" loading="lazy" />
        <div class="caption">
          <span class="filename">{{ image.name }}</span>
          <span class="meta">
            {{ annotationCountForImage(image) ? `${annotationCountForImage(image)} BOX${annotationCountForImage(image) === 1 ? '' : 'ES'}` : image.extension.toUpperCase() }}
          </span>
        </div>
      </button>
    </section>

    <dialog ref="dialogRef" class="preview" @click.self="close" @keydown="handleDialogKeydown">
      <button class="preview-nav preview-nav-left" type="button" @click.stop="showPreviousImage" aria-label="Previous image">
        ‹
      </button>
      <div class="preview-content">
        <div v-if="activeImage" class="preview-stage">
          <img
            :src="activeImage.url"
            :alt="activeImage.name"
            :width="previewImageSize.width || undefined"
            :height="previewImageSize.height || undefined"
            @load="onPreviewImageLoad"
          />
          <div v-if="activeAnnotations.length" class="bbox-layer">
            <div
              v-for="(annotation, index) in activeAnnotations"
              :key="annotation.key"
              class="bbox-box"
              :class="{ 'bbox-selected': index === activeAnnotationIndex }"
              :style="annotationStyle(annotation, index)"
            >
              <span class="bbox-label">
                {{ annotation.labelName || 'bbox' }}
              </span>
            </div>
          </div>
        </div>
        <div class="preview-meta" v-if="activeImage">
          <div>
            <strong>{{ activeImage.name }}</strong>
            <p>
              <span class="image-counter">{{ currentImagePosition.current }} / {{ currentImagePosition.total }}</span> · {{ activeImage.url }} · {{ activeAnnotations.length }} box{{ activeAnnotations.length === 1 ? '' : 'es' }}
            </p>
          </div>
          <div v-if="activeAnnotations.length > 1" class="annotation-nav">
            <button class="secondary small" @click="showPreviousAnnotation" type="button">← Prev</button>
            <span class="annotation-counter">Annotation {{ annotationPosition.current }} / {{ annotationPosition.total }}</span>
            <button class="secondary small" @click="showNextAnnotation" type="button">Next →</button>
          </div>
          <div v-if="selectedAnnotation" class="annotation-info">
            <p><strong>{{ selectedAnnotation.labelName || 'Annotation' }}</strong></p>
            <p class="small">X: {{ selectedAnnotation.x }}, Y: {{ selectedAnnotation.y }}, W: {{ selectedAnnotation.width }}, H: {{ selectedAnnotation.height }}</p>
          </div>
          <div class="preview-actions">
            <button class="secondary danger" @click="deleteSelectedAnnotation" :disabled="!activeAnnotations.length || deletingAnnotation">
              {{ deletingAnnotation ? 'Deleting…' : 'Delete annotation' }}
            </button>
            <button class="secondary" :class="{ danger: isActiveImageBad }" @click="toggleBadAnnotation">
              {{ isActiveImageBad ? 'Unmark bad' : 'Mark bad annotation' }}
            </button>
            <button class="secondary" @click="close">Close</button>
          </div>
        </div>
      </div>
      <button class="preview-nav preview-nav-right" type="button" @click.stop="showNextImage" aria-label="Next image">
        ›
      </button>
    </dialog>

    <dialog ref="csvViewerDialogRef" class="csv-viewer-dialog" @click.self="closeCsvViewer">
      <div class="csv-viewer-content">
        <div class="csv-viewer-header">
          <h2>CSV Data Preview</h2>
          <button class="close-button" @click="closeCsvViewer" aria-label="Close">✕</button>
        </div>
        <div class="csv-viewer-table-wrapper" v-if="csvHeaders.length && csvRows.length">
          <table class="csv-table">
            <thead>
              <tr>
                <th v-for="header in csvHeaders" :key="header" class="csv-cell">
                  {{ header }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, rowIndex) in csvRows" :key="rowIndex">
                <td v-for="header in csvHeaders" :key="`${rowIndex}-${header}`" class="csv-cell">
                  {{ row[header] }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="notice">No CSV data to display</p>
      </div>
    </dialog>
  </div>
</template>

<script setup>
import Papa from 'papaparse';
import { computed, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useImagesStore } from './stores/images';
import { getCsvFile, getCsvFiles, deleteAnnotation } from './services/imagesApi';

const imagesStore = useImagesStore();
const { folderLabel, images, loading, error } = storeToRefs(imagesStore);
const query = ref('');
const sortBy = ref('name');
const activeImage = ref(null);
const dialogRef = ref(null);
const csvViewerDialogRef = ref(null);
const activeTab = ref('matched');
const badImageNames = ref(loadBadImageNames());
const csvFiles = ref([]);
const selectedCsvFile = ref('');
const csvLoading = ref(false);
const csvRows = ref([]);
const csvHeaders = ref([]);
const csvColumnName = ref('');
const csvError = ref('');
const csvInfo = ref('');
const selectedImageNames = ref(new Set());
const previewImageSize = ref({ width: 0, height: 0 });
const activeAnnotationIndex = ref(0);
const deletingAnnotation = ref(false);

const selectedCount = computed(() => selectedImageNames.value.size);

const badImages = computed(() => filteredImages.value.filter((image) => isImageBad(image)));

const badImagesCount = computed(() => badImageNames.value.size);

const annotationHeaders = computed(() => ({
  image: resolveHeaderName(),
  label: resolveHeaderByCandidates(['label_name', 'label', 'class', 'category']),
  x: resolveHeaderByCandidates(['bbox_x', 'x', 'xmin', 'left']),
  y: resolveHeaderByCandidates(['bbox_y', 'y', 'ymin', 'top']),
  width: resolveHeaderByCandidates(['bbox_width', 'width', 'w']),
  height: resolveHeaderByCandidates(['bbox_height', 'height', 'h']),
  imageWidth: resolveHeaderByCandidates(['image_width', 'img_width', 'source_width']),
  imageHeight: resolveHeaderByCandidates(['image_height', 'img_height', 'source_height']),
}));

const annotationIndex = computed(() => {
  const headers = annotationHeaders.value;
  if (!headers.image || !headers.x || !headers.y || !headers.width || !headers.height) {
    return new Map();
  }

  const index = new Map();

  csvRows.value.forEach((row, rowIndex) => {
    const rawImageValue = row?.[headers.image];
    const x = Number(row?.[headers.x]);
    const y = Number(row?.[headers.y]);
    const width = Number(row?.[headers.width]);
    const height = Number(row?.[headers.height]);
    const imageWidth = Number(row?.[headers.imageWidth]) || 0;
    const imageHeight = Number(row?.[headers.imageHeight]) || 0;

    if ([x, y, width, height].some((value) => !Number.isFinite(value))) {
      return;
    }

    const annotation = {
      key: `${rowIndex}-${normalizeToken(rawImageValue)}-${x}-${y}-${width}-${height}`,
      rowIndex,
      csvRowData: row,
      labelName: String(row?.[headers.label] ?? '').trim(),
      x,
      y,
      width,
      height,
      imageWidth,
      imageHeight,
    };

    for (const token of getImageTokensFromValue(rawImageValue)) {
      if (!index.has(token)) {
        index.set(token, []);
      }

      index.get(token).push(annotation);
    }
  });

  return index;
});

const annotationsByImage = computed(() => {
  const map = new Map();

  for (const image of images.value) {
    map.set(image.name, resolveAnnotationsForImage(image));
  }

  return map;
});

const activeAnnotations = computed(() => {
  if (!activeImage.value) {
    return [];
  }

  return annotationsByImage.value.get(activeImage.value.name) ?? [];
});

const annotatedImagesCount = computed(() => {
  let total = 0;

  for (const annotations of annotationsByImage.value.values()) {
    if (annotations.length) {
      total += 1;
    }
  }

  return total;
});

const filteredImages = computed(() => {
  const term = query.value.toLowerCase();
  const list = images.value.filter((image) => {
    const searchable = `${image.name} ${image.relativePath ?? ''}`.toLowerCase();
    return searchable.includes(term);
  });

  return [...list].sort((a, b) => {
    if (sortBy.value === 'recent') {
      return new Date(b.mtime) - new Date(a.mtime) || a.name.localeCompare(b.name);
    }

    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
});

const matchedImages = computed(() => filteredImages.value.filter((image) => isImageSelected(image) && !isImageBad(image)));

const missingImages = computed(() => filteredImages.value.filter((image) => !isImageSelected(image) && !isImageBad(image)));

const multiAnnotationImages = computed(() => filteredImages.value.filter((image) => annotationCountForImage(image) > 1));

const visibleImages = computed(() => {
  if (activeTab.value === 'missing') {
    return missingImages.value;
  }

  if (activeTab.value === 'bad') {
    return badImages.value;
  }

  if (activeTab.value === 'multi') {
    return multiAnnotationImages.value;
  }

  return matchedImages.value;
});

const activeImageKey = computed(() => getImageKey(activeImage.value));

const isActiveImageBad = computed(() => (activeImage.value ? isImageBad(activeImage.value) : false));

const currentImagePosition = computed(() => {
  const index = getVisibleImageIndex();
  return {
    current: index >= 0 ? index + 1 : 0,
    total: visibleImages.value.length,
  };
});

const selectedAnnotation = computed(() => {
  if (!activeAnnotations.value.length) {
    return null;
  }
  return activeAnnotations.value[activeAnnotationIndex.value] ?? null;
});

const annotationPosition = computed(() => {
  return {
    current: activeAnnotations.value.length ? activeAnnotationIndex.value + 1 : 0,
    total: activeAnnotations.value.length,
  };
});

const reload = () => imagesStore.reload();

function normalizeToken(value) {
  return String(value ?? '').trim().toLowerCase();
}

function normalizePath(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').toLowerCase();
}

function getImageKey(image) {
  if (!image) {
    return '';
  }

  return normalizeToken(image.relativePath ?? image.name);
}

function toBaseName(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').split('/').pop() ?? '';
}

function withoutExtension(value) {
  const base = String(value ?? '').trim();
  const lastDot = base.lastIndexOf('.');
  return lastDot > 0 ? base.slice(0, lastDot) : base;
}

function resolveHeaderByCandidates(candidates) {
  const normalizedHeaders = new Map(csvHeaders.value.map((header) => [normalizeToken(header), header]));

  for (const candidate of candidates) {
    const header = normalizedHeaders.get(normalizeToken(candidate));
    if (header) {
      return header;
    }
  }

  return '';
}

function getImageTokensFromValue(value) {
  const tokens = new Set();
  const candidates = [
    value,
    toBaseName(value),
    withoutExtension(value),
    withoutExtension(toBaseName(value)),
  ];

  for (const candidate of candidates) {
    const normalized = normalizeToken(candidate);
    if (normalized) {
      tokens.add(normalized);
    }
  }

  return tokens;
}

function getImageTokens(image) {
  const tokens = new Set();
  const relative = image.relativePath ?? '';
  const baseName = toBaseName(relative || image.name);

  const candidates = [
    image.name,
    withoutExtension(image.name),
    relative,
    toBaseName(relative),
    baseName,
    withoutExtension(baseName),
  ];

  for (const candidate of candidates) {
    const normalized = normalizeToken(candidate);
    if (normalized) {
      tokens.add(normalized);
    }
  }

  return tokens;
}

function resolveHeaderName() {
  const requested = normalizeToken(csvColumnName.value);
  if (!requested) {
    return '';
  }

  return csvHeaders.value.find((header) => normalizeToken(header) === requested) ?? '';
}

function resolveAnnotationsForImage(image) {
  const annotations = [];
  const seen = new Set();

  for (const token of getImageTokens(image)) {
    const matches = annotationIndex.value.get(token);
    if (!matches?.length) {
      continue;
    }

    for (const annotation of matches) {
      if (seen.has(annotation.key)) {
        continue;
      }

      seen.add(annotation.key);
      annotations.push(annotation);
    }
  }

  return annotations;
}

function loadBadImageNames() {
  try {
    const raw = window.localStorage.getItem('tick-bad-images');
    if (!raw) {
      return new Set();
    }

    const parsed = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.map((value) => normalizeToken(value)).filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

function saveBadImageNames() {
  try {
    window.localStorage.setItem('tick-bad-images', JSON.stringify([...badImageNames.value]));
  } catch {
    // Ignore storage errors.
  }
}

function isImageBad(image) {
  return badImageNames.value.has(getImageKey(image));
}

function annotationCountForImage(image) {
  return annotationsByImage.value.get(image.name)?.length ?? 0;
}

function annotationStyle(annotation, index) {
  const width = annotation.imageWidth || previewImageSize.value.width || 1;
  const height = annotation.imageHeight || previewImageSize.value.height || 1;
  const palette = ['#60a5fa', '#f59e0b', '#22c55e', '#f43f5e', '#a78bfa', '#14b8a6'];

  return {
    left: `${(annotation.x / width) * 100}%`,
    top: `${(annotation.y / height) * 100}%`,
    width: `${(annotation.width / width) * 100}%`,
    height: `${(annotation.height / height) * 100}%`,
    '--bbox-accent': palette[index % palette.length],
  };
}

function onPreviewImageLoad(event) {
  previewImageSize.value = {
    width: event.target.naturalWidth || 0,
    height: event.target.naturalHeight || 0,
  };
}

function applyCsvSelection() {
  csvError.value = '';

  if (!csvRows.value.length) {
    selectedImageNames.value = new Set();
    csvInfo.value = 'Select a CSV file first.';
    return;
  }

  const headerName = resolveHeaderName();
  if (!headerName) {
    selectedImageNames.value = new Set();
    csvInfo.value = '';
    csvError.value = `Column "${csvColumnName.value}" was not found in the selected CSV file.`;
    return;
  }

  const index = new Map();
  for (const image of images.value) {
    for (const token of getImageTokens(image)) {
      if (!index.has(token)) {
        index.set(token, new Set());
      }
      index.get(token).add(image.name);
    }
  }

  const selected = new Set();

  for (const row of csvRows.value) {
    const rawValue = row?.[headerName];
    const candidates = [
      rawValue,
      toBaseName(rawValue),
      withoutExtension(rawValue),
      withoutExtension(toBaseName(rawValue)),
    ];

    for (const candidate of candidates) {
      const token = normalizeToken(candidate);
      if (!token || !index.has(token)) {
        continue;
      }

      for (const imageName of index.get(token)) {
        selected.add(imageName);
      }
    }
  }

  selectedImageNames.value = selected;
  csvInfo.value = `Selected ${selected.size} image${selected.size === 1 ? '' : 's'} using column "${headerName}".`;
}

function clearCsvSelection() {
  selectedImageNames.value = new Set();
  csvError.value = '';
  csvInfo.value = selectedCsvFile.value ? `Selection cleared for ${selectedCsvFile.value}.` : 'Selection cleared.';
}

function isImageSelected(image) {
  return selectedImageNames.value.has(image.name);
}

function getVisibleImageIndex() {
  if (!activeImage.value) {
    return -1;
  }

  return visibleImages.value.findIndex((image) => getImageKey(image) === activeImageKey.value);
}

function showNextImage() {
  if (!visibleImages.value.length) {
    return;
  }

  const currentIndex = getVisibleImageIndex();
  const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % visibleImages.value.length;
  open(visibleImages.value[nextIndex]);
}

function showPreviousImage() {
  if (!visibleImages.value.length) {
    return;
  }

  const currentIndex = getVisibleImageIndex();
  const previousIndex = currentIndex < 0
    ? visibleImages.value.length - 1
    : (currentIndex - 1 + visibleImages.value.length) % visibleImages.value.length;
  open(visibleImages.value[previousIndex]);
}

function handleDialogKeydown(event) {
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    showNextImage();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    showPreviousImage();
  }
}

function showNextAnnotation() {
  if (!activeAnnotations.value.length) {
    return;
  }
  activeAnnotationIndex.value = (activeAnnotationIndex.value + 1) % activeAnnotations.value.length;
}

function showPreviousAnnotation() {
  if (!activeAnnotations.value.length) {
    return;
  }
  activeAnnotationIndex.value = (activeAnnotationIndex.value - 1 + activeAnnotations.value.length) % activeAnnotations.value.length;
}

async function deleteSelectedAnnotation() {
  if (!selectedAnnotation.value || !selectedCsvFile.value) {
    return;
  }

  if (!confirm('Are you sure you want to delete this annotation?')) {
    return;
  }

  deletingAnnotation.value = true;

  try {
    const imagesBeforeDelete = [...visibleImages.value];
    const currentIndex = getVisibleImageIndex();
    const nextImageBeforeDelete = currentIndex >= 0 && imagesBeforeDelete.length
      ? imagesBeforeDelete[(currentIndex + 1) % imagesBeforeDelete.length]
      : null;
    const nextImageKey = getImageKey(nextImageBeforeDelete);

    const annotation = selectedAnnotation.value;
    
    if (!annotation.csvRowData) {
      csvError.value = 'Could not find the corresponding CSV row for this annotation.';
      return;
    }

    const result = await deleteAnnotation(selectedCsvFile.value, annotation.csvRowData);

    if (result.success) {
      csvInfo.value = `${result.message} Reloading CSV...`;
      // Reload the CSV file
      await loadSelectedCsvFile();

      if (nextImageKey) {
        const nextImage = visibleImages.value.find((image) => getImageKey(image) === nextImageKey);
        if (nextImage) {
          open(nextImage);
        } else if (visibleImages.value.length) {
          open(visibleImages.value[0]);
        } else {
          close();
        }
      } else if (visibleImages.value.length) {
        open(visibleImages.value[0]);
      } else {
        close();
      }
      
      // Reset annotation index
      activeAnnotationIndex.value = 0;
      
      csvInfo.value = `Annotation deleted successfully!`;
    } else {
      csvError.value = result.error || 'Failed to delete annotation.';
    }
  } catch (error) {
    csvError.value = error instanceof Error ? error.message : 'Failed to delete annotation.';
  } finally {
    deletingAnnotation.value = false;
  }
}

function toggleBadAnnotation() {
  if (!activeImage.value) {
    return;
  }

  const key = getImageKey(activeImage.value);
  if (!key) {
    return;
  }

  const next = new Set(badImageNames.value);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }

  badImageNames.value = next;
}

function parseCsvContent(content, sourceLabel, preferredColumn = '') {
  const parsed = Papa.parse(content ?? '', {
    header: true,
    skipEmptyLines: true,
  });

  const parseErrors = parsed.errors?.filter((error) => error.code !== 'UndetectableDelimiter') ?? [];
  if (parseErrors.length) {
    csvRows.value = [];
    csvHeaders.value = [];
    csvColumnName.value = '';
    csvError.value = parseErrors[0].message || 'Failed to parse CSV file.';
    csvInfo.value = '';
    selectedImageNames.value = new Set();
    return;
  }

  csvRows.value = Array.isArray(parsed.data) ? parsed.data : [];
  csvHeaders.value = (parsed.meta?.fields ?? []).filter(Boolean);

  if (!csvRows.value.length || !csvHeaders.value.length) {
    csvError.value = 'CSV is empty or does not include a header row.';
    csvInfo.value = '';
    selectedImageNames.value = new Set();
    return;
  }

  const configuredColumn = preferredColumn || csvColumnName.value;
  const hasConfiguredColumn = csvHeaders.value.some((header) => normalizeToken(header) === normalizeToken(configuredColumn));

  if (hasConfiguredColumn) {
    csvColumnName.value = csvHeaders.value.find((header) => normalizeToken(header) === normalizeToken(configuredColumn)) ?? csvHeaders.value[0];
  } else {
    csvColumnName.value = csvHeaders.value[0];
  }

  csvError.value = '';
  csvInfo.value = `Loaded ${sourceLabel} with ${csvRows.value.length} row${csvRows.value.length === 1 ? '' : 's'}.`;
  applyCsvSelection();
}

function pickDefaultCsvFile(files, defaultFile) {
  const byPath = files.find((file) => normalizePath(file.relativePath) === normalizePath(defaultFile));
  if (byPath) {
    return byPath.relativePath;
  }

  const byName = files.find((file) => normalizePath(file.name) === normalizePath(defaultFile));
  if (byName) {
    return byName.relativePath;
  }

  return files[0]?.relativePath ?? '';
}

async function loadCsvFiles() {
  csvLoading.value = true;
  csvError.value = '';

  try {
    const data = await getCsvFiles();
    csvFiles.value = Array.isArray(data.files) ? data.files : [];

    if (!csvFiles.value.length) {
      csvRows.value = [];
      csvHeaders.value = [];
      csvColumnName.value = '';
      csvInfo.value = '';
      selectedImageNames.value = new Set();
      csvError.value = 'No CSV files were found in the /csv folder.';
      selectedCsvFile.value = '';
      return;
    }

    selectedCsvFile.value = pickDefaultCsvFile(csvFiles.value, data.defaultFile ?? '');
    await loadSelectedCsvFile();
  } catch (error) {
    csvFiles.value = [];
    csvRows.value = [];
    csvHeaders.value = [];
    csvColumnName.value = '';
    csvInfo.value = '';
    selectedImageNames.value = new Set();
    csvError.value = error instanceof Error ? error.message : 'Failed to load CSV files.';
  } finally {
    csvLoading.value = false;
  }
}

async function loadSelectedCsvFile() {
  const requestedFile = selectedCsvFile.value;
  if (!requestedFile) {
    return;
  }

  csvLoading.value = true;
  csvError.value = '';

  try {
    const data = await getCsvFile(requestedFile);
    selectedCsvFile.value = data.relativePath || requestedFile;
    csvColumnName.value = data.column || csvColumnName.value || 'image_name';
    parseCsvContent(data.content ?? '', data.relativePath || requestedFile, data.column || '');
  } catch (error) {
    csvRows.value = [];
    csvHeaders.value = [];
    csvColumnName.value = '';
    csvInfo.value = '';
    selectedImageNames.value = new Set();
    csvError.value = error instanceof Error ? error.message : 'Failed to load the selected CSV file.';
  } finally {
    csvLoading.value = false;
  }
}

function open(image) {
  activeImage.value = image;
  previewImageSize.value = { width: 0, height: 0 };
  activeAnnotationIndex.value = 0;

  if (!dialogRef.value?.open) {
    dialogRef.value?.showModal();
  }
}

function openCsvViewer() {
  csvViewerDialogRef.value?.showModal();
}

function closeCsvViewer() {
  csvViewerDialogRef.value?.close();
}

function close() {
  activeImage.value = null;
  previewImageSize.value = { width: 0, height: 0 };

  if (dialogRef.value?.open) {
    dialogRef.value?.close();
  }
}

onMounted(() => {
  imagesStore.reload();
  loadCsvFiles();
});

watch(images, () => {
  if (csvRows.value.length && csvColumnName.value) {
    applyCsvSelection();
  }
});

watch(badImageNames, saveBadImageNames);
</script>
