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

    <section class="workspace-tabs">
      <button
        class="workspace-tab"
        :class="{ active: activePage === 'browser' }"
        @click="activePage = 'browser'"
      >
        Browse & annotate
      </button>
      <button
        class="workspace-tab"
        :class="{ active: activePage === 'crop' }"
        @click="activePage = 'crop'"
      >
        Crop annotations to files
      </button>
      <button
        class="workspace-tab"
        :class="{ active: activePage === 'cropped' }"
        @click="activePage = 'cropped'"
      >
        View cropped images
      </button>
    </section>

    <section class="tabs" v-if="activePage === 'browser' && !loading && images.length">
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

    <section class="csv-panel" v-if="activePage === 'browser'">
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

    <section class="crop-panel" v-if="activePage === 'crop'">
      <div class="crop-panel-header">
        <div>
          <p class="eyebrow">Batch crop</p>
          <h2>Crop annotations into files</h2>
          <p class="panel-copy">
            Choose a source folder, a CSV file, and a destination folder. The server will crop every row and show live progress.
          </p>
        </div>
      </div>

      <div class="crop-grid">
        <label class="search-box">
          <span>Source folder</span>
          <input v-model.trim="cropSourceDir" type="text" placeholder="data/data_webapp_subsample/with_doublication/images" />
        </label>

        <label class="search-box">
          <span>CSV file</span>
          <select v-model="cropCsvFile" :disabled="!csvFiles.length || csvLoading">
            <option value="" disabled>Select a CSV file</option>
            <option v-for="file in csvFiles" :key="`crop-${file.relativePath}`" :value="file.relativePath">
              {{ file.relativePath }}
            </option>
          </select>
        </label>

        <label class="search-box">
          <span>Destination folder</span>
          <input v-model.trim="cropDestinationDir" type="text" placeholder="data/cropped" />
        </label>

        <label class="search-box">
          <span>Image column</span>
          <input
            v-model.trim="cropImageColumn"
            type="text"
            list="crop-columns"
            placeholder="e.g. image_name"
          />
          <datalist id="crop-columns">
            <option v-for="header in csvHeaders" :key="`crop-${header}`" :value="header" />
          </datalist>
        </label>
      </div>

      <div class="crop-actions">
        <button class="secondary" @click="startCropJob" :disabled="cropRunning || !cropCsvFile || !cropSourceDir || !cropDestinationDir">
          {{ cropRunning ? 'Cropping…' : 'Crop all' }}
        </button>
        <button class="secondary" @click="refreshCropJob" :disabled="!cropJobId || cropRunning">
          Refresh status
        </button>
      </div>

      <div v-if="cropJobId || cropRunning || cropStatusMessage || cropError" class="crop-status">
        <div class="crop-status-row">
          <strong>{{ cropStatusLabel }}</strong>
          <span>{{ cropProgress.processed }} / {{ cropProgress.total || cropProgress.processed }} rows</span>
        </div>
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" :style="{ width: `${cropProgress.percent}%` }"></div>
        </div>
        <div class="crop-status-row compact">
          <span>Created: {{ cropProgress.created }}</span>
          <span>Skipped: {{ cropProgress.skipped }}</span>
          <span>Failed: {{ cropProgress.failed }}</span>
        </div>
        <p v-if="cropError" class="notice error crop-notice">{{ cropError }}</p>
        <p v-else class="notice crop-notice">{{ cropStatusMessageText }}</p>
      </div>
    </section>

    <section class="crop-panel" v-if="activePage === 'cropped'">
      <div class="crop-panel-header">
        <div>
          <p class="eyebrow">Cropped gallery</p>
          <h2>Review cropped images by label</h2>
          <p class="panel-copy">
            Enter the cropped folder path, then browse separate tabs for tick and insect annotations using the active CSV.
          </p>
        </div>
      </div>

      <div class="crop-grid cropped-grid">
        <label class="search-box">
          <span>Cropped images folder</span>
          <input v-model.trim="croppedFolderPath" type="text" placeholder="data/cropped" />
        </label>
      </div>

      <div class="crop-actions">
        <button class="secondary" @click="loadCroppedImages" :disabled="croppedLoading || !croppedFolderPath">
          {{ croppedLoading ? 'Loading…' : 'Load cropped images' }}
        </button>
      </div>

      <p v-if="croppedError" class="notice error crop-notice">{{ croppedError }}</p>
      <p v-else class="notice crop-notice">
        Showing {{ croppedVisibleImages.length }} / {{ croppedImages.length }} image{{ croppedImages.length === 1 ? '' : 's' }} from {{ croppedFolderPath }}.
      </p>

      <section class="tabs" v-if="croppedImages.length">
        <button class="tab" :class="{ active: croppedTab === 'tick' }" @click="croppedTab = 'tick'">
          Tick <span>({{ croppedTickImages.length }})</span>
        </button>
        <button class="tab" :class="{ active: croppedTab === 'insect' }" @click="croppedTab = 'insect'">
          Insect <span>({{ croppedInsectImages.length }})</span>
        </button>
      </section>
    </section>

    <section v-if="activePage === 'browser' && error" class="notice error">
      {{ error }}
    </section>

    <section v-else-if="activePage === 'browser' && loading" class="notice">Loading images…</section>

    <section v-else-if="activePage === 'browser' && !images.length" class="notice">
      No images were found in {{ folderLabel }}.
    </section>

    <section v-else-if="activePage === 'browser'" class="gallery">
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

    <section v-else-if="activePage === 'cropped'" class="gallery">
      <p v-if="!croppedVisibleImages.length" class="notice empty-state">
        No cropped images were matched for the {{ croppedTab }} tab.
      </p>
      <button
        v-for="image in croppedVisibleImages"
        :key="`cropped-${image.relativePath ?? image.name}`"
        class="card"
        @click="open(image)"
      >
        <img :src="image.url" :alt="image.name" loading="lazy" />
        <div class="caption">
          <span class="filename">{{ image.name }}</span>
          <span class="meta">{{ croppedTab.toUpperCase() }}</span>
        </div>
      </button>
    </section>

    <dialog ref="dialogRef" class="preview" @click.self="close" @keydown="handleDialogKeydown">
      <button class="preview-nav preview-nav-left" type="button" @click.stop="showPreviousImage" aria-label="Previous image">
        ‹
      </button>
      <div class="preview-content">
        <div v-if="activeImage" ref="previewStageRef" class="preview-stage">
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
          <div v-if="annotationEditorOpen" class="bbox-layer">
            <div class="bbox-box bbox-draft" :style="annotationDraftStyle">
              <span class="bbox-label">
                {{ annotationDraft.labelName || (annotationEditorMode === 'create' ? 'new' : 'editing') }}
              </span>
            </div>
          </div>
          <div
            v-if="annotationEditorOpen"
            class="draw-layer"
            @pointerdown="startDraw"
            @pointermove="moveDraw"
            @pointerup="endDraw"
            @pointercancel="endDraw"
            @pointerleave="endDraw"
          >
            <span class="draw-hint">Drag to draw or adjust the box</span>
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
          <div v-if="canEditAnnotations" class="annotation-editor">
            <div class="editor-actions">
              <button class="secondary small" type="button" @click="beginEditAnnotation" :disabled="!selectedAnnotation || annotationEditorOpen">
                Edit selected
              </button>
              <button class="secondary small" type="button" @click="beginCreateAnnotation" :disabled="annotationEditorOpen">
                Draw new
              </button>
            </div>
            <div v-if="annotationEditorOpen" class="editor-grid">
              <label>
                <span>Label</span>
                <input v-model="annotationDraft.labelName" type="text" placeholder="label" />
              </label>
              <label>
                <span>X</span>
                <input v-model.number="annotationDraft.x" type="number" step="0.1" min="0" />
              </label>
              <label>
                <span>Y</span>
                <input v-model.number="annotationDraft.y" type="number" step="0.1" min="0" />
              </label>
              <label>
                <span>W</span>
                <input v-model.number="annotationDraft.width" type="number" step="0.1" min="0" />
              </label>
              <label>
                <span>H</span>
                <input v-model.number="annotationDraft.height" type="number" step="0.1" min="0" />
              </label>
            </div>
            <div v-if="annotationEditorOpen" class="editor-footer">
              <button class="secondary" type="button" @click="saveDraftAnnotation" :disabled="savingAnnotation || !selectedCsvFile">
                {{ savingAnnotation ? 'Saving…' : 'Save annotation' }}
              </button>
              <button class="secondary" type="button" @click="cancelAnnotationEditor" :disabled="savingAnnotation">
                Cancel
              </button>
            </div>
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
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useImagesStore } from './stores/images';
import { getImages, getCsvFile, getCsvFiles, deleteAnnotation, saveAnnotation, startCropJob as apiStartCropJob, getCropJob } from './services/imagesApi';

