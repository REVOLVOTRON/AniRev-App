# Иконки приложения AniRev

Канонический рисунок: [иконка сайта](https://github.com/REVOLVOTRON/AniRev/blob/0f3293b066226e9e88b003f50b6294b410057e60/apps/web/src/app/icon.svg), Git blob `3b9ad2601c9f26e4b41eb46097df07d05198b628`. Копия `apps/desktop/brand/anirev.svg` совпадает с ней побайтно: белая A, плоский красный фон. Favicon и PWA-иконки сайта не меняются.

Из `apps/desktop`:

```sh
node scripts/generate-icons.mjs
# После tauri android init, до tauri android build:
node scripts/generate-icons.mjs --android
```

Первая команда обновляет хранимые PNG, Windows ICO и macOS ICNS. Вторая записывает legacy и adaptive icon в сгенерированный Android-проект. У adaptive icon отдельный красный фон и белая A в безопасной центральной зоне; Android сам накладывает маску лаунчера. На Android 13+ предусмотрена одноцветная версия для тематических иконок. Не коммитьте `src-tauri/gen/`.

Смена картинки не требует смены Android package name, ключа или номера версии. Если новый Android APK подписан другим постоянным ключом, чем опубликованный v0.4.7, установка поверх старого APK невозможна. Перед удалением старого приложения проверьте синхронизацию аккаунта и сохранение нужных локальных данных. После удаления прежнего APK можно установить новый; дальнейшие обновления этого пакета требуют той же постоянной подписи.
