// Danh sách dịch vụ AI, theo thứ tự hiện trong Cài đặt. Muốn thêm dịch vụ tương thích OpenAI: thêm một dòng ở đây.
// editable = cho sửa địa chỉ; keyless = key không bắt buộc; model = model mặc định; pick = mẫu tên model nên gợi ý
export const GROUPS = { top: 'Phổ biến', more: 'Hãng khác', hub: 'Một key dùng nhiều AI', own: 'Chạy trên máy hoặc tự nhập' };
export const PROVIDERS = {
  gemini: { group: 'top', name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey', model: 'gemini-3.8-flash', pick: /^gemini-[\d.]+-flash$/,
    note: 'Gói miễn phí cho Google dùng dữ liệu để cải thiện sản phẩm. Chat với khách thật nên dùng gói trả phí.' },
  openai: { group: 'top', name: 'OpenAI (ChatGPT)', baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', model: '', pick: /^gpt-[\d.]+-mini$/ },
  anthropic: { group: 'top', name: 'Anthropic (Claude)', baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://platform.claude.com/settings/keys', model: 'claude-haiku-5-5', pick: /haiku/, kind: 'anthropic' },
  deepseek: { group: 'top', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', keyUrl: 'https://platform.deepseek.com/api_keys', model: '', pick: /^deepseek-(chat|.*flash)/ },
  xai: { group: 'more', name: 'xAI (Grok)', baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai', model: '', pick: /^grok-(?!.*(code|build)).*/ },
  mistral: { group: 'more', name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys', model: '', pick: /^mistral-(small|medium)-latest$/ },
  qwen: { group: 'more', name: 'Alibaba (Qwen)', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://bailian.console.alibabacloud.com', model: '', pick: /^qwen[\d.]*-(flash|plus)$/, editable: true,
    note: 'Địa chỉ điền sẵn dành cho key vùng Singapore. Key vùng khác thì sửa địa chỉ theo trang Alibaba Cloud Model Studio.' },
  moonshot: { group: 'more', name: 'Moonshot (Kimi)', baseUrl: 'https://api.moonshot.ai/v1', keyUrl: 'https://platform.kimi.ai/console/api-keys', model: '', pick: /^kimi-(?!.*(code|thinking)).*/ },
  minimax: { group: 'more', name: 'MiniMax', baseUrl: 'https://api.minimax.io/v1', keyUrl: 'https://platform.minimax.io/console/keys', model: '', pick: /^MiniMax-M[\d.]+$/ },
  groq: { group: 'more', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys', model: 'openai/gpt-oss-120b' },
  openrouter: { group: 'hub', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', model: '' },
  omniroute: { group: 'hub', name: 'OmniRoute (combo)', baseUrl: 'http://localhost:20128/v1', keyUrl: 'http://localhost:20128/dashboard', model: '', editable: true, keyless: true, slow: true,
    note: 'Mở OmniRoute trước. Nếu nó chạy ở máy khác, nhập IP của máy đó, ví dụ 192.168.1.20:20128. Tin nhắn của khách sẽ đi tới các dịch vụ nằm trong combo bạn chọn.' },
  ollama: { group: 'own', name: 'Ollama (chạy trên máy)', baseUrl: 'http://localhost:11434/v1', keyUrl: '', model: '', editable: true, keyless: true, slow: true },
  custom: { group: 'own', name: 'Khác (tương thích OpenAI)', baseUrl: '', keyUrl: '', model: '', editable: true, keyless: true, slow: true, note: 'Nhập địa chỉ gốc, thường kết thúc bằng /v1.' },
};
