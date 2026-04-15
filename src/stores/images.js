import { defineStore } from 'pinia';
import { ref } from 'vue';
import { getImages } from '../services/imagesApi';

export const useImagesStore = defineStore('images', () => {
  const folderLabel = ref('data/data_webapp_subsample/with_doublication/images');
  const images = ref([]);
  const loading = ref(true);
  const error = ref('');

  const reload = async () => {
    loading.value = true;
    error.value = '';

    try {
      const data = await getImages();
      folderLabel.value = data.folder ?? folderLabel.value;
      images.value = data.images ?? [];
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Failed to load images.';
    } finally {
      loading.value = false;
    }
  };

  return {
    folderLabel,
    images,
    loading,
    error,
    reload,
  };
});
