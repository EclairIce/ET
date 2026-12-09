export interface AiPreset {
  id: string;
  name: string;
  endpoint: string;
}

export const aiPresets: readonly AiPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT)',
    endpoint: 'https://api.openai.com/v1'
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    endpoint: 'https://api.deepseek.com'
  }
];