const imagesStore = useImagesStore();
const { folderLabel, images, loading, error } = storeToRefs(imagesStore);
const query = ref('');
const sortBy = ref('name');
const activePage = ref('browser');
const activeImage = ref(null);
const dialogRef = ref(null);
const csvViewerDialogRef = ref(null);
const activeTab = ref('matched');
const badImageNames = ref(loadBadImageNames());
const csvFiles = ref([]);
const selectedCsvFile = ref('');
const cropSourceDir = ref(folderLabel.value);
const cropCsvFile = ref('');
const cropDestinationDir = ref('data/cropped');
const cropImageColumn = ref('image_name');
const croppedFolderPath = ref('data/cropped');
const croppedImages = ref([]);
const croppedLoading = ref(false);
const croppedError = ref('');
const croppedTab = ref('tick');
const cropJobId = ref('');
const cropJobStatus = ref('idle');
const cropStatusMessage = ref('');
const cropError = ref('');
const cropProgressState = ref({
  total: 0,
  processed: 0,
  created: 0,
  skipped: 0,
  failed: 0,
});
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
const savingAnnotation = ref(false);
const previewStageRef = ref(null);
const annotationEditorOpen = ref(false);
const annotationEditorMode = ref('update');
const annotationDraft = ref(createAnnotationDraft());
const annotationEditTargetRow = ref(null);
const drawingState = ref({
  active: false,
  startX: 0,
  startY: 0,
});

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

  return resolveAnnotationsForImage(activeImage.value);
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

