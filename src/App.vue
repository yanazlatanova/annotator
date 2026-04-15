<template>
  <div class="page">
    <header class="hero">
      <div>
        <p class="eyebrow">Local Vue gallery</p>
        <h1>Tick image browser</h1>
        <p class="subtitle">
          Visualize every image from the selected folder with fast lazy loading,
          search, and a simple full-screen preview.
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
        No images to show in the {{ activeTab === 'matched' ? 'CSV matched' : 'not in CSV' }} tab.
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
          <span class="meta">{{ isImageSelected(image) ? 'SELECTED' : image.extension.toUpperCase() }}</span>
        </div>
      </button>
    </section>

    <dialog ref="dialogRef" class="preview" @click.self="close">
      <img v-if="activeImage" :src="activeImage.url" :alt="activeImage.name" />
      <div class="preview-meta" v-if="activeImage">
        <div>
          <strong>{{ activeImage.name }}</strong>
          <p>{{ activeImage.url }}</p>
        </div>
        <button class="secondary" @click="close">Close</button>
      </div>
    </dialog>
  </div>
</template>

<script setup>
import Papa from 'papaparse';
import { computed, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useImagesStore } from './stores/images';
import { getCsvFile, getCsvFiles } from './services/imagesApi';

const imagesStore = useImagesStore();
const { folderLabel, images, loading, error } = storeToRefs(imagesStore);
const query = ref('');
const sortBy = ref('name');
const activeImage = ref(null);
const dialogRef = ref(null);
const activeTab = ref('matched');
const csvFiles = ref([]);
const selectedCsvFile = ref('');
const csvLoading = ref(false);
const csvRows = ref([]);
const csvHeaders = ref([]);
const csvColumnName = ref('');
const csvError = ref('');
const csvInfo = ref('');
const selectedImageNames = ref(new Set());

const selectedCount = computed(() => selectedImageNames.value.size);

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

const matchedImages = computed(() => filteredImages.value.filter((image) => isImageSelected(image)));

const missingImages = computed(() => filteredImages.value.filter((image) => !isImageSelected(image)));

const visibleImages = computed(() => (activeTab.value === 'missing' ? missingImages.value : matchedImages.value));

const reload = () => imagesStore.reload();

function normalizeToken(value) {
  return String(value ?? '').trim().toLowerCase();
}

function normalizePath(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').toLowerCase();
}

function toBaseName(value) {
  return String(value ?? '').trim().replaceAll('\\', '/').split('/').pop() ?? '';
}

function withoutExtension(value) {
  const base = String(value ?? '').trim();
  const lastDot = base.lastIndexOf('.');
  return lastDot > 0 ? base.slice(0, lastDot) : base;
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
  dialogRef.value?.showModal();
}

function close() {
  activeImage.value = null;
  dialogRef.value?.close();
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
</script>
