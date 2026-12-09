import { button, element, engines, engineLabel, errorText, defaults, engineMenu, isEngine, openEngines, publicEngineDetails, directionLabels, isWebDirection, type Engine, type Prefs, type OpenEngine, type Profile, type ProfileId, type Task } from './contracts';
import { loadModelCatalog, type CatalogModel } from './model-catalog';
import { aiPresets } from './ai-presets';
import { aiEndpoint, machineTranslate, testText, visionTranslate } from './providers';
import { enableLocal, localStatus } from './local';
import { prefs, profile, profileIds, profileState, restrictStorage, savePrefs, saveProfile } from './store';
import { saveTheme, themes, watchTheme, type Theme } from './theme';
import { publicTranslate } from './public-translation';

const root = document.querySelector<HTMLElement>('#app')!;
const frame = element('div');
frame.className = 'settings-frame';
const heading = element('header');
const icon = element('img');
icon.src = 'et.png';
icon.alt = '';
heading.append(icon, element('strong', 'Eclair Tools'), element('span', '设置'));
const layout = element('div');
layout.className = 'settings-layout';
const navigation = element('nav');
navigation.className = 'settings-nav';
navigation.setAttribute('aria-label', '设置分类');
const workspace = element('div');
workspace.className = 'settings-workspace';
layout.append(navigation, workspace);
frame.append(heading, layout);
root.append(frame);