const activeGalleryImages = computed(() => {
  return activePage.value === 'cropped' ? croppedVisibleImages.value : visibleImages.value;
});

const activeImageKey = computed(() => getImageKey(activeImage.value));

const isActiveImageBad = computed(() => (activeImage.value ? isImageBad(activeImage.value) : false));

const currentImagePosition = computed(() => {
  const index = getVisibleImageIndex();
  return {
    current: index >= 0 ? index + 1 : 0,
    total: activeGalleryImages.value.length,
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

const canEditAnnotations = computed(() => activePage.value === 'browser' && (activeTab.value === 'bad' || isActiveImageBad.value));

const annotationDraftStyle = computed(() => {
  return annotationStyle(
    {
      ...annotationDraft.value,
      imageWidth: previewImageSize.value.width,
      imageHeight: previewImageSize.value.height,
    },
    0,
    '#f97316',
  );
});

const cropRunning = computed(() => cropJobStatus.value === 'queued' || cropJobStatus.value === 'running');

const cropProgress = computed(() => {
  const total = Number(cropProgressState.value.total) || 0;
  const processed = Number(cropProgressState.value.processed) || 0;
  const created = Number(cropProgressState.value.created) || 0;
  const skipped = Number(cropProgressState.value.skipped) || 0;
  const failed = Number(cropProgressState.value.failed) || 0;
  const percent = total > 0
    ? Math.min(100, Math.round((processed / total) * 100))
    : (cropJobStatus.value === 'completed' ? 100 : 0);

  return {
    total,
    processed,
    created,
    skipped,
    failed,
    percent,
  };
});

const cropStatusLabel = computed(() => {
  if (cropJobStatus.value === 'running' || cropJobStatus.value === 'queued') {
    return 'Cropping in progress';
  }

  if (cropJobStatus.value === 'completed') {
    return 'Crop job complete';
  }

  if (cropJobStatus.value === 'failed') {
    return 'Crop job failed';
  }

  return 'Crop job idle';
});

const cropStatusMessageText = computed(() => {
  if (cropError.value) {
    return cropError.value;
  }

  return cropStatusMessage.value || 'Ready to crop the selected CSV rows.';
});

const croppedLabelMap = computed(() => {
  const imageHeader = annotationHeaders.value.image;
  const labelHeader = annotationHeaders.value.label;
  if (!imageHeader || !labelHeader) {
    return new Map();
  }

  const map = new Map();

  for (const row of csvRows.value) {
    const label = String(row?.[labelHeader] ?? '').trim().toLowerCase();
    if (!label) {
      continue;
    }

    const matchesTick = label.includes('tick');
    const matchesInsect = label.includes('insect');
    if (!matchesTick && !matchesInsect) {
      continue;
    }

    for (const token of getImageTokensFromValue(row?.[imageHeader])) {
      if (!map.has(token)) {
        map.set(token, { tick: false, insect: false });
      }

      const next = map.get(token);
      if (matchesTick) {
        next.tick = true;
      }
      if (matchesInsect) {
        next.insect = true;
      }
    }
  }

  return map;
});

const croppedTickImages = computed(() => {
  return croppedImages.value.filter((image) => {
    for (const token of getImageTokens(image)) {
      if (croppedLabelMap.value.get(token)?.tick) {
        return true;
      }
    }
    return false;
  });
});

const croppedInsectImages = computed(() => {
  return croppedImages.value.filter((image) => {
    for (const token of getImageTokens(image)) {
      if (croppedLabelMap.value.get(token)?.insect) {
        return true;
      }
    }
    return false;
  });
});

const croppedVisibleImages = computed(() => {
  return croppedTab.value === 'insect' ? croppedInsectImages.value : croppedTickImages.value;
});

const reload = () => imagesStore.reload();

let cropPollTimer = null;

function stopCropPolling() {
  if (cropPollTimer) {
    clearInterval(cropPollTimer);
    cropPollTimer = null;
  }
}

function applyCropJob(job) {
  if (!job) {
    return;
  }

  cropJobId.value = job.id || cropJobId.value;
  cropJobStatus.value = job.status || 'idle';
  cropStatusMessage.value = job.message || '';
  cropError.value = job.status === 'failed' ? (job.error || job.message || 'Crop job failed.') : '';
  cropProgressState.value = {
    total: Number(job.total) || 0,
    processed: Number(job.processed) || 0,
    created: Number(job.created) || 0,
    skipped: Number(job.skipped) || 0,
    failed: Number(job.failed) || 0,
  };
}

async function refreshCropJob() {
  if (!cropJobId.value) {
    return;
  }

  try {
    const data = await getCropJob(cropJobId.value);
    applyCropJob(data.job);

    if (!cropRunning.value) {
      stopCropPolling();
    }
  } catch (error) {
    cropError.value = error instanceof Error ? error.message : 'Failed to load crop job status.';
    stopCropPolling();
  }
}

function startCropPolling() {
  stopCropPolling();
  cropPollTimer = window.setInterval(() => {
    void refreshCropJob();
  }, 1000);
}

async function startCropJob() {
  cropError.value = '';
  cropStatusMessage.value = '';

  if (!cropCsvFile.value) {
    cropError.value = 'Select a CSV file before cropping.';
    return;
  }

  if (!cropSourceDir.value.trim()) {
    cropError.value = 'Select a source folder before cropping.';
    return;
  }

  if (!cropDestinationDir.value.trim()) {
    cropError.value = 'Select a destination folder before cropping.';
    return;
  }

  stopCropPolling();

  try {
    const data = await apiStartCropJob({
      sourceDir: cropSourceDir.value.trim(),
      destinationDir: cropDestinationDir.value.trim(),
      csvFile: cropCsvFile.value,
      imageColumn: cropImageColumn.value.trim(),
    });

    applyCropJob(data.job);
    cropStatusMessage.value = data.job?.message || 'Crop job started.';

    if (cropRunning.value) {
      startCropPolling();
      await refreshCropJob();
    }
  } catch (error) {
    cropError.value = error instanceof Error ? error.message : 'Failed to start crop job.';
    cropJobStatus.value = 'failed';
  }
}

async function loadCroppedImages() {
  croppedError.value = '';
  const folderPath = croppedFolderPath.value.trim();

  if (!folderPath) {
    croppedImages.value = [];
    croppedError.value = 'Enter a folder path to load cropped images.';
    return;
  }

  croppedLoading.value = true;

  try {
    const data = await getImages(folderPath);
    croppedImages.value = Array.isArray(data.images) ? data.images : [];
  } catch (error) {
    croppedImages.value = [];
    croppedError.value = error instanceof Error ? error.message : 'Failed to load cropped images.';
  } finally {
    croppedLoading.value = false;
  }
}

function createAnnotationDraft(source = {}) {
  return {
    labelName: String(source.labelName ?? '').trim(),
    x: Number(source.x ?? 0),
    y: Number(source.y ?? 0),
    width: Number(source.width ?? 0),
    height: Number(source.height ?? 0),
  };
}

function asFiniteNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) {
    return min;
  }

  if (value < min) {
    return min;
  }

  if (value > max) {
    return max;
  }

  return value;
}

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
  return annotationsByImage.value.get(image.name)?.length ?? resolveAnnotationsForImage(image).length;
}

