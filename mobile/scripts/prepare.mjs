import {execFileSync} from 'node:child_process';
import {constants} from 'node:fs';
import {access, copyFile, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const platform = process.argv[2];
if (platform !== 'ios' && platform !== 'android') throw new Error('Use ios or android.');

const project = new URL(`${platform}/`, root);
const appIcon = fileURLToPath(new URL('../ktantan-logo-512.png', root));
const capCli = fileURLToPath(new URL('node_modules/@capacitor/cli/bin/capacitor', root));
const iosApp = new URL('ios/App/App/', root);
const androidApp = new URL('android/app/src/main/', root);
const purple = '#e7ccfa';
const cream = '#fbf8f4';

function cap(...args) {
  execFileSync(process.execPath, [capCli, ...args], {stdio: 'inherit', cwd: root});
}

async function edit(path, find, replacement) {
  const current = await readFile(path, 'utf8');
  if (current.includes(replacement)) return;
  if (!current.includes(find)) throw new Error(`Native template changed: ${path.pathname}`);
  await writeFile(path, current.replaceAll(find, replacement));
}

async function prepareAndroid() {
  await edit(new URL('AndroidManifest.xml', androidApp),
    'android:allowBackup="true"', 'android:allowBackup="false"');

  await writeFile(new URL('res/xml/file_paths.xml', androidApp), `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <cache-path name="ktantan_backups" path="ktantan-backups/" />
</paths>
`);

  await edit(new URL('res/values/ic_launcher_background.xml', androidApp), '#FFFFFF', purple);
  await edit(new URL('res/values/styles.xml', androidApp),
    '<item name="android:background">@drawable/splash</item>',
    `<item name="windowSplashScreenBackground">${cream}</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>`);

  const densities = {mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4};
  for (const [density, scale] of Object.entries(densities)) {
    const folder = new URL(`res/mipmap-${density}/`, androidApp);
    const size = Math.round(48 * scale);
    const icon = await sharp(appIcon).resize(size, size).png().toBuffer();
    await writeFile(new URL('ic_launcher.png', folder), icon);
    const circle = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="white"/></svg>`);
    const round = await sharp(icon).ensureAlpha().composite([{input: circle, blend: 'dest-in'}]).png().toBuffer();
    await writeFile(new URL('ic_launcher_round.png', folder), round);
    const inset = Math.round(15 * scale);
    await sharp(appIcon).resize(Math.round(108 * scale) - inset * 2)
      .extend({top: inset, bottom: inset, left: inset, right: inset, background: purple})
      .png().toFile(fileURLToPath(new URL('ic_launcher_foreground.png', folder)));
  }

  for (const density of Object.keys(densities)) {
    for (const orientation of ['land', 'port']) {
      await rm(new URL(`res/drawable-${orientation}-${density}/splash.png`, androidApp), {force: true});
    }
  }
  await rm(new URL('res/drawable/splash.png', androidApp), {force: true});
}

async function prepareIOS() {
  await sharp(appIcon).resize(1024, 1024).removeAlpha().png()
    .toFile(fileURLToPath(new URL('Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', iosApp)));

  const splashSet = new URL('Assets.xcassets/Splash.imageset/', iosApp);
  const logo = await sharp(appIcon).resize(400, 400).png().toBuffer();
  const splash = await sharp({create: {width: 2732, height: 2732, channels: 3, background: purple}})
    .composite([{input: logo, gravity: 'centre'}]).png().toBuffer();
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    await writeFile(new URL(name, splashSet), splash);
  }

  const xcode = new URL('ios/App/App.xcodeproj/project.pbxproj', root);
  const plist = new URL('Info.plist', iosApp);
  await edit(plist, '<key>CFBundleDevelopmentRegion</key>\n\t<string>en</string>',
    '<key>CFBundleDevelopmentRegion</key>\n\t<string>he</string>');
  await edit(xcode, 'developmentRegion = en;', 'developmentRegion = he;');
  await edit(xcode, 'knownRegions = (\n\t\t\t\ten,', 'knownRegions = (\n\t\t\t\the,');
  await edit(xcode, 'IPHONEOS_DEPLOYMENT_TARGET = 15.0;', 'IPHONEOS_DEPLOYMENT_TARGET = 16.0;');

  await copyFile(new URL('PrivacyInfo.xcprivacy', root), new URL('PrivacyInfo.xcprivacy', iosApp));
  const file = 'D18C61D80B6F400598DDE70E';
  const resource = 'D18C61D90B6F400598DDE70E';
  const privacyResource = `${resource} /* PrivacyInfo.xcprivacy in Resources */`;
  await edit(xcode, '/* Begin PBXBuildFile section */',
    `/* Begin PBXBuildFile section */\n\t\t${privacyResource} = {isa = PBXBuildFile; fileRef = ${file}; };`);
  await edit(xcode, '/* Begin PBXFileReference section */',
    `/* Begin PBXFileReference section */\n\t\t${file} /* PrivacyInfo.xcprivacy */ = {isa = PBXFileReference; lastKnownFileType = text.xml; path = PrivacyInfo.xcprivacy; sourceTree = "<group>"; };`);
  const source = '504EC3131FED79650016851F /* Info.plist */,';
  await edit(xcode, source, `${source}\n\t\t\t\t${file} /* PrivacyInfo.xcprivacy */,`);
  const resources = '504EC3121FED79650016851F /* LaunchScreen.storyboard in Resources */,';
  await edit(xcode, resources, `${resources}\n\t\t\t\t${privacyResource},`);
}

await import('./build.mjs');
try {
  await access(project, constants.F_OK);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const options = platform === 'ios' ? ['--packagemanager', 'SPM'] : [];
  cap('add', platform, ...options);
}
cap('sync', platform);
if (platform === 'ios') await prepareIOS();
else await prepareAndroid();
