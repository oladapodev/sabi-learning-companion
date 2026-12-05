/** Curated asset IDs, never model-generated external URLs. Brand marks identify technologies,
 * not endorsements. Sources and usage notes live in docs/design/ASSET_SOURCES.md. */
export const BRAND_IDS = ['github','git','python','react','javascript','typescript','huggingface','docker','vercel','amazonwebservices','google','microsoft','apple','openai','anthropic','claude','deepseek','nvidia','cloudflare','nodejs','nextjs','postgresql','mysql','mongodb','redis','supabase','firebase','kubernetes','nginx','linux','ubuntu','html5','css','go','rust','java','cplusplus','tailwindcss','vite','npm','bun','deno','figma','stripe','slack','discord','netlify','digitalocean','railway','render','prisma','graphql','fastapi','django','flask','express','svelte','vuejs','angular','tensorflow','pytorch'];
export const VISUAL_IDS = ['server','database','browser','terminal','code','sun','plant','cloud','file','folder','person','earth','water','battery','network'];
export const MOTION_ASSETS = {
 'sunlight-energy': { src:'/assets/motion/sunlight-energy.gif',poster:'/assets/motion/sunlight-energy.png',label:'Sunlight carries energy to a leaf',credit:'Original Sabi illustration · CC0',source:'https://creativecommons.org/publicdomain/zero/1.0/' },
 'request-journey': { src:'/assets/motion/request-journey.gif',poster:'/assets/motion/request-journey.png',label:'A request travels to a server and an answer returns',credit:'Original Sabi illustration · CC0',source:'https://creativecommons.org/publicdomain/zero/1.0/' },
 'water-cycle': { src:'/assets/motion/water-cycle.gif',poster:'/assets/motion/water-cycle.png',label:'Water evaporates, condenses and falls as rain',credit:'Original Sabi illustration · CC0',source:'https://creativecommons.org/publicdomain/zero/1.0/' },
};
export const MOTION_IDS = Object.keys(MOTION_ASSETS);

/** Hosts the client may load lesson pictures from. The model never supplies a URL; the server finds
 * pictures on Wikimedia Commons and returns thumbnails on this host only. */
export const MEDIA_HOSTS = ['upload.wikimedia.org'];
const MEDIA_EXT = /\.(jpe?g|png|gif)$/i;
/** Returns a clean https URL on an allowed host with an allowed picture extension, or null. */
export function safeMediaUrl(value) {
  if (typeof value !== 'string' || value.length > 600) return null;
  let u;
  try { u = new URL(value); } catch { return null; }
  if (u.protocol !== 'https:' || !MEDIA_HOSTS.includes(u.hostname) || u.username || u.password || u.port) return null;
  if (!u.pathname.startsWith('/wikipedia/commons/') || !MEDIA_EXT.test(u.pathname)) return null;
  return `https://${u.hostname}${u.pathname}`;
}