function annotationStyle(annotation, index, accent = '') {
  const width = annotation.imageWidth || previewImageSize.value.width || 1;
  const height = annotation.imageHeight || previewImageSize.value.height || 1;
  const palette = ['#60a5fa', '#f59e0b', '#22c55e', '#f43f5e', '#a78bfa', '#14b8a6'];

  return {
    left: `${(annotation.x / width) * 100}%`,
    top: `${(annotation.y / height) * 100}%`,
    width: `${(annotation.width / width) * 100}%`,
    height: `${(annotation.height / height) * 100}%`,
    '--bbox-accent': accent || palette[index % palette.length],
  };
}

function onPreviewImageLoad(event) {
  previewImageSize.value = {
    width: event.target.naturalWidth || 0,
    height: event.target.naturalHeight || 0,
  };
}

function beginEditAnnotation() {
  if (!selectedAnnotation.value) {
    return;
  }

  annotationEditorMode.value = 'update';
  annotationDraft.value = createAnnotationDraft(selectedAnnotation.value);
  annotationEditTargetRow.value = selectedAnnotation.value.csvRowData ?? null;
  annotationEditorOpen.value = true;
  csvError.value = '';
}

function beginCreateAnnotation() {
  const imageWidth = previewImageSize.value.width || 0;
  const imageHeight = previewImageSize.value.height || 0;
  const defaultWidth = imageWidth ? Math.max(10, Math.round(imageWidth * 0.15)) : 50;
  const defaultHeight = imageHeight ? Math.max(10, Math.round(imageHeight * 0.15)) : 50;

  annotationEditorMode.value = 'create';
  annotationDraft.value = createAnnotationDraft({
    labelName: selectedAnnotation.value?.labelName ?? '',
    x: imageWidth ? Math.round(imageWidth * 0.4) : 0,
    y: imageHeight ? Math.round(imageHeight * 0.4) : 0,
    width: defaultWidth,
    height: defaultHeight,
  });
  annotationEditTargetRow.value = null;
  annotationEditorOpen.value = true;
  csvError.value = '';
}

