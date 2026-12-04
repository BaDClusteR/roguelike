import type { Catalog, Lexicon } from "../../i18n";

type Noun = NonNullable<Lexicon["nouns"]>[string];

function person(
  gender: Noun["gender"],
  nom: string,
  gen: string,
  dat: string,
  acc: string,
  ins: string,
  prep: string,
): Noun {
  return { kind: "noun", gender, animate: true, forms: { nom, gen, dat, acc, ins, prep } };
}

export const ruStaffNames = {
  "trace.name.ilya": person("masculine", "Илья", "Ильи", "Илье", "Илью", "Ильёй", "Илье"),
  "trace.name.pavel": person("masculine", "Павел", "Павла", "Павлу", "Павла", "Павлом", "Павле"),
  "trace.name.anton": person(
    "masculine",
    "Антон",
    "Антона",
    "Антону",
    "Антона",
    "Антоном",
    "Антоне",
  ),
  "trace.name.nina": person("feminine", "Нина", "Нины", "Нине", "Нину", "Ниной", "Нине"),
  "trace.name.vera": person("feminine", "Вера", "Веры", "Вере", "Веру", "Верой", "Вере"),
  "trace.name.lida": person("feminine", "Лида", "Лиды", "Лиде", "Лиду", "Лидой", "Лиде"),
  "trace.surname.rybin": person(
    "masculine",
    "Рыбин",
    "Рыбина",
    "Рыбину",
    "Рыбина",
    "Рыбиным",
    "Рыбине",
  ),
  "trace.surname.savin": person(
    "masculine",
    "Савин",
    "Савина",
    "Савину",
    "Савина",
    "Савиным",
    "Савине",
  ),
  "trace.surname.volkov": person(
    "masculine",
    "Волков",
    "Волкова",
    "Волкову",
    "Волкова",
    "Волковым",
    "Волкове",
  ),
  "trace.surname.rybina": person(
    "feminine",
    "Рыбина",
    "Рыбиной",
    "Рыбиной",
    "Рыбину",
    "Рыбиной",
    "Рыбиной",
  ),
  "trace.surname.savina": person(
    "feminine",
    "Савина",
    "Савиной",
    "Савиной",
    "Савину",
    "Савиной",
    "Савиной",
  ),
  "trace.surname.volkova": person(
    "feminine",
    "Волкова",
    "Волковой",
    "Волковой",
    "Волкову",
    "Волковой",
    "Волковой",
  ),
} satisfies NonNullable<Lexicon["nouns"]>;

