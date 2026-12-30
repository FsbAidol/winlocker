# GOLDSRC 1.6 // Tactical Arena

Браузерная 3D-арена в стиле GoldSrc / Counter-Strike 1.6: ретро-VGUI лобби, кейсы и инвентарь, три процедурные карты, боты, low-poly модели и локальное сохранение профиля. Frontend использует ES6-модули и Three.js `0.160.0` через CDN с автоматическим локальным fallback.

## Запуск

### PHP (JSON API)

Нужен PHP 8+:

```bash
php -S 0.0.0.0:8000
```

Откройте <http://localhost:8000/>. `api.php` сохраняет профиль в `data/user_db.json`; каталог `data` должен быть доступен на запись. Записи сериализуются через отдельный lock-файл и выполняются атомарно через временный файл и `rename`, поэтому interrupted write не оставляет повреждённый JSON.

### Без PHP (localStorage fallback)

```bash
python3 -m http.server 8000
```

Откройте <http://localhost:8000/index.html>. При недоступном `api.php` лобби автоматически использует `localStorage`: баланс, инвентарь, экипированные скины и статистика сохраняются в браузере. Для JSON-сохранения нужен именно PHP-сервер.

Three.js и PointerLockControls загружаются с jsDelivr при доступности сети. Если CDN недоступен, `js/three.js` подключает включённую копию из `vendor/three/`; интернет для игры не обязателен. Внешние изображения и аудиофайлы не нужны: текстуры, модели и звуки генерируются процедурно.

## Управление

| Клавиша / кнопка | Действие |
| --- | --- |
| `WASD` | Движение |
| Мышь | Обзор после Pointer Lock |
| `Space` | Прыжок |
| `Ctrl` | Присед |
| `Shift` | Тихая ходьба |
| ЛКМ | Огонь / нож |
| ПКМ | Прицел AWP; глушитель M4A1 |
| `R` | Перезарядка |
| `1` / `2` / `3` | Основное оружие / пистолет / нож |
| `B` | Меню закупки |
| `Esc` | Пауза; из закупки — закрыть её |

Если embedded preview запрещает Pointer Lock, игра предлагает свободный режим обзора через `movementX/Y`.

## Структура

```text
index.html / index.php       Разметка и PHP root entry point
api.php                     JSON API с атомарным хранилищем
css/style.css               VGUI, HUD, адаптивные оверлеи
data/catalog.json           Оружие, rarity, кейсы, шансы и карты
js/lobby.js                 UI-контроллер лобби и lifecycle матча
js/catalog.js               Валидация каталога до рендера
js/profile-store.js         PHP/localStorage профиль и очередь мутаций
js/skin-art.js              Процедурные SVG-иллюстрации скинов для UI
js/core/utils.js            DOM, escaping, IDs и resource utilities
js/game.js                  Game API, combat, bots, match flow и HUD
js/game/physics.js          Коллизии, swept vertical movement, LOS
js/game/navigation.js       A* по nav graph
js/game/utils.js            Общие игровые утилиты
js/maps.js                  Dust2 / Mirage / Inferno и nav graphs
js/textures.js              Procedural color + bump textures и кэши
js/weapons.js               Weapon/hands/bot models и Web Audio
js/three.js / controls.js   CDN-first loader с единым Three instance
vendor/three/               Локальный Three.js 0.160.0 (MIT)
tests/                      Unit-тесты и PHP parser check
```

## API

Все запросы — `POST application/json` к `api.php` с полем `id` профиля:

- `profile` — получить или нормализовать профиль.
- `open_case` + `caseId` — атомарно списать монеты и добавить предмет.
- `equip` + `uid` — экипировать предмет на соответствующее оружие.
- `reward` + `reward: kill|death|match_end` — зачислить награду и обновить статистику. Для `match_end` передаются `mode` и `won`.

Это локальная демо-экономика без аккаунтов и production-платежей.

## Проверки

```bash
npm install
npm test
npm run check
```

`npm test` проверяет сохранение профиля, валидацию каталога, физику, A*, yaw, pause-clock, friendly-fire, перезарядку, SVG-арт скинов и 3D-модели оружия (14 тестов). `npm run check` проверяет синтаксис всех JS-модулей и PHP. Скины имеют векторные изображения, названия в инвентаре/кейсе/HUD, анимации viewmodel и детализированные low-poly модели. Для дополнительной проверки API через PHP.WASM можно использовать dev-зависимость `@php-wasm/node`; для production нужен нативный PHP HTTP-сервер.
