# Glossary — todopia's terms in Russian

The reference for every Russian text of todopia: the web app's catalogue (`web/src/lib/core/i18n/catalogs/ru.ts`), the static
pages, the emails, the reminder notifications and Android's `values-ru`. A translation follows it; the owner reviews
the Russian in the running app. Decision: [ADR 0098](../adr/0098-interface-languages.md).

## Voice

- **«Ты», one voice in the whole web app**: the life pages say it, so the planner does too («Перетащи сюда», «Проверь связь»;
  decided 2026-12-31). Better still no address at all where it reads as natural: buttons and settings are infinitives or
  nouns. Billing, security and deletion stay calm and respectful, never chummy. Nobody's gender is guessed: no past tense
  with «ты» («Что сделано за неделю», not «Что ты сделал»). Android's `values-ru` still says «вы».
- **Quotes are «ёлочки»**: «Не буду делать», Создать тег «Работа». Never "straight" quotes in Russian text.
- **Short and plain**, as the English is: an imperative for an action («Добавить задачу», «Очистить корзину»), a noun
  for a place («Корзина», «Бэклог»).
- **Plurals by the Russian rules** (`tn`: one / few / many / other): «1 задача», «2 задачи», «5 задач», «21 задача».
- **The product's name** stays `todopia`, lower case, untranslated and not declined.

## Terms

The Android column names the module and the string resource where `values-ru` already uses the term
(`apps/android/<module>/src/main/res/values-ru/<file>`).

| English | Russian | Notes | Android |
|---|---|---|---|
| Inbox | Входящие | The Inbox list's name in the UI (stored as "Inbox"; shown as `t("Inbox")`, spec §6.6). Plural noun: «во Входящие», «Входящие разобраны». | `feature/tasks` `strings.xml` `inbox_zero` |
| Backlog | Бэклог | Capitalised as a place's name; lower case in a sentence: «Перенесено в бэклог», «Возвращено из бэклога». | `feature/tasks` `strings_backlog.xml` `backlog_title`; `app` `shell_strings.xml` `moved_to_backlog` |
| Trash | Корзина | «в корзину», «Очистить корзину», «Корзина пуста». | `feature/tasks` `strings_trash.xml` `trash_title`; `app` `shell_strings.xml` `empty_trash` |
| Note | Заметка | A task with status `note`: «Преобразовать в заметку», «Теперь это заметка», «Скрывать заметки». | `ui` `strings.xml` `ui_note`; `app` `shell_strings.xml` `converted_to_note`; `feature/account` `strings_settings.xml` `settings_hide_notes` |
| Won't do | Не буду делать | The status `wont_do`, always in «ёлочки» inside a sentence: отметить «Не буду делать». | `ui` `strings.xml` `ui_wont_do`; `app` `shell_strings.xml` `wont_do` |
| Subtask | Подзадача | «Подзадачи», «Добавить подзадачу». | `feature/editor` `strings.xml` `subtasks`, `subtask_add` |
| Cover | Обложка | A task's or a list's photo: «Обложка», «Убрать обложку». | `feature/covers` `strings.xml` `picker_label` |
| Tag | Тег | «Добавить тег», «Тег удалён»; in search «#тег». | `feature/editor` `strings.xml` `tag_add`; `app` `shell_strings.xml` `tag_deleted` |
| Reminder | Напоминание | «Напоминания», «Без напоминания». | `feature/account` `strings_settings.xml` `settings_reminders`; `feature/reminders` `strings.xml` |
| Undo | Вернуть | The button on a notice and the ⌘Z command (one key), as on the life pages; an import or an assistant's change is undone with «Отменить». | `app` `shell_strings.xml` `undo` («Отменить») |
| Milestone, step | Этап, шаг | A goal's milestones are «этапы», the tasks linked to it «шаги». | |
| Repeat | Повтор | A task's repeat rule: «Повтор: каждый день», «Повтор закончится до …»; one occurrence is «повторение»: «Только это повторение». | `feature/editor` `strings.xml` `occurrence_on`; `app` `shell_strings.xml` `repeat_ends_before`, `occurrence_deleted` |
