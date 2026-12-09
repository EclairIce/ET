import { t } from './i18n';
import { button, element, engines, engineLabel, errorText, defaults, engineMenu, isEngine, openEngines, publicEngineDetails, directionLabels, isWebDirection, type Engine, type Prefs, type OpenEngine, type Profile, type ProfileId, type Task } from './contracts';
import { loadModelCatalog, type CatalogModel } from './model-catalog';
import { aiPresets } from './ai-presets';
import { aiEndpoint, machineTranslate, testText, visionTranslate } from './providers';
import { enableLocal, localStatus } from './local';
import { prefs, profile, profileIds, profileState, restrictStorage, savePrefs, saveProfile } from './store';
import { saveTheme, themes, watchTheme, type Theme } from './theme';
import { publicTranslate } from './public-translation';

document.documentElement.lang = t('uiLanguage');
document.title = t('optionsTitle');

const root = document.querySelector<HTMLElement>('#app')!;
const frame = element('div');
frame.className = 'settings-frame';
const heading = element('header');
const icon = element('img');
icon.src = 'et.png';
icon.alt = '';
heading.append(icon, element('strong', 'ED Tools'), element('span', t('settings')));
const layout = element('div');
layout.className = 'settings-layout';
const navigation = element('nav');
navigation.className = 'settings-nav';
navigation.setAttribute('aria-label', t('settingsCategories'));
const workspace = element('div');
workspace.className = 'settings-workspace';
layout.append(navigation, workspace);
frame.append(heading, layout);
root.append(frame);

const groups = [
  { label: t('reading'), items: [['reading', t('readingSettings')]] },
  { label: t('providersAndModels'), items: [['providers', t('translationProviders')], ['models', t('aiModels')]] },
  { label: t('sites'), items: [['sites', t('manageSites')]] },
  { label: t('preferences'), items: [['appearance', t('appearance')]] }
] as const;
const sections = new Map<string, HTMLElement>();
const links = new Map<string, HTMLAnchorElement>();
for (const group of groups) {
  const list = element('div');
  list.className = 'settings-nav-group';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', group.label);
  const groupLabel = element('div', group.label);
  groupLabel.className = 'settings-nav-label';
  list.append(groupLabel);
  navigation.append(list);
  for (const [id, titleText] of group.items) {
    const link = element('a', titleText);
    link.href = '#' + id;
    list.append(link);
    links.set(id, link);
    const panel = element('section');
    panel.id = id;
    panel.className = 'settings-section';
    const title = element('h1', titleText);
    title.id = 'title-' + id;
    panel.setAttribute('aria-labelledby', title.id);
    panel.append(title);
    workspace.append(panel);
    sections.set(id, panel);
  }
}

