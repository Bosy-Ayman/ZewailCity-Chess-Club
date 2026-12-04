export const withAuthHeader = (headers = {}) => {
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('adminToken') : '';
  return token ? { ...headers, Authorization: `Bearer ${token}` } : headers;
};