function cancelAnnotationEditor() {
  annotationEditorOpen.value = false;
  annotationEditorMode.value = 'update';
  annotationEditTargetRow.value = null;
  drawingState.value.active = false;
}

function getPointInImage(event) {
  const stage = previewStageRef.value;
  if (!stage) {
    return null;
  }

  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return null;
  }

  const x = clamp(event.clientX - rect.left, 0, rect.width);
  const y = clamp(event.clientY - rect.top, 0, rect.height);
  const imageWidth = previewImageSize.value.width || rect.width;
  const imageHeight = previewImageSize.value.height || rect.height;

  return {
    x: (x / rect.width) * imageWidth,
    y: (y / rect.height) * imageHeight,
  };
}

function updateDraftFromPoints(start, end) {
  const imageWidth = previewImageSize.value.width || 0;
  const imageHeight = previewImageSize.value.height || 0;
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const right = Math.max(start.x, end.x);
  const bottom = Math.max(start.y, end.y);

  annotationDraft.value = {
    ...annotationDraft.value,
    x: clamp(Math.round(left), 0, imageWidth || Number.MAX_SAFE_INTEGER),
    y: clamp(Math.round(top), 0, imageHeight || Number.MAX_SAFE_INTEGER),
    width: Math.max(1, Math.round(right - left)),
    height: Math.max(1, Math.round(bottom - top)),
  };
}

function startDraw(event) {
  if (!annotationEditorOpen.value) {
    return;
  }

  const point = getPointInImage(event);
  if (!point) {
    return;
  }

  drawingState.value = {
    active: true,
    startX: point.x,
    startY: point.y,
  };

  updateDraftFromPoints(point, point);
}

function moveDraw(event) {
  if (!drawingState.value.active || !annotationEditorOpen.value) {
    return;
  }

  const point = getPointInImage(event);
  if (!point) {
    return;
  }

  updateDraftFromPoints(
    { x: drawingState.value.startX, y: drawingState.value.startY },
    point,
  );
}

function endDraw(event) {
  if (!drawingState.value.active) {
    return;
  }

  const point = getPointInImage(event);
  if (point) {
    updateDraftFromPoints(
      { x: drawingState.value.startX, y: drawingState.value.startY },
      point,
    );
  }

  drawingState.value.active = false;
}