function showSection() {
  const requested = location.hash.slice(1);
  const active = sections.has(requested) ? requested : 'reading';
  for (const [id, section] of sections) section.hidden = id !== active;
  for (const [id, link] of links) {
    if (id === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', showSection);
showSection();

const globalStatus = element('p');
globalStatus.className = 'status settings-notice';
globalStatus.setAttribute('role', 'status');
workspace.prepend(globalStatus);

function renderAppearance() {
  const page = sections.get('appearance')!;
  const description = element('p', t('themeScope'));
  description.className = 'muted appearance-description';
  const choices = element('fieldset');
  choices.className = 'theme-list';
  const legend = element('legend', t('interfaceTheme'));
  legend.className = 'sr-only';
  choices.append(legend);
  const selected = new Map<Theme, HTMLInputElement>();
  const feedback = element('p');
  feedback.className = 'status theme-feedback';
  feedback.setAttribute('role', 'status');
  let active: Theme = 'classic';

  for (const theme of themes) {
    const label = element('label');
    label.className = 'theme-choice';

    const radio = element('input');
    radio.type = 'radio';
    radio.name = 'appearance-theme';
    radio.value = theme.id;
    radio.className = 'sr-only';
    radio.setAttribute('aria-label', theme.label);
    selected.set(theme.id, radio);

    const preview = element('div');
    preview.className = 'theme-preview';
    preview.dataset.preview = theme.id;
    preview.setAttribute('aria-hidden', 'true');
    const sample = element('div');
    sample.className = 'theme-preview-panel';
    const wordmark = element('strong', 'ED Tools');
    const navigation = element('span', t('reading'));
    const action = element('span', t('toggleBilingual'));
    action.className = 'theme-preview-action';
    sample.append(wordmark, navigation, action);
    preview.append(sample);

    const info = element('div');
    info.className = 'theme-choice-info';
    info.append(element('strong', theme.label), element('small', theme.detail));
    label.append(radio, preview, info);
    choices.append(label);

    radio.onchange = async () => {
      if (!radio.checked) return;
      choices.disabled = true;
      feedback.textContent = '';
      try {
        await saveTheme(theme.id);
        feedback.textContent = t('themeApplied', theme.label);
      } catch (error) {
        selected.get(active)!.checked = true;
        feedback.textContent = errorText(error);
      } finally {
        choices.disabled = false;
        radio.focus();
      }
    };
  }

  page.append(description, choices, feedback);
  void watchTheme(theme => {
    active = theme;
    selected.get(theme)!.checked = true;
  });
}

renderAppearance();

function select(entries: [string,string][], value: string) {
  const node = element('select');
  for (const [id,label] of entries) {
    const option = element('option',label); option.value = id; node.append(option);
  }
  node.value = value;
  return node;
}
function field(name: string, input: HTMLElement) {
  const wrapper = element('label', name);
  if (input instanceof HTMLSelectElement) input.setAttribute('aria-label', name);
  wrapper.append(input);
  return wrapper;
}
function row(...items: HTMLElement[]) {
  const div = element('div'); div.className = 'row'; div.append(...items); return div;
}
function input(name: string, value = '', type = 'text') {
  const node = element('input');
  node.type = type; node.value = value; node.autocomplete = 'off'; node.placeholder = name;
  return node;
}
function run(promise: Promise<unknown>, status: HTMLElement = globalStatus) {
  void promise.catch(error => { status.textContent = errorText(error); });
}

let defaultEngine: Engine = defaults.engine;
const defaultViews = new Set<(engine: Engine) => void>();

function displayDefault(engine: Engine) {
  defaultEngine = engine;
  for (const view of defaultViews) view(engine);
}

function defaultAction(engine: Engine, status: HTMLElement, configured = true) {
  let available = configured;
  const badge = element('span', t('webDefault'));
  badge.className = 'engine-default-badge';
  const select = button(t('setWebDefault'), () => void (async () => {
    select.disabled = true;
    try {
      await savePrefs({ engine });
      displayDefault(engine);
      status.textContent = t('webDefaultSet', engines[engine]);
    } catch (error) { status.textContent = errorText(error); }
    finally { update(defaultEngine); }
  })());
  const controls = element('span');
  controls.className = 'engine-default-controls';
  controls.append(badge, select);

  function update(current: Engine) {
    badge.hidden = current !== engine;
    select.hidden = current === engine;
    select.disabled = !available;
  }
  defaultViews.add(update);
  update(defaultEngine);
  return {
    controls,
    setConfigured(value: boolean) { available = value; update(defaultEngine); }
  };
}

function addDefaultOverview(preferences: Prefs) {
  const surface = element('section');
  surface.className = 'settings-card engine-overview';
  const heading = element('h2', t('defaultTranslationProvider'));
  const value = element('strong');
  value.setAttribute('role', 'status');
  const notes = element('p', t('defaultProviderDetails'));
  notes.className = 'muted';
  surface.append(heading, value, notes);
  sections.get('providers')!.append(surface);
  let textModel = preferences.textModel;
  const renderValue = (engine: Engine) => { value.textContent = engineLabel(engine, textModel); };
  defaultViews.add(renderValue);
  renderValue(defaultEngine);

  for (const id of ['local', 'text'] as const) {
    const entry = element('section');
    entry.className = 'settings-card public-engine';
    const name = element('h2', engines[id]);
    const info = element('p', id === 'local' ? t('languagePacksInSettings') : t('savedTextModel'));
    info.className = 'muted';
    const link = element('a', id === 'local' ? t('readingSettings') : t('aiModels'));
    link.href = id === 'local' ? '#reading' : '#models';
    const result = element('p');
    result.className = 'status';
    result.setAttribute('role', 'status');
    const action = defaultAction(id, result, id === 'local' || preferences.configured.includes('text'));
    if (id === 'text') updateTextOverview = (configured, model) => {
      textModel = model;
      action.setConfigured(configured);
      renderValue(defaultEngine);
    };
    entry.append(name, info, row(action.controls, link), result);
    sections.get('providers')!.append(entry);
  }
}
let updateTextOverview: ((configured: boolean, model?: string) => void) | undefined;

async function render() {
  await restrictStorage();
  const preferences = await prefs();
  displayDefault(preferences.engine);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.preferences) return;
    const before = (changes.preferences.oldValue as Partial<Prefs> | undefined)?.engine;
    const next = (changes.preferences.newValue as Partial<Prefs> | undefined)?.engine;
    if (next !== before) displayDefault(isEngine(next) ? next : defaults.engine);
  });
  const engine = engineMenu(element('select'), preferences.engine);
  defaultViews.add(current => { engine.value = current; });
  const area = select([['article',t('articleContent')],['all',t('entirePage')]],preferences.area);
  const direction = select(Object.entries(directionLabels), preferences.webDirection);
  const readingStatus = element('span');
  readingStatus.className = 'status';
  readingStatus.setAttribute('role', 'status');
  const save = button(t('saveReadingSettings'), () => run(
    savePrefs({ engine: engine.value as Engine, area: area.value as 'article' | 'all',
      webDirection: isWebDirection(direction.value) ? direction.value : preferences.webDirection })
      .then(() => { readingStatus.textContent = t('readingSettingsSaved'); }), readingStatus
  ));
  const shortcut = button(t('editSelectionShortcut'), () => run(chrome.tabs.create({ url:'chrome://extensions/shortcuts' })));
  const reading = sections.get('reading')!;
  const preferencesCard = element('section');
  preferencesCard.className = 'settings-card';
  preferencesCard.append(element('h2', t('webTranslation')));
  const fields = element('div');
  fields.className = 'setting-fields';
  fields.append(field(t('defaultTranslationEngine'), engine), field(t('webTranslationDirection'), direction), field(t('webTranslationScope'), area));
  const engineHint = element('p', t('webTranslationProviderHint'));
  engineHint.className = 'muted';
  preferencesCard.append(engineHint);
  save.classList.add('primary');
  preferencesCard.append(fields, row(save, readingStatus));
  reading.append(preferencesCard);

  const shortcutCard = element('section');
  shortcutCard.className = 'settings-card setting-line';
  const shortcutInfo = element('div');
  const shortcutTitle = element('h2', t('selectionShortcut'));
  const shortcutValue = element('kbd');
  const shortcutMessage = element('p');
  shortcutMessage.className = 'muted';
  shortcutMessage.setAttribute('role', 'status');
  let latestShortcutRead = 0;
  async function refreshShortcut() {
    const request = ++latestShortcutRead;
    try {
      const command = (await chrome.commands.getAll()).find(entry => entry.name === 'translate-selection');
      if (request !== latestShortcutRead) return;
      const value = command?.shortcut ?? '';
      shortcutValue.textContent = value;
      shortcutValue.hidden = !value;
      shortcutMessage.hidden = !!value;
      shortcutMessage.textContent = value ? '' : t('shortcutUnassigned');
    } catch {
      if (request !== latestShortcutRead) return;
      shortcutValue.hidden = true;
      shortcutMessage.hidden = false;
      shortcutMessage.textContent = t('shortcutReadFailed');
    }
  }
  window.addEventListener('focus', () => void refreshShortcut());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refreshShortcut();
  });
  const shortcutRefreshTimer = setInterval(() => {
    if (document.visibilityState === 'visible') void refreshShortcut();
  }, 1200);
  window.addEventListener('pagehide', () => clearInterval(shortcutRefreshTimer), { once: true });
  void refreshShortcut();
  shortcutInfo.append(shortcutTitle, shortcutValue, shortcutMessage);
  shortcutCard.append(shortcutInfo, shortcut);
  reading.append(shortcutCard);

  const local = element('section');
  local.className = 'settings-card setting-line local-card';
  const localInfo = element('div');
  localInfo.append(element('h2', t('chromeTranslation')));
  const overall = element('p'); overall.className = 'muted';
  let statusVersion = 0;
  async function refreshLanguagePack() {
    const version = ++statusVersion;
    const selectedDirection = isWebDirection(direction.value) ? direction.value : preferences.webDirection;
    try {
      const state = await localStatus(selectedDirection);
      if (statusVersion !== version) return;
      const name = directionLabels[selectedDirection];
      overall.textContent = state === 'available' ? t('pairLanguagePackReady', name) : state === 'unavailable' ? t('localLanguageUnavailable') : t('pairLanguagePackDownloadable', name);
    } catch { if (statusVersion === version) overall.textContent = t('languagePackCheckFailed'); }
  }
  direction.addEventListener('change', () => void refreshLanguagePack());
  void refreshLanguagePack();
  localInfo.append(overall);
  local.append(localInfo, button(t('enableLanguagePackForDirection'), () => {
    overall.textContent = t('preparingLanguagePack');
    run(enableLocal(value => { overall.textContent = t('downloadProgress', value); }, isWebDirection(direction.value) ? direction.value : preferences.webDirection)
      .then(() => { overall.textContent = t('languagePackReady'); }), overall);
  }));
  reading.append(local);

  const delivery = element('section');
  delivery.className = 'settings-card';
  delivery.append(element('h2', t('confirmBeforeSending')));
  const autoScreenshot = input('', '', 'checkbox');
  autoScreenshot.checked = preferences.screenshotAuto;
  const autoLabel = element('label', t('sendImageImmediately'));
  autoLabel.className = 'inline';
  autoLabel.prepend(autoScreenshot);
  const note = element('p', t('immediateSendDetails'));
  note.className = 'muted';
  const screenshotStatus = element('p');
  screenshotStatus.className = 'status';
  screenshotStatus.setAttribute('role', 'status');
  autoScreenshot.onchange = async () => {
    const choice = autoScreenshot.checked;
    autoScreenshot.disabled = true;
    try {
      await savePrefs({ screenshotAuto: choice });
      screenshotStatus.textContent = choice ? t('immediateSendEnabled') : t('immediateSendDisabled');
    } catch (error) {
      autoScreenshot.checked = !choice;
      screenshotStatus.textContent = errorText(error);
    } finally { autoScreenshot.disabled = false; }
  };
  delivery.append(autoLabel, note, screenshotStatus);
  sections.get('models')!.append(delivery);
  addDefaultOverview(preferences);
  for (const engine of openEngines) addPublicEngine(engine);
  for (const id of profileIds) await addProfile(id);
  const hidden = element('section');
  hidden.className = 'settings-card';
  hidden.append(element('h2', t('hiddenSites')));
  const sites = element('div'); hidden.append(sites);
  function draw(list: string[]) {
    sites.replaceChildren(...(list.length ? list.map(host => row(element('span',host),button(t('restore'),() => run((async () => {
      const next=(await prefs()).hidden.filter(x=>x!==host); await savePrefs({hidden:next}); draw(next);
    })())))) : [element('p',t('noHiddenSites'))]));
  }
  draw(preferences.hidden);
  sections.get('sites')!.append(hidden);
}