export const ruTraces = {
  "command.noReadable": "Здесь нечего читать.",
  "ui.readable.read": "прочитать",
  "ui.readable.paper": "ДОКУМЕНТ",
  "ui.readable.device": "ПАМЯТЬ КПК",
  "ui.readable.container": "ОБЫСК · {name:key}",
  "ui.journal.findings": "НАХОДКИ",
  "ui.journal.showFindings": "Tab — находки",
  "log.storyFragmentFound": "Вы записали находку в дневник.",
  "trace.badge.title": "Служебный бейдж",
  "trace.badge.label": "{name:nom}, {job:key}",
  "trace.badge": "{staff:nom}\nДолжность: {job}",
  "trace.placard": "{staff:nom}\n{job}\nПомещение: {room}",
  "trace.object.sign": "Табличка",
  "trace.object.remains": "Останки сотрудника",
  "trace.object.locker": "Личный шкафчик",
  "trace.object.safe": "Служебный сейф",
  "trace.object.wreckage": "Обломки",
  "trace.object.barricade": "Баррикада",
  "trace.tile.debris": "Обломки",
  "trace.item.paper": "Бумажная записка",
  "trace.item.device": "Служебный КПК",
  "trace.item.badge": "Бейдж сотрудника",
  "trace.item.card": "Карта доступа",
  "trace.item.description": "Находка из старого объекта. Её можно прочитать из описи груза.",
  "trace.name.full.nom": "{first:nom} {last:nom}",
  "trace.name.full.gen": "{first:gen} {last:gen}",
  "trace.name.full.dat": "{first:dat} {last:dat}",
  "trace.name.full.acc": "{first:acc} {last:acc}",
  "trace.name.full.ins": "{first:ins} {last:ins}",
  "trace.name.full.prep": "{first:prep} {last:prep}",
  "trace.name.gender": "{first:gender|m|f|n}",
  "trace.job.engineer": "дежурный инженер",
  "trace.job.supervisor": "начальник смены",
  "trace.job.medic": "фельдшер",
  "trace.terminal.title": "Журнал рабочего места",
  "trace.terminal.sender": "Дежурная смена",
  "trace.terminal.subject": "Передача смены",
  "trace.terminal.body":
    "Кому: {recipient:dat}\nПередаю журнал дежурств. Если свет опять погаснет, сначала проверь местный щиток. Главный контур на ночь оставили включённым.\n\n{sender:nom}",
  "trace.scene.desk.title": "Список дел на завтра",
  "trace.scene.desk":
    "Проверить батареи. Поменять фильтр в чайнике. Позвонить домой из аппаратной: там ловит.\n\nТретий пункт обведён дважды. Остальные вычеркнуты.",
  "trace.scene.call.title": "Несостоявшийся сеанс связи",
  "trace.scene.call":
    "17:42. Вызов принят.\n17:43. Повторите, пожалуйста, адрес.\n17:44. В канале слышно дыхание.\n17:45. Линия отключена.",
  "trace.scene.call.end": "Запись сохранена автоматически.\n\nСледующего сеанса в памяти нет.",
  "trace.scene.evac.title": "Лист эвакуации",
  "trace.scene.evac":
    "Ушли через служебный проход. Не ждите нас у главных дверей.\n\nВнизу приписано другим почерком: «Я ждал до утра».",
  "trace.story.outage.title": "Последнее отключение",
  "trace.story.outage.a":
    "{staff:nom}, {job}.\nПосле первого отключения насосы ещё работали. Меня попросили вернуться к щитку. Я оставил аварийный свет на своей линии.",
  "trace.story.outage.b":
    "Радио. Для {staff:gen}.\nУ нас темно. Открыли дверь вручную, теперь не можем её закрыть. По проходу больше не ходи.",
  "trace.story.outage.c":
    "На полях схемы: «Не ищите {staff:acc} у щитка. Я видел, как аварийная лампа горела ещё час после того, как оттуда перестали отвечать».",
  "trace.finding.outage.a":
    "Дежурный вернулся к щитку, когда весь объект уже готовился к эвакуации.",
  "trace.finding.outage.b": "Переключение питания совпало с бедой у открытой двери.",
  "trace.finding.outage.c": "Лампа продолжала гореть после того, как с дежурным потеряли связь.",
  "trace.story.shift.title": "Смена без пересменки",
  "trace.story.shift.a":
    "Расписка. {staff:nom}, {job}.\nПриняты три ключа и журнал. Четвёртый не сдавали со вчерашнего дня.",
  "trace.story.shift.b":
    "Сообщение для {staff:gen}.\nМы свели списки. Людей гораздо меньше, чем отметок о выдаче пайков. Проверь, кто ещё числится за этим этажом.",
  "trace.story.shift.c":
    "Я так и не передал смену. Ключи лежат там, где мы договорились. Если встретите {staff:acc}, скажите, что я дождался сигнала.",
  "trace.finding.shift.a": "При пересменке недосчитались одного ключа.",
  "trace.finding.shift.b":
    "Перед эвакуацией сверили списки. В журнале оставались люди, которых уже не было на объекте.",
  "trace.finding.shift.c": "Сигнал прозвучал, но смену так и не передали.",
  "trace.pattern.code.title": "Код двери",
  "trace.pattern.code": "Действующий код: {code}.",
  "trace.pattern.code.changed":
    "Старый код {oldCode} больше не действует. После смены используйте {code}.",
  "trace.pattern.responsible.title": "Допуск к двери",
  "trace.pattern.responsible.1": "За допуском идите сюда: {room}. Ищите: {holder}.",
  "trace.pattern.responsible.2":
    "Где брать допуск, если смена уже ушла: {room}. Ориентир: {holder}.",
  "trace.pattern.responsible.3":
    "Проверил перед уходом. Допуск на месте. Помещение: {room}. Ищите: {holder}.",
  "trace.pattern.responsible.4":
    "Второй экземпляр допуска убрали от двери. Его оставили здесь: {room}. Ориентир: {holder}.",
  "trace.pattern.responsible.5":
    "Порядок допуска на сегодня записан в помещении «{room}». Там искать: {holder}.",
  "trace.pattern.loop.title": "Аварийный путь",
  "trace.pattern.departure":
    "Служебный выход ведёт на поверхность, в стороне от главного входа. Его замок питается от главного контура. Щиток у генератора.",
  "trace.pattern.loop.1":
    "Возвращаться наверх проще по резервному пути. Главный контур включают внизу.",
  "trace.pattern.loop.2": "Короткий путь наверх закрыт до восстановления главного питания.",
  "trace.pattern.loop.3":
    "Аварийную линию проверять с нижней станции. Выход по ней отмечен на местной схеме.",
  "trace.pattern.loop.4": "После запуска главной линии проверьте резервный проход у входа.",
  "trace.pattern.loop.5": "Не ждите у аварийного прохода. Сначала спуститесь к главному щиту.",
  "trace.pattern.cache.title": "Резерв припасов",
  "trace.pattern.cache.1": "Резервный паёк оставили здесь: {room}. Осмотрите шкафчики.",
  "trace.pattern.cache.2":
    "Личный запас в шкафчике. Помещение: {room}. Заберите, если никого не найдёте.",
  "trace.pattern.cache.3": "Консервы убрали с общего стеллажа. Шкафчик в помещении «{room}».",
  "trace.pattern.cache.4":
    "У меня был запас на две смены. Он всё ещё в шкафчике. Ищите здесь: {room}.",
  "trace.pattern.cache.5": "По ведомости паёк выдан. На деле остался в шкафчике: {room}.",
  "trace.pattern.power.title": "Местный контур",
  "trace.pattern.power.1": "Гермодверь питается от местного щитка. Его ищите по табличке зоны.",
  "trace.pattern.power.2": "Если индикатор двери погас, начните со щитка этой зоны.",
  "trace.pattern.power.3":
    "Проверьте местный ввод. Для открытия двери достаточно вернуть питание участку.",
  "trace.pattern.power.4":
    "Аварийное отключение на щитке. После осмотра переведите ввод в рабочее положение.",
  "trace.pattern.power.5":
    "Временная памятка. При погасшем индикаторе дверь проверять после включения местного контура.",
} satisfies Catalog;
