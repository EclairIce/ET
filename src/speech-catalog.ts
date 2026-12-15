import type { CloudSpeech } from './contracts';
import { t } from './i18n';
import { speechDefaults } from './cloud-speech';

export type Choice = [id: string, label: string];
const zh = t('uiLanguage').startsWith('zh');

const alternatives: Record<CloudSpeech, string[]> = {
  google: ['gemini-3.8-flash-lite-tts'],
  openai: ['gpt-realtime-2.1'],
  qwen: ['qwen3-tts-flash-2025-11-27'],
  doubao: ['seed-tts-1.0', 'seed-tts-1.0-concurr']
};

export function builtinModels(provider: CloudSpeech): Choice[] {
  return [speechDefaults[provider].model, ...alternatives[provider]].map(id => [id, id]);
}

const gemini = [
  'Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe',
  'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib', 'Rasalgethi',
  'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi',
  'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat'
];
const realtime = ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'];
const qwen: Choice[] = [
  ['Cherry','芊悦'], ['Serena','苏瑶'], ['Ethan','晨煦'], ['Chelsie','千雪'], ['Momo','茉兔'],
  ['Vivian','十三'], ['Moon','月白'], ['Maia','四月'], ['Kai','凯'], ['Nofish','不吃鱼'], ['Bella','萌宝'],
  ['Jennifer','詹妮弗'], ['Ryan','甜茶'], ['Katerina','卡捷琳娜'], ['Aiden','艾登'], ['Eldric Sage','沧明子'],
  ['Mia','乖小妹'], ['Mochi','沙小弥'], ['Bellona','燕铮莺'], ['Vincent','田叔'], ['Bunny','萌小姬'],
  ['Neil','阿闻'], ['Elias','墨讲师'], ['Arthur','徐大爷'], ['Nini','邻家妹妹'], ['Seren','小婉'],
  ['Pip','顽屁小孩'], ['Stella','少女阿月'], ['Bodega','博德加'], ['Sonrisa','索尼莎'], ['Alek','阿列克'],
  ['Dolce','多尔切'], ['Sohee','素熙'], ['Ono Anna','小野杏'], ['Lenn','莱恩'], ['Emilien','埃米尔安'],
  ['Andre','安德雷'], ['Radio Gol','拉迪奥·戈尔'], ['Jada','上海 · 阿珍'], ['Dylan','北京 · 晓东'],
  ['Li','南京 · 老李'], ['Marcus','陕西 · 秦川'], ['Roy','闽南 · 阿杰'], ['Peter','天津 · 李彼得'],
  ['Sunny','四川 · 晴儿'], ['Eric','四川 · 程川'], ['Rocky','粤语 · 阿强'], ['Kiki','粤语 · 阿清']
];
const seed2: Choice[] = [
  ['zh_female_vv_uranus_bigtts','Vivi'], ['zh_female_xiaohe_uranus_bigtts','小何'],
  ['zh_male_m191_uranus_bigtts','云舟'], ['zh_male_taocheng_uranus_bigtts','小天'],
  ['zh_male_jieshuoxiaoming_uranus_bigtts','解说小明'], ['zh_male_wennuanahu_uranus_bigtts','温暖阿虎'],
  ['ICL_uranus_en_female_charlie_tob','Charlie · US'], ['ICL_uranus_en_male_alastor_tob','Alastor · UK'],
  ['ICL_uranus_en_male_ethan_tob','Ethan · AU']
];
const seed1: Choice[] = [
  ['zh_female_shuangkuaisisi_moon_bigtts','爽快思思'], ['zh_female_cancan_mars_bigtts','灿灿'],
  ['zh_female_qingchezizi_moon_bigtts','清澈梓梓'], ['zh_male_jieshuoxiaoming_moon_bigtts','解说小明'],
  ['zh_male_linjiananhai_moon_bigtts','邻家男孩'], ['zh_male_wenrouxiaoge_mars_bigtts','温柔小哥']
];

export function builtinVoices(provider: CloudSpeech, model: string): Choice[] {
  if (provider === 'google' || provider === 'openai') {
    return (provider === 'google' ? gemini : realtime).map(id => [id, id]);
  }
  const voices = provider === 'doubao' ? (model.startsWith('seed-tts-1.') ? seed1 : seed2)
    : model === 'qwen3-tts-flash-2025-11-27' ? qwen.slice(0, 17) : qwen;
  return voices.map(([id, name]) => [id, zh ? name + ' · ' + id : id]);
}
