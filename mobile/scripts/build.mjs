import {copyFile, mkdir, readFile, rm, writeFile} from 'node:fs/promises';

const project = new URL('../../', import.meta.url);
const output = new URL('../www/', import.meta.url);
const assets = [
  'cloud.js',
  'config.js',
  'privacy.html',
  'supabase.js',
  'SUPABASE-LICENSE.txt',
  'ktantan-logo-32.png',
  'ktantan-logo-192.png',
  'ktantan-logo-512.png',
  'dinosaur-wide.jpg',
  'dinosaur-portrait.jpg',
];

await rm(output, {recursive: true, force: true});
await mkdir(output);
await Promise.all(assets.map(asset => copyFile(new URL(asset, project), new URL(asset, output))));
await copyFile(new URL('../native.js', import.meta.url), new URL('native.js', output));

let html = await readFile(new URL('index.html', project), 'utf8');
const configTag = '<script src="./config.js"></script>';
if (!html.includes(configTag)) throw new Error('The web app configuration tag changed.');
html = html.replace(configTag, configTag + '\n<script src="./native.js"></script>');
html = html.replace('<link rel="manifest" href="manifest.webmanifest">', '');
html = html.replace('נתונים בדפדפן במכשיר הנוכחי בלבד', 'נתונים במכשיר הנוכחי בלבד');

await writeFile(new URL('index.html', output), html);
