import axios from 'axios';

export const getImages = async () => {
  const { data } = await axios.get('/api/images');
  return data;
};

export const getCsvFiles = async () => {
  const { data } = await axios.get('/api/csv-files');
  return data;
};

export const getCsvFile = async (file) => {
  const { data } = await axios.get('/api/csv', {
    params: { file },
  });
  return data;
};