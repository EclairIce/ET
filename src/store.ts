import { defaults, isWebDirection, type Prefs, type Profile, type ProfileId } from './contracts';

export const profileIds: ProfileId[] = ['azure', 'google', 'youdao', 'text', 'vision'];
export const restrictStorage = () => chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
export async function prefs(): Promise<Prefs> {
  const { preferences } = await chrome.storage.local.get('preferences');
  const profiles = await Promise.all(profileIds.map(async id => [id, await profile(id)] as const));
  const configured = profiles.filter(([, value]) => Boolean(value)).map(([id]) => id);
  const textModel = profiles.find(([id]) => id === 'text')?.[1]?.model;

  const stored = preferences as Partial<Prefs> | undefined;
  return { ...defaults, ...stored, configured, textModel,
    webDirection: isWebDirection(stored?.webDirection) ? stored.webDirection : defaults.webDirection,
    screenshotAuto: stored?.screenshotAuto === true };

}
export async function savePrefs(update: Partial<Omit<Prefs, 'configured' | 'textModel'>>) {
  const { preferences } = await chrome.storage.local.get('preferences');
  await chrome.storage.local.set({ preferences: { ...(preferences as Partial<Prefs> | undefined), ...update } });
}
export async function profile(id: ProfileId): Promise<Profile | undefined> {
  const key = 'profile:' + id;
  const session = await chrome.storage.session.get(key);
  return (session[key] ?? (await chrome.storage.local.get(key))[key]) as Profile | undefined;
}
export async function profileState(id: ProfileId) {
  const key = 'profile:' + id;
  const session = (await chrome.storage.session.get(key))[key] as Profile | undefined;
  const local = (await chrome.storage.local.get(key))[key] as Profile | undefined;
  const current = session ?? local;
  return {
    config: current ? { endpoint: current.endpoint, model: current.model, region: current.region, appId: current.appId } : undefined,
    remembered: !session && Boolean(local),
    hasKey: Boolean(current?.key)
  };
}
export async function saveProfile(id: ProfileId, value: Profile | undefined, remember = false) {
  await restrictStorage();
  const name = 'profile:' + id;
  if (!value) {
    await chrome.storage.session.remove(name);
    await chrome.storage.local.remove(name);
    return;
  }
  const first = remember ? chrome.storage.local : chrome.storage.session;
  const second = remember ? chrome.storage.session : chrome.storage.local;
  await first.set({ [name]: value });
  await second.remove(name);
}
