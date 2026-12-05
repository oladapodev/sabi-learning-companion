export const BRAND_IDS: string[];
export const VISUAL_IDS: string[];
export const MOTION_ASSETS: Record<string,{src:string;poster:string;label:string;credit:string;source:string}>;
export const MOTION_IDS: string[];
export const MEDIA_HOSTS: string[];
export function safeMediaUrl(value: unknown): string | null;
