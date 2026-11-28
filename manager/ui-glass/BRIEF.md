# BRIEF — обновление интерфейса Money Flow

## Конечный результат
Обновить интерфейс Telegram Mini App в `D:\SERVER\PROGRAMMER (программист)\MY PROG\TG\Money`:
- на главном экране — «карта» (герой-блок) в минималистичном стеклянном стиле Apple: текущая сумма денег крупно, разбивка поучёт/активы/накопления, доход по накоплениям;
- общий визуальный язык — светлый/тёмный адаптивный «glass»: полупрозрачные слои с `backdrop-filter`, мягкие тени, точная типографика system-ui, size-specific tracking;
- все существующие функции остаются рабочими;
- изменения закоммичены и запушены в `lichzapodgazulkin-del/Money-Flow`.

## Критерии готовности
1. Герой-карта на `#tab-home` показывает `#grandBalance`, `#heroBreakdown`, `#savingsNow`, `#savingsIncome`, `#sparkline` и сохраняет эти ID.
2. Все ID, классы и `data-action` атрибуты, которые использует `public/app.js`, сохранены.
3. Нет рассинхронов между HTML и JS: формы `#txForm`, `#categoryForm`, `#currencyForm`, `#assetForm`, `#savingForm`, селекты `#txCategory`, `#assetCurrency`, `#savingCurrency`, фильтры `#txFilter`, `#bankFilter`, `#dropzone`, `#bankFile` остаются на месте.
4. Поддерживаются `prefers-reduced-motion`, `prefers-reduced-transparency`, `prefers-contrast: more`.
5. API и бизнес-логика (`server.js`, `db.js`, `bank-import.js`, `bot.js`) не меняются этим заданием.
6. Smoke-тест всех endpoint'ов проходит после изменений.

## Роли и владельцы файлов
-Роль «Дизайнер/верстальщик» (субагент general): единственный владелец `public/styles.css` и `public/index.html`. Полностью переписать визуал в стеклянном минималистичном стиле, сохранив контракт разметки из `public/app.js`. Не трогать `.js` и серверные файлы.
-Роль «Проверяющий» (субагент explore): только чтение и запуск тестов, без правок. Проверяет, что после изменений все ID/hooks на месте, API работает, синтаксис JS валиден.
-Роль «Интегратор» (менеджер): владелец `public/app.js`, git, README. При необходимости добавляет haptic feedback и micro-interactions, коммитит и пушит.

## Ограничения
- Язык интерфейса — русский.
- Telegram WebApp: ignore safe-area, bottom nav, theme params.
- Не использовать внешние UI-фреймворки; только HTML/CSS/JS.
- Не добавлять тяжёлые библиотеки.
- Один файл — один владелец. Субагент не редактирует чужие файлы.

## Что явно запрещено
- Менять серверную логику и схему БД.
- Удалять или переименовывать ID/data-action, используемые в `public/app.js`.
- Добавлять generic SaaS-карточки с одинаковым border-radius и одинаковой тенью на всё подряд.
- Добавлять анимации, не связанные с действием пользователя, и бесконечные циклы.