function rowsMatch(left, right) {
  if (!left || !right) {
    return false;
  }

  const keys = csvHeaders.value.length ? csvHeaders.value : Object.keys({ ...left, ...right });
  for (const key of keys) {
    if (String(left[key] ?? '') !== String(right[key] ?? '')) {
      return false;
    }
  }

  return true;
}

async function saveDraftAnnotation() {
  if (!activeImage.value || !selectedCsvFile.value) {
    csvError.value = 'Select a CSV file before saving an annotation.';
    return;
  }

  const x = asFiniteNumber(annotationDraft.value.x, 0);
  const y = asFiniteNumber(annotationDraft.value.y, 0);
  const width = asFiniteNumber(annotationDraft.value.width, 0);
  const height = asFiniteNumber(annotationDraft.value.height, 0);

  if (width <= 0 || height <= 0) {
    csvError.value = 'Width and height must be greater than 0.';
    return;
  }

  if (annotationEditorMode.value === 'update' && !annotationEditTargetRow.value) {
    csvError.value = 'Could not find the original annotation row to update.';
    return;
  }

  savingAnnotation.value = true;
  csvError.value = '';

  try {
    const result = await saveAnnotation({
      csvFile: selectedCsvFile.value,
      mode: annotationEditorMode.value,
      targetRowData: annotationEditorMode.value === 'update' ? annotationEditTargetRow.value : null,
      annotation: {
        labelName: String(annotationDraft.value.labelName ?? '').trim(),
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
      },
      imageName: activeImage.value.name,
      imageRelativePath: activeImage.value.relativePath ?? activeImage.value.name,
      imageWidth: previewImageSize.value.width || 0,
      imageHeight: previewImageSize.value.height || 0,
      preferredHeaders: annotationHeaders.value,
      imageColumn: resolveHeaderName(),
    });

    await loadSelectedCsvFile();

    if (result?.rowData) {
      const newIndex = activeAnnotations.value.findIndex((item) => rowsMatch(item.csvRowData, result.rowData));
      if (newIndex >= 0) {
        activeAnnotationIndex.value = newIndex;
      }
    }

    annotationEditorOpen.value = false;
    annotationEditTargetRow.value = null;
    csvInfo.value = result?.message || 'Annotation saved successfully.';
  } catch (error) {
    csvError.value = error instanceof Error ? error.message : 'Failed to save annotation.';
  } finally {
    savingAnnotation.value = false;
  }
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

  return activeGalleryImages.value.findIndex((image) => getImageKey(image) === activeImageKey.value);
}

function showNextImage() {
  if (!activeGalleryImages.value.length) {
    return;
  }

  const currentIndex = getVisibleImageIndex();
  const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % activeGalleryImages.value.length;
  open(activeGalleryImages.value[nextIndex]);
}

function showPreviousImage() {
  if (!activeGalleryImages.value.length) {
    return;
  }

  const currentIndex = getVisibleImageIndex();
  const previousIndex = currentIndex < 0
    ? activeGalleryImages.value.length - 1
    : (currentIndex - 1 + activeGalleryImages.value.length) % activeGalleryImages.value.length;
  open(activeGalleryImages.value[previousIndex]);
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
  annotationEditorOpen.value = false;
  annotationEditorMode.value = 'update';
  annotationEditTargetRow.value = null;
  drawingState.value.active = false;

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
  annotationEditorOpen.value = false;
  annotationEditorMode.value = 'update';
  annotationEditTargetRow.value = null;
  drawingState.value.active = false;

  if (dialogRef.value?.open) {
    dialogRef.value?.close();
  }
}

onMounted(() => {
  imagesStore.reload();
  loadCsvFiles();
  loadCroppedImages();
});

onBeforeUnmount(() => {
  stopCropPolling();
});

watch(images, () => {
  if (csvRows.value.length && csvColumnName.value) {
    applyCsvSelection();
  }
});

watch(folderLabel, (value, previousValue) => {
  if (!cropSourceDir.value.trim() || cropSourceDir.value === previousValue) {
    cropSourceDir.value = value;
  }
});

watch(selectedCsvFile, (value) => {
  if (!cropCsvFile.value) {
    cropCsvFile.value = value;
  }
});

watch(activeAnnotations, (next) => {
  if (!next.length) {
    activeAnnotationIndex.value = 0;
    if (annotationEditorMode.value === 'update') {
      annotationEditorOpen.value = false;
    }
    return;
  }

  if (activeAnnotationIndex.value >= next.length) {
    activeAnnotationIndex.value = next.length - 1;
  }
});

watch(badImageNames, saveBadImageNames);
</script>