const groups = [
  { label: '阅读', items: [['reading', '阅读设置']] },
  { label: '服务与模型', items: [['providers', '翻译服务'], ['models', 'AI 模型']] },
  { label: '站点', items: [['sites', '网站管理']] },
  { label: '偏好', items: [['appearance', '外观']] }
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
  const description = element('p', '设置页、工具栏弹窗和结果侧栏会一起切换。');
  description.className = 'muted appearance-description';
  const choices = element('fieldset');
  choices.className = 'theme-list';
  const legend = element('legend', '界面主题');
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
    const wordmark = element('strong', 'Eclair Tools');
    const navigation = element('span', '阅读');
    const action = element('span', '切换双语');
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
        feedback.textContent = '已应用 ' + theme.label + '。';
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
  const badge = element('span', '网页默认');
  badge.className = 'engine-default-badge';
  const select = button('设为网页默认', () => void (async () => {
    select.disabled = true;
    try {
      await savePrefs({ engine });
      displayDefault(engine);
      status.textContent = '已将「' + engines[engine] + '」设为网页默认。';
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
  const heading = element('h2', '网页默认翻译服务');
  const value = element('strong');
  value.setAttribute('role', 'status');
  const notes = element('p', '新打开或刷新页面后，点击页内 ET 会使用此服务。工具栏可以临时切换本页服务。');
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
    const info = element('p', id === 'local' ? '语言包可在「阅读设置」中启用。' : '使用「AI 模型」里保存的文本模型。');
    info.className = 'muted';
    const link = element('a', id === 'local' ? '阅读设置' : 'AI 模型');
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
  const area = select([['article','正文'],['all','整页']],preferences.area);
  const direction = select(Object.entries(directionLabels), preferences.webDirection);
  const readingStatus = element('span');
  readingStatus.className = 'status';
  readingStatus.setAttribute('role', 'status');
  const save = button('保存阅读设置', () => run(
    savePrefs({ engine: engine.value as Engine, area: area.value as 'article' | 'all',
      webDirection: isWebDirection(direction.value) ? direction.value : preferences.webDirection })
      .then(() => { readingStatus.textContent = '已保存阅读设置。'; }), readingStatus
  ));
  const shortcut = button('修改划词快捷键', () => run(chrome.tabs.create({ url:'chrome://extensions/shortcuts' })));
  const reading = sections.get('reading')!;
  const preferencesCard = element('section');
  preferencesCard.className = 'settings-card';
  preferencesCard.append(element('h2', '网页翻译'));
  const fields = element('div');
  fields.className = 'setting-fields';
  fields.append(field('默认翻译引擎', engine), field('网页翻译方向', direction), field('网页翻译范围', area));
  const engineHint = element('p', '工具栏的「本页翻译服务」可临时切换。选自定义文本 AI 时，网页和划词使用已配置的文本模型。');
  engineHint.className = 'muted';
  preferencesCard.append(engineHint);
  save.classList.add('primary');
  preferencesCard.append(fields, row(save, readingStatus));
  reading.append(preferencesCard);

  const shortcutCard = element('section');
  shortcutCard.className = 'settings-card setting-line';
  const shortcutInfo = element('div');
  const shortcutTitle = element('h2', '划词快捷键');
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
      shortcutMessage.textContent = value ? '' : '未绑定，可在 Chrome 中设置。';
    } catch {
      if (request !== latestShortcutRead) return;
      shortcutValue.hidden = true;
      shortcutMessage.hidden = false;
      shortcutMessage.textContent = '无法读取 Chrome 快捷键。';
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
  localInfo.append(element('h2', 'Chrome 本地翻译'));
  const overall = element('p'); overall.className = 'muted';
  let statusVersion = 0;
  async function refreshLanguagePack() {
    const version = ++statusVersion;
    const selectedDirection = isWebDirection(direction.value) ? direction.value : preferences.webDirection;
    try {
      const state = await localStatus(selectedDirection);
      if (statusVersion !== version) return;
      const name = directionLabels[selectedDirection];
      overall.textContent = state === 'available' ? name + '语言包已就绪。' : state === 'unavailable' ? '当前 Chrome 或语言对不可用。' : name + '语言包可以下载。';
    } catch { if (statusVersion === version) overall.textContent = '无法检查本地语言包。'; }
  }
  direction.addEventListener('change', () => void refreshLanguagePack());
  void refreshLanguagePack();
  localInfo.append(overall);
  local.append(localInfo, button('启用或下载当前方向的语言包', () => {
    overall.textContent = '正在准备语言包…';
    run(enableLocal(value => { overall.textContent = '进度 ' + value + '%'; }, isWebDirection(direction.value) ? direction.value : preferences.webDirection)
      .then(() => { overall.textContent = '语言包已就绪。'; }), overall);
  }));
  reading.append(local);

  const delivery = element('section');
  delivery.className = 'settings-card';
  delivery.append(element('h2', '发送前确认'));
  const autoScreenshot = input('', '', 'checkbox');
  autoScreenshot.checked = preferences.screenshotAuto;
  const autoLabel = element('label', '取得图片后立即发送给视觉 AI');
  autoLabel.className = 'inline';
  autoLabel.prepend(autoScreenshot);
  const note = element('p', '适用于手动框选和粘贴图片。关闭时，两种图片都先预览再发送。总结全文和选中文字始终需要确认。');
  note.className = 'muted';
  const screenshotStatus = element('p');
  screenshotStatus.className = 'status';
  screenshotStatus.setAttribute('role', 'status');
  autoScreenshot.onchange = async () => {
    const choice = autoScreenshot.checked;
    autoScreenshot.disabled = true;
    try {
      await savePrefs({ screenshotAuto: choice });
      screenshotStatus.textContent = choice ? '已开启截图即时翻译。' : '截图翻译会先显示发送预览。';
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
  hidden.append(element('h2', '已隐藏 ET 的网站'));
  const sites = element('div'); hidden.append(sites);
  function draw(list: string[]) {
    sites.replaceChildren(...(list.length ? list.map(host => row(element('span',host),button('恢复',() => run((async () => {
      const next=(await prefs()).hidden.filter(x=>x!==host); await savePrefs({hidden:next}); draw(next);
    })())))) : [element('p','目前在所有允许访问的普通网站显示 ET。')]));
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
  const test = button('测试连接', () => void (async () => {
    test.disabled = true;
    result.textContent = '正在翻译内置测试句…';
    try {
      const task: Task = { requestId: crypto.randomUUID(), articleId: 'test', generation: 0, engine,
        segments: [{ blockId: 'test', sourceRevision: 'demo', text: 'The library opens at nine.' }] };
      const translated = (await publicTranslate(engine, task, new AbortController().signal)).items[0]?.translatedText;
      if (!translated) throw new Error('服务没有返回测试译文。');
      result.textContent = '测试成功。' + translated;
    } catch (error) { result.textContent = errorText(error); }
    finally { test.disabled = false; }
  })());
  const action = defaultAction(engine, result);
  card.append(title, text, row(action.controls, test), result);
  sections.get('providers')!.append(card);
}

const descriptions: Record<ProfileId,string> = {
  azure:'Azure Translator v3。F0 额度由微软按账号计算。',
  google:'Google Cloud Translation Basic v2。超出免费抵扣可能计费。',
  youdao:'有道智云文本翻译。按服务商余额、体验金和规则计费。',
  text:'OpenAI Chat Completions 兼容协议，用于文章总结、AI 重译和 AI 网页翻译。',
  vision:'OpenAI Chat Completions 兼容协议。请选择能提交 PNG 图片的模型。'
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
    ['', '请选择服务商'],
    ...aiPresets.map(({ id, name }): [string, string] => [id, name]),
    ['custom', '自定义兼容服务']
  ], prior ? endpointMatch(prior)?.id ?? 'custom' : '');
  const endpoint = input('https://服务地址/v1', prior && endpointMatch(prior) ? normalizedEndpoint(prior) : prior, 'url');
  const modelChoice = select([], '');
  const modelSearch = input('搜索模型 ID', '', 'search');
  const customModel = input('输入模型 ID', saved?.model);
  const endpointRow = field('服务地址', endpoint);
  const modelRow = field('模型', modelChoice);
  const searchRow = field('筛选模型', modelSearch);
  const customRow = field('模型 ID', customModel);
  const catalogStatus = element('p');
  catalogStatus.className = 'status model-catalog-status';
  catalogStatus.setAttribute('role', 'status');
  const grid = element('div');
  grid.className = 'setting-fields ai-fields';
  grid.append(field('服务商', presetField), endpointRow);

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
    const blank = element('option', '请选择模型');
    blank.value = '';
    const manualOption = element('option', '手动填写模型 ID');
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
        group.label = imageSupport ? '支持图片输入' : '图片能力需测试';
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
    if (!presetField.value) throw new Error('请先选择 AI 服务商。');
    const address = normalizedEndpoint(endpoint.value.trim());
    if (!address) throw new Error('请填写有效的 HTTPS 服务地址。');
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
      catalogStatus.textContent = '正在获取模型…';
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
          catalogStatus.textContent = '没有返回可选模型，可以手动填写模型 ID。';
          return;
        }
        drawCatalog(selected);
        catalogStatus.textContent = '获取到 ' + catalog.length + ' 个模型。';
      } catch (error) {
        if (!controller.signal.aborted) catalogStatus.textContent = errorText(error);
      } finally {
        if (pending === controller) pending = undefined;
      }
    },
    values() {
      const address = getEndpoint();
      const model = modelValue();
      if (!model) throw new Error('请选择一个模型，或填写模型 ID。');
      if (kind === 'vision' && knownTextOnly.has(model)) {
        throw new Error('此模型只处理文本，请选择支持图片输入的模型。');
      }
      return { address, model };
    }
  };
}

async function addProfile(id: ProfileId) {
  const card = element('details');
  card.className = 'settings-card service-card';
  const section = element('fieldset');
  const title = id === 'vision' ? '自定义视觉 AI' : id === 'text' ? '自定义文本 AI' : engines[id];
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
  const key = input(id === 'youdao' ? '应用密钥' : 'API 密钥', '', 'password');
  const region = input('区域，例如 eastasia',saved.config?.region);
  const appId = input('有道应用 ID',saved.config?.appId);
  const remember = input('', '', 'checkbox'); remember.checked = saved.remembered;
  const rememberField = element('label','在此设备记住密钥'); rememberField.className = 'inline'; rememberField.prepend(remember);
  const isAI = id === 'text' || id === 'vision';
  const shared = element('input'); shared.type = 'checkbox';
  const reuseLabel = element('label', '沿用文本 AI 的密钥（仅同一服务源）');
  reuseLabel.className = 'inline';
  reuseLabel.prepend(shared);
  const ai = isAI ? aiFields(id, saved.config, key, shared) : undefined;
  let stored = saved;
  let revision = 0;
  function updateKeyMarker() {
    const destination = ai?.endpoint();
    const knownDestination = !ai || Boolean(destination && destination === normalizedEndpoint(stored.config?.endpoint));
    key.placeholder = stored.hasKey && knownDestination ? '已保存密钥，留空保留' : id === 'youdao' ? '应用密钥' : 'API 密钥';
  }
  const resetFeedback = () => { revision++; state.textContent = ''; updateKeyMarker(); };
  section.addEventListener('input', resetFeedback);
  section.addEventListener('change', resetFeedback);
  const statusSaved = async (feedback?: string) => {
    const current = await profileState(id);
    stored = current;
    updateKeyMarker();
    stateBadge.textContent = current.hasKey ? '已配置' : '未配置';
    stateBadge.dataset.ready = String(current.hasKey);
    action?.setConfigured(current.hasKey);
    if (id === 'text') updateTextOverview?.(current.hasKey, current.config?.model);
    state.textContent = feedback ?? (current.hasKey ? (current.remembered ? '已保存在此设备。' : '已保存在本次浏览器会话。') : '');
  };
  async function aiKey(address: string) {
    const typed = key.value.trim();
    if (typed) return typed;
    if (id === 'vision' && shared.checked) {
      const sharedProfile = await profile('text');
      const sharedEndpoint = normalizedEndpoint(sharedProfile?.endpoint);
      if (sharedProfile && sharedEndpoint && new URL(sharedEndpoint).origin === new URL(address).origin) return sharedProfile.key;
      throw new Error('只有同一服务源可以复用文本密钥。');
    }
    const old = await profile(id);
    if (old?.key && normalizedEndpoint(old.endpoint) === address) return old.key;
    throw new Error('请填写所选服务的 API 密钥。');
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
      if (!config.appId) throw new Error('请填写有道应用 ID。');
      if (old?.appId !== config.appId && !key.value.trim()) throw new Error('更换有道应用后请重新填写应用密钥。');
    }
    if (!config.key) throw new Error('请填写服务密钥。');
    return config;
  }
  const save = button('保存', () => run((async () => {
    await saveProfile(id,await proposed(),remember.checked); key.value = ''; await statusSaved();
  })(),state));
  const test = button('测试连接', () => void (async () => {
    const version = revision;
    test.disabled = true;
    try {
      const config = await proposed();
      if (version !== revision) return;
      state.textContent = '正在发送内置测试内容…';
      if (id === 'text') await testText(config);
      else if (id === 'vision') {
        const blob = await (await fetch('vision-test.png')).blob();
        const data = await new Promise<string>((resolve,reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob);
        });
        const result = await visionTranslate(data,'en-zh',config,new AbortController().signal);
        if (!result.blocks.some(block => /eclair/i.test(block.source))) throw new Error('模型未正确读取测试图片，请检查视觉能力。');
      } else {
        const task: Task = { requestId: crypto.randomUUID(), articleId:'test', generation:0, engine:id,
          segments:[{blockId:'test',sourceRevision:'demo',text:'Read the next paragraph.'}] };
        const result = await machineTranslate(task,config,new AbortController().signal);
        if (!result.items[0].translatedText) throw new Error('服务未返回测试译文。');
      }
      if (version === revision) state.textContent = '测试成功。';
    } catch (error) {
      if (version === revision) state.textContent = errorText(error);
    } finally { test.disabled = false; }
  })());
  const remove = button('删除凭据', () => run(saveProfile(id,undefined).then(() => { key.value = ''; ai?.clearCatalog(); return statusSaved('已删除凭据。'); }),state));
  const legend = element('legend', title);
  legend.className = 'sr-only';
  const description = element('p', descriptions[id]);
  description.className = 'service-description';
  section.append(legend, description);
  if (ai) {
    section.append(ai.grid);
    if (id === 'vision') section.append(reuseLabel);
  }
  if (id === 'azure') section.append(field('区域（区域资源需填）',region));
  if (id === 'youdao') section.append(field('应用 ID',appId));
  save.classList.add('primary');
  remove.classList.add('quiet');
  section.append(field('密钥',key));
  if (ai) {
    const list = button('获取模型', () => void ai.list(aiKey));
    section.append(row(list, ai.catalogStatus), ai.models);
  }
  section.append(rememberField, row(save, test, ...(action ? [action.controls] : []), remove), state);
  sections.get(isAI ? 'models' : 'providers')!.append(card);
  await statusSaved();
}
run(render());
