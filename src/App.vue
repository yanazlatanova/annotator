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

    <section v-if="error" class="notice error">
      {{ error }}
    </section>

    <section v-else-if="loading" class="notice">Loading images…</section>

    <section v-else-if="!images.length" class="notice">
      No images were found in {{ folderLabel }}.
    </section>

    <section v-else class="gallery">
      <button
        v-for="image in filteredImages"
        :key="image.name"
        class="card"
        @click="open(image)"
      >
        <img :src="image.url" :alt="image.name" loading="lazy" />
        <div class="caption">
          <span class="filename">{{ image.name }}</span>
          <span class="meta">{{ image.extension.toUpperCase() }}</span>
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
import { computed, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useImagesStore } from './stores/images';

const imagesStore = useImagesStore();
const { folderLabel, images, loading, error } = storeToRefs(imagesStore);
const query = ref('');
const sortBy = ref('name');
const activeImage = ref(null);
const dialogRef = ref(null);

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

const reload = () => imagesStore.reload();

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
});
</script>
