'use strict';

const cloud = (() => {
  const config = window.KTANTAN_SUPABASE;
  const localMode = config && !config.url && !config.publishableKey && !window.KTANTAN_OFFLINE;
  const localOnly = document.querySelectorAll('[data-local-only]');
  const appSurfaces = [...document.querySelectorAll('main, nav'), $('modal')];
  const status = $('cloudStatus');
  const form = $('loginForm');
  let client;
  let userId;
  let family;
  let privateJournal = false;
  let registrationAvailable = false;
  let channel;
  let generation = 0;
  let records = new Map();
  let ready = false;
  let busy = false;
  let loading = false;
  let refreshAgain = false;
  let refreshTimer;
  let editRevision;
  let writeSequence = 0;

  function describe(message) {
    status.textContent = message;
  }

  function updateControls() {
    for (const surface of appSurfaces) {
      surface.inert = !ready || busy;
      if (surface !== $('modal')) surface.classList.toggle('cloud-locked', !ready);
    }
    $('cloudImport').classList.toggle('hidden', !ready);
    $('cloudRefresh').classList.toggle('hidden', !family);
    const localJournal = $('nativeLocalJournal');
    if (localJournal) localJournal.disabled = busy;
  }

  function applyRows(rows) {
    const nameInput = $('nameInput');
    const draftName = document.activeElement === nameInput ? nameInput.value : undefined;
    records = new Map(rows.map(row => [row.key, row]));
    db = {...fresh(), dark: db.dark};
    db.name = records.get('name')?.value ?? '';
    db.feed = structuredClone(records.get('feed')?.value ?? null);
    db.sleep = structuredClone(records.get('sleep')?.value ?? null);
    db.entries = rows.filter(row => row.key.startsWith('entry:') && validEntry(row.value))
      .map(row => row.value);
    ready = true;
    render();
    if (draftName !== undefined) nameInput.value = draftName;
  }

  function requestTimeout() {
    return AbortSignal.timeout(10000);
  }

  function journalName() {
    return privateJournal ? 'היומן הפרטי' : 'היומן המשותף';
  }

  async function snapshot(household) {
    const request = privateJournal
      ? client.rpc('ktantan_private_snapshot')
      : client.rpc('ktantan_snapshot', {p_household: household});
    const {data, error} = await request.abortSignal(requestTimeout());
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Membership unavailable');
    return data;
  }

  function queueRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 120);
  }

  async function refresh() {
    if (!family) return;
    if (busy || loading) {
      refreshAgain = true;
      return;
    }
    const version = generation;
    const write = writeSequence;
    loading = true;
    try {
      const rows = await snapshot(family);
      if (version !== generation || write !== writeSequence || busy) return;
      applyRows(rows);
      describe(journalName() + ' מעודכן');
    } catch {
      if (version === generation && write === writeSequence && !busy) showLoadError();
    } finally {
      if (version === generation) {
        loading = false;
        updateControls();
        if (refreshAgain) {
          refreshAgain = false;
          queueRefresh();
        }
      }
    }
  }

  function showLoadError() {
    ready = false;
    closeSheet();
    db = {...fresh(), dark: db.dark};
    render();
    describe('לא ניתן לטעון את היומן. בדקו את החיבור ונסו שוב.');
  }

  async function openSession(session) {
    const nextUserId = session?.user?.id;
    if (userId === nextUserId) return;
    userId = nextUserId;
    const version = ++generation;
    if (channel) void client.removeChannel(channel);
    clearTimeout(refreshTimer);
    channel = null;
    family = null;
    privateJournal = false;
    records.clear();
    ready = busy = loading = refreshAgain = false;
    closeSheet();
    db = {...fresh(), dark: db.dark};
    render();
    form.classList.toggle('hidden', !!userId);
    $('cloudRegistration').classList.toggle('hidden', !!userId || !registrationAvailable);
    $('cloudRegisterPassword').value = '';
    $('cloudLogout').classList.toggle('hidden', !userId);
    updateControls();
    if (!userId) {
      describe('היכנסו עם החשבון האישי שלכם.');
      return;
    }
    describe('פותח את היומן…');
    try {
      const {data, error} = await client.from('ktantan_members')
        .select('household_id').maybeSingle().abortSignal(requestTimeout());
      if (version !== generation) return;
      if (error) throw error;
      if (!data && !registrationAvailable) {
        if (!(await checkRegistration()) || version !== generation) {
          if (version === generation) describe('החשבון עדיין לא שויך ליומן משפחתי.');
          return;
        }
      }
      privateJournal = !data;
      family = data?.household_id ?? userId;
      if (!privateJournal) {
        channel = client.channel('ktantan-' + family).on('postgres_changes', {
          event: '*', schema: 'public', table: 'ktantan_records',
          filter: 'household_id=eq.' + family,
        }, queueRefresh).subscribe(state => {
          if (state === 'SUBSCRIBED' && version === generation) queueRefresh();
        });
      }
      await refresh();
    } catch {
      if (version === generation) describe('לא ניתן לפתוח את היומן. נסו להתחבר מחדש.');
    }
  }

  function rememberEdit(id) {
    editRevision = id ? records.get('entry:' + id)?.revision : undefined;
  }

  function canEdit(id) {
    return localMode || !id || (editRevision && records.get('entry:' + id)?.revision === editRevision);
  }

  function save() {
    try { localStorage.setItem('ktantan.theme', db.dark ? 'dark' : 'light'); } catch {}
    if (!ready || busy) return;
    const desired = new Map([
      ['name', db.name], ['feed', db.feed], ['sleep', db.sleep],
      ...db.entries.map(entry => ['entry:' + entry.id, entry]),
    ]);
    const changes = [];
    for (const key of new Set([...desired.keys(), ...records.keys()])) {
      const previous = records.get(key);
      const value = desired.get(key) ?? null;
      const oldValue = previous ? previous.value : key === 'name' ? '' : null;
      if (JSON.stringify(value) !== JSON.stringify(oldValue)) {
        changes.push({key, value, revision: previous?.revision ?? null});
      }
    }
    if (!changes.length) return;
    busy = true;
    writeSequence++;
    updateControls();
    const version = generation;
    const household = family;
    queueMicrotask(async () => {
      if (version !== generation) return;
      describe('שומר את השינויים…');
      let message;
      try {
        const request = privateJournal
          ? client.rpc('ktantan_private_apply', {p_changes: changes})
          : client.rpc('ktantan_apply', {p_household: household, p_changes: changes});
        const {error} = await request.abortSignal(requestTimeout());
        if (error) throw error;
        message = 'השינויים נשמרו';
      } catch (error) {
        message = error.code === '40001' ? 'הרשומה השתנתה במכשיר אחר. בדקו אותה ונסו שוב.'
          : 'לא ניתן היה לאשר את השמירה. בדקו את היומן לפני ניסיון נוסף.';
      } finally {
        // Reload the authoritative state even when the write response was lost.
        try {
          if (version !== generation) return;
          const rows = await snapshot(household);
          if (version !== generation) return;
          applyRows(rows);
          describe(journalName() + ' מעודכן');
        } catch {
          if (version === generation) showLoadError();
        } finally {
          if (version === generation) {
            busy = false;
            updateControls();
            toast(message);
            if (refreshAgain) {
              refreshAgain = false;
              queueRefresh();
            }
          }
        }
      }
    });
  }

  function importEntries(entries) {
    if (!ready || busy) return;
    const additions = entries.filter(entry => !records.has('entry:' + entry.id));
    if (!additions.length) {
      toast('אין רשומות חדשות בגיבוי');
      return;
    }
    if (!confirm('להוסיף ' + additions.length + ' רשומות מהגיבוי?')) return;
    db.entries.push(...additions);
    save();
    render();
  }

  async function checkRegistration() {
    try {
      const {data, error} = await client.rpc('ktantan_private_accounts_available').abortSignal(requestTimeout());
      registrationAvailable = !error && data === true;
    } catch {
      registrationAvailable = false;
    }
    $('cloudRegistration').classList.toggle('hidden', !!userId || !registrationAvailable);
    return registrationAvailable;
  }

  async function register(event) {
    event.preventDefault();
    if (!registrationAvailable || userId) return;
    const submit = $('cloudRegisterSubmit');
    const password = $('cloudRegisterPassword');
    if (submit.disabled) return;
    const email = $('cloudRegisterEmail').value.trim();
    submit.disabled = true;
    try {
      const {data, error} = await client.auth.signUp({
        email,
        password: password.value,
        options: {emailRedirectTo: 'https://galsela16.github.io/ktantan/'},
      });
      if (error) throw error;
      $('cloudRegistration').open = false;
      $('cloudEmail').value = email;
      if (!data.session) describe('בדקו אם קיבלתם הודעה לאימות המייל, ואז היכנסו עם החשבון שלכם.');
    } catch {
      describe('לא ניתן לפתוח חשבון כרגע. אם כבר נרשמתם, נסו להיכנס.');
    } finally {
      password.value = '';
      submit.disabled = false;
    }
  }

  async function start() {
    if (localMode) return;
    $('accountPanel').classList.remove('hidden');
    localOnly.forEach(element => element.classList.add('hidden'));
    updateControls();
    db = fresh();
    try { db.dark = localStorage.getItem('ktantan.theme') === 'dark'; } catch {}
    render();
    if (!config?.url || !config?.publishableKey || !window.supabase) {
      describe('לא ניתן להתחבר כרגע. בדקו את החיבור ואת הגדרות Supabase.');
      return;
    }
    try {
      const url = new URL(config.url);
      if (url.protocol !== 'https:' || !config.publishableKey.startsWith('sb_publishable_')) {
        throw new Error('Invalid public configuration');
      }
      client = window.supabase.createClient(url.origin, config.publishableKey);
    } catch {
      describe('הגדרות Supabase אינן תקינות.');
      return;
    }
    userId = null;
    $('cloudRegisterForm').onsubmit = register;
    void checkRegistration();
    client.auth.onAuthStateChange((_event, session) => {
      setTimeout(() => void openSession(session), 0);
    });
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = $('cloudSubmit');
      submit.disabled = true;
      describe('מתחבר…');
      try {
        const {error} = await client.auth.signInWithPassword({
          email: $('cloudEmail').value.trim(), password: $('cloudPassword').value,
        });
        if (error) throw error;
      } catch {
        describe('הכניסה לא הצליחה. בדקו את האימייל, הסיסמה והחיבור.');
      } finally {
        $('cloudPassword').value = '';
        submit.disabled = false;
      }
    };
    $('cloudLogout').onclick = async () => {
      if (busy) return;
      const {error} = await client.auth.signOut({scope: 'local'});
      if (!error) await openSession(null);
      if (error) describe('ההתנתקות לא הצליחה. נסו שוב.');
    };
    $('cloudRefresh').onclick = refresh;
    window.addEventListener('online', queueRefresh);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') queueRefresh();
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') queueRefresh();
    }, 30000);
  }

  return {localMode, start, save, rememberEdit, canEdit, importEntries};
})();