function addPublicEngine(engine: OpenEngine) {
  const card = element('section');
  card.className = 'settings-card public-engine';
  const title = element('h2', engines[engine]);
  const text = element('p', publicEngineDetails[engine]);
  text.className = 'muted';
  const result = element('p');
  result.className = 'status';
  result.setAttribute('role', 'status');
  const test = button(t('testConnection'), () => void (async () => {
    test.disabled = true;
    result.textContent = t('translatingTestSentence');
    try {
      const task: Task = { requestId: crypto.randomUUID(), articleId: 'test', generation: 0, engine,
        segments: [{ blockId: 'test', sourceRevision: 'demo', text: 'The library opens at nine.' }] };
      const translated = (await publicTranslate(engine, task, new AbortController().signal)).items[0]?.translatedText;
      if (!translated) throw new Error(t('missingTestTranslation'));
      result.textContent = t('testSucceeded') + ' ' + translated;
    } catch (error) { result.textContent = errorText(error); }
    finally { test.disabled = false; }
  })());
  const action = defaultAction(engine, result);
  card.append(title, text, row(action.controls, test), result);
  sections.get('providers')!.append(card);
}

const descriptions: Record<ProfileId,string> = {
  azure:t('azureDetails'),
  google:t('googleCloudDetails'),
  youdao:t('youdaoDetails'),
  text:t('textAiDetails'),
  vision:t('visionAiDetails')
};
function normalizedEndpoint(address: string | undefined) {
  if (!address) return undefined;
  try { return aiEndpoint(address); }
  catch { return undefined; }
}

