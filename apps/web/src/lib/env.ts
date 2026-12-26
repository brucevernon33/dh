/** The address of the API. The process reads it at run time, thus one build operates everywhere. */
export function apiUrl(): string {
  const value = process.env.API_URL;
  if (value) return value.replace(/\/+$/, '');
  if (process.env.NODE_ENV === 'production') throw new Error('API_URL is not set.');
  return 'http://localhost:4000';
}
