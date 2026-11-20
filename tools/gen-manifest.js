'use strict';
// Generates manifest.json from catalogue.js and refreshes the action table in README.md.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const plugin = path.join(root, 'dev.nerdytech.jellyglance.sdPlugin');
const CAT = require(path.join(plugin, 'catalogue.js'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const manifest = {
  Name: 'JellyGlance',
  Version: pkg.version + '.0',
  Author: 'Nerdy Technician',
  URL: 'https://github.com/JellyGlance/OpenDeck-JellyGlance',
  Description: 'Live JellyGlance widgets on your keys: now playing, library, downloads, requests, health and more.',
  Category: 'JellyGlance',
  CategoryIcon: 'icons/category',
  Icon: 'icons/plugin',
  CodePath: 'plugin.js',
  PropertyInspectorPath: 'pi.html',
  SDKVersion: 2,
  Nodejs: { Version: '20' },
  Software: { MinimumVersion: '6.4' },
  OS: [
    { Platform: 'linux', MinimumVersion: '1' },
    { Platform: 'mac', MinimumVersion: '10.15' },
    { Platform: 'windows', MinimumVersion: '10' },
  ],
  Actions: CAT.map((c) => ({
    UUID: 'dev.nerdytech.jellyglance.' + c.id,
    Name: c.name,
    Tooltip: c.tip,
    Icon: 'icons/action',
    PropertyInspectorPath: 'pi.html',
    Controllers: ['Keypad'],
    States: [{ Image: 'icons/key', TitleAlignment: 'middle', FontSize: 11, ShowTitle: true }],
  })),
};
fs.writeFileSync(path.join(plugin, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const readme = path.join(root, 'README.md');
if (fs.existsSync(readme)) {
  const rows = CAT.map((c) => `| ${c.name} | \`${c.route || 'you choose'}\` | ${c.tip} |`);
  const table = '<!-- ACTIONS -->\n| Key | Route | What it shows |\n| --- | --- | --- |\n' + rows.join('\n') + '\n<!-- /ACTIONS -->';
  const src = fs.readFileSync(readme, 'utf8');
  const out = src.replace(/<!-- ACTIONS -->[\s\S]*?<!-- \/ACTIONS -->/, table);
  fs.writeFileSync(readme, out);
}
console.log('manifest.json written with ' + CAT.length + ' actions');