function endpointMatch(address: string) {
  const normalized = normalizedEndpoint(address);
  return aiPresets.find(preset => {
    const endpoint = aiEndpoint(preset.endpoint);
    return normalized === endpoint || preset.id === 'deepseek' && normalized === 'https://api.deepseek.com/v1/chat/completions';
  });
}

function aiFields(kind: 'text' | 'vision', saved: { endpoint?: string; model?: string } | undefined, key: HTMLInputElement, reuse: HTMLInputElement) {
  const prior = saved?.endpoint;
  const presetField = select([
    ['', t('chooseProvider')],
    ...aiPresets.map(({ id, name }): [string, string] => [id, name]),
    ['custom', t('customProvider')]
  ], prior ? endpointMatch(prior)?.id ?? 'custom' : '');
  const endpoint = input(t('endpointPlaceholder'), prior && endpointMatch(prior) ? normalizedEndpoint(prior) : prior, 'url');
  const modelChoice = select([], '');
  const modelSearch = input(t('searchModelId'), '', 'search');
  const customModel = input(t('enterModelId'), saved?.model);
  const endpointRow = field(t('serviceEndpoint'), endpoint);
  const modelRow = field(t('model'), modelChoice);
  const searchRow = field(t('filterModels'), modelSearch);
  const customRow = field(t('modelId'), customModel);
  const catalogStatus = element('p');
  catalogStatus.className = 'status model-catalog-status';
  catalogStatus.setAttribute('role', 'status');
  const grid = element('div');
  grid.className = 'setting-fields ai-fields';
  grid.append(field(t('provider'), presetField), endpointRow);

  const models = element('div');
  models.className = 'setting-fields ai-fields';
  models.append(searchRow, modelRow, customRow);
  let catalog: CatalogModel[] = [];
  let knownTextOnly = new Set<string>();
  let mode: 'catalog' | 'manual' = 'manual';
  let pending: AbortController | undefined;
  const manual = 'manual';
  const activePreset = () => aiPresets.find(preset => preset.id === presetField.value);
  const modelValue = () => mode === 'catalog' ? modelChoice.value.slice(6) : customModel.value.trim();

  function updateVisibility() {
    models.hidden = !presetField.value;
    modelRow.hidden = !catalog.length;
    searchRow.hidden = modelRow.hidden;
    customRow.hidden = mode !== 'manual';
    endpointRow.hidden = !presetField.value;
    endpoint.readOnly = Boolean(activePreset());
  }

  function drawCatalog(preferred = modelValue()) {
    const query = modelSearch.value.trim().toLowerCase();
    const visible = catalog.filter(item => item.id.toLowerCase().includes(query) || item.id === preferred);
    const blank = element('option', t('chooseModel'));
    blank.value = '';
    const manualOption = element('option', t('enterModelManually'));
    manualOption.value = manual;
    const optionFor = (item: CatalogModel) => {
      const option = element('option', item.id);
      option.value = 'model:' + item.id;
      return option;
    };
    modelChoice.replaceChildren(blank);
    if (kind === 'vision') {
      for (const imageSupport of [true, undefined]) {
        const entries = visible.filter(item => item.vision === imageSupport);
        if (!entries.length) continue;
        const group = element('optgroup');
        group.label = imageSupport ? t('supportsImages') : t('imageCapabilitiesUnverified');
        group.append(...entries.map(optionFor));
        modelChoice.append(group);
      }
    } else modelChoice.append(...visible.map(optionFor));
    modelChoice.append(manualOption);
    if (catalog.some(item => item.id === preferred)) {
      mode = 'catalog';
      modelChoice.value = 'model:' + preferred;
    } else if (preferred) {
      mode = 'manual';
      customModel.value = preferred;
      modelChoice.value = manual;
    } else {
      mode = 'catalog';
      modelChoice.value = '';
    }
    updateVisibility();
  }

  function clearCatalog() {
    const preferred = modelValue();
    pending?.abort();
    pending = undefined;
    catalog = [];
    knownTextOnly.clear();
    modelSearch.value = '';
    customModel.value = preferred;
    mode = 'manual';
    catalogStatus.textContent = '';
    updateVisibility();
  }

  // Keep the user's custom address and model draft when they switch providers to compare.
  let draft = { endpoint: prior && !activePreset() ? prior : '', model: prior && !activePreset() ? saved?.model ?? '' : '' };
  let previousProvider = presetField.value;
  let previousEndpoint = normalizedEndpoint(endpoint.value);
  presetField.onchange = () => {
    if (previousProvider === 'custom') draft = { endpoint: endpoint.value, model: modelValue() };
    clearCatalog();
    previousProvider = presetField.value;
    const selected = activePreset();
    endpoint.value = selected?.endpoint ?? draft.endpoint;
    previousEndpoint = normalizedEndpoint(endpoint.value);
    key.value = '';
    reuse.checked = false;
    customModel.value = selected ? '' : draft.model;
    updateVisibility();
  };
  modelChoice.onchange = () => {
    mode = modelChoice.value === manual ? 'manual' : 'catalog';
    updateVisibility();
  };
  modelSearch.oninput = () => drawCatalog();
  endpoint.oninput = () => {
    const current = normalizedEndpoint(endpoint.value);
    if (current === previousEndpoint) return;
    key.value = '';
    reuse.checked = false;
    clearCatalog();
    previousEndpoint = current;
  };
  key.addEventListener('input', clearCatalog);
  reuse.addEventListener('change', clearCatalog);

  function getEndpoint() {
    if (!presetField.value) throw new Error(t('providerRequired'));
    const address = normalizedEndpoint(endpoint.value.trim());
    if (!address) throw new Error(t('validHttpsRequired'));
    return address;
  }

  updateVisibility();
  return {
    grid,
    models,
    catalogStatus,
    clearCatalog,
    endpoint: () => normalizedEndpoint(endpoint.value.trim()),
    getEndpoint,
    async list(credentials: (address: string) => Promise<string>) {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      catalogStatus.textContent = t('loadingModels');
      try {
        const address = getEndpoint();
        const provider = activePreset()?.id ?? endpointMatch(address)?.id;
        const apiKey = await credentials(address);
        controller.signal.throwIfAborted();
        const remote = await loadModelCatalog(address, apiKey, provider, controller.signal);
        if (pending !== controller) return;
        const selected = modelValue();
        knownTextOnly = new Set(remote.filter(item => item.vision === false).map(item => item.id));
        catalog = remote.filter(model => kind === 'text' || model.vision !== false);
        if (!catalog.length) {
          mode = 'manual';
          customModel.value = selected;
          updateVisibility();
          catalogStatus.textContent = t('noSelectableModels');
          return;
        }
        drawCatalog(selected);
        catalogStatus.textContent = t('modelsFound', catalog.length);
      } catch (error) {
        if (!controller.signal.aborted) catalogStatus.textContent = errorText(error);
      } finally {
        if (pending === controller) pending = undefined;
      }
    },
    values() {
      const address = getEndpoint();
      const model = modelValue();
      if (!model) throw new Error(t('modelRequired'));
      if (kind === 'vision' && knownTextOnly.has(model)) {
        throw new Error(t('textOnlyModel'));
      }
      return { address, model };
    }
  };
}

