'use strict';

const {App, Filesystem, Share} = window.Capacitor.Plugins;
const journalPreference = 'ktantan.native.journal';
const canUseSharedJournal = Boolean(window.KTANTAN_SUPABASE?.url && window.KTANTAN_SUPABASE?.publishableKey);
let usesSharedJournal = false;
try {
  usesSharedJournal = canUseSharedJournal && localStorage.getItem(journalPreference) === 'shared';
} catch {}
if (!usesSharedJournal) window.KTANTAN_SUPABASE = {};
let sharingBackup = false;

function switchNativeJournal(shared) {
  try {
    localStorage.setItem(journalPreference, shared ? 'shared' : 'local');
  } catch {
    toast('לא ניתן להחליף יומן כרגע.');
    return;
  }
  location.reload();
}

window.ktantanNative = {
  async shareBackup(data) {
    if (sharingBackup) return;
    sharingBackup = true;
    try {
      const path = 'ktantan-backup-' + localDay(Date.now()) + '.json';
      const {uri} = await Filesystem.writeFile({
        path: 'ktantan-backups/' + path,
        recursive: true,
        data: JSON.stringify(data, null, 2),
        directory: 'CACHE',
        encoding: 'utf8',
      });
      await Share.share({title: 'גיבוי קטנטן', files: [uri], dialogTitle: 'שמירת גיבוי קטנטן'});
    } catch {
      toast('לא ניתן לשתף את הגיבוי. נסו שוב.');
    } finally {
      sharingBackup = false;
    }
  },
};

document.addEventListener('DOMContentLoaded', () => {
  const controls = document.createElement('div');
  controls.className = 'card';
  controls.innerHTML = `
    <h2>היומן שלי</h2>
    <p class="muted" id="nativeJournalType"></p>
    <button type="button" id="nativeSharedJournal" class="secondary wide hidden">כניסה ליומן משפחתי קיים</button>
    <p><a href="./privacy.html">פרטיות ומידע על הנתונים</a></p>
  `;
  $('settings').prepend(controls);
  $('nativeJournalType').textContent = usesSharedJournal ? 'יומן משפחתי משותף' : 'יומן אישי במכשיר הזה';
  if (canUseSharedJournal && !usesSharedJournal) {
    $('nativeSharedJournal').classList.remove('hidden');
    $('nativeSharedJournal').onclick = () => switchNativeJournal(true);
  }
  if (usesSharedJournal) {
    const localButton = document.createElement('button');
    localButton.id = 'nativeLocalJournal';
    localButton.type = 'button';
    localButton.className = 'pill';
    localButton.textContent = 'מעבר ליומן אישי';
    localButton.onclick = () => switchNativeJournal(false);
    const privacy = document.createElement('a');
    privacy.href = './privacy.html';
    privacy.textContent = 'פרטיות';
    $('accountPanel').append(localButton, ' ', privacy);
  }

  if (window.Capacitor.getPlatform() !== 'android') return;
  void App.addListener('backButton', () => {
    if (!$('modal').classList.contains('hidden')) {
      closeSheet();
    } else if (page !== 'home') {
      go('home');
    } else {
      void App.minimizeApp();
    }
  });
});
