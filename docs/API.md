# Проверенные контракты API

- Телемост: GET /v1/telemost-api/chats, GET /chats/{chat_id}/messages, OAuth, iteration_key, unread_only. https://yandex.ru/dev/yandex-360/telemost/ru/messages/messages-get
- OAuth: ручной токен официально документирован. PKCE без секрета описан в https://yandex.ru/dev/id/doc/ru/codes/screen-code; интеграция с пользовательским OAuth-приложением требует отдельной проверки. https://yandex.ru/dev/yandex-360/telemost/ru/access
- Kaiten: Bearer, /api/v1/spaces, /spaces/{space_id}/boards, /cards, limit/offset. https://developers.kaiten.ru/
- OpenAI: ключи в клиентских средах не рекомендуются. https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety
- DeepSeek: https://api-docs.deepseek.com/api/create-chat-completion/
- Ollama: https://docs.ollama.com/faq
- GigaChat: https://developers.sber.ru/docs/ru/gigachat/api/reference/rest/post-token
- Yandex AI Studio: https://aistudio.yandex.cloud/en/docs/ai-studio/operations/generation/completions-basic
- Chromium: https://developer.chrome.com/docs/extensions/develop/concepts/network-requests и https://developer.chrome.com/docs/extensions/reference/api/sidePanel