async function addProfile(id: ProfileId) {
  const card = element('details');
  card.className = 'settings-card service-card';
  const section = element('fieldset');
  const title = id === 'vision' ? t('customVisionAi') : id === 'text' ? t('customTextAi') : engines[id];
  const state = element('p'); state.className = 'status'; state.setAttribute('role','status');
  const saved = await profileState(id);
  const action = id === 'vision' ? undefined : defaultAction(id, state, saved.hasKey);
  const summary = element('summary');
  const summaryLabel = element('span', title);
  const stateBadge = element('span');
  stateBadge.className = 'service-state';
  summary.append(summaryLabel, stateBadge);
  card.append(summary, section);
  card.addEventListener('toggle', () => {
    if (!card.open) return;
    for (const item of card.parentElement?.querySelectorAll('details[open]') ?? []) {
      if (item !== card) (item as HTMLDetailsElement).open = false;
    }
  });
  const key = input(id === 'youdao' ? t('applicationKey') : t('apiKey'), '', 'password');
  const region = input(t('regionPlaceholder'),saved.config?.region);
  const appId = input(t('youdaoAppId'),saved.config?.appId);
  const remember = input('', '', 'checkbox'); remember.checked = saved.remembered;
  const rememberField = element('label',t('rememberKey')); rememberField.className = 'inline'; rememberField.prepend(remember);
  const isAI = id === 'text' || id === 'vision';
  const shared = element('input'); shared.type = 'checkbox';
  const reuseLabel = element('label', t('reuseTextKey'));
  reuseLabel.className = 'inline';
  reuseLabel.prepend(shared);
  const ai = isAI ? aiFields(id, saved.config, key, shared) : undefined;
  let stored = saved;
  let revision = 0;
  function updateKeyMarker() {
    const destination = ai?.endpoint();
    const knownDestination = !ai || Boolean(destination && destination === normalizedEndpoint(stored.config?.endpoint));
    key.placeholder = stored.hasKey && knownDestination ? t('keepSavedKey') : id === 'youdao' ? t('applicationKey') : t('apiKey');
  }
  const resetFeedback = () => { revision++; state.textContent = ''; updateKeyMarker(); };
  section.addEventListener('input', resetFeedback);
  section.addEventListener('change', resetFeedback);
  const statusSaved = async (feedback?: string) => {
    const current = await profileState(id);
    stored = current;
    updateKeyMarker();
    stateBadge.textContent = current.hasKey ? t('configured') : t('notConfigured');
    stateBadge.dataset.ready = String(current.hasKey);
    action?.setConfigured(current.hasKey);
    if (id === 'text') updateTextOverview?.(current.hasKey, current.config?.model);
    state.textContent = feedback ?? (current.hasKey ? (current.remembered ? t('savedOnDevice') : t('savedForSession')) : '');
  };
  async function aiKey(address: string) {
    const typed = key.value.trim();
    if (typed) return typed;
    if (id === 'vision' && shared.checked) {
      const sharedProfile = await profile('text');
      const sharedEndpoint = normalizedEndpoint(sharedProfile?.endpoint);
      if (sharedProfile && sharedEndpoint && new URL(sharedEndpoint).origin === new URL(address).origin) return sharedProfile.key;
      throw new Error(t('sameOriginKeyRequired'));
    }
    const old = await profile(id);
    if (old?.key && normalizedEndpoint(old.endpoint) === address) return old.key;
    throw new Error(t('apiKeyRequired'));
  }

  async function proposed(): Promise<Profile> {
    if (ai) {
      const { address, model } = ai.values();
      return { endpoint: address, model, key: await aiKey(address) };
    }
    const old = await profile(id);
    const config: Profile = { key: key.value.trim() || old?.key || '' };
    if (id === 'azure') config.region = region.value.trim();
    if (id === 'youdao') {
      config.appId = appId.value.trim();
      if (!config.appId) throw new Error(t('youdaoAppIdRequired'));
      if (old?.appId !== config.appId && !key.value.trim()) throw new Error(t('youdaoAppKeyChanged'));
    }
    if (!config.key) throw new Error(t('serviceKeyRequired'));
    return config;
  }
  const save = button(t('save'), () => run((async () => {
    await saveProfile(id,await proposed(),remember.checked); key.value = ''; await statusSaved();
  })(),state));
  const test = button(t('testConnection'), () => void (async () => {
    const version = revision;
    test.disabled = true;
    try {
      const config = await proposed();
      if (version !== revision) return;
      state.textContent = t('sendingSample');
      if (id === 'text') await testText(config);
      else if (id === 'vision') {
        const blob = await (await fetch('vision-test.png')).blob();
        const data = await new Promise<string>((resolve,reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob);
        });
        const result = await visionTranslate(data,'en-zh',config,new AbortController().signal);
        if (!result.blocks.some(block => /eclair/i.test(block.source))) throw new Error(t('visionTestFailed'));
      } else {
        const task: Task = { requestId: crypto.randomUUID(), articleId:'test', generation:0, engine:id,
          segments:[{blockId:'test',sourceRevision:'demo',text:'Read the next paragraph.'}] };
        const result = await machineTranslate(task,config,new AbortController().signal);
        if (!result.items[0].translatedText) throw new Error(t('providerMissingTestTranslation'));
      }
      if (version === revision) state.textContent = t('testSucceeded');
    } catch (error) {
      if (version === revision) state.textContent = errorText(error);
    } finally { test.disabled = false; }
  })());
  const remove = button(t('removeCredentials'), () => run(saveProfile(id,undefined).then(() => { key.value = ''; ai?.clearCatalog(); return statusSaved(t('credentialsRemoved')); }),state));
  const legend = element('legend', title);
  legend.className = 'sr-only';
  const description = element('p', descriptions[id]);
  description.className = 'service-description';
  section.append(legend, description);
  if (ai) {
    section.append(ai.grid);
    if (id === 'vision') section.append(reuseLabel);
  }
  if (id === 'azure') section.append(field(t('azureRegion'),region));
  if (id === 'youdao') section.append(field(t('applicationId'),appId));
  save.classList.add('primary');
  remove.classList.add('quiet');
  section.append(field(t('key'),key));
  if (ai) {
    const list = button(t('getModels'), () => void ai.list(aiKey));
    section.append(row(list, ai.catalogStatus), ai.models);
  }
  section.append(rememberField, row(save, test, ...(action ? [action.controls] : []), remove), state);
  sections.get(isAI ? 'models' : 'providers')!.append(card);
  await statusSaved();
}
run(render());
