const { cpSync, mkdirSync, rmSync } = require('node:fs');
const { homedir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const id = 'sabi-window-info@sabi.local';
const parent = path.join(process.env.XDG_DATA_HOME || path.join(homedir(), '.local', 'share'), 'gnome-shell', 'extensions');
const destination = path.join(parent, id);
const action = process.argv[2];
const cli = (verb) => spawnSync('gnome-extensions', [verb, id], { stdio: 'inherit' });

if (action === 'install') {
  mkdirSync(parent, { recursive: true });
  cpSync(path.join(__dirname, '..', 'gnome-extension', id), destination, { recursive: true });
  if (cli('enable').status !== 0) {
    // GNOME cannot discover a new extension until the next login. Record the enable request now.
    const result = spawnSync('gjs', ['-c', `
      const settings = new imports.gi.Gio.Settings({schema_id: 'org.gnome.shell'});
      const ids = settings.get_strv('enabled-extensions');
      if (!ids.includes('${id}')) settings.set_strv('enabled-extensions', [...ids, '${id}']);
      imports.gi.Gio.Settings.sync();
    `], { stdio: 'inherit' });
    if (result.status !== 0) process.exit(1);
  }
  console.log('Log out and log in once to turn on real-screen pointing.');
} else if (action === 'status') {
  process.exitCode = cli('info').status ?? 1;
} else if (action === 'remove') {
  cli('disable');
  rmSync(destination, { recursive: true, force: true });
} else {
  console.error('Use install, status or remove.');
  process.exitCode = 1;
}
