// Where the desktop app is downloaded from. The installers are built by .github/workflows/release.yml and copied
// to a public releases repository under names that do not change, so these links always give the newest version.
export const RELEASE = {
  version: '0.2.1',
  base: 'https://github.com/oladapodev/sabi-releases/releases/latest/download/',
  files: { appImage: 'Sabi-linux-x86_64.AppImage', deb: 'sabi-linux-amd64.deb', windows: 'Sabi-Setup-windows-x64.exe' },
};
export const fileUrl = (name: keyof typeof RELEASE.files) => RELEASE.base + RELEASE.files[name];

export type Os = 'linux' | 'windows' | 'mac' | 'phone' | 'other';
/** Which computer the person is on, from what the browser says. Only used to put their download first. */
export function detectOs(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): Os {
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return 'phone';
  if (/Windows/i.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'mac';
  if (/Linux|X11|CrOS/i.test(ua)) return 'linux';
  return 'other';
}
