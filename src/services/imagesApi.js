import axios from 'axios';

export const getImages = async () => {
  const { data } = await axios.get('/api/images');
  return data;
};