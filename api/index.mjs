import { requestHandler } from '../server/index.mjs';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://local');
  const route = url.searchParams.get('__route');
  if (route !== null) {
    url.searchParams.delete('__route');
    url.pathname = `/api/${route}`;
    req.url = url.pathname + url.search;
  }
  return requestHandler(req, res);
}
