import { defineStore } from 'pinia';

export const useImagesStore = defineStore('images', {
  state: () => ({
    folderLabel: 'data/data_webapp_subsample/with_doublication/images',
    images: [],
    loading: true,
    error: '',
  }),
  actions: {
    async reload() {
      this.loading = true;
      this.error = '';

      try {
        const response = await fetch('/api/images');
        if (!response.ok) {
          throw new Error(`Request failed with status ${response.status}`);
        }

        const payload = await response.json();
        this.folderLabel = payload.folder ?? this.folderLabel;
        this.images = payload.images ?? [];
      } catch (err) {
        this.error = err instanceof Error ? err.message : 'Failed to load images.';
      } finally {
        this.loading = false;
      }
    },
  },
});
