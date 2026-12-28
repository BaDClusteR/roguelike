/**
 * What the Courier reads about the groups on the sheet of relations: who they are, their story and
 * what their attitude means. The lines of "means" are promises, so they repeat what the game does.
 */
export const factionTexts = {
  "faction.settlers.kind": "Перевал",
  "faction.settlers.about":
    "Два десятка домов у старой дороги. Днём чинят крыши, вечером сидят у костра и спорят, чей колодец глубже. Чужих кормят, но сначала спрашивают, куда они идут.",
  "faction.settlers.means.friend": "Вас узнают издалека.\nФельдшер верит вам на слово.",
  "faction.settlers.means.known": "Здороваются первыми.\nФельдшер верит вам на слово.",
  "faction.settlers.means.stranger": "Поговорят с каждым, кто подошёл.",
  "faction.settlers.means.unwelcome":
    "Говорят, но смотрят на руки.\nЕщё немного, и достанут ружья.",
  "faction.settlers.means.enemy":
    "Увидят — возьмутся за оружие.\nВорота закрыты не на замок. Хуже.",
  "faction.scrappers.kind": "торговцы",
  "faction.scrappers.about":
    "Берут железо, провода и всё, что можно развинтить. Откуда вещь, не спрашивают. Куда она потом девается, не говорят.",
  "faction.scrappers.means.friend": "Цены заметно мягче.\nОхрана вас уже выучила.",
  "faction.scrappers.means.known": "Цены чуть мягче.",
  "faction.scrappers.means.stranger": "Цены обычные.\nВ долг не дадут.",
  "faction.scrappers.means.unwelcome": "Торговать с вами не станут.\nОхрана про вас слышала.",
  "faction.scrappers.means.enemy": "Торговать с вами не станут.\nОхрана стреляет без разговора.",
  "faction.labSecurity.kind": "те, кто остался внизу",
  "faction.labSecurity.about":
    "Смена давно кончилась, а они всё стоят на постах. Приказа уйти не было. Проверяют пропуска, которые некому выдавать.",
  "faction.labSecurity.means.friend": "Кивают, как своей смене.",
  "faction.labSecurity.means.known": "Запомнили ваше лицо. Лица у них теперь редкость.",
  "faction.labSecurity.means.stranger": "Сначала предупреждают.\nПотом уже нет.",
  "faction.labSecurity.means.unwelcome": "Предупреждают коротко.",
  "faction.labSecurity.means.enemy": "Предупреждать больше не будут.",
  "faction.bandits.kind": "пустошь",
  "faction.bandits.about":
    "Живут у дороги и дорогой. Меняют стоянки каждые несколько дней. Сумка курьера для них — уже почти их сумка.",
  "faction.bandits.means.enemy": "Стреляют сразу.\nГоворят потом, и то между собой.",
} as const;
